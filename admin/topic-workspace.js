// 历史专题工作区：发放专题时先建立工作区，不直接生成整批待审核草稿。
// 第一张有效图作为系列海报预填，其余正文有效图自动抠图后只作预览；
// 人工核对/修改并勾选后，才在 submitItems 里批量生成待审核草稿，审核流程不变。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');

const db = require('./db');
const { cutoutBuffer } = require('./cutout');
const { cropRegion } = require('./regions');

const MAX_WORKSPACE_IMAGES = 30;
const MAX_SUBMIT_ITEMS = 30;

function now() {
  return new Date().toISOString();
}

function sha1(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

function safeSlug(value) {
  return (
    String(value || 'unknown')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '') || 'unknown'
  );
}

function makeError(message, code, status) {
  const err = new Error(message);
  if (code) err.code = code;
  if (status) err.status = status;
  return err;
}

function optsWith(options) {
  const opts = options || {};
  return {
    root: path.resolve(opts.root || path.join(__dirname, 'topic-work')),
    pendingDir: path.resolve(opts.pendingDir || path.join(__dirname, 'pending')),
    uploadDir: path.resolve(opts.uploadDir || path.join(__dirname, 'uploads'))
  };
}

function dirSlugOf(topicSlug) {
  return 'topic-' + safeSlug(topicSlug);
}

function workspaceDir(topicSlug, options) {
  return path.join(optsWith(options).root, safeSlug(topicSlug));
}

function statePath(topicSlug, options) {
  return path.join(workspaceDir(topicSlug, options), 'state.json');
}

function loadWorkspace(topicSlug, options) {
  if (!topicSlug) return null;
  const file = statePath(topicSlug, options);
  if (!fs.existsSync(file)) return null;
  try {
    const ws = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!ws || ws.topicSlug !== topicSlug) return null;
    return ws;
  } catch (err) {
    return null;
  }
}

function saveWorkspace(ws, options) {
  ws.updatedAt = now();
  const dir = workspaceDir(ws.topicSlug, options);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'state.json');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(ws, null, 2));
  fs.renameSync(tmp, file);
  return ws;
}

function hasOpen(topicSlug, options) {
  if (!topicSlug) return false;
  return fs.existsSync(statePath(topicSlug, options));
}

function summary(topicSlug, options) {
  const ws = loadWorkspace(topicSlug, options);
  if (!ws) return { open: false, itemCount: 0, submittedCount: 0, ignoredCount: 0, remaining: 0 };
  const items = ws.items || [];
  const submitted = items.filter(function (item) { return !!item.submitted; }).length;
  const ignored = items.filter(function (item) { return !!item.ignored && !item.submitted; }).length;
  return {
    open: true,
    itemCount: items.length,
    submittedCount: submitted,
    ignoredCount: ignored,
    remaining: items.filter(function (item) { return !item.submitted && !item.ignored; }).length
  };
}

function relativeWorkFile(itemId, fileName) {
  return 'item-' + itemId + '-' + fileName;
}

function filePathInWorkspace(ws, rel, options) {
  if (!rel) return '';
  const dir = path.resolve(workspaceDir(ws.topicSlug, options));
  const full = path.resolve(dir, rel);
  if (full !== dir && full.indexOf(dir + path.sep) !== 0) {
    throw makeError('工作区文件路径不合法', 'ASSET_INVALID', 403);
  }
  return full;
}

function readWorkFile(ws, rel, options) {
  const full = filePathInWorkspace(ws, rel, options);
  if (!full || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    throw makeError('图片不存在', 'ASSET_MISSING', 404);
  }
  return full;
}

function assetUrl(topicSlug, itemId, kind) {
  return (
    '/api/pending/backlog/workspace/asset?slug=' +
    encodeURIComponent(topicSlug) +
    '&id=' +
    encodeURIComponent(itemId) +
    '&kind=' +
    encodeURIComponent(kind)
  );
}

function serialize(ws) {
  if (!ws) return null;
  const series = ws.seriesId ? db.getSeries(ws.seriesId) : null;
  const items = (ws.items || []).map(function (item) {
    return {
      id: item.id,
      order: item.order,
      sourceUrl: item.sourceUrl,
      kind: item.kind,
      suggestedNameJa: item.suggestedNameJa || '',
      suggestedPriceJpy: item.suggestedPriceJpy === undefined ? null : item.suggestedPriceJpy,
      nameSuffix: item.nameSuffix || '',
      nameJa: item.nameJa || '',
      character: item.character || '',
      priceJpy: item.priceJpy === undefined ? null : item.priceJpy,
      ignored: !!item.ignored,
      submitted: !!item.submitted,
      pendingId: item.pendingId || '',
      submittedAt: item.submittedAt || '',
      duplicateSkip: !!item.duplicateSkip,
      originalSha1: item.originalSha1 || '',
      format: item.format || '',
      width: item.width || 0,
      height: item.height || 0,
      cutoutWarning: item.cutoutWarning || '',
      cutoutSource: item.cutoutSource || '',
      coverSource: item.coverSource || 'placeholder',
      crop: item.crop || null,
      assetUrls: {
        original: item.originalLocal ? assetUrl(ws.topicSlug, item.id, 'original') : '',
        cutout: item.cutoutLocal ? assetUrl(ws.topicSlug, item.id, 'cutout') : '',
        upload: item.uploadLocal ? assetUrl(ws.topicSlug, item.id, 'upload') : '',
        cover: item.coverLocal ? assetUrl(ws.topicSlug, item.id, 'cover') : ''
      }
    };
  });
  return {
    topicSlug: ws.topicSlug,
    dirSlug: ws.dirSlug,
    title: ws.title || '',
    url: ws.url || '',
    category: ws.category || '',
    publishedAt: ws.publishedAt || '',
    createdAt: ws.createdAt || '',
    updatedAt: ws.updatedAt || '',
    topicDateParts: ws.topicDateParts || null,
    seriesId: series ? ws.seriesId : '',
    series: series || null,
    seriesDraft: ws.seriesDraft || {},
    poster: ws.poster
      ? {
          sourceUrl: ws.poster.sourceUrl,
          format: ws.poster.format,
          width: ws.poster.width,
          height: ws.poster.height,
          url: assetUrl(ws.topicSlug, 'poster', 'poster')
        }
      : null,
    posterWarning: ws.posterWarning || '',
    items: items,
    settings: ws.settings || {},
    warnings: ws.warnings || []
  };
}

function urlKey(value) {
  if (!value) return '';
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin + parsed.pathname;
  } catch (err) {
    return '';
  }
}

function isFixedDecoration(url) {
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname.toLowerCase();
    if (pathname.indexOf('/assets/') >= 0) return true;
    if (/\.svg$/i.test(pathname)) return true;
    return false;
  } catch (err) {
    return true;
  }
}

function effectiveImages(article, built, deps) {
  const list = [];
  const seen = {};
  const absolute = deps.absoluteUrl || function (src) {
    try {
      return new URL(src, 'https://www.san-x.co.jp').toString();
    } catch (err) {
      return '';
    }
  };
  function add(raw, origin) {
    if (!raw) return;
    const url = absolute(String(raw));
    if (!url) return;
    if (isFixedDecoration(url)) return;
    const key = urlKey(url);
    if (!key || seen[key]) return;
    seen[key] = true;
    list.push({ url: url, origin: origin });
  }
  add(article && article.ogImage, 'og');
  (article && article.blocks ? article.blocks : []).forEach(function (block) {
    if (block && block.type === 'figure') add(block.src, 'body');
  });
  if (!list.length) {
    (built && built.candidates ? built.candidates : []).forEach(function (candidate) {
      if (candidate && !candidate.noImage) add(candidate.imageUrl, 'body');
    });
  }
  return list;
}

function datePartsFromTopic(topic, built) {
  if (built && built.dateParts && built.dateParts.year) return built.dateParts;
  const ms = Number(topic.publishedAt) || 0;
  if (ms) {
    const d = new Date(ms + 9 * 3600 * 1000);
    return {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate()
    };
  }
  return { year: new Date().getFullYear(), month: null, day: null };
}

async function flattenAndCutout(buffer, options) {
  const flat = await sharp(buffer)
    .rotate()
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer();
  return cutoutBuffer(flat, options || { maxSide: 2000 });
}

async function createWorkspace(topic, html, deps, options) {
  const rootOpts = optsWith(options);
  const hooks = deps || {};
  if (!topic || !topic.slug) throw new Error('缺少专题信息');
  const slug = topic.slug;
  const dirSlug = dirSlugOf(slug);
  const workDir = workspaceDir(slug, rootOpts);
  if (fs.existsSync(workDir)) {
    throw makeError('当前专题工作区已存在，请先结束或使用现有工作区', 'WORKSPACE_EXISTS', 409);
  }
  if (typeof hooks.onProgress === 'function') hooks.onProgress('parse', 0, 0);

  let article;
  let built;
  try {
    article = hooks.extractBlogArticle(html);
    built = hooks.buildTopicCandidates(topic, html);
  } catch (err) {
    throw new Error('专题页解析失败：' + err.message);
  }
  const effective = effectiveImages(article, built, hooks);
  if (!effective.length) throw new Error('专题页没有找到有效内容图片');
  let truncated = false;
  if (effective.length > MAX_WORKSPACE_IMAGES) {
    effective.length = MAX_WORKSPACE_IMAGES;
    truncated = true;
  }

  const warnings = [];
  if (truncated) warnings.push('有效图片超过 ' + MAX_WORKSPACE_IMAGES + ' 张，仅保留前 ' + MAX_WORKSPACE_IMAGES + ' 张');
  if (!article.ogImage) warnings.push('专题页没有 og:image，已使用第一张正文图作为系列海报');

  const title = article.title || topic.title || '';
  const dateParts = datePartsFromTopic(topic, built);
  const translate = hooks.translateText || function (text) { return text; };
  const fetchImage = hooks.fetchImage;
  if (typeof fetchImage !== 'function') throw new Error('缺少图片下载器');

  const ws = {
    version: 1,
    topicSlug: slug,
    dirSlug: dirSlug,
    title: topic.title || title,
    articleTitle: title,
    url: topic.url || '',
    category: topic.category || '',
    publishedAt: topic.publishedAt || null,
    topicDateParts: dateParts,
    createdAt: now(),
    updatedAt: now(),
    poster: null,
    posterWarning: '',
    seriesId: '',
    savedPosterBanner: '',
    seriesDraft: {
      name: translate(title) || title,
      nameJa: title,
      year: dateParts.year || new Date().getFullYear(),
      releaseMonth: dateParts.month || '',
      category: '',
      productType: 'goods',
      customTheme: '',
      topicId: '',
      sourceUrl: topic.url || '',
      note: ''
    },
    settings: {
      namePrefix: '',
      characterMode: 'uniform',
      uniformCharacter: '',
      uniformPriceJpy: null,
      targetSeriesId: '',
      category: ''
    },
    warnings: [],
    items: []
  };

  // 按候选预填名称、价格和 kind。
  const candidateByKey = {};
  const hasExplicit = (built && built.candidates ? built.candidates : []).some(function (c) {
    return c && !c.fallback && !c.noImage;
  });
  (built && built.candidates ? built.candidates : []).forEach(function (c) {
    if (!c || !c.imageUrl) return;
    const key = urlKey(c.imageUrl);
    if (!key) return;
    if (!candidateByKey[key]) candidateByKey[key] = { candidate: c, group: false };
    if (c.kind === 'group_poster') candidateByKey[key].group = true;
  });

  fs.mkdirSync(workDir, { recursive: true });
  let posterEntry = null;
  const itemEntries = [];
  try {
    const total = effective.length;
    for (let index = 0; index < effective.length; index += 1) {
      const entry = effective[index];
      const label = index === 0 ? '海报图' : '内容图 ' + index + ' / ' + (total - 1);
      if (typeof hooks.onProgress === 'function') {
        hooks.onProgress('images', index, total, '下载并抠图预览：' + label);
      }
      if (index > 0 && typeof hooks.sleep === 'function') {
        await hooks.sleep(700 + Math.floor(Math.random() * 600));
      }
      let downloaded;
      try {
        downloaded = await fetchImage(entry.url);
      } catch (err) {
        const warning = '第 ' + (index + 1) + ' 张图片下载失败：' + err.message;
        warnings.push(warning);
        if (index === 0) ws.posterWarning = warning;
        continue;
      }
      const meta = await sharp(downloaded.buffer).metadata();
      const width = meta.width || 0;
      const height = meta.height || 0;

      if (index === 0) {
        const fileName = 'poster.' + downloaded.format;
        fs.writeFileSync(path.join(workDir, fileName), downloaded.buffer);
        posterEntry = {
          sourceUrl: entry.url,
          local: fileName,
          sha1: sha1(downloaded.buffer),
          format: downloaded.format,
          width: width,
          height: height
        };
        continue;
      }

      const key = urlKey(entry.url);
      const match = candidateByKey[key];
      let kind = 'group_poster';
      if (match) {
        kind = match.group || match.candidate.fallback ? 'group_poster' : 'single_item';
      } else if (hasExplicit) {
        kind = 'single_item';
      }
      const suggestedNameJa = match ? String(match.candidate.nameJa || '').trim() : title;
      const explicitName = match && !match.candidate.fallback ? suggestedNameJa : '';
      const id = 'img-' + sha1(key).slice(0, 10);
      const ext = downloaded.format;
      const originalLocal = relativeWorkFile(id, 'original.' + ext);
      fs.writeFileSync(path.join(workDir, originalLocal), downloaded.buffer);
      const item = {
        id: id,
        order: itemEntries.length + 1,
        sourceUrl: entry.url,
        originalUrl: entry.url,
        originalLocal: originalLocal,
        originalSha1: sha1(downloaded.buffer),
        format: ext,
        width: width,
        height: height,
        kind: kind,
        suggestedNameJa: suggestedNameJa,
        suggestedPriceJpy: match && match.candidate.priceJpy ? match.candidate.priceJpy : null,
        priceJpy: match && match.candidate.priceJpy ? match.candidate.priceJpy : null,
        nameSuffix: explicitName,
        nameJa: explicitName,
        character: '',
        ignored: false,
        submitted: false,
        pendingId: '',
        submittedAt: '',
        duplicateSkip: false,
        cutoutLocal: '',
        cutoutWarning: '',
        cutoutSource: '',
        uploadLocal: '',
        coverLocal: '',
        coverSource: 'placeholder',
        crop: null,
        suggestions: {
          fallback: !!(match && match.candidate.fallback),
          explicit: !!explicitName,
          priceJpy: match && match.candidate.priceJpy ? match.candidate.priceJpy : null
        }
      };
      try {
        const cut = await flattenAndCutout(downloaded.buffer);
        const cutoutLocal = relativeWorkFile(id, 'cutout.png');
        fs.writeFileSync(path.join(workDir, cutoutLocal), cut.buffer);
        item.cutoutLocal = cutoutLocal;
        item.coverLocal = cutoutLocal;
        item.coverSource = 'auto_cutout';
        item.cutoutSource = 'original';
        if (cut.warning) item.cutoutWarning = cut.warning;
      } catch (err) {
        item.cutoutWarning = '自动抠图失败：' + err.message;
      }
      if (item.kind === 'group_poster') {
        const warning = '合集/海报图自动抠图只能预览，禁止直接作为单品封面；请上传替换图、重新抠图或手动框选局部';
        item.cutoutWarning = item.cutoutWarning ? item.cutoutWarning + '；' + warning : warning;
      }
      itemEntries.push(item);
    }
    if (!posterEntry && !itemEntries.length) {
      throw new Error(warnings.length ? warnings[0] : '专题页图片全部下载失败');
    }
    ws.poster = posterEntry;
    ws.items = itemEntries;
    ws.warnings = warnings;
    if (typeof hooks.onProgress === 'function') {
      hooks.onProgress('images', total, total, '工作区图片处理完成');
    }
    saveWorkspace(ws, rootOpts);
    return ws;
  } catch (err) {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      // 清理失败不覆盖原始错误。
    }
    throw err;
  }
}

function parseOptionalPrice(value, label) {
  if (value === '' || value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!/^\d+$/.test(raw)) throw new Error(label + '需填非负整数');
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0) throw new Error(label + '需填非负整数');
  return n;
}

function requireWorkspace(topicSlug, options) {
  const ws = loadWorkspace(topicSlug, options);
  if (!ws) throw makeError('当前专题没有打开的工作区', 'WORKSPACE_NOT_FOUND', 404);
  return ws;
}

function requireItem(ws, itemId) {
  const item = (ws.items || []).find(function (entry) {
    return entry.id === String(itemId || '');
  });
  if (!item) throw makeError('工作区图片不存在', 'ITEM_NOT_FOUND', 404);
  return item;
}

function saveSeriesFromWorkspace(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const existing = ws.seriesId ? db.getSeries(ws.seriesId) : null;
  const name = String(input.name !== undefined ? input.name : existing ? existing.name : ws.seriesDraft.name || '').trim();
  if (!name) throw new Error('系列名不能为空');
  const year = Number(input.year !== undefined ? input.year : existing ? existing.year : ws.seriesDraft.year);
  if (!year) throw new Error('系列必须选择年份');
  const category = String(input.category !== undefined ? input.category : existing ? existing.category : ws.seriesDraft.category || '').trim();
  if (category && !db.categoryExists(category)) {
    throw new Error('类型不存在，请先在类型管理里创建');
  }
  const releaseMonthRaw =
    input.releaseMonth !== undefined
      ? input.releaseMonth
      : existing
        ? existing.releaseMonth
        : ws.seriesDraft.releaseMonth;
  const releaseMonth =
    releaseMonthRaw === '' || releaseMonthRaw === null || releaseMonthRaw === undefined
      ? ''
      : String(releaseMonthRaw).trim();
  if (releaseMonth !== '' && (Number(releaseMonth) < 1 || Number(releaseMonth) > 12)) {
    throw new Error('发售月份需在 1-12 之间');
  }

  let banner = input.banner !== undefined ? String(input.banner || '').trim() : '';
  if (!banner) {
    if (ws.savedPosterBanner) {
      const savedRel = ws.savedPosterBanner.replace(/^\/uploads\//, '');
      const savedFull = path.resolve(opts.uploadDir, savedRel);
      if (
        savedFull.indexOf(path.resolve(opts.uploadDir) + path.sep) === 0 &&
        fs.existsSync(savedFull)
      ) {
        banner = ws.savedPosterBanner;
      }
    }
    if (!banner && ws.poster && ws.poster.local) {
      const posterPath = filePathInWorkspace(ws, ws.poster.local, opts);
      if (fs.existsSync(posterPath)) {
        const manualDir = path.join(opts.uploadDir, 'manual');
        fs.mkdirSync(manualDir, { recursive: true });
        const ext = ws.poster.format || path.extname(posterPath).replace('.', '') || 'png';
        const fileName =
          'ws-' +
          safeSlug(ws.topicSlug).slice(-40) +
          '-poster-' +
          Date.now() +
          '-' +
          crypto.randomBytes(2).toString('hex') +
          '.' +
          ext;
        fs.copyFileSync(posterPath, path.join(manualDir, fileName));
        banner = '/uploads/manual/' + fileName;
        ws.savedPosterBanner = banner;
      }
    }
    if (!banner && existing) banner = existing.banner || '';
  }

  const draft = ws.seriesDraft || {};
  const payload = {
    id: existing ? existing.id : 'series-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex'),
    name: name,
    nameJa: String(input.nameJa !== undefined ? input.nameJa : existing ? existing.nameJa : draft.nameJa || '').trim(),
    year: year,
    releaseMonth: releaseMonth,
    category: category,
    productType: String(
      input.productType !== undefined
        ? input.productType
        : existing
          ? existing.productType
          : draft.productType || 'goods'
    ).trim() || 'goods',
    customTheme: String(
      input.customTheme !== undefined
        ? input.customTheme
        : existing
          ? existing.customTheme
          : draft.customTheme || ''
    ).trim(),
    topicId:
      input.topicId !== undefined
        ? input.topicId
        : existing
          ? existing.topicId
          : draft.topicId || null,
    banner: banner,
    sourceUrl: String(
      input.sourceUrl !== undefined
        ? input.sourceUrl
        : existing
          ? existing.sourceUrl
          : draft.sourceUrl || ws.url || ''
    ).trim(),
    note: String(
      input.note !== undefined
        ? input.note
        : existing
          ? existing.note
          : draft.note || ''
    ).trim(),
    origin: existing ? existing.origin : 'manual'
  };
  if (input.sortOrder !== undefined) payload.sortOrder = input.sortOrder;
  if (input.posters !== undefined) payload.posters = input.posters;
  if (input.lotteryLine !== undefined) payload.lotteryLine = input.lotteryLine;
  if (input.lotteryPart !== undefined) payload.lotteryPart = input.lotteryPart;
  if (input.seriesPart !== undefined) payload.seriesPart = input.seriesPart;
  if (input.extraProductTypes !== undefined) payload.extraProductTypes = input.extraProductTypes;
  if (input.themeByType !== undefined) payload.themeByType = input.themeByType;

  const series = db.saveSeries(payload);
  ws.seriesId = series.id;
  ws.seriesDraft = {
    name: series.name || '',
    nameJa: series.nameJa || '',
    year: series.year || '',
    releaseMonth: series.releaseMonth || '',
    category: series.category || '',
    productType: series.productType || 'goods',
    customTheme: series.customTheme || '',
    topicId: series.topicId || '',
    sourceUrl: series.sourceUrl || '',
    note: series.note || ''
  };
  ws.settings = ws.settings || {};
  ws.settings.targetSeriesId = series.id;
  if (!ws.settings.category && series.category) ws.settings.category = series.category;
  saveWorkspace(ws, opts);
  return { series: series, workspace: serialize(ws) };
}

function updateSettings(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const s = ws.settings || {};
  if (input.namePrefix !== undefined) s.namePrefix = String(input.namePrefix == null ? '' : input.namePrefix).slice(0, 60);
  if (input.characterMode !== undefined) {
    s.characterMode = input.characterMode === 'per-item' ? 'per-item' : 'uniform';
  }
  if (input.uniformCharacter !== undefined) {
    const c = String(input.uniformCharacter || '').trim().slice(0, 40);
    if (c && !db.characterTypeExists(c)) {
      throw new Error('角色「' + c + '」不在后台角色库，请先在角色管理里创建');
    }
    s.uniformCharacter = c;
  }
  if (input.uniformPriceJpy !== undefined) {
    s.uniformPriceJpy = parseOptionalPrice(input.uniformPriceJpy, '统一日元');
  }
  if (input.targetSeriesId !== undefined) {
    const id = String(input.targetSeriesId || '').trim();
    if (id && !db.getSeries(id)) throw new Error('目标系列不存在');
    s.targetSeriesId = id;
  }
  if (input.category !== undefined) {
    const cat = String(input.category || '').trim();
    if (cat && !db.categoryExists(cat)) {
      throw new Error('类型不存在，请先在类型管理里创建');
    }
    s.category = cat;
  }
  ws.settings = s;
  saveWorkspace(ws, opts);
  return serialize(ws);
}

function updateItemMeta(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const item = requireItem(ws, input.id);
  if (item.submitted) {
    throw makeError('这张图已生成待审核草稿，不能再修改工作区信息', 'ITEM_LOCKED', 409);
  }
  if (input.nameSuffix !== undefined) {
    item.nameSuffix = String(input.nameSuffix == null ? '' : input.nameSuffix).slice(0, 120);
  }
  if (input.nameJa !== undefined) {
    item.nameJa = String(input.nameJa == null ? '' : input.nameJa).trim().slice(0, 120);
  }
  if (input.character !== undefined) {
    const c = String(input.character || '').trim().slice(0, 40);
    if (c && !db.characterTypeExists(c)) {
      throw new Error('角色「' + c + '」不在后台角色库，请先在角色管理里创建');
    }
    item.character = c;
  }
  if (input.priceJpy !== undefined) {
    item.priceJpy = parseOptionalPrice(input.priceJpy, '第 ' + item.order + ' 张的日元');
  }
  if (input.ignored !== undefined) item.ignored = !!input.ignored;
  saveWorkspace(ws, opts);
  return serialize(ws);
}

async function detectImageFormat(buffer) {
  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    throw new Error('不是可识别的图片');
  }
  let format = meta.format;
  if (format === 'jpeg') format = 'jpg';
  if (['jpg', 'png', 'webp', 'gif'].indexOf(format) < 0) {
    throw new Error('只支持 JPG / PNG / WebP / GIF 图片');
  }
  return { format: format, width: meta.width || 0, height: meta.height || 0 };
}

async function uploadItem(topicSlug, itemId, buffer, originalName, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const item = requireItem(ws, itemId);
  if (item.submitted) {
    throw makeError('这张图已生成待审核草稿，不能再修改工作区信息', 'ITEM_LOCKED', 409);
  }
  if (!buffer || !buffer.length) throw new Error('上传文件为空');
  const meta = await detectImageFormat(buffer);
  if (item.originalSha1 && sha1(buffer) === item.originalSha1) {
    throw makeError('替换图不能与原图相同，请上传处理后的图片', 'SAME_AS_ORIGINAL', 409);
  }
  const fileName = relativeWorkFile(
    item.id,
    'upload-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') + '.' + meta.format
  );
  fs.writeFileSync(filePathInWorkspace(ws, fileName, opts), buffer);
  item.uploadLocal = fileName;
  item.coverLocal = fileName;
  item.coverSource = 'manual_upload';
  item.crop = null;
  saveWorkspace(ws, opts);
  return serialize(ws);
}

async function cutoutItem(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const item = requireItem(ws, input.id);
  if (item.submitted) {
    throw makeError('这张图已生成待审核草稿，不能再修改工作区信息', 'ITEM_LOCKED', 409);
  }
  const source = input.source === 'upload' ? 'upload' : 'original';
  const rel = source === 'upload' ? item.uploadLocal : item.originalLocal;
  if (!rel) {
    throw makeError(source === 'upload' ? '还没有上传替换图' : '缺少原图', 'ASSET_MISSING', 404);
  }
  const sourcePath = readWorkFile(ws, rel, opts);
  const sourceBuffer = await fs.promises.readFile(sourcePath);
  const cut = await flattenAndCutout(sourceBuffer);
  const cutoutLocal = relativeWorkFile(item.id, 'cutout-' + Date.now() + '.png');
  fs.writeFileSync(filePathInWorkspace(ws, cutoutLocal, opts), cut.buffer);
  item.cutoutLocal = cutoutLocal;
  item.coverLocal = cutoutLocal;
  item.coverSource = 'manual_cutout';
  item.cutoutSource = source;
  item.cutoutWarning = cut.warning || '';
  item.crop = null;
  saveWorkspace(ws, opts);
  return { workspace: serialize(ws), warning: cut.warning || '', stats: cut.stats || null };
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return NaN;
  return Math.max(0, Math.min(1, n));
}

async function boxItem(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const item = requireItem(ws, input.id);
  if (item.submitted) {
    throw makeError('这张图已生成待审核草稿，不能再修改工作区信息', 'ITEM_LOCKED', 409);
  }
  const source = input.source === 'upload' ? 'upload' : 'original';
  const rel = source === 'upload' ? item.uploadLocal : item.originalLocal;
  if (!rel) {
    throw makeError(source === 'upload' ? '还没有上传替换图' : '缺少原图', 'ASSET_MISSING', 404);
  }
  const box = input.box || {};
  const x = clamp01(box.x);
  const y = clamp01(box.y);
  const w = clamp01(box.w);
  const h = clamp01(box.h);
  if (![x, y, w, h].every(Number.isFinite)) throw new Error('框选区域不合法');
  if (w < 0.005 || h < 0.005) throw new Error('框选区域太小，请重新框选');

  const sourceBuffer = await fs.promises.readFile(readWorkFile(ws, rel, opts));
  const rotated = await sharp(sourceBuffer).rotate().toBuffer({ resolveWithObject: true });
  const width = rotated.info.width;
  const height = rotated.info.height;
  if (!width || !height) throw new Error('图片尺寸读取失败');
  const left = Math.max(0, Math.min(width - 1, Math.round(x * width)));
  const top = Math.max(0, Math.min(height - 1, Math.round(y * height)));
  const right = Math.max(left + 1, Math.min(width, Math.round((x + w) * width)));
  const bottom = Math.max(top + 1, Math.min(height, Math.round((y + h) * height)));
  const cropW = right - left;
  const cropH = bottom - top;
  if (cropW < 2 || cropH < 2) throw new Error('框选区域太小，请重新框选');
  const cropped = await cropRegion(
    sourceBuffer,
    { x: left, y: top, w: cropW, h: cropH },
    { padding: 0 }
  );
  const cut = await flattenAndCutout(cropped.buffer);
  const cutoutLocal = relativeWorkFile(
    item.id,
    'box-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') + '.png'
  );
  fs.writeFileSync(filePathInWorkspace(ws, cutoutLocal, opts), cut.buffer);
  item.cutoutLocal = cutoutLocal;
  item.coverLocal = cutoutLocal;
  item.coverSource = 'manual_cutout';
  item.cutoutSource = source;
  item.cutoutWarning = cut.warning || '';
  item.crop = {
    x: left / width,
    y: top / height,
    w: cropW / width,
    h: cropH / height,
    source: source
  };
  saveWorkspace(ws, opts);
  return {
    workspace: serialize(ws),
    warning: cut.warning || '',
    stats: cut.stats || null,
    crop: item.crop
  };
}

function assetPath(topicSlug, itemId, kind, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  if (['poster', 'original', 'cutout', 'upload', 'cover'].indexOf(kind) < 0) {
    throw makeError('图片类型不合法', 'ASSET_INVALID', 403);
  }
  if (kind === 'poster') {
    if (!ws.poster || !ws.poster.local) throw makeError('海报图不存在', 'ASSET_MISSING', 404);
    return readWorkFile(ws, ws.poster.local, opts);
  }
  const item = requireItem(ws, itemId);
  const map = {
    original: item.originalLocal,
    cutout: item.cutoutLocal,
    upload: item.uploadLocal,
    cover: item.coverLocal
  };
  const rel = map[kind];
  if (!rel) throw makeError('图片不存在', 'ASSET_MISSING', 404);
  return readWorkFile(ws, rel, opts);
}

function copyAssetToPending(ws, sourceRel, pendingDirAbs, dirSlug, targetName, options) {
  const sourceFull = readWorkFile(ws, sourceRel, options);
  const targetDir = path.join(pendingDirAbs, dirSlug);
  fs.mkdirSync(targetDir, { recursive: true });
  const targetFull = path.join(targetDir, targetName);
  fs.copyFileSync(sourceFull, targetFull);
  return {
    full: targetFull,
    rel: path.posix.join('pending', dirSlug, targetName)
  };
}

function submitItems(topicSlug, body, options) {
  const opts = optsWith(options);
  const ws = requireWorkspace(topicSlug, opts);
  const input = body || {};
  const ids = Array.isArray(input.ids)
    ? input.ids.map(function (id) { return String(id || ''); }).filter(Boolean)
    : [];
  const uniqueIds = [];
  ids.forEach(function (id) {
    if (uniqueIds.indexOf(id) < 0) uniqueIds.push(id);
  });
  if (!uniqueIds.length) throw new Error('请先勾选要生成待审核草稿的图片');
  if (uniqueIds.length > MAX_SUBMIT_ITEMS) {
    throw new Error('单次最多提交 ' + MAX_SUBMIT_ITEMS + ' 张图片');
  }

  // 先用当前提交内容合并设置并校验。
  const s = ws.settings || {};
  if (input.namePrefix !== undefined) s.namePrefix = String(input.namePrefix == null ? '' : input.namePrefix).slice(0, 60);
  if (input.characterMode !== undefined) {
    s.characterMode = input.characterMode === 'per-item' ? 'per-item' : 'uniform';
  }
  if (input.uniformCharacter !== undefined) {
    const c = String(input.uniformCharacter || '').trim().slice(0, 40);
    if (c && !db.characterTypeExists(c)) {
      throw new Error('角色「' + c + '」不在后台角色库，请先在角色管理里创建');
    }
    s.uniformCharacter = c;
  }
  if (input.uniformPriceJpy !== undefined) {
    s.uniformPriceJpy = parseOptionalPrice(input.uniformPriceJpy, '统一日元');
  }
  if (input.seriesId !== undefined) {
    const id = String(input.seriesId || '').trim();
    if (!id) throw new Error('请选择目标系列');
    if (!db.getSeries(id)) throw new Error('目标系列不存在');
    s.targetSeriesId = id;
  }
  if (!s.targetSeriesId) throw new Error('请选择目标系列');
  const series = db.getSeries(s.targetSeriesId);
  if (!series) throw new Error('目标系列不存在');
  if (input.category !== undefined) {
    const cat = String(input.category || '').trim();
    if (cat && !db.categoryExists(cat)) {
      throw new Error('类型不存在，请先在类型管理里创建');
    }
    s.category = cat;
  }
  ws.settings = s;
  saveWorkspace(ws, opts);

  // 点击提交时页面里尚未失焦的逐张编辑也一并生效。
  const overrides = input.items && typeof input.items === 'object' ? input.items : {};
  Object.keys(overrides).forEach(function (itemId) {
    const item = (ws.items || []).find(function (entry) { return entry.id === itemId; });
    if (!item || item.submitted || !overrides[itemId] || typeof overrides[itemId] !== 'object') return;
    const patch = overrides[itemId];
    if (patch.nameSuffix !== undefined) {
      item.nameSuffix = String(patch.nameSuffix == null ? '' : patch.nameSuffix).slice(0, 120);
    }
    if (patch.nameJa !== undefined) {
      item.nameJa = String(patch.nameJa == null ? '' : patch.nameJa).trim().slice(0, 120);
    }
    if (patch.character !== undefined) {
      const c = String(patch.character || '').trim().slice(0, 40);
      if (c && !db.characterTypeExists(c)) {
        throw new Error('角色「' + c + '」不在后台角色库，请先在角色管理里创建');
      }
      item.character = c;
    }
    if (patch.priceJpy !== undefined) {
      item.priceJpy = parseOptionalPrice(patch.priceJpy, '第 ' + item.order + ' 张的日元');
    }
  });

  const dateParts = ws.topicDateParts || {};
  const category = s.category || series.category || '';
  const dirSlug = ws.dirSlug || dirSlugOf(topicSlug);
  const results = [];
  let created = 0;
  let skipped = 0;
  let failed = 0;

  uniqueIds.forEach(function (itemId) {
    const item = (ws.items || []).find(function (entry) { return entry.id === itemId; });
    if (!item) {
      failed += 1;
      results.push({ ok: false, id: itemId, error: '工作区图片不存在' });
      return;
    }
    if (item.ignored) {
      skipped += 1;
      results.push({ ok: true, skipped: true, id: itemId, reason: '已忽略' });
      return;
    }
    if (item.submitted) {
      skipped += 1;
      results.push({ ok: true, skipped: true, id: itemId, reason: '已生成过草稿', pendingId: item.pendingId || '' });
      return;
    }
    const rawPrefix = String(s.namePrefix == null ? '' : s.namePrefix);
    const rawSuffix = String(item.nameSuffix == null ? '' : item.nameSuffix);
    const name = (rawPrefix + rawSuffix).trim().slice(0, 120);
    if (!name) {
      failed += 1;
      results.push({ ok: false, id: itemId, error: '单品名称为空（请填名称前缀或这张图的后缀）' });
      return;
    }
    const sourceKey = 'sanx:topic:' + topicSlug + ':ws:' + item.id;
    if (db.findLedger(sourceKey)) {
      item.submitted = true;
      item.duplicateSkip = true;
      item.submittedAt = now();
      skipped += 1;
      results.push({ ok: true, skipped: true, id: itemId, reason: '已存在相同来源草稿' });
      return;
    }

    let resolvedCharacter =
      s.characterMode === 'per-item' ? String(item.character || '').trim() : String(s.uniformCharacter || '').trim();
    const warnings = [];
    if (resolvedCharacter && !db.characterTypeExists(resolvedCharacter)) {
      warnings.push('角色「' + resolvedCharacter + '」不在后台角色库，已留空');
      resolvedCharacter = '';
    } else if (!resolvedCharacter) {
      warnings.push('未选择角色，可稍后在待审核卡片补充');
    }
    const resolvedPrice =
      item.priceJpy !== null && item.priceJpy !== undefined && item.priceJpy !== ''
        ? Number(item.priceJpy)
        : s.uniformPriceJpy !== null && s.uniformPriceJpy !== undefined
          ? Number(s.uniformPriceJpy)
          : null;
    if (resolvedPrice !== null && (!Number.isSafeInteger(resolvedPrice) || resolvedPrice < 0)) {
      failed += 1;
      results.push({ ok: false, id: itemId, error: '日元价格需填非负整数' });
      return;
    }
    const nameJa = String(item.nameJa || item.suggestedNameJa || '').trim().slice(0, 120);
    const pendingId =
      'pending-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
    const targetBase = pendingId;
    const copiedFiles = [];
    try {
      let originalLocal = '';
      if (item.originalLocal) {
        const ext = item.format || 'png';
        const copied = copyAssetToPending(
          ws,
          item.originalLocal,
          opts.pendingDir,
          dirSlug,
          targetBase + '-ws-original.' + ext,
          opts
        );
        originalLocal = copied.rel;
        copiedFiles.push(copied.full);
      }
      let cutoutLocal = '';
      if (item.cutoutLocal) {
        const copied = copyAssetToPending(
          ws,
          item.cutoutLocal,
          opts.pendingDir,
          dirSlug,
          targetBase + '-cutout.png',
          opts
        );
        cutoutLocal = copied.rel;
        copiedFiles.push(copied.full);
      }
      let uploadLocal = '';
      if (item.uploadLocal) {
        const ext = path.extname(item.uploadLocal).replace('.', '') || 'png';
        const copied = copyAssetToPending(
          ws,
          item.uploadLocal,
          opts.pendingDir,
          dirSlug,
          targetBase + '-upload.' + ext,
          opts
        );
        uploadLocal = copied.rel;
        copiedFiles.push(copied.full);
      }
      let coverLocal = '';
      let coverSource = 'placeholder';
      if (item.coverSource === 'manual_upload' && item.coverLocal && item.coverLocal === item.uploadLocal && uploadLocal) {
        coverLocal = uploadLocal;
        coverSource = 'manual_upload';
      } else if (item.coverSource === 'manual_cutout' && cutoutLocal) {
        coverLocal = cutoutLocal;
        coverSource = 'manual_cutout';
      } else if (item.coverSource === 'auto_cutout' && cutoutLocal) {
        coverLocal = cutoutLocal;
        coverSource = 'auto_cutout';
      } else if (item.coverLocal && cutoutLocal) {
        coverLocal = cutoutLocal;
        coverSource = 'manual_cutout';
      } else if (item.coverLocal && uploadLocal) {
        coverLocal = uploadLocal;
        coverSource = 'manual_upload';
      }
      if (!coverLocal) warnings.push('没有可用封面图，已创建占位卡，可稍后在待审核卡片补充');
      if (item.kind === 'group_poster' && coverSource === 'auto_cutout') {
        warnings.push('合集/海报图自动抠图只能预览，审核通过前需上传替换图、重新抠图或使用占位卡');
      }
      if (ws.warnings && ws.warnings.length) warnings.push.apply(warnings, ws.warnings);

      const fields = {};
      fields.name = { value: name, confidence: 90, reason: '工作区名称前缀 + 后缀' };
      if (nameJa) fields.nameJa = { value: nameJa, confidence: 85, reason: '来自专题预填或人工填写' };
      if (resolvedCharacter) {
        fields.character = { value: resolvedCharacter, confidence: 90, reason: '工作区人工选择' };
      }
      if (category) fields.category = { value: category, confidence: 90, reason: '工作区类型/系列类型' };
      fields.series = { value: series.name, confidence: 95, reason: '工作区人工选择' };
      if (resolvedPrice !== null) {
        fields.priceJpy = {
          value: String(resolvedPrice),
          confidence: 85,
          reason: item.priceJpy !== null && item.priceJpy !== undefined && item.priceJpy !== ''
            ? '工作区逐张日元'
            : '工作区统一日元'
        };
      }
      const confidence =
        name && resolvedCharacter && series.id ? (nameJa ? 85 : 75) : 65;
      const year = series.year || dateParts.year || null;
      const releaseMonth = series.releaseMonth || dateParts.month || null;
      const releaseDay = dateParts.day || null;

      const pending = db.createPendingCandidate({
        id: pendingId,
        sourceKey: sourceKey,
        sourceType: 'sanx_topic',
        sourceUrl: ws.url || '',
        seriesSlug: dirSlug,
        name: name,
        nameJa: nameJa,
        character: resolvedCharacter,
        characters: resolvedCharacter,
        category: category,
        seriesId: series.id,
        itemNo: '',
        priceJpy: resolvedPrice,
        year: year,
        releaseMonth: releaseMonth,
        releaseDay: releaseDay,
        originalUrl: item.sourceUrl || '',
        originalLocal: originalLocal,
        originalSha1: item.originalSha1 || '',
        originalKind: item.kind || 'single_item',
        cutoutLocal: cutoutLocal,
        cutoutWarning: item.cutoutWarning || '',
        uploadLocal: uploadLocal,
        coverLocal: coverLocal,
        coverSource: coverSource,
        recognition: {
          source: 'topic-workspace',
          name: name,
          nameJa: nameJa,
          character: resolvedCharacter,
          characters: resolvedCharacter,
          category: category,
          seriesId: series.id,
          confidence: confidence,
          suggestedSeriesNameJa: ws.articleTitle || ws.title || '',
          fields: fields,
          warnings: warnings
        },
        confidence: confidence,
        payloadHash: sha1(topicSlug + '|' + item.id + '|' + (item.sourceUrl || '')).slice(0, 16),
        note: '历史专题工作区｜' + (ws.title || '') + '｜' + name
      });
      if (!pending) {
        copiedFiles.forEach(function (file) {
          try { fs.unlinkSync(file); } catch (err) { /* ignore */ }
        });
        item.submitted = true;
        item.duplicateSkip = true;
        item.submittedAt = now();
        skipped += 1;
        results.push({ ok: true, skipped: true, id: itemId, reason: '已存在相同来源草稿' });
        return;
      }
      item.submitted = true;
      item.pendingId = pending.id;
      item.submittedAt = now();
      item.duplicateSkip = false;
      created += 1;
      results.push({ ok: true, id: itemId, pendingId: pending.id });
    } catch (err) {
      copiedFiles.forEach(function (file) {
        try { fs.unlinkSync(file); } catch (cleanupErr) { /* ignore */ }
      });
      failed += 1;
      results.push({ ok: false, id: itemId, error: err.message });
    }
  });

  saveWorkspace(ws, opts);
  return {
    ok: true,
    created: created,
    skipped: skipped,
    failed: failed,
    results: results,
    workspace: serialize(ws)
  };
}

function finishWorkspace(topicSlug, options) {
  const opts = optsWith(options);
  const ws = loadWorkspace(topicSlug, opts);
  const dir = path.resolve(workspaceDir(topicSlug, opts));
  if (dir !== opts.root && dir.indexOf(opts.root + path.sep) !== 0) {
    throw makeError('工作区路径不合法', 'ASSET_INVALID', 403);
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    throw new Error('结束工作区失败：' + err.message);
  }
  return { ok: true, removed: !!ws };
}

module.exports = {
  MAX_WORKSPACE_IMAGES,
  MAX_SUBMIT_ITEMS,
  createWorkspace,
  loadWorkspace,
  saveWorkspace,
  serialize,
  hasOpen,
  summary,
  saveSeriesFromWorkspace,
  updateSettings,
  updateItemMeta,
  uploadItem,
  cutoutItem,
  boxItem,
  assetPath,
  submitItems,
  finishWorkspace,
  optsWith
};
