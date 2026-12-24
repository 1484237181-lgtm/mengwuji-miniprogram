// 工作台数据访问层：企划、模板、款式、图片资产、矩形、绑定、专题包、问题。
// 所有新增记录默认是草稿/建议；这里不自动确认、不自动入库、不自动导出。
const crypto = require('crypto');
const dbApi = require('./db');
const { db } = dbApi;

const PLAN_KINDS = [
  'official_theme',
  'product_line',
  'sequel',
  'collab',
  'campaign',
  'store_limited',
  'cross_character',
  'basic',
  'undecided'
];
const PLAN_STATUS = ['draft', 'confirmed', 'archived'];
const TEMPLATE_STATUS = ['draft', 'confirmed', 'hung'];
const STYLE_STATUS = ['draft', 'confirmed', 'hung'];
const ASSET_KINDS = [
  'evidence_full',
  'display_full',
  'rect_crop',
  'cutout_draft',
  'banner',
  'product_image'
];
const DIFFICULTIES = ['A', 'B', 'C', 'unknown'];
const REGION_STATUS = ['detected', 'confirmed', 'rejected', 'hung'];
const BINDING_STATUS = ['suggested', 'accepted', 'rejected', 'split', 'unlocated'];
const RELATIONS = ['belongs_to', 'sequel_of', 'collab_with', 'cross_character', 'related'];
const COLLAB_TAGS = ['external_ip', 'brand', 'food_channel', 'self_cross_character'];

function now() {
  return new Date().toISOString();
}

function newId(prefix) {
  return prefix + '-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
}

function text(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.join(',');
  return String(value);
}

function nullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return isNaN(number) ? null : number;
}

function bounded(value, fallback) {
  const number = Number(value);
  if (isNaN(number)) return fallback;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function oneOf(value, allowed, fallback) {
  const next = String(value || '');
  return allowed.indexOf(next) >= 0 ? next : fallback;
}

function jsonText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch (err) {
    return '';
  }
}

function parseJson(value, fallback) {
  if (!value) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (err) {
    return fallback;
  }
}

function splitCsv(value) {
  return String(value || '')
    .split(',')
    .map(function (part) {
      return part.trim();
    })
    .filter(Boolean);
}

function pick(input, existing, key, fallback) {
  if (input[key] !== undefined) return input[key];
  if (existing && existing[key] !== undefined && existing[key] !== null) return existing[key];
  return fallback;
}

function toPlan(row) {
  return {
    id: row.id,
    name: row.name,
    nameJa: row.name_ja,
    nameGloss: row.name_gloss,
    nameConfidence: row.name_confidence,
    nameReason: row.name_reason,
    officialNo: row.official_no,
    year: row.year,
    releaseMonth: row.release_month,
    releaseDay: row.release_day,
    kind: row.kind,
    tags: splitCsv(row.tags),
    character: row.character || '',
    sourceSection: row.source_section || '',
    collabTags: splitCsv(row.collab_tags),
    collabParties: splitCsv(row.collab_parties),
    classification: parseJson(row.classification_json, null),
    classificationConfidence: row.classification_confidence,
    classificationReason: row.classification_reason,
    parentId: row.parent_id || '',
    status: row.status,
    sourceType: row.source_type,
    sourceSlug: row.source_slug,
    sourceUrl: row.source_url,
    note: row.note,
    legacySeriesId: row.legacy_series_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toTemplate(row) {
  return {
    id: row.id,
    planId: row.plan_id || '',
    parentTemplateId: row.parent_template_id || '',
    name: row.name,
    nameJa: row.name_ja,
    nameGloss: row.name_gloss,
    nameConfidence: row.name_confidence,
    nameReason: row.name_reason,
    subline: row.subline,
    category: row.category,
    character: row.character,
    characters: splitCsv(row.characters),
    year: row.year,
    releaseMonth: row.release_month,
    releaseDay: row.release_day,
    priceJpy: row.price_jpy,
    specs: row.specs,
    size: row.size,
    material: row.material,
    sourceUrl: row.source_url,
    note: row.note,
    status: row.status,
    confidence: row.confidence,
    legacyItemId: row.legacy_item_id,
    legacySeriesId: row.legacy_series_id,
    originPackId: row.origin_pack_id,
    originRegionId: row.origin_region_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    planName: row.plan_name || '',
    planNameJa: row.plan_name_ja || '',
    styleCount: row.style_count || 0
  };
}

function toStyle(row) {
  return {
    id: row.id,
    templateId: row.template_id,
    name: row.name,
    nameJa: row.name_ja,
    nameGloss: row.name_gloss,
    nameConfidence: row.name_confidence,
    nameReason: row.name_reason,
    patternName: row.pattern_name,
    patternNameJa: row.pattern_name_ja,
    styleCode: row.style_code,
    itemNo: row.item_no,
    image: row.image,
    imageAssetId: row.image_asset_id || '',
    regionId: row.region_id || '',
    ownedStatus: row.owned_status,
    priceJpyOverride: row.price_jpy_override === null ? null : row.price_jpy_override,
    specsOverride: row.specs_override,
    sizeOverride: row.size_override,
    materialOverride: row.material_override,
    overridesJson: row.overrides_json,
    note: row.note,
    status: row.status,
    confidence: row.confidence,
    legacyItemId: row.legacy_item_id,
    originPackId: row.origin_pack_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    templateName: row.template_name || '',
    templateNameJa: row.template_name_ja || ''
  };
}

function toAsset(row) {
  return {
    id: row.id,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    kind: row.kind,
    difficulty: row.difficulty,
    cutoutEngine: row.cutout_engine,
    pathLocal: row.path_local,
    url: row.url,
    sourceUrl: row.source_url,
    sha1: row.sha1,
    width: row.width,
    height: row.height,
    regionJson: row.region_json,
    status: row.status,
    isExportable: !!row.is_exportable,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toRegion(row) {
  return {
    id: row.id,
    imageAssetId: row.image_asset_id,
    x: row.x,
    y: row.y,
    w: row.w,
    h: row.h,
    areaRatio: row.area_ratio,
    orderIndex: row.order_index,
    detectedBy: row.detected_by,
    detectionConfidence: row.detection_confidence,
    detectionStats: row.detection_stats,
    status: row.status,
    cropAssetId: row.crop_asset_id || '',
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toBinding(row) {
  return {
    id: row.id,
    subjectType: row.subject_type,
    subjectId: row.subject_id,
    evidenceAssetId: row.evidence_asset_id,
    templateId: row.template_id || '',
    styleId: row.style_id || '',
    confidence: row.confidence,
    evidence: row.evidence,
    alternatives: parseJson(row.alternatives, []),
    sourceUrl: row.source_url,
    coordinates: parseJson(row.coordinates, null),
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toPack(row) {
  return {
    id: row.id,
    queueSlug: row.queue_slug,
    planId: row.plan_id || '',
    title: row.title,
    titleJa: row.title_ja,
    officialNo: row.official_no,
    sourceUrl: row.source_url,
    publishedAt: row.published_at,
    category: row.category,
    status: row.status,
    releaseMode: row.release_mode,
    candidateCount: row.candidate_count,
    evidenceCount: row.evidence_count,
    regionCount: row.region_count,
    templateCount: row.template_count,
    styleCount: row.style_count,
    confirmedCount: row.confirmed_count,
    checkCount: row.check_count,
    unlocatedCount: row.unlocated_count,
    issueCount: row.issue_count,
    openIssueCount: row.open_issue_count,
    releasedAt: row.released_at,
    clearedAt: row.cleared_at,
    note: row.note,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toIssue(row) {
  return {
    id: row.id,
    packId: row.pack_id || '',
    imageAssetId: row.image_asset_id || '',
    regionId: row.region_id || '',
    bindingId: row.binding_id || '',
    type: row.type,
    severity: row.severity,
    message: row.message,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/* ---------------- 企划 ---------------- */

function listPlans(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.kind) {
    where.push('kind = ?');
    params.push(opts.kind);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (opts.character) {
    where.push('character LIKE ?');
    params.push('%' + opts.character + '%');
  }
  if (opts.parentId !== undefined && opts.parentId !== null) {
    where.push('parent_id = ?');
    params.push(String(opts.parentId));
  }
  if (opts.sourceSection) {
    where.push('source_section = ?');
    params.push(opts.sourceSection);
  }
  const sql =
    'SELECT * FROM plans' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY updated_at DESC, name COLLATE NOCASE ASC';
  return db
    .prepare(sql)
    .all(...params)
    .map(toPlan);
}

function getPlan(id) {
  const row = db.prepare('SELECT * FROM plans WHERE id = ?').get(String(id || ''));
  return row ? toPlan(row) : null;
}

function wouldCreateParentCycle(planId, parentId) {
  let cursor = text(parentId);
  const seen = {};
  for (let depth = 0; cursor && depth < 100; depth += 1) {
    if (cursor === planId || seen[cursor]) return true;
    seen[cursor] = true;
    const parent = getPlan(cursor);
    cursor = parent ? parent.parentId : '';
  }
  return false;
}

function savePlan(input) {
  const data = input || {};
  const id = String(data.id || newId('plan'));
  const existing = getPlan(id);
  const stamp = now();
  const kind = oneOf(pick(data, existing, 'kind', 'undecided'), PLAN_KINDS, 'undecided');
  const status = oneOf(pick(data, existing, 'status', 'draft'), PLAN_STATUS, 'draft');
  const parentId = text(pick(data, existing, 'parentId', ''));
  if (parentId === id) {
    const err = new Error('企划不能以自己为父级');
    err.code = 'PLAN_INVALID';
    throw err;
  }
  if (parentId && !getPlan(parentId)) {
    const err = new Error('父企划不存在');
    err.code = 'PLAN_NOT_FOUND';
    throw err;
  }
  if (parentId && wouldCreateParentCycle(id, parentId)) {
    const err = new Error('企划父级会形成循环');
    err.code = 'PLAN_INVALID';
    throw err;
  }
  const collabTags = splitCsv(text(pick(data, existing, 'collabTags', ''))).filter(function (tag) {
    return COLLAB_TAGS.indexOf(tag) >= 0;
  });
  const classificationSource =
    data.classificationJson !== undefined
      ? data.classificationJson
      : data.classification !== undefined
        ? data.classification
        : existing
          ? existing.classification
          : null;
  db.prepare(
    `INSERT INTO plans (
       id, name, name_ja, name_gloss, name_confidence, name_reason,
       official_no, year, release_month, release_day, kind, tags,
       character, source_section, collab_tags, collab_parties, classification_json,
       classification_confidence, classification_reason, parent_id, status,
       source_type, source_slug, source_url, note, legacy_series_id,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       name_ja = excluded.name_ja,
       name_gloss = excluded.name_gloss,
       name_confidence = excluded.name_confidence,
       name_reason = excluded.name_reason,
       official_no = excluded.official_no,
       year = excluded.year,
       release_month = excluded.release_month,
       release_day = excluded.release_day,
       kind = excluded.kind,
       tags = excluded.tags,
       character = excluded.character,
       source_section = excluded.source_section,
       collab_tags = excluded.collab_tags,
       collab_parties = excluded.collab_parties,
       classification_json = excluded.classification_json,
       classification_confidence = excluded.classification_confidence,
       classification_reason = excluded.classification_reason,
       parent_id = excluded.parent_id,
       status = excluded.status,
       source_type = excluded.source_type,
       source_slug = excluded.source_slug,
       source_url = excluded.source_url,
       note = excluded.note,
       legacy_series_id = excluded.legacy_series_id,
       updated_at = excluded.updated_at`
  ).run(
    id,
    text(pick(data, existing, 'name', '')),
    text(pick(data, existing, 'nameJa', '')),
    text(pick(data, existing, 'nameGloss', '')),
    bounded(pick(data, existing, 'nameConfidence', 0), 0),
    text(pick(data, existing, 'nameReason', '')),
    text(pick(data, existing, 'officialNo', '')),
    nullableNumber(pick(data, existing, 'year', null)),
    nullableNumber(pick(data, existing, 'releaseMonth', null)),
    nullableNumber(pick(data, existing, 'releaseDay', null)),
    kind,
    text(pick(data, existing, 'tags', '')),
    text(pick(data, existing, 'character', '')),
    text(pick(data, existing, 'sourceSection', '')),
    collabTags.join(','),
    text(pick(data, existing, 'collabParties', '')),
    jsonText(classificationSource),
    bounded(pick(data, existing, 'classificationConfidence', 0), 0),
    text(pick(data, existing, 'classificationReason', '')),
    parentId,
    status,
    text(pick(data, existing, 'sourceType', 'manual')),
    text(pick(data, existing, 'sourceSlug', '')),
    text(pick(data, existing, 'sourceUrl', '')),
    text(pick(data, existing, 'note', '')),
    text(pick(data, existing, 'legacySeriesId', '')),
    stamp,
    stamp
  );
  return getPlan(id);
}

function deletePlan(id) {
  const planId = String(id || '');
  if (!getPlan(planId)) {
    const err = new Error('企划不存在');
    err.code = 'PLAN_NOT_FOUND';
    throw err;
  }
  const used = db
    .prepare('SELECT COUNT(*) AS c FROM product_templates WHERE plan_id = ?')
    .get(planId).c;
  if (used) {
    const err = new Error('该企划下还有商品模板，不能删除');
    err.code = 'PLAN_IN_USE';
    throw err;
  }
  const children = db
    .prepare('SELECT COUNT(*) AS c FROM plans WHERE parent_id = ?')
    .get(planId).c;
  if (children) {
    const err = new Error('该企划还有子企划，请先解除父级或删除子企划');
    err.code = 'PLAN_HAS_CHILDREN';
    throw err;
  }
  db.prepare('DELETE FROM plan_relations WHERE from_plan_id = ? OR to_plan_id = ?').run(planId, planId);
  db.prepare('DELETE FROM plans WHERE id = ?').run(planId);
  return { ok: true };
}

function confirmPlan(id) {
  const plan = getPlan(id);
  if (!plan) {
    const err = new Error('企划不存在');
    err.code = 'PLAN_NOT_FOUND';
    throw err;
  }
  if (!String(plan.name || '').trim() && !String(plan.nameJa || '').trim()) {
    const err = new Error('企划至少需要中文名或日文名');
    err.code = 'PLAN_INVALID';
    throw err;
  }
  if (plan.kind === 'undecided') {
    const err = new Error('请先选择企划类型，或保持待判定');
    err.code = 'PLAN_UNDECIDED';
    throw err;
  }
  return savePlan(Object.assign({}, plan, { status: 'confirmed' }));
}

function getPlanDetail(id) {
  const plan = getPlan(id);
  if (!plan) return null;
  const parent = plan.parentId ? getPlan(plan.parentId) : null;
  const children = db
    .prepare('SELECT * FROM plans WHERE parent_id = ? ORDER BY name COLLATE NOCASE ASC')
    .all(plan.id)
    .map(toPlan);
  const relations = listPlanRelations(plan.id).map(function (relation) {
    const out = relation.fromPlanId === plan.id;
    const otherId = out ? relation.toPlanId : relation.fromPlanId;
    const other = getPlan(otherId);
    return {
      id: relation.id,
      fromPlanId: relation.fromPlanId,
      toPlanId: relation.toPlanId,
      relation: relation.relation,
      confidence: relation.confidence,
      evidence: relation.evidence,
      direction: out ? 'out' : 'in',
      otherPlanId: otherId,
      otherName: other ? other.name : '',
      otherNameJa: other ? other.nameJa : '',
      otherKind: other ? other.kind : '',
      otherStatus: other ? other.status : ''
    };
  });
  return {
    plan: plan,
    parent: parent,
    children: children,
    relations: relations,
    templates: listTemplates({ planId: plan.id }),
    series: dbApi.listSeriesForPlan(plan.id)
  };
}

function listPlanRelations(planId) {
  const sql =
    `SELECT r.*, f.name AS from_name, f.name_ja AS from_name_ja,
            t.name AS to_name, t.name_ja AS to_name_ja
     FROM plan_relations r
     LEFT JOIN plans f ON f.id = r.from_plan_id
     LEFT JOIN plans t ON t.id = r.to_plan_id` +
    (planId ? ' WHERE r.from_plan_id = ? OR r.to_plan_id = ?' : '') +
    ' ORDER BY r.updated_at DESC';
  const params = planId ? [planId, planId] : [];
  return db.prepare(sql).all(...params).map(function (row) {
    return {
      id: row.id,
      fromPlanId: row.from_plan_id,
      toPlanId: row.to_plan_id,
      relation: row.relation,
      confidence: row.confidence,
      evidence: row.evidence,
      fromName: row.from_name || '',
      fromNameJa: row.from_name_ja || '',
      toName: row.to_name || '',
      toNameJa: row.to_name_ja || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  });
}

function savePlanRelation(input) {
  const data = input || {};
  const fromPlanId = text(data.fromPlanId);
  const toPlanId = text(data.toPlanId);
  const relation = oneOf(data.relation, RELATIONS, '');
  if (!fromPlanId || !toPlanId || fromPlanId === toPlanId || !relation) {
    const err = new Error('企划关系不完整');
    err.code = 'RELATION_INVALID';
    throw err;
  }
  if (!getPlan(fromPlanId) || !getPlan(toPlanId)) {
    const err = new Error('企划不存在');
    err.code = 'PLAN_NOT_FOUND';
    throw err;
  }
  const stamp = now();
  db.prepare(
    `INSERT INTO plan_relations (
       from_plan_id, to_plan_id, relation, confidence, evidence, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(from_plan_id, to_plan_id, relation) DO UPDATE SET
       confidence = excluded.confidence,
       evidence = excluded.evidence,
       updated_at = excluded.updated_at`
  ).run(
    fromPlanId,
    toPlanId,
    relation,
    bounded(data.confidence, 0),
    text(data.evidence),
    stamp,
    stamp
  );
  const row = db
    .prepare(
      'SELECT * FROM plan_relations WHERE from_plan_id = ? AND to_plan_id = ? AND relation = ?'
    )
    .get(fromPlanId, toPlanId, relation);
  return listPlanRelations(fromPlanId).find(function (item) {
    return item.id === row.id;
  });
}

function deletePlanRelation(id) {
  db.prepare('DELETE FROM plan_relations WHERE id = ?').run(Number(id) || 0);
  return { ok: true };
}

/* ---------------- 商品模板 ---------------- */

function listTemplates(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.planId) {
    where.push('t.plan_id = ?');
    params.push(opts.planId);
  }
  if (opts.status) {
    where.push('t.status = ?');
    params.push(opts.status);
  }
  if (opts.packId) {
    where.push('t.origin_pack_id = ?');
    params.push(opts.packId);
  }
  const sql =
    `SELECT t.*, p.name AS plan_name, p.name_ja AS plan_name_ja,
            (SELECT COUNT(*) FROM styles s WHERE s.template_id = t.id) AS style_count
     FROM product_templates t
     LEFT JOIN plans p ON p.id = t.plan_id` +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY t.updated_at DESC, t.name COLLATE NOCASE ASC';
  return db.prepare(sql).all(...params).map(toTemplate);
}

function getTemplate(id) {
  const row = db
    .prepare(
      `SELECT t.*, p.name AS plan_name, p.name_ja AS plan_name_ja,
              (SELECT COUNT(*) FROM styles s WHERE s.template_id = t.id) AS style_count
       FROM product_templates t
       LEFT JOIN plans p ON p.id = t.plan_id
       WHERE t.id = ?`
    )
    .get(String(id || ''));
  return row ? toTemplate(row) : null;
}

function saveTemplate(input) {
  const data = input || {};
  const id = String(data.id || newId('tpl'));
  const existing = getTemplate(id);
  const planId = text(pick(data, existing, 'planId', ''));
  if (planId && !getPlan(planId)) {
    const err = new Error('企划不存在');
    err.code = 'PLAN_NOT_FOUND';
    throw err;
  }
  const parentTemplateId = text(pick(data, existing, 'parentTemplateId', ''));
  if (parentTemplateId === id) {
    const err = new Error('模板不能以自己为父级');
    err.code = 'TEMPLATE_INVALID';
    throw err;
  }
  if (parentTemplateId && !getTemplate(parentTemplateId)) {
    const err = new Error('父模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  const stamp = now();
  db.prepare(
    `INSERT INTO product_templates (
       id, plan_id, parent_template_id, name, name_ja, name_gloss,
       name_confidence, name_reason, subline, category, character, characters,
       year, release_month, release_day, price_jpy, specs, size, material,
       source_url, note, status, confidence, legacy_item_id, legacy_series_id,
       origin_pack_id, origin_region_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       plan_id = excluded.plan_id,
       parent_template_id = excluded.parent_template_id,
       name = excluded.name,
       name_ja = excluded.name_ja,
       name_gloss = excluded.name_gloss,
       name_confidence = excluded.name_confidence,
       name_reason = excluded.name_reason,
       subline = excluded.subline,
       category = excluded.category,
       character = excluded.character,
       characters = excluded.characters,
       year = excluded.year,
       release_month = excluded.release_month,
       release_day = excluded.release_day,
       price_jpy = excluded.price_jpy,
       specs = excluded.specs,
       size = excluded.size,
       material = excluded.material,
       source_url = excluded.source_url,
       note = excluded.note,
       status = excluded.status,
       confidence = excluded.confidence,
       legacy_item_id = excluded.legacy_item_id,
       legacy_series_id = excluded.legacy_series_id,
       origin_pack_id = excluded.origin_pack_id,
       origin_region_id = excluded.origin_region_id,
       updated_at = excluded.updated_at`
  ).run(
    id,
    planId,
    parentTemplateId,
    text(pick(data, existing, 'name', '')),
    text(pick(data, existing, 'nameJa', '')),
    text(pick(data, existing, 'nameGloss', '')),
    bounded(pick(data, existing, 'nameConfidence', 0), 0),
    text(pick(data, existing, 'nameReason', '')),
    text(pick(data, existing, 'subline', '')),
    text(pick(data, existing, 'category', '')),
    text(pick(data, existing, 'character', '')),
    text(pick(data, existing, 'characters', '')),
    nullableNumber(pick(data, existing, 'year', null)),
    nullableNumber(pick(data, existing, 'releaseMonth', null)),
    nullableNumber(pick(data, existing, 'releaseDay', null)),
    nullableNumber(pick(data, existing, 'priceJpy', null)),
    text(pick(data, existing, 'specs', '')),
    text(pick(data, existing, 'size', '')),
    text(pick(data, existing, 'material', '')),
    text(pick(data, existing, 'sourceUrl', '')),
    text(pick(data, existing, 'note', '')),
    oneOf(pick(data, existing, 'status', 'draft'), TEMPLATE_STATUS, 'draft'),
    bounded(pick(data, existing, 'confidence', 0), 0),
    text(pick(data, existing, 'legacyItemId', '')),
    text(pick(data, existing, 'legacySeriesId', '')),
    text(pick(data, existing, 'originPackId', '')),
    text(pick(data, existing, 'originRegionId', '')),
    stamp,
    stamp
  );
  return getTemplate(id);
}

function deleteTemplate(id, cascade) {
  const template = getTemplate(id);
  if (!template) {
    const err = new Error('模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  if (template.styleCount && !cascade) {
    const err = new Error('模板下还有款式，不能直接删除');
    err.code = 'TEMPLATE_IN_USE';
    throw err;
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM styles WHERE template_id = ?').run(template.id);
    db.prepare('DELETE FROM product_templates WHERE id = ?').run(template.id);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch (rollbackErr) {
      // 事务可能已被 SQLite 自动回滚。
    }
    throw err;
  }
  return { ok: true };
}

function duplicateTemplate(id, input) {
  const source = getTemplate(id);
  if (!source) {
    const err = new Error('模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  const data = Object.assign({}, source, input || {});
  data.id = '';
  data.name = text(data.name || source.name) + ' 副本';
  data.nameJa = source.nameJa;
  data.parentTemplateId = source.parentTemplateId;
  data.status = 'draft';
  data.legacyItemId = '';
  data.legacySeriesId = '';
  return saveTemplate(data);
}

const TEMPLATE_FIELDS = [
  'name',
  'nameJa',
  'nameGloss',
  'nameConfidence',
  'nameReason',
  'subline',
  'category',
  'character',
  'characters',
  'year',
  'releaseMonth',
  'releaseDay',
  'priceJpy',
  'specs',
  'size',
  'material',
  'sourceUrl',
  'note'
];

function resolveTemplateFields(id) {
  const chain = [];
  const seen = {};
  let current = getTemplate(id);
  while (current && chain.length < 8 && !seen[current.id]) {
    chain.unshift(current);
    seen[current.id] = true;
    current = current.parentTemplateId ? getTemplate(current.parentTemplateId) : null;
  }
  if (!chain.length) return null;
  const fields = {};
  chain.forEach(function (row) {
    TEMPLATE_FIELDS.forEach(function (key) {
      const value = row[key];
      if (Array.isArray(value)) {
        if (value.length) fields[key] = value;
      } else if (typeof value === 'number') {
        if (!isNaN(value)) fields[key] = value;
      } else if (value !== null && value !== undefined && value !== '') {
        fields[key] = value;
      }
    });
  });
  return {
    id: chain[chain.length - 1].id,
    lineage: chain.map(function (row) {
      return row.id;
    }),
    template: chain[chain.length - 1],
    fields: fields
  };
}

function similarTemplates(input) {
  const data = input || {};
  const excludeId = String(data.excludeId || '');
  const planId = String(data.planId || '');
  const category = String(data.category || '');
  const price = nullableNumber(data.priceJpy);
  const name = String(data.name || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim();
  return listTemplates({ planId: planId || undefined })
    .filter(function (item) {
      return item.id !== excludeId;
    })
    .map(function (item) {
      let score = 0;
      const reason = [];
      if (planId && item.planId === planId) {
        score += 35;
        reason.push('同企划');
      }
      if (category && item.category === category) {
        score += 25;
        reason.push('同类型');
      }
      if (price !== null && Number(item.priceJpy) === price) {
        score += 20;
        reason.push('同价格');
      }
      const otherName = String(item.name || '')
        .normalize('NFKC')
        .toLowerCase()
        .trim();
      if (name && otherName && (otherName.indexOf(name) >= 0 || name.indexOf(otherName) >= 0)) {
        score += 15;
        reason.push('名称相近');
      }
      return {
        template: item,
        similarity: Math.min(100, score),
        reason: reason.join(' / '),
        suggestion: score >= 60 ? 'new_style' : 'independent'
      };
    })
    .filter(function (item) {
      return item.similarity > 0;
    })
    .sort(function (a, b) {
      return b.similarity - a.similarity;
    })
    .slice(0, 5);
}

/* ---------------- 款式 ---------------- */

function listStyles(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.templateId) {
    where.push('s.template_id = ?');
    params.push(opts.templateId);
  }
  if (opts.status) {
    where.push('s.status = ?');
    params.push(opts.status);
  }
  if (opts.packId) {
    where.push('s.origin_pack_id = ?');
    params.push(opts.packId);
  }
  const sql =
    `SELECT s.*, t.name AS template_name, t.name_ja AS template_name_ja
     FROM styles s
     LEFT JOIN product_templates t ON t.id = s.template_id` +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY s.template_id, s.style_code, s.name COLLATE NOCASE ASC';
  return db.prepare(sql).all(...params).map(toStyle);
}

function getStyle(id) {
  const row = db
    .prepare(
      `SELECT s.*, t.name AS template_name, t.name_ja AS template_name_ja
       FROM styles s
       LEFT JOIN product_templates t ON t.id = s.template_id
       WHERE s.id = ?`
    )
    .get(String(id || ''));
  return row ? toStyle(row) : null;
}

function styleCodeFromIndex(index) {
  let value = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (value % 26)) + out;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return out;
}

function nextStyleCode(templateId) {
  const used = {};
  db.prepare('SELECT style_code FROM styles WHERE template_id = ?').all(templateId).forEach(function (row) {
    if (row.style_code) used[row.style_code] = true;
  });
  for (let i = 0; i < 702; i += 1) {
    const code = styleCodeFromIndex(i);
    if (!used[code]) return code;
  }
  return '';
}

function saveStyle(input) {
  const data = input || {};
  const id = String(data.id || newId('style'));
  const existing = getStyle(id);
  const templateId = text(pick(data, existing, 'templateId', ''));
  const template = getTemplate(templateId);
  if (!template) {
    const err = new Error('模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  let styleCode = text(pick(data, existing, 'styleCode', '')).toUpperCase();
  if (!styleCode) styleCode = nextStyleCode(templateId);
  const duplicate = db
    .prepare('SELECT id FROM styles WHERE template_id = ? AND style_code = ? AND id <> ?')
    .get(templateId, styleCode, id);
  if (duplicate) {
    const err = new Error('同模板下款式代码 ' + styleCode + ' 已存在');
    err.code = 'DUPLICATE_STYLE_CODE';
    throw err;
  }
  const priceOverride =
    data.priceJpyOverride !== undefined
      ? nullableNumber(data.priceJpyOverride)
      : existing
        ? existing.priceJpyOverride
        : null;
  const stamp = now();
  db.prepare(
    `INSERT INTO styles (
       id, template_id, name, name_ja, name_gloss, name_confidence, name_reason,
       pattern_name, pattern_name_ja, style_code, item_no, image, image_asset_id,
       region_id, owned_status, price_jpy_override, specs_override, size_override,
       material_override, overrides_json, note, status, confidence,
       legacy_item_id, origin_pack_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       template_id = excluded.template_id,
       name = excluded.name,
       name_ja = excluded.name_ja,
       name_gloss = excluded.name_gloss,
       name_confidence = excluded.name_confidence,
       name_reason = excluded.name_reason,
       pattern_name = excluded.pattern_name,
       pattern_name_ja = excluded.pattern_name_ja,
       style_code = excluded.style_code,
       item_no = excluded.item_no,
       image = excluded.image,
       image_asset_id = excluded.image_asset_id,
       region_id = excluded.region_id,
       owned_status = excluded.owned_status,
       price_jpy_override = excluded.price_jpy_override,
       specs_override = excluded.specs_override,
       size_override = excluded.size_override,
       material_override = excluded.material_override,
       overrides_json = excluded.overrides_json,
       note = excluded.note,
       status = excluded.status,
       confidence = excluded.confidence,
       legacy_item_id = excluded.legacy_item_id,
       origin_pack_id = excluded.origin_pack_id,
       updated_at = excluded.updated_at`
  ).run(
    id,
    templateId,
    text(pick(data, existing, 'name', '')),
    text(pick(data, existing, 'nameJa', '')),
    text(pick(data, existing, 'nameGloss', '')),
    bounded(pick(data, existing, 'nameConfidence', 0), 0),
    text(pick(data, existing, 'nameReason', '')),
    text(pick(data, existing, 'patternName', '')),
    text(pick(data, existing, 'patternNameJa', '')),
    styleCode,
    text(pick(data, existing, 'itemNo', '')),
    text(pick(data, existing, 'image', '')),
    text(pick(data, existing, 'imageAssetId', '')),
    text(pick(data, existing, 'regionId', '')),
    oneOf(pick(data, existing, 'ownedStatus', 'unknown'), ['unknown', 'owned', 'not_owned'], 'unknown'),
    priceOverride,
    text(pick(data, existing, 'specsOverride', '')),
    text(pick(data, existing, 'sizeOverride', '')),
    text(pick(data, existing, 'materialOverride', '')),
    jsonText(pick(data, existing, 'overridesJson', '')),
    text(pick(data, existing, 'note', '')),
    oneOf(pick(data, existing, 'status', 'draft'), STYLE_STATUS, 'draft'),
    bounded(pick(data, existing, 'confidence', 0), 0),
    text(pick(data, existing, 'legacyItemId', '')),
    text(pick(data, existing, 'originPackId', '')),
    stamp,
    stamp
  );
  return getStyle(id);
}

function deleteStyle(id) {
  db.prepare('DELETE FROM styles WHERE id = ?').run(String(id || ''));
  return { ok: true };
}

function createStyleFromTemplate(templateId, input) {
  const template = getTemplate(templateId);
  if (!template) {
    const err = new Error('模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  const data = Object.assign({}, input || {});
  data.templateId = template.id;
  data.name = data.name !== undefined ? data.name : template.name;
  data.nameJa = data.nameJa !== undefined ? data.nameJa : template.nameJa;
  data.styleCode = data.styleCode || nextStyleCode(template.id);
  data.status = 'draft';
  return saveStyle(data);
}

function createStylesFromTemplateBatch(templateId, inputs) {
  const list = Array.isArray(inputs) ? inputs : [];
  return list.map(function (input) {
    return createStyleFromTemplate(templateId, input);
  });
}

function resolveStyleFields(id) {
  const style = getStyle(id);
  if (!style) return null;
  const resolved = resolveTemplateFields(style.templateId);
  const fields = Object.assign({}, resolved ? resolved.fields : {});
  const overrides = parseJson(style.overridesJson, {});
  if (overrides && typeof overrides === 'object') {
    Object.keys(overrides).forEach(function (key) {
      if (['name', 'nameJa', 'nameGloss', 'nameConfidence', 'nameReason', 'patternName',
        'patternNameJa', 'styleCode', 'itemNo', 'image', 'imageAssetId', 'regionId',
        'ownedStatus'].indexOf(key) < 0) {
        fields[key] = overrides[key];
      }
    });
  }
  if (style.priceJpyOverride !== null) fields.priceJpy = style.priceJpyOverride;
  if (style.specsOverride) fields.specs = style.specsOverride;
  if (style.sizeOverride) fields.size = style.sizeOverride;
  if (style.materialOverride) fields.material = style.materialOverride;
  fields.name = style.name || fields.name || '';
  fields.nameJa = style.nameJa || fields.nameJa || '';
  fields.nameGloss = style.nameGloss || fields.nameGloss || '';
  fields.nameConfidence = style.nameConfidence;
  fields.nameReason = style.nameReason;
  fields.patternName = style.patternName;
  fields.patternNameJa = style.patternNameJa;
  fields.styleCode = style.styleCode;
  fields.itemNo = style.itemNo;
  fields.image = style.image;
  fields.imageAssetId = style.imageAssetId;
  fields.regionId = style.regionId;
  fields.ownedStatus = style.ownedStatus;
  fields.note = style.note || fields.note || '';
  return {
    style: style,
    template: resolved ? resolved.template : null,
    templateLineage: resolved ? resolved.lineage : [],
    fields: fields
  };
}

const PUBLIC_FIELDS = [
  'subline',
  'category',
  'character',
  'characters',
  'year',
  'releaseMonth',
  'releaseDay',
  'priceJpy',
  'specs',
  'size',
  'material',
  'sourceUrl',
  'note'
];

function cleanPublicFields(input) {
  const data = input || {};
  const fields = {};
  PUBLIC_FIELDS.forEach(function (key) {
    if (data[key] !== undefined) fields[key] = data[key];
  });
  return fields;
}

function applyTemplateFields(templateId, input, scope, styleId) {
  const template = getTemplate(templateId);
  if (!template) {
    const err = new Error('模板不存在');
    err.code = 'TEMPLATE_NOT_FOUND';
    throw err;
  }
  const fields = cleanPublicFields(input);
  if (scope === 'all') {
    const updated = saveTemplate(Object.assign({}, template, fields, { id: template.id, status: template.status }));
    const count = db.prepare('SELECT COUNT(*) AS c FROM styles WHERE template_id = ?').get(template.id).c;
    return { scope: 'all', affected: Number(count) || 0, template: updated };
  }
  if (scope !== 'current' || !styleId) {
    const err = new Error('请选择只改当前款式或同步全部款式');
    err.code = 'SCOPE_REQUIRED';
    throw err;
  }
  const style = getStyle(styleId);
  if (!style || style.templateId !== template.id) {
    const err = new Error('款式不属于该模板');
    err.code = 'STYLE_NOT_FOUND';
    throw err;
  }
  const patch = { id: style.id, templateId: template.id };
  const overrides = parseJson(style.overridesJson, {});
  Object.keys(fields).forEach(function (key) {
    if (key === 'priceJpy') patch.priceJpyOverride = fields[key];
    else if (key === 'specs') patch.specsOverride = fields[key];
    else if (key === 'size') patch.sizeOverride = fields[key];
    else if (key === 'material') patch.materialOverride = fields[key];
    else overrides[key] = fields[key];
  });
  patch.overridesJson = overrides;
  const updated = saveStyle(patch);
  return { scope: 'current', affected: 1, style: updated };
}

function duplicateStyle(id, input) {
  const source = getStyle(id);
  if (!source) {
    const err = new Error('款式不存在');
    err.code = 'STYLE_NOT_FOUND';
    throw err;
  }
  const data = Object.assign({}, source, input || {});
  data.id = '';
  data.name = text(data.name || source.name) + ' 副本';
  data.styleCode = '';
  data.status = 'draft';
  data.legacyItemId = '';
  return saveStyle(data);
}

function similarStyles(templateId, input) {
  const data = input || {};
  const excludeId = String(data.excludeId || '');
  const name = String(data.name || '')
    .normalize('NFKC')
    .toLowerCase()
    .trim();
  const itemNo = String(data.itemNo || '').trim();
  const image = String(data.image || '');
  return listStyles({ templateId: templateId })
    .filter(function (item) {
      return item.id !== excludeId;
    })
    .map(function (item) {
      let score = 0;
      const reason = [];
      if (name && item.name && item.name.normalize('NFKC').toLowerCase().trim() === name) {
        score += 50;
        reason.push('同款式名');
      }
      if (itemNo && item.itemNo === itemNo) {
        score += 30;
        reason.push('同型番');
      }
      if (image && item.image === image) {
        score += 30;
        reason.push('同图片');
      }
      return {
        style: item,
        similarity: Math.min(100, score),
        reason: reason.join(' / '),
        suggestion: score >= 80 ? 'duplicate' : score >= 40 ? 'new_style' : 'independent'
      };
    })
    .filter(function (item) {
      return item.similarity > 0;
    })
    .sort(function (a, b) {
      return b.similarity - a.similarity;
    })
    .slice(0, 5);
}

/* ---------------- 图片资产与矩形 ---------------- */

function listAssets(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.subjectType) {
    where.push('subject_type = ?');
    params.push(opts.subjectType);
  }
  if (opts.subjectId) {
    where.push('subject_id = ?');
    params.push(opts.subjectId);
  }
  if (opts.kind) {
    where.push('kind = ?');
    params.push(opts.kind);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (opts.difficulty) {
    where.push('difficulty = ?');
    params.push(opts.difficulty);
  }
  const sql =
    'SELECT * FROM image_assets' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY created_at DESC';
  return db.prepare(sql).all(...params).map(toAsset);
}

function getAsset(id) {
  const row = db.prepare('SELECT * FROM image_assets WHERE id = ?').get(String(id || ''));
  return row ? toAsset(row) : null;
}

function saveAsset(input) {
  const data = input || {};
  const id = String(data.id || newId('asset'));
  const existing = getAsset(id);
  const kind = oneOf(pick(data, existing, 'kind', 'evidence_full'), ASSET_KINDS, 'evidence_full');
  const exportableValue =
    data.isExportable !== undefined
      ? data.isExportable === true || data.isExportable === 1
      : existing
        ? existing.isExportable
        : false;
  const isExportable = kind === 'product_image' && exportableValue;
  const stamp = now();
  db.prepare(
    `INSERT INTO image_assets (
       id, subject_type, subject_id, kind, difficulty, cutout_engine,
       path_local, url, source_url, sha1, width, height, region_json,
       status, is_exportable, note, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       subject_type = excluded.subject_type,
       subject_id = excluded.subject_id,
       kind = excluded.kind,
       difficulty = excluded.difficulty,
       cutout_engine = excluded.cutout_engine,
       path_local = excluded.path_local,
       url = excluded.url,
       source_url = excluded.source_url,
       sha1 = excluded.sha1,
       width = excluded.width,
       height = excluded.height,
       region_json = excluded.region_json,
       status = excluded.status,
       is_exportable = excluded.is_exportable,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).run(
    id,
    text(pick(data, existing, 'subjectType', '')),
    text(pick(data, existing, 'subjectId', '')),
    kind,
    oneOf(pick(data, existing, 'difficulty', 'unknown'), DIFFICULTIES, 'unknown'),
    text(pick(data, existing, 'cutoutEngine', 'flood_fill')) || 'flood_fill',
    text(pick(data, existing, 'pathLocal', '')),
    text(pick(data, existing, 'url', '')),
    text(pick(data, existing, 'sourceUrl', '')),
    text(pick(data, existing, 'sha1', '')),
    nullableNumber(pick(data, existing, 'width', null)),
    nullableNumber(pick(data, existing, 'height', null)),
    text(pick(data, existing, 'regionJson', '')),
    text(pick(data, existing, 'status', 'draft')),
    isExportable ? 1 : 0,
    text(pick(data, existing, 'note', '')),
    stamp,
    stamp
  );
  return getAsset(id);
}

function deleteAsset(id) {
  db.prepare('DELETE FROM image_assets WHERE id = ?').run(String(id || ''));
  return { ok: true };
}

function listRegions(assetId) {
  return db
    .prepare('SELECT * FROM image_regions WHERE image_asset_id = ? ORDER BY order_index ASC, id ASC')
    .all(String(assetId || ''))
    .map(toRegion);
}

function getRegion(id) {
  const row = db.prepare('SELECT * FROM image_regions WHERE id = ?').get(String(id || ''));
  return row ? toRegion(row) : null;
}

function saveRegion(input) {
  const data = input || {};
  const id = String(data.id || newId('region'));
  const existing = getRegion(id);
  const imageAssetId = text(pick(data, existing, 'imageAssetId', ''));
  if (!getAsset(imageAssetId)) {
    const err = new Error('证据图不存在');
    err.code = 'ASSET_MISSING';
    throw err;
  }
  const x = Math.max(0, Math.round(Number(pick(data, existing, 'x', 0)) || 0));
  const y = Math.max(0, Math.round(Number(pick(data, existing, 'y', 0)) || 0));
  const w = Math.max(1, Math.round(Number(pick(data, existing, 'w', 1)) || 1));
  const h = Math.max(1, Math.round(Number(pick(data, existing, 'h', 1)) || 1));
  const stamp = now();
  db.prepare(
    `INSERT INTO image_regions (
       id, image_asset_id, x, y, w, h, area_ratio, order_index, detected_by,
       detection_confidence, detection_stats, status, crop_asset_id, note,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       image_asset_id = excluded.image_asset_id,
       x = excluded.x,
       y = excluded.y,
       w = excluded.w,
       h = excluded.h,
       area_ratio = excluded.area_ratio,
       order_index = excluded.order_index,
       detected_by = excluded.detected_by,
       detection_confidence = excluded.detection_confidence,
       detection_stats = excluded.detection_stats,
       status = excluded.status,
       crop_asset_id = excluded.crop_asset_id,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).run(
    id,
    imageAssetId,
    x,
    y,
    w,
    h,
    Number(pick(data, existing, 'areaRatio', 0)) || 0,
    Number(pick(data, existing, 'orderIndex', 0)) || 0,
    text(pick(data, existing, 'detectedBy', 'sharp_cc')) || 'sharp_cc',
    bounded(pick(data, existing, 'detectionConfidence', 0), 0),
    text(pick(data, existing, 'detectionStats', '')),
    oneOf(pick(data, existing, 'status', 'detected'), REGION_STATUS, 'detected'),
    text(pick(data, existing, 'cropAssetId', '')),
    text(pick(data, existing, 'note', '')),
    stamp,
    stamp
  );
  return getRegion(id);
}

function deleteRegion(id) {
  db.prepare('DELETE FROM image_regions WHERE id = ?').run(String(id || ''));
  return { ok: true };
}

/* ---------------- 候选绑定 ---------------- */

function listBindings(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.subjectType) {
    where.push('subject_type = ?');
    params.push(opts.subjectType);
  }
  if (opts.subjectId) {
    where.push('subject_id = ?');
    params.push(opts.subjectId);
  }
  if (opts.templateId) {
    where.push('template_id = ?');
    params.push(opts.templateId);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  const sql =
    'SELECT * FROM candidate_bindings' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY confidence ASC, created_at DESC';
  return db.prepare(sql).all(...params).map(toBinding);
}

function getBinding(id) {
  const row = db.prepare('SELECT * FROM candidate_bindings WHERE id = ?').get(String(id || ''));
  return row ? toBinding(row) : null;
}

function saveBinding(input) {
  const data = input || {};
  const id = String(data.id || newId('binding'));
  const existing = getBinding(id);
  const stamp = now();
  db.prepare(
    `INSERT INTO candidate_bindings (
       id, subject_type, subject_id, evidence_asset_id, template_id, style_id,
       confidence, evidence, alternatives, source_url, coordinates, status,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       subject_type = excluded.subject_type,
       subject_id = excluded.subject_id,
       evidence_asset_id = excluded.evidence_asset_id,
       template_id = excluded.template_id,
       style_id = excluded.style_id,
       confidence = excluded.confidence,
       evidence = excluded.evidence,
       alternatives = excluded.alternatives,
       source_url = excluded.source_url,
       coordinates = excluded.coordinates,
       status = excluded.status,
       updated_at = excluded.updated_at`
  ).run(
    id,
    text(pick(data, existing, 'subjectType', 'region')),
    text(pick(data, existing, 'subjectId', '')),
    text(pick(data, existing, 'evidenceAssetId', '')),
    text(pick(data, existing, 'templateId', '')),
    text(pick(data, existing, 'styleId', '')),
    bounded(pick(data, existing, 'confidence', 0), 0),
    text(pick(data, existing, 'evidence', '')),
    jsonText(pick(data, existing, 'alternatives', [])),
    text(pick(data, existing, 'sourceUrl', '')),
    jsonText(pick(data, existing, 'coordinates', '')),
    oneOf(pick(data, existing, 'status', 'suggested'), BINDING_STATUS, 'suggested'),
    stamp,
    stamp
  );
  return getBinding(id);
}

function setBindingStatus(id, status, extra) {
  const binding = getBinding(id);
  if (!binding) {
    const err = new Error('候选绑定不存在');
    err.code = 'BINDING_NOT_FOUND';
    throw err;
  }
  const saved = saveBinding(Object.assign({}, binding, extra || {}, { id: binding.id, status: status }));
  if (saved.subjectType === 'region') {
    const region = getRegion(saved.subjectId);
    const asset = region ? getAsset(region.imageAssetId) : null;
    if (asset && asset.subjectType === 'pack') recountPack(asset.subjectId);
  }
  return saved;
}

/* ---------------- 专题包与问题 ---------------- */

function listPacks(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (Array.isArray(opts.statuses) && opts.statuses.length) {
    where.push('status IN (' + opts.statuses.map(function () { return '?'; }).join(',') + ')');
    opts.statuses.forEach(function (status) {
      params.push(status);
    });
  }
  const sql =
    'SELECT * FROM topic_packs' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY created_at DESC';
  return db.prepare(sql).all(...params).map(toPack);
}

function getPack(id) {
  const row = db.prepare('SELECT * FROM topic_packs WHERE id = ?').get(String(id || ''));
  return row ? toPack(row) : null;
}

function getPackBySlug(slug) {
  const row = db.prepare('SELECT * FROM topic_packs WHERE queue_slug = ?').get(String(slug || ''));
  return row ? toPack(row) : null;
}

function savePack(input) {
  const data = input || {};
  const id = String(data.id || newId('pack'));
  const existing = getPack(id);
  const stamp = now();
  db.prepare(
    `INSERT INTO topic_packs (
       id, queue_slug, plan_id, title, title_ja, official_no, source_url,
       published_at, category, status, release_mode, candidate_count,
       evidence_count, region_count, template_count, style_count,
       confirmed_count, check_count, unlocated_count, issue_count,
       open_issue_count, released_at, cleared_at, note, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       queue_slug = excluded.queue_slug,
       plan_id = excluded.plan_id,
       title = excluded.title,
       title_ja = excluded.title_ja,
       official_no = excluded.official_no,
       source_url = excluded.source_url,
       published_at = excluded.published_at,
       category = excluded.category,
       status = excluded.status,
       release_mode = excluded.release_mode,
       candidate_count = excluded.candidate_count,
       evidence_count = excluded.evidence_count,
       region_count = excluded.region_count,
       template_count = excluded.template_count,
       style_count = excluded.style_count,
       confirmed_count = excluded.confirmed_count,
       check_count = excluded.check_count,
       unlocated_count = excluded.unlocated_count,
       issue_count = excluded.issue_count,
       open_issue_count = excluded.open_issue_count,
       released_at = excluded.released_at,
       cleared_at = excluded.cleared_at,
       note = excluded.note,
       updated_at = excluded.updated_at`
  ).run(
    id,
    text(pick(data, existing, 'queueSlug', '')),
    text(pick(data, existing, 'planId', '')),
    text(pick(data, existing, 'title', '')),
    text(pick(data, existing, 'titleJa', '')),
    text(pick(data, existing, 'officialNo', '')),
    text(pick(data, existing, 'sourceUrl', '')),
    nullableNumber(pick(data, existing, 'publishedAt', null)),
    text(pick(data, existing, 'category', '')),
    text(pick(data, existing, 'status', 'draft')),
    text(pick(data, existing, 'releaseMode', 'pack')),
    Number(pick(data, existing, 'candidateCount', 0)) || 0,
    Number(pick(data, existing, 'evidenceCount', 0)) || 0,
    Number(pick(data, existing, 'regionCount', 0)) || 0,
    Number(pick(data, existing, 'templateCount', 0)) || 0,
    Number(pick(data, existing, 'styleCount', 0)) || 0,
    Number(pick(data, existing, 'confirmedCount', 0)) || 0,
    Number(pick(data, existing, 'checkCount', 0)) || 0,
    Number(pick(data, existing, 'unlocatedCount', 0)) || 0,
    Number(pick(data, existing, 'issueCount', 0)) || 0,
    Number(pick(data, existing, 'openIssueCount', 0)) || 0,
    text(pick(data, existing, 'releasedAt', '')),
    text(pick(data, existing, 'clearedAt', '')),
    text(pick(data, existing, 'note', '')),
    stamp,
    stamp
  );
  return getPack(id);
}

function saveIssue(input) {
  const data = input || {};
  const id = String(data.id || newId('issue'));
  const existing = db.prepare('SELECT * FROM topic_pack_issues WHERE id = ?').get(id);
  const stamp = now();
  db.prepare(
    `INSERT INTO topic_pack_issues (
       id, pack_id, image_asset_id, region_id, binding_id, type, severity,
       message, status, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       pack_id = excluded.pack_id,
       image_asset_id = excluded.image_asset_id,
       region_id = excluded.region_id,
       binding_id = excluded.binding_id,
       type = excluded.type,
       severity = excluded.severity,
       message = excluded.message,
       status = excluded.status,
       updated_at = excluded.updated_at`
  ).run(
    id,
    text(data.packId !== undefined ? data.packId : existing && existing.pack_id),
    text(data.imageAssetId !== undefined ? data.imageAssetId : existing && existing.image_asset_id),
    text(data.regionId !== undefined ? data.regionId : existing && existing.region_id),
    text(data.bindingId !== undefined ? data.bindingId : existing && existing.binding_id),
    text(data.type || (existing && existing.type) || 'unknown'),
    oneOf(data.severity || (existing && existing.severity) || 'warn', ['info', 'warn', 'block'], 'warn'),
    text(data.message !== undefined ? data.message : existing && existing.message),
    oneOf(data.status || (existing && existing.status) || 'open', ['open', 'resolved', 'ignored'], 'open'),
    existing ? existing.created_at : stamp,
    stamp
  );
  return toIssue(db.prepare('SELECT * FROM topic_pack_issues WHERE id = ?').get(id));
}

function listIssues(filters) {
  const opts = filters || {};
  const where = [];
  const params = [];
  if (opts.packId) {
    where.push('pack_id = ?');
    params.push(opts.packId);
  }
  if (opts.status) {
    where.push('status = ?');
    params.push(opts.status);
  }
  if (opts.severity) {
    where.push('severity = ?');
    params.push(opts.severity);
  }
  const sql =
    'SELECT * FROM topic_pack_issues' +
    (where.length ? ' WHERE ' + where.join(' AND ') : '') +
    ' ORDER BY severity DESC, created_at DESC';
  return db.prepare(sql).all(...params).map(toIssue);
}

function resolveIssue(id, status) {
  const next = oneOf(status || 'resolved', ['resolved', 'ignored', 'open'], 'resolved');
  db.prepare('UPDATE topic_pack_issues SET status = ?, updated_at = ? WHERE id = ?').run(
    next,
    now(),
    String(id || '')
  );
  const row = db.prepare('SELECT * FROM topic_pack_issues WHERE id = ?').get(String(id || ''));
  return row ? toIssue(row) : null;
}

function recountPack(packId) {
  const pack = getPack(packId);
  if (!pack) return null;
  if (pack.releaseMode === 'legacy') return pack;
  const counts = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM image_assets WHERE subject_type = 'pack' AND subject_id = ?) AS evidence_count,
         (SELECT COUNT(*) FROM image_regions r
            JOIN image_assets a ON a.id = r.image_asset_id
            WHERE a.subject_type = 'pack' AND a.subject_id = ?) AS region_count,
         (SELECT COUNT(*) FROM product_templates WHERE origin_pack_id = ?) AS template_count,
         (SELECT COUNT(*) FROM styles WHERE origin_pack_id = ?) AS style_count,
         (SELECT COUNT(*) FROM styles WHERE origin_pack_id = ? AND status = 'confirmed') AS confirmed_count,
         (SELECT COUNT(*) FROM product_templates WHERE origin_pack_id = ? AND status = 'draft') AS draft_templates,
         (SELECT COUNT(*) FROM styles WHERE origin_pack_id = ? AND status = 'draft') AS draft_styles,
         (SELECT COUNT(*) FROM candidate_bindings WHERE subject_type = 'region'
            AND subject_id IN (SELECT r.id FROM image_regions r JOIN image_assets a ON a.id = r.image_asset_id
                               WHERE a.subject_type = 'pack' AND a.subject_id = ?)
            AND template_id = '' AND status IN ('suggested', 'unlocated')) AS unlocated_bindings,
         (SELECT COUNT(*) FROM topic_pack_issues WHERE pack_id = ?) AS issue_count,
         (SELECT COUNT(*) FROM topic_pack_issues WHERE pack_id = ? AND status = 'open') AS open_issue_count`
    )
    .get(
      packId,
      packId,
      packId,
      packId,
      packId,
      packId,
      packId,
      packId,
      packId,
      packId
    );
  const candidateCount = Number(counts.style_count) + Number(counts.unlocated_bindings);
  return savePack(
    Object.assign({}, pack, {
      evidenceCount: counts.evidence_count,
      regionCount: counts.region_count,
      templateCount: counts.template_count,
      styleCount: counts.style_count,
      confirmedCount: counts.confirmed_count,
      checkCount: Number(counts.draft_templates) + Number(counts.draft_styles),
      unlocatedCount: counts.unlocated_bindings,
      issueCount: counts.issue_count,
      openIssueCount: counts.open_issue_count,
      candidateCount: candidateCount
    })
  );
}

function packOpenWork(packId) {
  const pack = getPack(packId);
  if (!pack) return { total: 0, legacyPending: 0, draftTemplates: 0, draftStyles: 0, suggestedUnlocated: 0, blockIssues: 0 };
  const legacyPending =
    pack.releaseMode === 'legacy' && pack.queueSlug
      ? db
          .prepare('SELECT COUNT(*) AS c FROM pending_candidates WHERE series_slug = ?')
          .get('topic-' + pack.queueSlug).c
      : 0;
  const draftTemplates = db
    .prepare("SELECT COUNT(*) AS c FROM product_templates WHERE origin_pack_id = ? AND status = 'draft'")
    .get(pack.id).c;
  const draftStyles = db
    .prepare("SELECT COUNT(*) AS c FROM styles WHERE origin_pack_id = ? AND status = 'draft'")
    .get(pack.id).c;
  const suggestedUnlocated = db
    .prepare(
      `SELECT COUNT(*) AS c FROM candidate_bindings
       WHERE status = 'suggested' AND template_id = ''
         AND subject_id IN (
           SELECT r.id FROM image_regions r
           JOIN image_assets a ON a.id = r.image_asset_id
           WHERE a.subject_type = 'pack' AND a.subject_id = ?
         )`
    )
    .get(pack.id).c;
  const blockIssues = db
    .prepare(
      "SELECT COUNT(*) AS c FROM topic_pack_issues WHERE pack_id = ? AND status = 'open' AND severity = 'block'"
    )
    .get(pack.id).c;
  return {
    legacyPending: Number(legacyPending) || 0,
    draftTemplates: Number(draftTemplates) || 0,
    draftStyles: Number(draftStyles) || 0,
    suggestedUnlocated: Number(suggestedUnlocated) || 0,
    blockIssues: Number(blockIssues) || 0,
    total:
      Number(legacyPending) +
      Number(draftTemplates) +
      Number(draftStyles) +
      Number(suggestedUnlocated) +
      Number(blockIssues)
  };
}

function assetView(asset) {
  return Object.assign({}, asset, {
    previewUrl: asset.id ? '/api/workbench/asset?id=' + encodeURIComponent(asset.id) : ''
  });
}

function getPackDetail(id) {
  const pack = getPack(id);
  if (!pack) return null;
  const plan = pack.planId ? getPlan(pack.planId) : null;
  const assets = listAssets({ subjectType: 'pack', subjectId: pack.id }).map(assetView);
  const assetById = {};
  assets.forEach(function (asset) {
    assetById[asset.id] = asset;
  });
  const regions = [];
  db.prepare(
    `SELECT r.* FROM image_regions r
     JOIN image_assets a ON a.id = r.image_asset_id
     WHERE a.subject_type = 'pack' AND a.subject_id = ?
     ORDER BY r.image_asset_id, r.order_index`
  )
    .all(pack.id)
    .forEach(function (row) {
      const region = toRegion(row);
      const crop = region.cropAssetId ? getAsset(region.cropAssetId) : null;
      const cutoutRow = db
        .prepare(
          "SELECT * FROM image_assets WHERE subject_type = 'region' AND subject_id = ? AND kind = 'cutout_draft' ORDER BY created_at DESC LIMIT 1"
        )
        .get(region.id);
      const cutout = cutoutRow ? toAsset(cutoutRow) : null;
      regions.push(
        Object.assign({}, region, {
          imageAsset: assetById[region.imageAssetId] || null,
          cropAsset: crop ? assetView(crop) : null,
          cropUrl: crop ? '/api/workbench/asset?id=' + encodeURIComponent(crop.id) : '',
          cutoutAsset: cutout ? assetView(cutout) : null,
          cutoutUrl: cutout ? '/api/workbench/asset?id=' + encodeURIComponent(cutout.id) : ''
        })
      );
    });
  const templates = listTemplates({ packId: pack.id });
  const styles = listStyles({ packId: pack.id });
  const bindings = listBindings({}).filter(function (binding) {
    if (binding.templateId && templates.some(function (t) { return t.id === binding.templateId; })) return true;
    if (binding.subjectType === 'region') {
      return regions.some(function (r) { return r.id === binding.subjectId; });
    }
    return false;
  });
  const issues = listIssues({ packId: pack.id });
  return {
    pack: pack,
    plan: plan,
    progress: {
      candidateCount: pack.candidateCount,
      confirmedCount: pack.confirmedCount,
      checkCount: pack.checkCount,
      unlocatedCount: pack.unlocatedCount,
      issueCount: pack.issueCount,
      openIssueCount: pack.openIssueCount
    },
    openWork: packOpenWork(pack.id),
    assets: assets,
    regions: regions,
    templates: templates,
    styles: styles,
    bindings: bindings,
    issues: issues
  };
}

/* ---------------- 首页统计与分组 ---------------- */

function classifyLegacyPending(item) {
  const confidence = Number(item.confidence) || 0;
  if (item.originalKind === 'group_poster' || confidence < 60) return 'difficult';
  if (!item.name && !item.character && !item.category && !item.seriesId) return 'undecided';
  const complete = !!(item.name && item.character && item.category && item.seriesId);
  if (complete && confidence >= 80) return 'high';
  return 'check';
}

function pendingGroups() {
  const legacy = dbApi.listPendingCandidates();
  const groups = { high: [], check: [], difficult: [], undecided: [] };
  legacy.forEach(function (item) {
    const bucket = classifyLegacyPending(item);
    groups[bucket].push({
      id: item.id,
      name: item.name,
      nameJa: item.nameJa,
      confidence: item.confidence,
      sourceType: item.sourceType,
      topicSlug: item.topicSlug,
      originalKind: item.originalKind,
      reason:
        bucket === 'difficult'
          ? '低置信度 / 合集图 / 抠图提示，需人工处理'
          : bucket === 'undecided'
            ? '名称、角色、类型、系列都缺失'
            : bucket === 'high'
              ? '关键字段齐全'
              : '仍有字段需核对'
    });
  });
  const draftTemplates = db
    .prepare("SELECT id, name, name_ja, confidence, origin_pack_id FROM product_templates WHERE status = 'draft' ORDER BY confidence ASC")
    .all();
  const draftStyles = db
    .prepare("SELECT id, name, name_ja, confidence, origin_pack_id FROM styles WHERE status = 'draft' ORDER BY confidence ASC")
    .all();
  const suggestedBindings = db
    .prepare("SELECT id, evidence, confidence FROM candidate_bindings WHERE status = 'suggested' AND template_id = '' ORDER BY confidence ASC")
    .all();
  const difficultAssets = db
    .prepare("SELECT id, note, difficulty, status FROM image_assets WHERE difficulty = 'C' OR status = 'hung' ORDER BY created_at DESC")
    .all();
  const undecidedPlans = db
    .prepare("SELECT id, name, name_ja, classification_reason FROM plans WHERE kind = 'undecided' ORDER BY updated_at DESC")
    .all();
  return {
    legacy: groups,
    templates: draftTemplates,
    styles: draftStyles,
    bindings: suggestedBindings,
    difficultAssets: difficultAssets,
    undecidedPlans: undecidedPlans,
    counts: {
      legacyHigh: groups.high.length,
      legacyCheck: groups.check.length,
      legacyDifficult: groups.difficult.length,
      legacyUndecided: groups.undecided.length,
      draftTemplates: draftTemplates.length,
      draftStyles: draftStyles.length,
      suggestedBindings: suggestedBindings.length,
      difficultAssets: difficultAssets.length,
      undecidedPlans: undecidedPlans.length
    }
  };
}

function currentPack() {
  return (
    listPacks({}).find(function (pack) {
      return ['draft', 'processing', 'in_review', 'legacy_active'].indexOf(pack.status) >= 0;
    }) || null
  );
}

function workbenchSummary() {
  const groups = pendingGroups();
  const pack = currentPack();
  const openWork = pack ? packOpenWork(pack.id) : null;
  const legacyPending = dbApi.pendingCount();
  const activeTopic = dbApi.getActiveTopic();
  const legacyTopicPending = activeTopic ? dbApi.countPendingBySlug('topic-' + activeTopic.slug) : 0;
  const templateCount = db.prepare('SELECT COUNT(*) AS c FROM product_templates').get().c;
  const styleCount = db.prepare('SELECT COUNT(*) AS c FROM styles').get().c;
  const planCount = db.prepare('SELECT COUNT(*) AS c FROM plans').get().c;
  return {
    pendingCount: legacyPending,
    highConfidence: groups.counts.legacyHigh,
    needsCheck: groups.counts.legacyCheck + groups.counts.draftTemplates + groups.counts.draftStyles,
    difficultImages: groups.counts.legacyDifficult + groups.counts.difficultAssets,
    undecidedPlans: groups.counts.undecidedPlans,
    templateCount: templateCount,
    styleCount: styleCount,
    planCount: planCount,
    pack: pack,
    packOpenWork: openWork,
    legacyTopicPending: legacyTopicPending,
    canReleaseNext: legacyTopicPending === 0 && (!openWork || openWork.total === 0)
  };
}

module.exports = {
  PLAN_KINDS,
  PLAN_STATUS,
  ASSET_KINDS,
  DIFFICULTIES,
  RELATIONS,
  COLLAB_TAGS,
  listPlans,
  getPlan,
  getPlanDetail,
  savePlan,
  deletePlan,
  confirmPlan,
  listPlanRelations,
  savePlanRelation,
  deletePlanRelation,
  listTemplates,
  getTemplate,
  saveTemplate,
  deleteTemplate,
  duplicateTemplate,
  resolveTemplateFields,
  similarTemplates,
  listStyles,
  getStyle,
  saveStyle,
  deleteStyle,
  nextStyleCode,
  createStyleFromTemplate,
  createStylesFromTemplateBatch,
  resolveStyleFields,
  applyTemplateFields,
  duplicateStyle,
  similarStyles,
  listAssets,
  getAsset,
  saveAsset,
  deleteAsset,
  listRegions,
  getRegion,
  saveRegion,
  deleteRegion,
  listBindings,
  getBinding,
  saveBinding,
  setBindingStatus,
  listPacks,
  getPack,
  getPackBySlug,
  savePack,
  saveIssue,
  listIssues,
  resolveIssue,
  recountPack,
  packOpenWork,
  getPackDetail,
  pendingGroups,
  currentPack,
  workbenchSummary,
  classifyLegacyPending
};
