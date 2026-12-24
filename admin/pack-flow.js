// 专题包流程：一次只发放一个专题，先生成证据图、候选矩形、裁剪图和草稿。
// 本模块不抠整张海报、不自动确认、不写入 items；确认入库只走 legacy-bridge。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const db = require('./db');
const workbench = require('./workbench-db');
const backlog = require('./sanx-backlog');
const topicWorkspace = require('./topic-workspace');
const { fetchText, sleep } = require('../scripts/sync-sanx');
const { recognizeCandidate } = require('./recognize');
const { suggestName } = require('./naming');
const { classifyPlan } = require('./classify-plan');
const { detectRegions, cropRegion } = require('./regions');
const { cutoutBuffer } = require('./cutout');

const ADMIN_DIR = __dirname;
const PACKS_DIR = path.join(ADMIN_DIR, 'packs');
const MAX_PACK_IMAGES = 20;
const MAX_CANDIDATES = 30;

const releaseState = {
  running: false,
  phase: 'idle',
  startedAt: '',
  finishedAt: '',
  slug: '',
  title: '',
  packId: '',
  created: null,
  lastError: ''
};

function now() {
  return new Date().toISOString();
}

function sha1(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex');
}

function safeSlug(value) {
  return (
    String(value || 'unknown')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '') || 'unknown'
  );
}

function packDir(packId) {
  return path.join(PACKS_DIR, safeSlug(packId));
}

function relPack(packId, folder, fileName) {
  return path.posix.join('packs', safeSlug(packId), folder, fileName);
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function resolveAssetPath(asset) {
  const root = path.resolve(PACKS_DIR);
  const full = path.resolve(ADMIN_DIR, asset.pathLocal || '');
  if (full !== root && full.indexOf(root + path.sep) !== 0) {
    const err = new Error('资产路径不合法');
    err.code = 'ASSET_FORBIDDEN';
    throw err;
  }
  return full;
}

async function assetBuffer(asset) {
  return fs.promises.readFile(resolveAssetPath(asset));
}

function addIssue(packId, type, severity, message, extra) {
  return workbench.saveIssue(
    Object.assign(
      {
        packId: packId,
        type: type,
        severity: severity,
        message: message
      },
      extra || {}
    )
  );
}

async function saveRegionCrop(packId, asset, regionBuffer, region, imageWidth, imageHeight) {
  const crop = await cropRegion(regionBuffer, region, { padding: 0 });
  const fileName = safeSlug(region.id) + '-crop.png';
  const dir = packDir(packId);
  ensureDir(path.join(dir, 'crops'));
  const full = path.join(dir, 'crops', fileName);
  fs.writeFileSync(full, crop.buffer);
  const cropAsset = workbench.saveAsset({
    subjectType: 'region',
    subjectId: region.id,
    kind: 'rect_crop',
    difficulty: asset.difficulty,
    pathLocal: relPack(packId, 'crops', fileName),
    sourceUrl: asset.sourceUrl,
    width: crop.width,
    height: crop.height,
    status: 'cropped',
    isExportable: false,
    note: '从证据图裁出的候选矩形；未确认前不导出'
  });
  return workbench.saveRegion(
    Object.assign({}, region, {
      cropAssetId: cropAsset.id,
      status: 'detected'
    })
  );
}

async function processAssetRegions(packId, asset, buffer) {
  const detected = await detectRegions(buffer, { maxSide: 1400 });
  if (detected.warning) {
    addIssue(packId, 'region_fallback', 'warn', detected.warning, {
      imageAssetId: asset.id
    });
  }
  const saved = [];
  for (let i = 0; i < detected.regions.length; i += 1) {
    const item = detected.regions[i];
    let region = workbench.saveRegion({
      imageAssetId: asset.id,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      areaRatio: item.areaRatio,
      orderIndex: i,
      detectedBy: 'sharp_cc',
      detectionConfidence: item.detectionConfidence,
      detectionStats: item.detectionStats,
      status: 'detected',
      note: item.uncertain ? '自动检测置信度偏低，请人工确认' : ''
    });
    if (item.uncertain) {
      addIssue(packId, 'region_uncertain', 'warn', '第 ' + (i + 1) + ' 个候选框置信度偏低，请人工确认', {
        imageAssetId: asset.id,
        regionId: region.id
      });
    }
    try {
      region = await saveRegionCrop(packId, asset, buffer, region, detected.width, detected.height);
    } catch (err) {
      addIssue(packId, 'crop_failed', 'warn', '候选框裁剪失败：' + err.message, {
        imageAssetId: asset.id,
        regionId: region.id
      });
    }
    saved.push(region);
  }
  const updated = workbench.getAsset(asset.id);
  workbench.saveAsset(
    Object.assign({}, updated, {
      status: saved.length ? 'detected' : 'draft',
      regionJson: JSON.stringify(
        saved.map(function (region) {
          return { x: region.x, y: region.y, w: region.w, h: region.h };
        })
      )
    })
  );
  return saved;
}

async function downloadEvidence(packId, planId, topic, built) {
  const imageCache = new Map();
  const assetsByUrl = new Map();
  const regionsByAsset = new Map();
  const errors = [];
  const urls = [];
  built.candidates.forEach(function (candidate) {
    if (candidate.imageUrl && urls.indexOf(candidate.imageUrl) < 0) urls.push(candidate.imageUrl);
  });

  for (let i = 0; i < urls.length && i < MAX_PACK_IMAGES; i += 1) {
    const url = urls[i];
    let downloaded;
    try {
      if (i > 0) await sleep(700);
      downloaded = await backlog.fetchImage(url);
    } catch (err) {
      errors.push({ url: url, message: err.message });
      addIssue(packId, 'image_download_failed', 'warn', '官网图片下载失败：' + err.message, {
        imageAssetId: ''
      });
      continue;
    }
    const digest = sha1(downloaded.buffer);
    if (imageCache.has(digest)) {
      assetsByUrl.set(url, imageCache.get(digest));
      continue;
    }
    const meta = await sharp(downloaded.buffer).metadata();
    const candidate = built.candidates.find(function (item) {
      return item.imageUrl === url;
    });
    const kind = candidate && candidate.kind === 'group_poster' ? 'banner' : 'evidence_full';
    const difficulty = kind === 'banner' ? 'B' : meta.hasAlpha ? 'C' : 'A';
    const fileName = digest.slice(0, 16) + '.' + downloaded.format;
    const dir = packDir(packId);
    ensureDir(path.join(dir, 'evidence'));
    fs.writeFileSync(path.join(dir, 'evidence', fileName), downloaded.buffer);
    const asset = workbench.saveAsset({
      subjectType: 'pack',
      subjectId: packId,
      kind: kind,
      difficulty: difficulty,
      pathLocal: relPack(packId, 'evidence', fileName),
      sourceUrl: url,
      sha1: digest,
      width: meta.width || null,
      height: meta.height || null,
      status: 'draft',
      isExportable: false,
      note: kind === 'banner' ? '专题合集/横幅证据图，禁止当单品封面' : '官网原图，仅后台审核对照'
    });
    imageCache.set(digest, asset);
    assetsByUrl.set(url, asset);
    if (meta.hasAlpha) {
      addIssue(packId, 'cutout_risk', 'warn', '官网图带透明通道，自动抠图可能失败，请人工检查', {
        imageAssetId: asset.id
      });
    }
    try {
      const regions = await processAssetRegions(packId, asset, downloaded.buffer);
      regionsByAsset.set(asset.id, regions);
    } catch (err) {
      addIssue(packId, 'region_detect_failed', 'warn', '矩形检测失败：' + err.message, {
        imageAssetId: asset.id
      });
    }
  }

  if (urls.length > MAX_PACK_IMAGES) {
    addIssue(
      packId,
      'image_limit',
      'warn',
      '本专题图片较多，只处理前 ' + MAX_PACK_IMAGES + ' 张，其余请人工补',
      null
    );
  }
  return { assetsByUrl: assetsByUrl, regionsByAsset: regionsByAsset, errors: errors };
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function groupCandidates(candidates) {
  const groups = [];
  const byKey = {};
  candidates.forEach(function (candidate) {
    const key = normalizeName(candidate.nameJa) + '|' + (candidate.priceJpy || '');
    if (!byKey[key]) {
      byKey[key] = { key: key, nameJa: candidate.nameJa, priceJpy: candidate.priceJpy, list: [] };
      groups.push(byKey[key]);
    }
    byKey[key].list.push(candidate);
  });
  return groups;
}

async function createDrafts(packId, plan, topic, built, evidence) {
  const dateParts = built.dateParts || null;
  const groups = groupCandidates(built.candidates);
  const created = { templates: 0, styles: 0, bindings: 0, issues: 0, regions: 0 };
  const usedRegionIds = {};
  const fallbackWarnings = [];

  groups.forEach(function (group) {
    const first = group.list[0];
    const recognition = recognizeCandidate({
      productName: first.nameJa,
      titleJa: built.title || topic.title,
      entryTitle: topic.title,
      dateParts: dateParts,
      categories: db.listCategories(),
      seriesList: db.listSeries(),
      sourceUrl: topic.url
    });
    const naming = suggestName(first.nameJa);
    if (naming.leaveBlank) {
      fallbackWarnings.push(naming.reason);
      addIssue(packId, 'ambiguous_translation', 'warn', naming.reason, null);
      created.issues += 1;
    }
    const template = workbench.saveTemplate({
      planId: plan.id,
      name: recognition.name || naming.nameZh || '',
      nameJa: first.nameJa || recognition.nameJa,
      nameGloss: naming.gloss,
      nameConfidence: naming.confidence,
      nameReason: naming.reason,
      category: recognition.category,
      character: recognition.character,
      characters: recognition.characters,
      year: dateParts ? dateParts.year : null,
      releaseMonth: dateParts ? dateParts.month : null,
      releaseDay: dateParts ? dateParts.day : null,
      priceJpy: first.priceJpy || null,
      sourceUrl: topic.url,
      status: 'draft',
      confidence: recognition.confidence,
      originPackId: packId
    });
    created.templates += 1;
    if (recognition.confidence < 70) {
      addIssue(packId, 'low_confidence', 'warn', '商品模板置信度偏低（' + recognition.confidence + '），请核对名称和类型', {
        bindingId: ''
      });
      created.issues += 1;
    }

    group.list.forEach(function (candidate, index) {
      const asset = candidate.imageUrl ? evidence.assetsByUrl.get(candidate.imageUrl) : null;
      const regions = asset ? evidence.regionsByAsset.get(asset.id) || [] : [];
      let regionId = '';
      if (regions.length === 1 && !usedRegionIds[regions[0].id]) {
        regionId = regions[0].id;
        usedRegionIds[regionId] = true;
      }
      const style = workbench.saveStyle({
        templateId: template.id,
        name: recognition.name || naming.nameZh || '',
        nameJa: candidate.nameJa || first.nameJa,
        nameGloss: naming.gloss,
        nameConfidence: naming.confidence,
        nameReason: naming.reason,
        styleCode: workbench.nextStyleCode(template.id),
        itemNo: '',
        image: '',
        imageAssetId: asset ? asset.id : '',
        regionId: regionId,
        ownedStatus: 'unknown',
        status: 'draft',
        confidence: recognition.confidence,
        originPackId: packId,
        note: (recognition.recognition.warnings || []).join('；')
      });
      created.styles += 1;
      workbench.saveBinding({
        subjectType: 'style',
        subjectId: style.id,
        evidenceAssetId: asset ? asset.id : '',
        templateId: template.id,
        styleId: style.id,
        confidence: recognition.confidence,
        evidence: '商品名：' + (candidate.nameJa || '') + '；来源：专题页；序号 ' + (index + 1),
        alternatives: recognition.recognition.alternatives || [],
        sourceUrl: topic.url,
        coordinates: regionId ? JSON.stringify(regions.find(function (region) { return region.id === regionId; })) : '',
        status: 'suggested'
      });
      created.bindings += 1;
      if (!candidate.imageUrl) {
        addIssue(packId, 'missing_image', 'warn', '商品「' + (candidate.nameJa || '未命名') + '」没有可用官网图，已留空', {
          bindingId: ''
        });
        created.issues += 1;
      }
      if (!candidate.priceJpy) {
        addIssue(packId, 'missing_price', 'info', '商品「' + (candidate.nameJa || '未命名') + '」没有价格，已留空', {
          bindingId: ''
        });
        created.issues += 1;
      }
    });
  });

  evidence.regionsByAsset.forEach(function (regions) {
    regions.forEach(function (region) {
      if (usedRegionIds[region.id]) return;
      workbench.saveBinding({
        subjectType: 'region',
        subjectId: region.id,
        evidenceAssetId: region.imageAssetId,
        templateId: '',
        styleId: '',
        confidence: region.detectionConfidence,
        evidence: '矩形区域未匹配到明确商品名，待定位',
        alternatives: [],
        sourceUrl: topic.url,
        coordinates: JSON.stringify(region),
        status: 'suggested'
      });
      created.bindings += 1;
      created.regions += 1;
    });
  });

  if (fallbackWarnings.length) {
    addIssue(packId, 'translation_summary', 'info', fallbackWarnings.join('；'), null);
    created.issues += 1;
  }
  return created;
}

async function releaseNextPack() {
  if (releaseState.running) {
    const err = new Error('专题包正在发放');
    err.code = 'PACK_RUNNING';
    throw err;
  }
  if (backlog.scanState().running) {
    const err = new Error('专题列表正在扫描，请稍后再发放');
    err.code = 'BACKLOG_RUNNING';
    throw err;
  }

  const activeTopic = db.getActiveTopic();
  const legacyPending = activeTopic ? db.countPendingBySlug('topic-' + activeTopic.slug) : 0;
  if (legacyPending > 0) {
    const err = new Error('当前专题还有旧草稿未审核/驳回，全部清理后才能发下一个');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }
  if (activeTopic && topicWorkspace.hasOpen(activeTopic.slug)) {
    const err = new Error('当前专题工作区还没有结束，请先结束工作区再发下一个');
    err.code = 'TOPIC_NOT_CLEARED';
    throw err;
  }

  const current = workbench.currentPack();
  if (current) {
    const work = workbench.packOpenWork(current.id);
    if (work.total > 0) {
      const err = new Error('当前专题包还有草稿/待定位/阻塞问题，处理完才能发下一个');
      err.code = 'TOPIC_NOT_CLEARED';
      err.work = work;
      throw err;
    }
    if (current.status !== 'cleared' && current.releaseMode !== 'legacy') {
      workbench.savePack(
        Object.assign({}, current, {
          status: 'cleared',
          clearedAt: now(),
          note: (current.note ? current.note + '；' : '') + '开放工作已清零，自动结束专题包'
        })
      );
      if (current.queueSlug) {
        const queue = db.getTopicQueue(current.queueSlug);
        if (queue && queue.status === 'active') {
          db.setTopicStatus(current.queueSlug, 'cleared', {
            candidateCount: current.candidateCount,
            clearedAt: now(),
            note: '专题包开放工作已清零'
          });
        }
      }
    } else if (current.releaseMode === 'legacy') {
      workbench.savePack(
        Object.assign({}, current, {
          status: 'cleared',
          clearedAt: now(),
          note: '旧专题草稿已清理'
        })
      );
      if (current.queueSlug) {
        const queue = db.getTopicQueue(current.queueSlug);
        if (queue && queue.status === 'active') {
          db.setTopicStatus(current.queueSlug, 'cleared', {
            candidateCount: current.candidateCount,
            clearedAt: now(),
            note: '旧专题草稿已清理'
          });
        }
      }
    }
  }

  const topic = db.getNextQueuedTopic();
  if (!topic) {
    const err = new Error('没有待发放的专题，请先扫描官网专题列表');
    err.code = 'TOPIC_QUEUE_EMPTY';
    throw err;
  }

  releaseState.running = true;
  releaseState.phase = 'fetch';
  releaseState.startedAt = now();
  releaseState.finishedAt = '';
  releaseState.slug = topic.slug;
  releaseState.title = topic.title;
  releaseState.packId = '';
  releaseState.created = null;
  releaseState.lastError = '';

  let pack = null;
  let plan = null;
  let createdAny = 0;
  try {
    const packId = 'pack-' + safeSlug(topic.slug);
    pack = workbench.savePack({
      id: packId,
      queueSlug: topic.slug,
      title: topic.title,
      titleJa: topic.title,
      sourceUrl: topic.url,
      publishedAt: topic.publishedAt || null,
      category: topic.category || '',
      status: 'processing',
      releaseMode: 'pack',
      releasedAt: now(),
      note: '专题包生成中'
    });
    releaseState.packId = pack.id;

    let html = '';
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        if (attempt > 0) await sleep(1500);
        html = await fetchText(topic.url);
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
      }
    }
    if (!html) throw lastError || new Error('专题页抓取失败');

    releaseState.phase = 'parse';
    const built = backlog.buildTopicCandidates(topic, html);
    if (!built.candidates.length) {
      const cleared = workbench.savePack(
        Object.assign({}, pack, {
          status: 'cleared',
          clearedAt: now(),
          note: '专题页没有可用候选'
        })
      );
      db.setTopicStatus(topic.slug, 'cleared', {
        candidateCount: 0,
        clearedAt: now(),
        note: '专题页没有可用候选'
      });
      releaseState.phase = 'done';
      releaseState.finishedAt = now();
      releaseState.running = false;
      return { pack: cleared, created: { templates: 0, styles: 0, bindings: 0 }, skipped: 0 };
    }

    releaseState.phase = 'plan';
    const naming = suggestName(built.title || topic.title);
    const rawSections = String(topic.category || '')
      .split(',')
      .filter(Boolean);
    const classification = classifyPlan({
      title: built.title || topic.title,
      text: built.text || '',
      topicCategory: topic.category || '',
      url: topic.url || '',
      hasGoodsInfo: rawSections.indexOf('Goods') >= 0 || rawSections.indexOf('GoodsInformation') >= 0,
      hasCandidates: built.candidates.length > 0,
      plans: workbench.listPlans()
    });
    plan = workbench.savePlan({
      name: naming.nameZh,
      nameJa: naming.nameJa || built.title || topic.title,
      nameGloss: naming.gloss,
      nameConfidence: naming.confidence,
      nameReason: naming.reason,
      year: built.dateParts ? built.dateParts.year : null,
      releaseMonth: built.dateParts ? built.dateParts.month : null,
      releaseDay: built.dateParts ? built.dateParts.day : null,
      kind: classification.kind,
      character: classification.character || '',
      sourceSection: classification.sourceSection || '',
      collabTags: classification.collabTags || [],
      collabParties: classification.collabParties || [],
      classification: classification,
      classificationConfidence: classification.confidence,
      classificationReason:
        classification.reason +
        (classification.alternatives.length > 1
          ? '；候选：' +
            classification.alternatives
              .map(function (item) {
                return item.kind + '(' + item.confidence + ')';
              })
              .join(' / ')
          : ''),
      parentId: '',
      status: 'draft',
      sourceType: 'topic',
      sourceSlug: topic.slug,
      sourceUrl: topic.url,
      note: '专题包自动生成草稿，企划分类只是建议，需人工确认'
    });
    pack = workbench.savePack(Object.assign({}, pack, { planId: plan.id }));
    addIssue(
      pack.id,
      classification.kind === 'undecided' ? 'plan_uncertain' : 'plan_suggestion',
      'warn',
      classification.reason,
      null
    );
    if (classification.confidence < 60) {
      addIssue(pack.id, 'plan_low_confidence', 'warn', '企划分类置信度较低：' + classification.confidence, null);
    }
    if (classification.ambiguous && classification.kind === 'undecided') {
      addIssue(pack.id, 'plan_ambiguous', 'warn', '存在多个接近的候选分类，需人工判断', null);
    }
    if (
      (classification.kind === 'collab' || classification.kind === 'cross_character') &&
      !classification.collabParties.length
    ) {
      addIssue(pack.id, 'collab_party_unknown', 'warn', '识别到联动信号，但合作方名称待确认', null);
    }
    if (classification.parentSuggestion) {
      addIssue(
        pack.id,
        'plan_parent_suggestion',
        'info',
        classification.parentSuggestion.reason,
        null
      );
    } else if (classification.kind === 'sequel') {
      addIssue(pack.id, 'plan_parent_unknown', 'info', '续篇企划未找到唯一的基础企划，请人工选择父级', null);
    }

    releaseState.phase = 'images';
    const evidence = await downloadEvidence(pack.id, plan.id, topic, built);
    releaseState.phase = 'drafts';
    const created = await createDrafts(pack.id, plan, topic, built, evidence);
    createdAny = created.templates + created.styles + created.bindings;
    pack = workbench.recountPack(pack.id);
    pack = workbench.savePack(
      Object.assign({}, pack, {
        status: createdAny ? 'in_review' : 'cleared',
        clearedAt: createdAny ? '' : now(),
        note:
          '已生成 ' + created.templates + ' 个模板 / ' + created.styles + ' 个款式草稿；' +
          '待定位 ' + created.regions + ' 个；问题 ' + created.issues + ' 条'
      })
    );
    if (createdAny) {
      db.setTopicStatus(topic.slug, 'active', {
        candidateCount: created.styles,
        releasedAt: now(),
        note: '专题包模式：' + created.templates + ' 个模板 / ' + created.styles + ' 个款式草稿'
      });
      db.db
        .prepare("UPDATE sanx_topic_queue SET pack_id = ?, release_mode = 'pack' WHERE slug = ?")
        .run(pack.id, topic.slug);
    } else {
      db.setTopicStatus(topic.slug, 'cleared', {
        candidateCount: 0,
        clearedAt: now(),
        note: '专题包没有生成可用草稿'
      });
    }

    releaseState.created = created;
    releaseState.phase = 'done';
    releaseState.finishedAt = now();
    releaseState.running = false;
    return {
      pack: pack,
      plan: plan,
      created: created,
      skippedKnown: 0,
      downloadErrors: evidence.errors.length
    };
  } catch (err) {
    releaseState.lastError = err.message;
    releaseState.finishedAt = now();
    releaseState.running = false;
    if (pack) {
      try {
        pack = workbench.recountPack(pack.id);
        workbench.savePack(
          Object.assign({}, pack, {
            status: createdAny ? 'in_review' : 'failed',
            note: '专题包生成失败：' + err.message
          })
        );
        if (createdAny) {
          db.setTopicStatus(topic.slug, 'active', {
            candidateCount: createdAny,
            releasedAt: now(),
            note: '部分生成后出错：' + err.message
          });
        } else {
          db.setTopicStatus(topic.slug, 'queued', {
            candidateCount: topic.candidateCount,
            note: '专题包生成失败：' + err.message
          });
        }
      } catch (markErr) {
        // 保留原始错误。
      }
    }
    throw err;
  }
}

function syncLegacyPack(slug) {
  if (!slug) return null;
  const queueSlug = String(slug).replace(/^topic-/, '');
  const pack = workbench.getPackBySlug(queueSlug);
  if (!pack) return null;
  if (pack.releaseMode !== 'legacy') return pack;
  const pending = db.countPendingBySlug('topic-' + queueSlug);
  const status = pending > 0 ? pack.status : 'cleared';
  const updated = workbench.savePack(
    Object.assign({}, pack, {
      candidateCount: pending,
      status: status,
      clearedAt: pending > 0 ? pack.clearedAt : now(),
      note:
        pending > 0
          ? '旧版专题包：仍有 ' + pending + ' 条旧草稿'
          : '旧版专题包：旧草稿已清理'
    })
  );
  const queue = db.getTopicQueue(queueSlug);
  if (queue && queue.status === 'active' && pending === 0 && !topicWorkspace.hasOpen(queueSlug)) {
    db.setTopicStatus(queueSlug, 'cleared', {
      candidateCount: 0,
      clearedAt: now(),
      note: '旧专题草稿已清理'
    });
  }
  return updated;
}

async function detectPackRegions(packId) {
  const assets = workbench.listAssets({ subjectType: 'pack', subjectId: packId });
  let count = 0;
  for (let i = 0; i < assets.length; i += 1) {
    const asset = assets[i];
    if (workbench.listRegions(asset.id).length) continue;
    try {
      const buffer = await assetBuffer(asset);
      const regions = await processAssetRegions(packId, asset, buffer);
      count += regions.length;
    } catch (err) {
      addIssue(packId, 'region_detect_failed', 'warn', '矩形检测失败：' + err.message, {
        imageAssetId: asset.id
      });
    }
  }
  const pack = workbench.recountPack(packId);
  return { pack: pack, regions: count };
}

async function ensureRegionCrop(region) {
  if (region.cropAssetId) return workbench.getAsset(region.cropAssetId);
  const source = workbench.getAsset(region.imageAssetId);
  if (!source) {
    const err = new Error('证据图不存在');
    err.code = 'ASSET_MISSING';
    throw err;
  }
  const buffer = await assetBuffer(source);
  const updatedRegion = await saveRegionCrop(
    source.subjectId,
    source,
    buffer,
    region,
    source.width,
    source.height
  );
  return workbench.getAsset(updatedRegion.cropAssetId);
}

async function cropRegionNow(regionId) {
  const region = workbench.getRegion(regionId);
  if (!region) {
    const err = new Error('候选矩形不存在');
    err.code = 'REGION_NOT_FOUND';
    throw err;
  }
  const crop = await ensureRegionCrop(region);
  return { region: workbench.getRegion(region.id), asset: crop };
}

async function confirmRegion(regionId) {
  const region = workbench.getRegion(regionId);
  if (!region) {
    const err = new Error('候选矩形不存在');
    err.code = 'REGION_NOT_FOUND';
    throw err;
  }
  const updated = workbench.saveRegion(Object.assign({}, region, { status: 'confirmed' }));
  if (!updated.cropAssetId) {
    await ensureRegionCrop(updated);
  }
  return workbench.getRegion(regionId);
}

async function cutoutRegion(regionId) {
  const region = workbench.getRegion(regionId);
  if (!region) {
    const err = new Error('候选矩形不存在');
    err.code = 'REGION_NOT_FOUND';
    throw err;
  }
  if (region.status !== 'confirmed') {
    const err = new Error('请先确认候选矩形，再生成抠图草稿');
    err.code = 'REGION_NOT_CONFIRMED';
    throw err;
  }
  const crop = await ensureRegionCrop(region);
  const source = workbench.getAsset(region.imageAssetId);
  const packId = source && source.subjectType === 'pack' ? source.subjectId : '';
  if (!packId) {
    const err = new Error('找不到专题包');
    err.code = 'PACK_NOT_FOUND';
    throw err;
  }
  const buffer = await assetBuffer(crop);
  let result;
  try {
    result = await cutoutBuffer(buffer, { maxSide: 2000 });
  } catch (err) {
    const diff = source.difficulty === 'C' ? 'C' : 'B';
    workbench.saveAsset(
      Object.assign({}, source, {
        difficulty: diff,
        status: 'hung',
        note: '自动抠图失败，已挂起等待人工处理：' + err.message
      })
    );
    addIssue(packId, 'cutout_failed', 'warn', '自动抠图失败：' + err.message, {
      imageAssetId: source.id,
      regionId: region.id
    });
    throw err;
  }
  const fileName = safeSlug(region.id) + '-cutout-' + Date.now() + '.png';
  const dir = packDir(packId);
  ensureDir(path.join(dir, 'cutouts'));
  fs.writeFileSync(path.join(dir, 'cutouts', fileName), result.buffer);
  const asset = workbench.saveAsset({
    subjectType: 'region',
    subjectId: region.id,
    kind: 'cutout_draft',
    difficulty: source.difficulty || 'A',
    cutoutEngine: 'flood_fill',
    pathLocal: relPack(packId, 'cutouts', fileName),
    sourceUrl: source.sourceUrl,
    width: result.stats ? result.stats.width : null,
    height: result.stats ? result.stats.height : null,
    status: 'draft',
    isExportable: false,
    note: result.warning || '局部抠图草稿，确认款式前不导出'
  });
  if (result.warning) {
    addIssue(packId, 'cutout_warning', 'warn', result.warning, {
      imageAssetId: source.id,
      regionId: region.id
    });
  }
  return { asset: asset, stats: result.stats, warning: result.warning };
}

function clearPack(packId) {
  const pack = workbench.getPack(packId);
  if (!pack) {
    const err = new Error('专题包不存在');
    err.code = 'PACK_NOT_FOUND';
    throw err;
  }
  const work = workbench.packOpenWork(pack.id);
  if (work.total > 0) {
    const err = new Error('专题包还有未处理工作，不能清空');
    err.code = 'PACK_NOT_CLEARED';
    err.work = work;
    throw err;
  }
  const updated = workbench.savePack(
    Object.assign({}, pack, {
      status: 'cleared',
      clearedAt: now(),
      note: '人工确认清空专题包'
    })
  );
  if (pack.queueSlug) {
    const queue = db.getTopicQueue(pack.queueSlug);
    if (queue && queue.status === 'active') {
      db.setTopicStatus(pack.queueSlug, 'cleared', {
        candidateCount: pack.candidateCount,
        clearedAt: now(),
        note: '专题包已清空'
      });
    }
  }
  return updated;
}

function state() {
  return JSON.parse(JSON.stringify(releaseState));
}

module.exports = {
  PACKS_DIR: PACKS_DIR,
  releaseNextPack: releaseNextPack,
  syncLegacyPack: syncLegacyPack,
  detectPackRegions: detectPackRegions,
  cropRegionNow: cropRegionNow,
  confirmRegion: confirmRegion,
  cutoutRegion: cutoutRegion,
  clearPack: clearPack,
  releaseState: state,
  resolveAssetPath: resolveAssetPath
};
