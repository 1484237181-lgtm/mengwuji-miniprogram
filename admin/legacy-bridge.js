// 唯一的人工确认入口：把工作台款式写入旧 items，保证现有导出继续可用。
// 这里不做任何自动调用；只有 API 明确收到 confirm:true 才会执行。
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const db = require('./db');
const workbench = require('./workbench-db');

const ADMIN_DIR = __dirname;
const PACKS_ROOT = path.resolve(path.join(ADMIN_DIR, 'packs'));
const UPLOADS_ROOT = path.resolve(path.join(ADMIN_DIR, 'uploads'));
const PUBLISHED_DIR = path.join(UPLOADS_ROOT, 'cutout');

function fail(message, code) {
  const err = new Error(message);
  err.code = code || 'VALIDATION';
  return err;
}

function inside(root, full) {
  return full === root || full.indexOf(root + path.sep) === 0;
}

function resolvePrivateAsset(asset) {
  const full = path.resolve(ADMIN_DIR, asset.pathLocal || '');
  if (!inside(PACKS_ROOT, full) && !inside(UPLOADS_ROOT, full)) {
    throw fail('资产路径不在允许的私有目录内', 'ASSET_FORBIDDEN');
  }
  return full;
}

function ensureSeriesForPlan(planId) {
  const plan = workbench.getPlan(planId);
  if (!plan) throw fail('企划不存在', 'PLAN_NOT_FOUND');
  if (plan.legacySeriesId) {
    const legacy = db.getSeries(plan.legacySeriesId);
    if (legacy) return legacy;
  }
  const mirrored = db.listSeries().find(function (series) {
    return series.planId === plan.id;
  });
  if (mirrored) return mirrored;

  const name = String(plan.name || plan.nameJa || '').trim();
  if (!name) throw fail('企划没有名称，无法创建对应系列', 'SERIES_REQUIRED');
  const id = 'series-plan-' + String(plan.id).replace(/[^a-zA-Z0-9_-]/g, '_');
  const queueTopic = plan.sourceSlug ? db.getTopicQueue(plan.sourceSlug) : null;
  return db.saveSeries({
    id: id,
    name: name,
    nameJa: plan.nameJa || '',
    year: plan.year || null,
    releaseMonth: plan.releaseMonth || null,
    category: '',
    sourceUrl: plan.sourceUrl || '',
    note: '由工作台企划「' + name + '」人工确认后创建',
    planId: plan.id,
    origin: 'workbench',
    topicId: queueTopic && queueTopic.topicId ? queueTopic.topicId : null
  });
}

function chooseSeries(style, template, input) {
  if (input.seriesId) {
    const series = db.getSeries(input.seriesId);
    if (!series) throw fail('系列不存在：' + input.seriesId, 'SERIES_NOT_FOUND');
    return series;
  }
  const planId = template.planId || '';
  if (!planId) throw fail('请选择归属系列（模板没有关联企划）', 'SERIES_REQUIRED');
  return ensureSeriesForPlan(planId);
}

function pickField(input, fields, key, fallback) {
  if (input[key] !== undefined) return input[key];
  if (fields[key] !== undefined) return fields[key];
  return fallback;
}

async function encodeApprovedImage(asset, styleId) {
  const source = resolvePrivateAsset(asset);
  const buffer = await fs.promises.readFile(source);
  const png = await sharp(buffer).rotate().png({ compressionLevel: 9 }).toBuffer();
  fs.mkdirSync(PUBLISHED_DIR, { recursive: true });
  const fileName = String(styleId).replace(/[^a-zA-Z0-9_-]/g, '_') + '-approved-' + Date.now() + '.png';
  const publishedPath = path.join(PUBLISHED_DIR, fileName);
  fs.writeFileSync(publishedPath, png);
  return { publishedPath: publishedPath, imageUrl: '/uploads/cutout/' + fileName };
}

async function confirmStyle(styleId, input) {
  const data = input || {};
  if (data.confirm !== true) {
    throw fail('确认款式必须显式传 confirm:true', 'CONFIRM_REQUIRED');
  }
  const style = workbench.getStyle(styleId);
  if (!style) throw fail('款式不存在', 'STYLE_NOT_FOUND');
  const resolved = workbench.resolveStyleFields(style.id);
  if (!resolved) throw fail('款式不存在', 'STYLE_NOT_FOUND');
  const template = resolved.template;
  const fields = resolved.fields;
  if (!template) throw fail('款式缺少商品模板', 'TEMPLATE_NOT_FOUND');

  if (style.legacyItemId && data.update !== true) {
    const existing = db.getItem(style.legacyItemId);
    if (existing) {
      return {
        item: existing,
        style: style,
        template: template,
        alreadyConfirmed: true
      };
    }
  }

  const name = String(pickField(data, fields, 'name', style.name || '') || '').trim();
  if (!name) throw fail('单品名称不能为空', 'VALIDATION');
  const character = String(
    pickField(data, fields, 'character', '') || ''
  ).trim();
  if (!character) throw fail('请填写主角色', 'VALIDATION');
  const characters = character;

  const category = String(pickField(data, fields, 'category', '') || '').trim();
  if (!category) throw fail('请选择商品类型（类型需先在「类型管理」中创建）', 'CATEGORY_REQUIRED');
  if (!db.categoryExists(category)) {
    throw fail('类型「' + category + '」不存在，请先在「类型管理」中创建', 'CATEGORY_NOT_FOUND');
  }

  const series = chooseSeries(style, template, data);
  const placeholder = data.placeholder === true;

  let imageUrl = '';
  let publishedPath = '';
  let publishedAsset = null;
  if (!placeholder) {
    const assetId = data.imageAssetId || style.imageAssetId || '';
    const asset = assetId ? workbench.getAsset(assetId) : null;
    if (!asset) throw fail('还没有可用的确认图片，请上传或先做局部抠图', 'COVER_REQUIRED');
    if (asset.kind !== 'cutout_draft' && asset.kind !== 'product_image') {
      throw fail('只有局部抠图草稿或人工上传单品图能作为封面，证据图/横幅/未确认矩形禁止导出', 'COVER_SOURCE_INVALID');
    }
    if (!asset.pathLocal) throw fail('图片资产没有本地文件', 'COVER_SOURCE_INVALID');
    const encoded = await encodeApprovedImage(asset, style.id);
    imageUrl = encoded.imageUrl;
    publishedPath = encoded.publishedPath;
    publishedAsset = asset;
  }

  const itemId = style.legacyItemId && data.update === true ? style.legacyItemId : 'item-' + Date.now() + '-' + Math.random().toString(16).slice(2, 6);
  let item;
  try {
    item = db.saveItem({
      id: itemId,
      seriesId: series.id,
      seriesIds: [series.id],
      name: name,
      nameJa: String(pickField(data, fields, 'nameJa', style.nameJa || '') || ''),
      itemNo: String(pickField(data, fields, 'itemNo', style.itemNo || '') || ''),
      character: character,
      characters: characters,
      category: category,
      year: pickField(data, fields, 'year', null),
      releaseMonth: pickField(data, fields, 'releaseMonth', null),
      releaseDay: pickField(data, fields, 'releaseDay', null),
      priceJpy: pickField(data, fields, 'priceJpy', null),
      image: imageUrl,
      imageStatus: placeholder ? 'placeholder' : 'workbench_confirmed',
      imageType: placeholder ? 'placeholder' : 'single_item',
      imageNote: placeholder ? '待补单品图' : '工作台人工确认封面',
      sourceUrl: pickField(data, fields, 'sourceUrl', ''),
      groupImage: '',
      tags: data.tags || [],
      isPlaceholder: placeholder,
      sortOrder: data.sortOrder,
      templateId: template.id,
      styleId: style.id,
      origin: 'workbench'
    });
  } catch (err) {
    if (publishedPath) {
      try {
        fs.unlinkSync(publishedPath);
      } catch (unlinkErr) {
        // 忽略清理失败。
      }
    }
    throw err;
  }

  const updatedStyle = workbench.saveStyle(
    Object.assign({}, style, {
      legacyItemId: item.id,
      name: name,
      nameJa: item.nameJa,
      image: imageUrl,
      imageAssetId: style.imageAssetId,
      status: 'confirmed',
      note: (style.note ? style.note + '；' : '') + '人工确认写入单品库'
    })
  );
  const updatedTemplate = workbench.saveTemplate(
    Object.assign({}, template, { status: 'confirmed' })
  );
  if (publishedAsset && !publishedAsset.isExportable) {
    workbench.saveAsset(
      Object.assign({}, publishedAsset, {
        status: 'confirmed',
        note: (publishedAsset.note ? publishedAsset.note + '；' : '') + '已由人工确认发布为单品封面'
      })
    );
  }

  return {
    item: item,
    style: updatedStyle,
    template: updatedTemplate,
    imageUrl: imageUrl,
    alreadyConfirmed: false
  };
}

module.exports = {
  ensureSeriesForPlan: ensureSeriesForPlan,
  confirmStyle: confirmStyle,
  resolvePrivateAsset: resolvePrivateAsset
};
