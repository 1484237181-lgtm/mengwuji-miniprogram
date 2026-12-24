// 萌物集 · 独立抠图小工具
// 白底/纯色底商品拼图 → 自动识别多个商品 → 勾选 → 透明底或白底 PNG。
// 完全本地运行，只监听 127.0.0.1；复用 admin/regions.js 与 admin/cutout.js。
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const sharp = require('sharp');
const { detectRegions, cropPrepared, prepareSource } = require('../../admin/regions');
const { cutoutBuffer, TRANSPARENT_INPUT } = require('../../admin/cutout');
const { analyzeImageText, analyzeRegionText } = require('./ocr');
const { segmentImage, preserveCropBase } = require('./segment');
const autoMeta = require('./auto-meta');
const pageImages = require('./page-images');

const HOST = '127.0.0.1';
const PORT = Number(process.env.CUTOUT_PORT) || 8766;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const WORK_DIR = path.join(ROOT, '.work');
const OUTPUT_DIR = path.join(ROOT, 'output');
const ADMIN_URL = (process.env.MWJ_ADMIN_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '');

const MAX_UPLOAD = 30 * 1024 * 1024;
const MAX_JSON = 1024 * 1024;
const MAX_ITEMS = 60;
const SOURCE_MAX_SIDE = 2400;
const MAX_INPUT_PIXELS = 60000000;
const SUPPORTED_FORMATS = ['jpeg', 'png', 'webp'];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png'
};

let activeSession = null;
let busy = false;
let backendMetaCache = null;
let backendMetaAt = 0;

function pad2(value) {
  return String(value).padStart(2, '0');
}

function makeId() {
  const d = new Date();
  const stamp =
    d.getFullYear() +
    pad2(d.getMonth() + 1) +
    pad2(d.getDate()) +
    '-' +
    pad2(d.getHours()) +
    pad2(d.getMinutes()) +
    pad2(d.getSeconds());
  return stamp + '-' + crypto.randomBytes(2).toString('hex');
}

function clampInt(value, min, max) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function mapSharpError(err) {
  if (err && /pixel limit|limitInputPixels/i.test(String(err.message || ''))) {
    return httpError(422, 'IMAGE_TOO_LARGE', '图片像素过大，请压缩后再试');
  }
  return httpError(422, 'IMAGE_CORRUPT', '图片无法解析，请换一张 JPG / PNG / WebP 图片');
}

// ---------- HTTP helpers ----------

function baseHeaders(extra) {
  return Object.assign(
    {
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer'
    },
    extra || {}
  );
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(
    status,
    baseHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    })
  );
  res.end(body);
}

function fail(res, status, code, error) {
  sendJson(res, status, { ok: false, code: code, error: error });
}

async function sendFile(res, filePath) {
  let data;
  try {
    data = await fsp.readFile(filePath);
  } catch (err) {
    fail(res, 404, 'NOT_FOUND', '文件不存在');
    return;
  }
  res.writeHead(
    200,
    baseHeaders({
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    })
  );
  res.end(data);
}

function readBody(req, limit, message) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    let done = false;
    req.on('data', function (chunk) {
      if (done) return;
      size += chunk.length;
      if (size > limit) {
        done = true;
        reject(httpError(413, 'FILE_TOO_LARGE', message || '请求内容过大'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      if (done) return;
      done = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', function (err) {
      if (done) return;
      done = true;
      reject(err);
    });
  });
}

async function readJson(req) {
  const buffer = await readBody(req, MAX_JSON, '请求内容过大');
  const text = buffer.toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (err) {
    throw httpError(400, 'BAD_JSON', '请求内容不是有效的 JSON');
  }
}

function cleanMetaText(value, max) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function parseMetaPrice(value, label) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 9999999) {
    throw httpError(400, 'INVALID_METADATA', label + '必须是 0-9999999 的整数');
  }
  return n;
}

function buildExportMetadata(raw, selected) {
  const meta = raw && typeof raw === 'object' ? raw : {};
  const prefixRaw = String(meta.namePrefix == null ? '' : meta.namePrefix).slice(0, 60);
  const prefix = prefixRaw.trim();
  const characterMode = meta.characterMode === 'per-item' ? 'per-item' : 'uniform';
  const uniformCharacter = cleanMetaText(meta.uniformCharacter, 40);
  const categoryMode = meta.categoryMode === 'uniform' ? 'uniform' : 'per-item';
  const uniformCategory = cleanMetaText(meta.uniformCategory, 60);
  const uniformNameSuffix = cleanMetaText(meta.uniformNameSuffix, 80);
  const uniformPriceJpy = parseMetaPrice(meta.uniformPriceJpy, '统一日元');
  const byId = {};
  (Array.isArray(meta.items) ? meta.items : []).forEach(function (entry) {
    if (entry && entry.id) byId[String(entry.id)] = entry;
  });
  const items = {};
  selected.forEach(function (item) {
    const entry = byId[item.id] || {};
    const entrySuffixRaw = String(
      entry.suffix !== undefined ? entry.suffix : entry.name == null ? '' : entry.name
    ).slice(0, 80);
    const suffixRaw = uniformNameSuffix || entrySuffixRaw;
    const suffix = suffixRaw.trim();
    const priceJpy =
      entry.priceJpy === undefined || entry.priceJpy === null || entry.priceJpy === ''
        ? uniformPriceJpy
        : parseMetaPrice(entry.priceJpy, '第 ' + item.seq + ' 张的日元');
    const character =
      characterMode === 'uniform'
        ? uniformCharacter
        : cleanMetaText(entry.character, 40);
    items[item.id] = {
      suffix: suffix,
      name: (prefixRaw + suffixRaw).trim().slice(0, 120),
      nameJa: cleanMetaText(entry.nameJa, 160),
      priceJpy: priceJpy,
      character: character,
      category:
        categoryMode === 'uniform' ? uniformCategory : cleanMetaText(entry.category, 60)
    };
  });
  return {
    namePrefix: prefix,
    characterMode: characterMode,
    uniformCharacter: uniformCharacter,
    categoryMode: categoryMode,
    uniformCategory: uniformCategory,
    uniformNameSuffix: uniformNameSuffix,
    uniformPriceJpy: uniformPriceJpy,
    items: items
  };
}

async function fetchAdminOcrDict() {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 2500);
  try {
    const response = await fetch(ADMIN_URL + '/api/ocr-dict', {
      signal: controller.signal
    });
    if (!response.ok) return [];
    const data = await response.json();
    const entries = Array.isArray(data && data.entries) ? data.entries : [];
    return entries
      .map(function (entry) {
        if (!entry || typeof entry !== 'object') return null;
        const nameJa = cleanMetaText(entry.name_ja || entry.nameJa, 160);
        if (!nameJa) return null;
        return {
          nameJa: nameJa,
          nameZh: cleanMetaText(entry.name_zh || entry.nameZh, 160),
          character: cleanMetaText(entry.character, 40),
          category: cleanMetaText(entry.category, 60),
          aliases: cleanMetaText(entry.aliases, 300)
        };
      })
      .filter(Boolean);
  } catch (err) {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// 把已过滤（丢弃）的候选框写入后台 SQLite 日志，供后台「抠图过滤日志」复核，避免误删极小挂件无法追查。
async function postFilterLogs(payload) {
  if (!payload || !Array.isArray(payload.boxes) || !payload.boxes.length) return;
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 1500);
  try {
    await fetch(ADMIN_URL + '/api/cutout-filter-logs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
  } catch (err) {
    // 后台未启动/超时不影响抠图结果，页面「已过滤明细」仍可查看。
  } finally {
    clearTimeout(timer);
  }
}

async function fetchAdminRecognitionSamples() {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 2500);
  try {
    const response = await fetch(ADMIN_URL + '/api/recognition-samples?limit=200', {
      signal: controller.signal
    });
    if (!response.ok) return [];
    const data = await response.json();
    const entries = Array.isArray(data && data.entries) ? data.entries : [];
    return entries
      .map(function (entry) {
        if (!entry || typeof entry !== 'object') return null;
        const nameJa = cleanMetaText(entry.name_ja || entry.nameJa, 160);
        const ocrRaw = cleanMetaText(entry.ocr_raw || entry.ocrRaw, 400);
        if (!nameJa && !ocrRaw) return null;
        return {
          id: entry.id,
          nameJa: nameJa,
          nameZh: cleanMetaText(entry.name_zh || entry.nameZh, 160),
          character: cleanMetaText(entry.character, 40),
          category: cleanMetaText(entry.category, 60),
          priceJpy: cleanMetaText(entry.price_jpy || entry.priceJpy, 40),
          ocrRaw: ocrRaw,
          colorSignature: entry.color_signature || entry.colorSignature || null
        };
      })
      .filter(Boolean);
  } catch (err) {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// 后台历史已审核数据（items + ocr_name_reviews），用于无法决策时回填名称/价格/分类/角色。
async function fetchAdminRecognitionHistory() {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 4000);
  try {
    const response = await fetch(ADMIN_URL + '/api/recognition-history?limit=3000', {
      signal: controller.signal
    });
    if (!response.ok) return { entries: [], defaults: null };
    const data = await response.json();
    const entries = (Array.isArray(data && data.entries) ? data.entries : [])
      .map(function (entry) {
        if (!entry || typeof entry !== 'object') return null;
        const nameJa = cleanMetaText(entry.name_ja || entry.nameJa, 160);
        const nameZh = cleanMetaText(entry.name_zh || entry.nameZh, 160);
        if (!nameJa && !nameZh) return null;
        return {
          nameJa: nameJa,
          nameZh: nameZh,
          character: cleanMetaText(entry.character, 40),
          category: cleanMetaText(entry.category, 60),
          priceJpy: cleanMetaText(entry.price_jpy || entry.priceJpy, 40),
          aliases: cleanMetaText(entry.aliases, 300),
          source: cleanMetaText(entry.source, 20),
          status: cleanMetaText(entry.status, 20)
        };
      })
      .filter(Boolean);
    const rawDefaults = data && data.defaults && typeof data.defaults === 'object' ? data.defaults : {};
    return {
      entries: entries,
      defaults: {
        character: cleanMetaText(rawDefaults.character, 40),
        category: cleanMetaText(rawDefaults.category, 60),
        priceJpy: cleanMetaText(rawDefaults.priceJpy || rawDefaults.price_jpy, 40)
      }
    };
  } catch (err) {
    return { entries: [], defaults: null };
  } finally {
    clearTimeout(timer);
  }
}

async function postRecognitionSamples(payloads) {
  const samples = (Array.isArray(payloads) ? payloads : [payloads]).filter(Boolean);
  if (!samples.length) return true;
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 3000);
  try {
    const response = await fetch(ADMIN_URL + '/api/recognition-samples', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ samples: samples }),
      signal: controller.signal
    });
    if (!response.ok) return false;
    const data = await response.json().catch(function () {
      return {};
    });
    return !(data && data.ok === false);
  } catch (err) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// 抠图商品裁切缩略图 + 人工修正字段 + 颜色签名，写入后台 SQLite 识别样本库。
async function buildRecognitionSamplePayload(session, item, fields) {
  if (!session || !item || !item.cropPath) return null;
  let imageBase64 = '';
  let width = 0;
  let height = 0;
  try {
    const buffer = await sharp(item.cropPath)
      .resize({ width: 160, height: 160, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    const meta = await sharp(buffer).metadata();
    imageBase64 = buffer.toString('base64');
    width = meta.width || 0;
    height = meta.height || 0;
  } catch (err) {
    return null;
  }
  const data = fields || {};
  const colorSignature = session.cutFrame
    ? autoMeta.colorSignatureFromFrame(session.cutFrame, item)
    : null;
  return {
    cropHash: crypto.createHash('sha256').update(imageBase64).digest('hex').slice(0, 64),
    imageMime: 'image/jpeg',
    imageBase64: imageBase64,
    width: width,
    height: height,
    nameJa: cleanMetaText(data.nameJa !== undefined ? data.nameJa : item.nameJa, 160),
    nameZh: cleanMetaText(data.nameZh !== undefined ? data.nameZh : item.name, 160),
    character: cleanMetaText(
      data.character !== undefined ? data.character : item.character,
      40
    ),
    category: cleanMetaText(data.category !== undefined ? data.category : item.category, 60),
    priceJpy: cleanMetaText(
      data.priceJpy !== undefined ? data.priceJpy : item.priceJpy,
      40
    ),
    ocrRaw: cleanMetaText(item.ocrRaw, 400),
    colorSignature: colorSignature
  };
}

async function fetchAdminMeta() {
  const controller = new AbortController();
  const timer = setTimeout(function () {
    controller.abort();
  }, 2500);
  try {
    const response = await fetch(ADMIN_URL + '/api/state', {
      signal: controller.signal
    });
    if (!response.ok) throw new Error('后台返回 ' + response.status);
    const data = await response.json();
    if (!data || data.ok === false) {
      throw new Error((data && data.error) || '后台未返回角色数据');
    }
    const characters = (Array.isArray(data.characters) ? data.characters : [])
      .map(function (entry) {
        return cleanMetaText(entry && typeof entry === 'object' ? entry.name : entry, 40);
      })
      .filter(Boolean);
    const categories = (Array.isArray(data.categories) ? data.categories : [])
      .map(function (entry) {
        return cleanMetaText(entry && typeof entry === 'object' ? entry.name : entry, 60);
      })
      .filter(Boolean);
    const namePrefixes = (Array.isArray(data.namePrefixes) ? data.namePrefixes : [])
      .map(function (entry) {
        if (!entry || typeof entry !== 'object') return null;
        const name = cleanMetaText(entry.name, 60);
        const category = cleanMetaText(entry.category, 60);
        if (!name) return null;
        return { id: entry.id || 0, name: name, category: category };
      })
      .filter(Boolean);
    const [reviewDict, samples, history] = await Promise.all([
      fetchAdminOcrDict(),
      fetchAdminRecognitionSamples(),
      fetchAdminRecognitionHistory()
    ]);
    return {
      characters: characters,
      categories: categories,
      namePrefixes: namePrefixes,
      reviewDict: reviewDict,
      samples: samples,
      history: history.entries,
      historyDefaults: history.defaults
    };
  } finally {
    clearTimeout(timer);
  }
}

async function getAdminMeta(force) {
  if (!force && backendMetaCache && Date.now() - backendMetaAt < 15000) {
    return backendMetaCache;
  }
  const meta = await fetchAdminMeta();
  backendMetaCache = meta;
  backendMetaAt = Date.now();
  return meta;
}


async function handlePageImages(req, res) {
  try {
    const body = await readJson(req);
    const rawUrl = body && typeof body.url === 'string' ? body.url.trim() : '';
    const result = await pageImages.fetchPageImages(rawUrl);
    sendJson(res, 200, {
      ok: true,
      pageUrl: result.pageUrl,
      images: result.images.map(function (img) {
        return {
          id: img.id,
          url: '/api/page-images/' + img.id,
          sourceUrl: img.sourceUrl,
          width: img.width,
          height: img.height,
          name: img.name
        };
      }),
      totalFound: result.totalFound,
      filteredCount: result.filteredCount
    });
  } catch (err) {
    if (err && err.status) {
      fail(res, err.status, err.code || 'PAGE_IMAGE_ERROR', err.message || '抓取网页图片失败');
    } else {
      throw err;
    }
  }
}

function handleCachedPageImage(req, res, id) {
  const img = pageImages.getCachedImage(id);
  if (!img) {
    fail(res, 404, 'NOT_FOUND', '图片已失效，请重新抓取');
    return;
  }
  res.writeHead(
    200,
    baseHeaders({
      'Content-Type': img.contentType,
      'Content-Length': img.buffer.length,
      'Cache-Control': 'no-store',
      // 允许本机后台（8765）在拖拽时跨端口读取抓取到的图片。
      'Access-Control-Allow-Origin': '*'
    })
  );
  res.end(img.buffer);
}

async function handleBackendMeta(res) {
  try {
    const meta = await getAdminMeta(true);
    sendJson(res, 200, {
      ok: true,
      characters: meta.characters,
      categories: meta.categories,
      namePrefixes: meta.namePrefixes
    });
  } catch (err) {
    const reason =
      err && err.name === 'AbortError'
        ? '请求超时'
        : (err && err.message) || '连接失败';
    sendJson(res, 200, {
      ok: false,
      characters: [],
      categories: [],
      namePrefixes: [],
      error: '无法读取后台角色与名称前缀（请确认后台 8765 已启动）：' + reason
    });
  }
}

function originAllowed(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === 'http://127.0.0.1:' + PORT || origin === 'http://localhost:' + PORT;
}

// ---------- session ----------

function requireSession(sid) {
  if (!activeSession || activeSession.id !== sid) {
    throw httpError(404, 'SESSION_NOT_FOUND', '处理结果不存在或已过期，请重新上传图片');
  }
  return activeSession;
}

function summarize(session) {
  let auto = 0;
  let manual = 0;
  let withWarnings = 0;
  let failed = 0;
  session.items.forEach(function (item) {
    if (item.source === 'manual') manual += 1;
    else auto += 1;
    if (item.warning && !item.error) withWarnings += 1;
    if (item.error) failed += 1;
  });
  return {
    total: session.items.length,
    auto: auto,
    manual: manual,
    withWarnings: withWarnings,
    failed: failed
  };
}

function publicItem(session, item) {
  const base = '/work/' + session.id + '/';
  return {
    id: item.id,
    seq: item.seq,
    source: item.source,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    confidence: item.confidence,
    uncertain: item.uncertain,
    fallback: item.fallback,
    candidateId: item.candidateId || '',
    cropUrl: item.cropPath ? base + 'crops/' + item.id + '.png' : null,
    cutoutUrl: item.cutPath ? base + 'cut/' + item.id + '.png' : null,
    previewUrl: item.previewPath ? base + 'previews/' + item.id + '.png' : null,
    width: item.width,
    height: item.height,
    outputWidth: item.outputWidth,
    outputHeight: item.outputHeight,
    name: item.name || '',
    nameJa: item.nameJa || '',
    nameSource: item.nameSource || '',
    nameZhSource: item.nameZhSource || '',
    ocrRaw: item.ocrRaw || '',
    translationRef: item.translationRef || '',
    referenceZh: item.referenceZh || '',
    priceJpy: item.priceJpy || '',
    priceSource: item.priceSource || '',
    priceConflict: !!item.priceConflict,
    priceOptions: Array.isArray(item.priceOptions) ? item.priceOptions : [],
    character: item.character || '',
    characterSource: item.characterSource || '',
    characterAmbiguous: !!item.characterAmbiguous,
    category: item.category || '',
    categorySource: item.categorySource || '',
    textInfoSuspected: !!item.textInfoSuspected,
    preserveBase: !!item.preserveBase,
    renderVersion: Number(item.renderVersion) || 0,
    isSet: !!item.isSet,
    merged: !!item.merged,
    mergedParts: Number(item.mergedParts) || 0,
    ocrConfidence: item.ocrConfidence || 0,
    ocrLowConfidence: !!item.ocrLowConfidence,
    defaultSelected: item.defaultSelected !== false,
    warning: item.warning,
    error: item.error,
    errorCode: item.errorCode
  };
}

function publicCandidate(session, candidate) {
  const activeItem = session.items.find(function (item) {
    return item.candidateId === candidate.id;
  });
  return {
    id: candidate.id,
    seq: candidate.seq,
    x: candidate.x,
    y: candidate.y,
    w: candidate.w,
    h: candidate.h,
    merged: !!candidate.merged,
    mergedParts: Number(candidate.mergedParts) || 0,
    active: !!activeItem,
    itemId: activeItem ? activeItem.id : ''
  };
}

function sessionPayload(session) {
  return {
    ok: true,
    sessionId: session.id,
    mode: session.mode || 'auto',
    image: {
      url: '/work/' + session.id + '/source.png',
      width: session.width,
      height: session.height
    },
    background: session.background,
    warning: session.warning,
    fallback: session.fallback,
    filteredCount: session.filteredCount || 0,
    mergedCount: session.mergedCount || 0,
    filteredList: session.filteredList || [],
    ocr: session.ocr || null,
    items: session.items.map(function (item) {
      return publicItem(session, item);
    }),
    candidates: (session.candidates || []).map(function (candidate) {
      return publicCandidate(session, candidate);
    }),
    canUndoMerge: mergeUndoCount(session) > 0,
    mergeUndoCount: mergeUndoCount(session),
    summary: summarize(session)
  };
}

function mergeUndoCount(session) {
  return Array.isArray(session && session.mergeHistory) ? session.mergeHistory.length : 0;
}

function createCandidate(session, region, extra) {
  const num = Number(session.nextCandidateSeq) || 1;
  session.nextCandidateSeq = num + 1;
  return Object.assign(
    {
      id: 'c' + num,
      seq: num,
      x: Number(region.x),
      y: Number(region.y),
      w: Number(region.w),
      h: Number(region.h),
      confidence: region.detectionConfidence || null,
      uncertain: !!region.uncertain,
      fallback: !!session.fallback,
      merged: !!region.merged,
      mergedParts: Number(region.mergedParts) || 0,
      mergedFrom: []
    },
    extra || {}
  );
}

function newItem(session, seq, source, x, y, w, h, extra) {
  return Object.assign(
    {
      id: 'r' + seq,
      seq: seq,
      source: source,
      candidateId: '',
      x: x,
      y: y,
      w: w,
      h: h,
      confidence: null,
      uncertain: false,
      fallback: false,
      cropPath: null,
      cutPath: null,
      previewPath: null,
      width: 0,
      height: 0,
      outputWidth: 0,
      outputHeight: 0,
      name: '',
      nameJa: '',
      nameSource: '',
      nameZhSource: '',
      ocrRaw: '',
      translationRef: '',
      referenceZh: '',
      priceJpy: '',
      priceSource: '',
      priceConflict: false,
      priceOptions: [],
      character: '',
      characterSource: '',
      characterAmbiguous: false,
      category: '',
      categorySource: '',
      textInfoSuspected: false,
      preserveBase: true,
      renderVersion: 0,
      isSet: false,
      merged: false,
      mergedParts: 0,
      ocrConfidence: 0,
      ocrLowConfidence: false,
      defaultSelected: true,
      lines: [],
      localLines: [],
      warning: null,
      error: null,
      errorCode: null
    },
    extra || {}
  );
}

async function mapLimit(list, limit, worker) {
  let next = 0;
  const results = new Array(list.length);
  async function run() {
    while (next < list.length) {
      const index = next;
      next += 1;
      results[index] = await worker(list[index], index);
    }
  }
  const count = Math.min(limit, list.length);
  const runners = [];
  for (let i = 0; i < count; i += 1) runners.push(run());
  await Promise.all(runners);
  return results;
}

function previewPathFor(session, item) {
  return path.join(session.dir, 'previews', item.id + '.png');
}

async function writePreview(session, item, buffer) {
  const previewPath = previewPathFor(session, item);
  await sharp(buffer)
    .resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true })
    .png({ compressionLevel: 6 })
    .toFile(previewPath);
  item.previewPath = previewPath;
}

async function sliceCutFrame(session, item) {
  const frame = session.cutFrame;
  const left = Math.max(0, Math.min(item.x, frame.width - 1));
  const top = Math.max(0, Math.min(item.y, frame.height - 1));
  const width = Math.max(1, Math.min(item.w, frame.width - left));
  const height = Math.max(1, Math.min(item.h, frame.height - top));
  const cutRaw = Buffer.allocUnsafe(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const start = ((top + row) * frame.width + left) * 4;
    frame.data.copy(cutRaw, row * width * 4, start, start + width * 4);
  }
  return {
    buffer: await sharp(cutRaw, {
      raw: { width: width, height: height, channels: 4 }
    })
      .png({ compressionLevel: 6 })
      .toBuffer(),
    width: width,
    height: height
  };
}

// 裁剪 + 抠图；自动检测时 tolerant=true，单件失败只标记；手动补框时失败抛出。
// source 为 prepareSource() 解码后的整图 RGBA，避免每个商品重复解码整图。
async function processItem(session, item, source, tolerant) {
  const crop = await cropPrepared(source, item, { padding: 0 });
  const cropPath = path.join(session.dir, 'crops', item.id + '.png');
  await fsp.writeFile(cropPath, crop.buffer);
  item.cropPath = cropPath;
  item.width = crop.width;
  item.height = crop.height;

  try {
    if (item.preserveBase) {
      // 保留商品内部底色：外部背景仍抠透明，只把框内不与外部背景连通的商品本体
      // （例如被 AI 误抠掉的粉色底图/印刷底色）恢复为不透明原图。
      let guideCut = null;
      let guideWarning = null;
      if (session.cutFrame) {
        guideCut = (await sliceCutFrame(session, item)).buffer;
      } else {
        try {
          const fallbackCut = await cutoutBuffer(crop.buffer, {
            tolerance: 15,
            maxSide: 1600,
            preserveFrame: true
          });
          guideCut = fallbackCut.buffer;
          guideWarning = fallbackCut.warning || null;
        } catch (err) {
          guideCut = null;
        }
      }
      const preserved = await preserveCropBase(crop.buffer, guideCut);
      const cutPath = path.join(session.dir, 'cut', item.id + '.png');
      await fsp.writeFile(cutPath, preserved.buffer);
      item.cutPath = cutPath;
      item.outputWidth = preserved.width;
      item.outputHeight = preserved.height;
      item.warning = session.cutWarning || guideWarning || null;
      await writePreview(session, item, preserved.buffer);
    } else if (session.cutFrame) {
      // 整图抠好后再按原图坐标切出单品，避免紧贴商品的裁剪边被当成背景。
      const sliced = await sliceCutFrame(session, item);
      const cutPath = path.join(session.dir, 'cut', item.id + '.png');
      await fsp.writeFile(cutPath, sliced.buffer);
      item.cutPath = cutPath;
      item.outputWidth = sliced.width;
      item.outputHeight = sliced.height;
      item.warning = session.cutWarning || null;
      await writePreview(session, item, sliced.buffer);
    } else {
      const cut = await cutoutBuffer(crop.buffer, { tolerance: 15, maxSide: 1600 });
      const cutPath = path.join(session.dir, 'cut', item.id + '.png');
      await fsp.writeFile(cutPath, cut.buffer);
      item.cutPath = cutPath;
      item.outputWidth = cut.stats.width;
      item.outputHeight = cut.stats.height;
      item.warning = cut.warning || null;
      await writePreview(session, item, cut.buffer);
    }
    item.error = null;
    item.errorCode = null;
  } catch (err) {
    if (!tolerant) throw err;
    item.cutPath = null;
    item.errorCode = err.code || 'CUTOUT_FAILED';
    item.error = err.code === TRANSPARENT_INPUT
      ? '这个区域无法识别背景，请手动补框或换一张图'
      : '抠图失败：' + (err.message || '未知原因');
    await writePreview(session, item, crop.buffer);
  }
  item.renderVersion = (Number(item.renderVersion) || 0) + 1;
}

// 单框局部 OCR：裁剪“商品框 + 下方文字带”，识别框内底部名称/价格。
async function recognizeItemLocal(session, source, item) {
  try {
    const padX = Math.max(10, Math.round(item.w * 0.12));
    const padTop = Math.max(6, Math.round(item.h * 0.05));
    const below = Math.max(56, Math.round(item.h * 0.75));
    const left = Math.max(0, item.x - padX);
    const top = Math.max(0, item.y - padTop);
    const right = Math.min(session.width, item.x + item.w + padX);
    const bottom = Math.min(session.height, item.y + item.h + below);
    const width = right - left;
    const height = bottom - top;
    if (width < 8 || height < 8) return;
    const crop = await cropPrepared(
      source,
      { x: left, y: top, w: width, h: height },
      { padding: 0 }
    );
    const result = await analyzeRegionText(crop.buffer, crop.left, crop.top, { maxSide: 1400 });
    item.localLines = result.ok ? result.lines || [] : [];
  } catch (err) {
    console.error('[local-ocr]', item.id, err && err.message ? err.message : err);
    item.localLines = [];
  }
}

function enrichSession(session) {
  autoMeta.enrichItems(session.items, {
    lines: session.lines || [],
    width: session.width,
    height: session.height,
    cutFrame: session.cutFrame,
    sourceFrame: session._source || null,
    characters: session.characters,
    categories: session.categories,
    reviewDict: session.reviewDict || [],
    samples: session.samples || [],
    history: session.history || [],
    historyDefaults: session.historyDefaults || null
  });
}

async function enrichWithLocalOcr(session, source) {
  enrichSession(session);
  if (!session.ocr || !session.ocr.ok) return;
  // 已由自身 OCR/就近文本组补齐名称与价格时不再重复局部 OCR；缺失任一字段才补识别。
  const needLocal = session.items.filter(function (item) {
    if (item.error) return false;
    return !item.ocrRaw || !item.priceJpy;
  });
  if (!needLocal.length) return;
  for (const item of needLocal) {
    await recognizeItemLocal(session, source, item);
  }
  enrichSession(session);
}

// ---------- handlers ----------

async function handleAnalyze(req, res) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理上一张图片，请稍候再试');
    return;
  }
  busy = true;
  let createdDir = null;
  let committed = false;
  try {
    const buffer = await readBody(req, MAX_UPLOAD, '图片超过 30MB，请压缩后再试');
    if (!buffer.length) throw httpError(400, 'NO_FILE', '没有收到图片文件');
    let filename = '';
    let mode = 'auto';
    try {
      const params = new URL(req.url, 'http://127.0.0.1').searchParams;
      filename = cleanMetaText(params.get('filename'), 160);
      if (params.get('mode') === 'manual') mode = 'manual';
    } catch (err) {
      filename = '';
    }

    let meta;
    try {
      meta = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    } catch (err) {
      throw mapSharpError(err);
    }
    if (!meta.format || SUPPORTED_FORMATS.indexOf(meta.format) === -1) {
      throw httpError(415, 'UNSUPPORTED_IMAGE', '只支持 JPG / PNG / WebP 图片');
    }
    if (meta.pages && meta.pages > 1) {
      throw httpError(415, 'UNSUPPORTED_IMAGE', '不支持动图，请使用静态图片');
    }
    if (!meta.width || !meta.height) {
      throw httpError(422, 'IMAGE_CORRUPT', '图片尺寸无效，请换一张图片');
    }

    // 允许网站导出的透明底 PNG/WebP：下面统一 flatten 到白底后再检测、OCR 和抠图，
    // 与白底拼图走同一套流程（输出仍是透明底 PNG）。
    const sid = makeId();
    const sessionDir = path.join(WORK_DIR, sid);
    createdDir = sessionDir;
    await fsp.mkdir(path.join(sessionDir, 'crops'), { recursive: true });
    await fsp.mkdir(path.join(sessionDir, 'cut'), { recursive: true });
    await fsp.mkdir(path.join(sessionDir, 'previews'), { recursive: true });

    const sourcePath = path.join(sessionDir, 'source.png');
    const info = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: SOURCE_MAX_SIDE,
        height: SOURCE_MAX_SIDE,
        fit: 'inside',
        withoutEnlargement: true
      })
      .flatten({ background: '#ffffff' })
      .png({ compressionLevel: 6 })
      .toFile(sourcePath);

    const sourceBuffer = await fsp.readFile(sourcePath);
    const source = await prepareSource(sourceBuffer);
    const ocrPromise = analyzeImageText(sourceBuffer).catch(function (err) {
      console.error('[ocr]', err && err.message ? err.message : err);
      return {
        ok: false,
        text: '',
        lines: [],
        namePrefix: '',
        nameJa: '',
        nameReason: '',
        priceJpy: ''
      };
    });
    const metaPromise = getAdminMeta(false).catch(function (err) {
      console.error('[admin-meta]', err && err.message ? err.message : err);
      return {
        characters: autoMeta.DEFAULT_CHARACTERS,
        categories: autoMeta.DEFAULT_CATEGORIES,
        namePrefixes: [],
        reviewDict: [],
        samples: [],
        history: [],
        historyDefaults: null
      };
    });
    const detectPromise = detectRegions(sourceBuffer, { maxSide: 1400, threshold: 26 });

    const ocr = await ocrPromise;
    const adminMeta = await metaPromise;
    const detected = await detectPromise;
    // 清晰度按检测框计算：先拿到框再抠图，模糊框内改用硬 alpha 阈值避免漂白。
    const segmented = await segmentImage(sourceBuffer, {
      width: info.width,
      height: info.height,
      regions: detected.regions
    }).catch(function (err) {
      console.error('[segment]', err && err.message ? err.message : err);
      return null;
    });

    let cutFrame = null;
    let cutWarning = null;
    if (
      segmented &&
      segmented.foregroundRatio >= 0.008 &&
      segmented.foregroundRatio <= 0.985 &&
      segmented.width === info.width &&
      segmented.height === info.height
    ) {
      cutFrame = {
        data: segmented.data,
        width: segmented.width,
        height: segmented.height
      };
    } else {
      // AI 抠图不可用时回退到旧的纯色底整图抠图。
      try {
        const globalCut = await cutoutBuffer(sourceBuffer, {
          tolerance: 15,
          maxSide: SOURCE_MAX_SIDE,
          preserveFrame: true
        });
        const rawCut = await sharp(globalCut.buffer)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        if (rawCut.info.width === info.width && rawCut.info.height === info.height) {
          cutFrame = {
            data: rawCut.data,
            width: rawCut.info.width,
            height: rawCut.info.height
          };
          cutWarning = globalCut.warning || null;
        }
      } catch (err) {
        // 整图抠图失败时回退为逐件抠图。
      }
    }

    const filtered = autoMeta.filterRegions(
      detected.regions,
      ocr.lines || [],
      info.width,
      info.height,
      source
    );
    // 写入后台过滤日志（后台不可用时快速超时忽略；页面仍显示已过滤明细）。
    await postFilterLogs({
      batchId: sid,
      filename: filename,
      width: info.width,
      height: info.height,
      boxes: filtered.filteredList || []
    });
    const warnings = [detected.warning, filtered.warning].filter(Boolean);

    const session = {
      id: sid,
      dir: sessionDir,
      sourcePath: sourcePath,
      mode: mode,
      width: info.width,
      height: info.height,
      background: detected.background,
      warning: warnings.join('；'),
      fallback: !!detected.warning,
      filteredCount: filtered.filteredCount || 0,
      mergedCount: filtered.mergedCount || 0,
      filteredList: filtered.filteredList || [],
      cutFrame: cutFrame,
      cutWarning: cutWarning,
      lines: ocr.lines || [],
      characters: adminMeta.characters,
      categories: adminMeta.categories,
      reviewDict: adminMeta.reviewDict || [],
      samples: adminMeta.samples || [],
      history: adminMeta.history || [],
      historyDefaults: adminMeta.historyDefaults || null,
      mergeHistory: [],
      _source: source,
      ocr: {
        ok: !!ocr.ok,
        text: String(ocr.text || '').slice(0, 500),
        lineCount: (ocr.lines || []).length,
        namePrefix: ocr.namePrefix || '',
        nameJa: ocr.nameJa || '',
        nameReason: ocr.nameReason || '',
        priceJpy: ocr.priceJpy || ''
      },
      items: [],
      candidates: [],
      nextSeq: 1,
      nextCandidateSeq: 1
    };

    if (mode === 'manual') {
      // 模式 B：只登记候选框，用户点击选中的候选框才生成卡片。
      session.candidates = filtered.regions.map(function (region) {
        return createCandidate(session, region);
      });
    } else {
      // 模式 A：原有自动模式，全部区块默认生成卡片。
      session.items = filtered.regions.map(function (region, index) {
        const seq = index + 1;
        return newItem(session, seq, 'auto', region.x, region.y, region.w, region.h, {
          confidence: region.detectionConfidence,
          uncertain: !!region.uncertain,
          fallback: session.fallback,
          merged: !!region.merged,
          mergedParts: Number(region.mergedParts) || 0
        });
      });
      session.nextSeq = session.items.length + 1;

      await mapLimit(session.items, 2, function (item) {
        return processItem(session, item, source, true);
      });
      await enrichWithLocalOcr(session, source);
    }

    const previous = activeSession;
    activeSession = session;
    committed = true;
    createdDir = null;
    if (previous) {
      try {
        fs.rmSync(previous.dir, { recursive: true, force: true });
      } catch (err) {
        // 旧会话清理失败不影响新结果。
      }
    }
    sendJson(res, 200, sessionPayload(session));
  } catch (err) {
    if (!committed && createdDir) {
      try {
        fs.rmSync(createdDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        // 尽力清理。
      }
    }
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[analyze]', err);
      fail(res, 500, 'ANALYZE_FAILED', '处理图片失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleGetSession(res, sid) {
  try {
    const session = requireSession(sid);
    sendJson(res, 200, sessionPayload(session));
  } catch (err) {
    fail(res, err.status || 500, err.code || 'INTERNAL', err.message || '读取失败');
  }
}

async function handleAddRegion(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    const body = await readJson(req);
    const x0 = Number(body.x);
    const y0 = Number(body.y);
    const w0 = Number(body.w);
    const h0 = Number(body.h);
    if (![x0, y0, w0, h0].every(Number.isFinite) || w0 <= 0 || h0 <= 0) {
      throw httpError(400, 'BOX_INVALID', '框选坐标无效，请重新画框');
    }
    if (session.items.length >= MAX_ITEMS) {
      throw httpError(400, 'TOO_MANY_ITEMS', '商品数量已达上限（' + MAX_ITEMS + ' 个）');
    }
    const x = clampInt(x0, 0, session.width - 1);
    const y = clampInt(y0, 0, session.height - 1);
    const w = clampInt(w0, 1, session.width - x);
    const h = clampInt(h0, 1, session.height - y);
    if (w < 24 || h < 24) {
      throw httpError(400, 'BOX_TOO_SMALL', '框选区域太小，请重新画一个更大的框');
    }

    const manualCandidate =
      session.mode === 'manual'
        ? createCandidate(session, { x: x, y: y, w: w, h: h }, { merged: false, mergedParts: 0 })
        : null;
    const item = newItem(
      session,
      session.nextSeq,
      'manual',
      x,
      y,
      w,
      h,
      manualCandidate ? { candidateId: manualCandidate.id } : {}
    );
    const source = await getSessionSource(session);
    try {
      await processItem(session, item, source, false);
    } catch (err) {
      [item.cropPath, item.cutPath, item.previewPath].forEach(function (filePath) {
        if (!filePath) return;
        try {
          fs.rmSync(filePath, { force: true });
        } catch (cleanupErr) {
          // 尽力清理。
        }
      });
      const reason = err.code === TRANSPARENT_INPUT ? '这个区域无法识别背景' : err.message || '未知原因';
      throw httpError(422, 'MANUAL_CUTOUT_FAILED', '这个区域抠图失败：' + reason);
    }

    session.nextSeq += 1;
    session.items.push(item);
    if (manualCandidate) session.candidates.push(manualCandidate);
    await recognizeItemLocal(session, source, item);
    enrichSession(session);
    sendJson(res, 200, {
      ok: true,
      item: publicItem(session, item),
      candidate: manualCandidate ? publicCandidate(session, manualCandidate) : null,
      items: session.items.map(function (entry) {
        return publicItem(session, entry);
      }),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[regions]', err);
      fail(res, 500, 'REGION_FAILED', '补框处理失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleSetPreserveBase(req, res, sid, itemId) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    const item = session.items.find(function (entry) {
      return entry.id === String(itemId || '');
    });
    if (!item) throw httpError(404, 'ITEM_NOT_FOUND', '相应商品卡片不存在');
    const body = await readJson(req).catch(function () {
      return {};
    });
    const preserveBase =
      body && (body.preserveBase === true || body.preserveBase === 'true' || body.preserveBase === 1);
    const source = await getSessionSource(session);
    item.preserveBase = preserveBase;
    await processItem(session, item, source, true);
    sendJson(res, 200, {
      ok: true,
      item: publicItem(session, item),
      items: session.items.map(function (entry) {
        return publicItem(session, entry);
      }),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[preserve-base]', err);
      fail(res, 500, 'PRESERVE_BASE_FAILED', '切换保留底色失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

function removeItemFiles(item) {
  if (!item) return;
  [item.cropPath, item.cutPath, item.previewPath].forEach(function (filePath) {
    if (!filePath) return;
    try {
      fs.rmSync(filePath, { force: true });
    } catch (err) {
      // 尽力清理。
    }
  });
}

async function loadSessionSource(session) {
  const sourceBuffer = await fsp.readFile(session.sourcePath);
  return prepareSource(sourceBuffer);
}

// 会话内缓存解码后的整图 RGBA（仅内存、单会话），避免每次点击候选框都重新解码整图。
async function getSessionSource(session) {
  if (session._source) return session._source;
  const source = await loadSessionSource(session);
  session._source = source;
  return source;
}

function lineInsideRegion(line, region) {
  if (!line || !line.bbox) return false;
  const b = line.bbox;
  const cx = (Number(b.x0) + Number(b.x1)) / 2;
  const cy = (Number(b.y0) + Number(b.y1)) / 2;
  if (
    cx >= region.x &&
    cx <= region.x + region.w &&
    cy >= region.y &&
    cy <= region.y + region.h
  ) {
    return true;
  }
  const ix = Math.max(0, Math.min(Number(b.x1), region.x + region.w) - Math.max(Number(b.x0), region.x));
  const iy = Math.max(0, Math.min(Number(b.y1), region.y + region.h) - Math.max(Number(b.y0), region.y));
  const lineArea = Math.max(
    1,
    (Number(b.x1) - Number(b.x0)) * (Number(b.y1) - Number(b.y0))
  );
  return (ix * iy) / lineArea >= 0.5;
}

// 合并区块后的 OCR：对合并后的完整裁切区域重新识别，并聚合区域内全部全局文字，去重后统一解析。
async function recognizeMergedRegion(session, source, region) {
  const collected = [];
  try {
    const crop = await cropPrepared(source, region, { padding: 0 });
    const result = await analyzeRegionText(crop.buffer, crop.left, crop.top, { maxSide: 1400 });
    if (result && result.ok) {
      (result.lines || []).forEach(function (line) {
        collected.push(line);
      });
    }
  } catch (err) {
    console.error('[merge-ocr]', err && err.message ? err.message : err);
  }
  (session.lines || []).forEach(function (line) {
    if (lineInsideRegion(line, region)) collected.push(line);
  });
  const deduped = [];
  collected.forEach(function (line) {
    if (!line || !line.text || !line.bbox) return;
    const text = String(line.text).trim();
    if (!text) return;
    const key = text.replace(/\s+/g, '').toLowerCase();
    const cx = (Number(line.bbox.x0) + Number(line.bbox.x1)) / 2;
    const cy = (Number(line.bbox.y0) + Number(line.bbox.y1)) / 2;
    const hit = deduped.find(function (existing) {
      if (existing._key !== key) return false;
      const ex = (Number(existing.bbox.x0) + Number(existing.bbox.x1)) / 2;
      const ey = (Number(existing.bbox.y0) + Number(existing.bbox.y1)) / 2;
      return Math.hypot(cx - ex, cy - ey) < 70;
    });
    if (hit) {
      if ((Number(line.confidence) || 0) > (Number(hit.confidence) || 0)) {
        hit.bbox = {
          x0: Number(line.bbox.x0),
          y0: Number(line.bbox.y0),
          x1: Number(line.bbox.x1),
          y1: Number(line.bbox.y1)
        };
        hit.confidence = Number(line.confidence) || 0;
      }
      return;
    }
    deduped.push({
      _key: key,
      text: text,
      confidence: Number(line.confidence) || 0,
      bbox: {
        x0: Number(line.bbox.x0),
        y0: Number(line.bbox.y0),
        x1: Number(line.bbox.x1),
        y1: Number(line.bbox.y1)
      }
    });
  });
  return deduped.map(function (line) {
    return { text: line.text, confidence: line.confidence, bbox: line.bbox };
  });
}

async function handleActivateCandidates(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    if (session.mode !== 'manual') {
      throw httpError(400, 'MODE_NOT_MANUAL', '仅手动框选模式支持点击候选框生成卡片');
    }
    const body = await readJson(req);
    const ids = Array.from(
      new Set(
        (Array.isArray(body.ids) ? body.ids : [body.id])
          .map(function (id) {
            return String(id || '').trim();
          })
          .filter(Boolean)
      )
    );
    if (!ids.length) throw httpError(400, 'NO_CANDIDATE', '请先点击选择候选框');
    const candidates = ids
      .map(function (id) {
        return session.candidates.find(function (candidate) {
          return candidate.id === id;
        });
      })
      .filter(Boolean);
    if (!candidates.length) throw httpError(404, 'CANDIDATE_NOT_FOUND', '候选框不存在或已被合并');
    const toActivate = candidates.filter(function (candidate) {
      return !session.items.some(function (item) {
        return item.candidateId === candidate.id;
      });
    });
    if (session.items.length + toActivate.length > MAX_ITEMS) {
      throw httpError(400, 'TOO_MANY_ITEMS', '商品数量已达上限（' + MAX_ITEMS + ' 个）');
    }
    const addedIds = [];
    if (toActivate.length) {
      const source = await getSessionSource(session);
      for (const candidate of toActivate) {
        const item = newItem(session, session.nextSeq, 'manual', candidate.x, candidate.y, candidate.w, candidate.h, {
          candidateId: candidate.id,
          confidence: candidate.confidence,
          uncertain: !!candidate.uncertain,
          fallback: !!candidate.fallback,
          merged: !!candidate.merged,
          mergedParts: Number(candidate.mergedParts) || 0
        });
        session.nextSeq += 1;
        // 点击选区只做裁剪/抠图 + 全局文字绑定，不再逐框跑 Tesseract（原先点击后要等数秒）。
        // 合并区块已聚合过的 OCR 文本直接复用，保证合并卡片重新选中后字段不丢。
        if (Array.isArray(candidate.localLines) && candidate.localLines.length) {
          item.localLines = candidate.localLines.slice();
        }
        await processItem(session, item, source, true);
        session.items.push(item);
        addedIds.push(item.id);
      }
      enrichSession(session);
    }
    sendJson(res, 200, {
      ok: true,
      addedItemIds: addedIds,
      items: session.items.map(function (item) {
        return publicItem(session, item);
      }),
      candidates: session.candidates.map(function (candidate) {
        return publicCandidate(session, candidate);
      }),
      canUndoMerge: mergeUndoCount(session) > 0,
      mergeUndoCount: mergeUndoCount(session),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[activate]', err);
      fail(res, 500, 'ACTIVATE_FAILED', '生成卡片失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleDeactivateCandidates(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    if (session.mode !== 'manual') {
      throw httpError(400, 'MODE_NOT_MANUAL', '仅手动框选模式支持取消候选框卡片');
    }
    const body = await readJson(req);
    const wanted = new Set(
      (Array.isArray(body.ids) ? body.ids : [body.id])
        .map(function (id) {
          return String(id || '').trim();
        })
        .filter(Boolean)
    );
    if (!wanted.size) throw httpError(400, 'NO_CANDIDATE', '请先选择要取消的候选框');
    const removed = session.items.filter(function (item) {
      return wanted.has(item.id) || wanted.has(item.candidateId);
    });
    if (!removed.length) throw httpError(404, 'ITEM_NOT_FOUND', '没有找到对应的商品卡片');
    const removedIds = new Set(
      removed.map(function (item) {
        return item.id;
      })
    );
    // 取消卡片时把已聚合的局部 OCR 文本挂回候选框，重新点击选中时直接复用。
    removed.forEach(function (item) {
      const candidate = session.candidates.find(function (entry) {
        return entry.id === item.candidateId;
      });
      if (candidate && Array.isArray(item.localLines) && item.localLines.length) {
        candidate.localLines = item.localLines.slice();
      }
    });
    session.items = session.items.filter(function (item) {
      return !removedIds.has(item.id);
    });
    removed.forEach(removeItemFiles);
    enrichSession(session);
    sendJson(res, 200, {
      ok: true,
      removedItemIds: Array.from(removedIds),
      items: session.items.map(function (item) {
        return publicItem(session, item);
      }),
      candidates: session.candidates.map(function (candidate) {
        return publicCandidate(session, candidate);
      }),
      canUndoMerge: mergeUndoCount(session) > 0,
      mergeUndoCount: mergeUndoCount(session),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[deactivate]', err);
      fail(res, 500, 'DEACTIVATE_FAILED', '取消卡片失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleMergeCandidates(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    if (session.mode !== 'manual') {
      throw httpError(400, 'MODE_NOT_MANUAL', '仅手动框选模式支持合并区块');
    }
    const body = await readJson(req);
    const ids = Array.from(
      new Set(
        (Array.isArray(body.ids) ? body.ids : [body.id])
          .map(function (id) {
            return String(id || '').trim();
          })
          .filter(Boolean)
      )
    );
    if (ids.length < 2) throw httpError(400, 'MERGE_NEED_TWO', '请至少勾选两个候选框再合并');
    const candidateIds = new Set();
    ids.forEach(function (id) {
      if (
        session.candidates.some(function (candidate) {
          return candidate.id === id;
        })
      ) {
        candidateIds.add(id);
        return;
      }
      const item = session.items.find(function (entry) {
        return entry.id === id;
      });
      if (item && item.candidateId) candidateIds.add(item.candidateId);
    });
    const selectedCandidates = session.candidates.filter(function (candidate) {
      return candidateIds.has(candidate.id);
    });
    if (selectedCandidates.length < 2) {
      throw httpError(400, 'MERGE_NEED_TWO', '请至少勾选两个存在的候选框再合并');
    }
    const union = autoMeta.mergeRegionBoxes(selectedCandidates);
    if (!union) throw httpError(400, 'MERGE_INVALID', '候选框尺寸无效，无法合并');

    // 被合并的原候选框卡片与文件移除，合并后只保留一张商品卡片。
    const removedItems = session.items.filter(function (item) {
      return candidateIds.has(item.candidateId);
    });
    const removedItemIds = removedItems.map(function (item) {
      return item.id;
    });
    const candidateOrder = new Map(
      session.candidates.map(function (candidate, index) {
        return [candidate.id, index];
      })
    );
    // 记录撤销合并所需快照（原候选框、顺序、是否已选中、卡片字段与本地 OCR 文本）。
    const snapshot = {
      mergedCandidateId: '',
      mergedItemId: '',
      candidates: selectedCandidates.map(function (candidate) {
        const item = removedItems.find(function (entry) {
          return entry.candidateId === candidate.id;
        });
        return {
          index: candidateOrder.has(candidate.id) ? candidateOrder.get(candidate.id) : 0,
          candidate: {
            id: candidate.id,
            seq: candidate.seq,
            x: candidate.x,
            y: candidate.y,
            w: candidate.w,
            h: candidate.h,
            confidence: candidate.confidence,
            uncertain: !!candidate.uncertain,
            fallback: !!candidate.fallback,
            merged: !!candidate.merged,
            mergedParts: Number(candidate.mergedParts) || 0,
            mergedFrom: Array.isArray(candidate.mergedFrom) ? candidate.mergedFrom.slice() : [],
            localLines: Array.isArray(candidate.localLines) ? candidate.localLines.slice() : []
          },
          item: item
            ? {
                id: item.id,
                seq: item.seq,
                source: item.source,
                confidence: item.confidence,
                uncertain: !!item.uncertain,
                fallback: !!item.fallback,
                merged: !!item.merged,
                mergedParts: Number(item.mergedParts) || 0,
                preserveBase: !!item.preserveBase,
                localLines: Array.isArray(item.localLines) ? item.localLines.slice() : []
              }
            : null
        };
      })
    };
    removedItems.forEach(removeItemFiles);
    session.items = session.items.filter(function (item) {
      return !candidateIds.has(item.candidateId);
    });
    session.candidates = session.candidates.filter(function (candidate) {
      return !candidateIds.has(candidate.id);
    });

    const mergedCandidate = createCandidate(session, union, {
      merged: true,
      mergedParts: selectedCandidates.length,
      mergedFrom: selectedCandidates.map(function (candidate) {
        return candidate.id;
      })
    });
    session.candidates.push(mergedCandidate);
    const item = newItem(session, session.nextSeq, 'merged', union.x, union.y, union.w, union.h, {
      candidateId: mergedCandidate.id,
      merged: true,
      mergedParts: selectedCandidates.length,
      confidence: null,
      uncertain: false,
      fallback: !!session.fallback
    });
    session.nextSeq += 1;
    snapshot.mergedCandidateId = mergedCandidate.id;
    snapshot.mergedItemId = item.id;
    const source = await getSessionSource(session);
    await processItem(session, item, source, true);
    item.localLines = await recognizeMergedRegion(session, source, union);
    mergedCandidate.localLines = Array.isArray(item.localLines) ? item.localLines.slice() : [];
    session.items.push(item);
    if (!Array.isArray(session.mergeHistory)) session.mergeHistory = [];
    session.mergeHistory.push(snapshot);
    enrichSession(session);

    sendJson(res, 200, {
      ok: true,
      item: publicItem(session, item),
      items: session.items.map(function (entry) {
        return publicItem(session, entry);
      }),
      candidates: session.candidates.map(function (candidate) {
        return publicCandidate(session, candidate);
      }),
      removedItemIds: removedItemIds,
      removedCandidateIds: selectedCandidates.map(function (candidate) {
        return candidate.id;
      }),
      canUndoMerge: mergeUndoCount(session) > 0,
      mergeUndoCount: mergeUndoCount(session),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[merge]', err);
      fail(res, 500, 'MERGE_FAILED', '合并区块失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

// 撤销合并：按后进先出恢复上一次合并前的候选框与已选中卡片（文件按原 ID 重新裁剪/抠图生成）。
async function handleUnmergeCandidates(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    if (session.mode !== 'manual') {
      throw httpError(400, 'MODE_NOT_MANUAL', '仅手动框选模式支持撤销合并');
    }
    const body = await readJson(req).catch(function () {
      return {};
    });
    const history = Array.isArray(session.mergeHistory) ? session.mergeHistory : [];
    if (!history.length) throw httpError(400, 'NO_MERGE_TO_UNDO', '没有可撤销的合并操作');
    const wantedId = String((body && (body.candidateId || body.id)) || '').trim();
    let entryIndex = history.length - 1;
    if (wantedId) {
      entryIndex = history.findIndex(function (entry) {
        return entry.mergedCandidateId === wantedId || entry.mergedItemId === wantedId;
      });
      if (entryIndex < 0) throw httpError(404, 'MERGE_NOT_FOUND', '找不到对应的合并记录');
    }
    const entry = history[entryIndex];
    const mergedCandidateExists = session.candidates.some(function (candidate) {
      return candidate.id === entry.mergedCandidateId;
    });
    if (!mergedCandidateExists) {
      throw httpError(409, 'MERGE_SUPERSEDED', '该合并已被后续合并包含，请先撤销更晚的合并');
    }

    // 移除合并后的卡片与候选框。
    const removedItems = session.items.filter(function (item) {
      return item.id === entry.mergedItemId || item.candidateId === entry.mergedCandidateId;
    });
    const removedItemIds = removedItems.map(function (item) {
      return item.id;
    });
    removedItems.forEach(removeItemFiles);
    session.items = session.items.filter(function (item) {
      return removedItemIds.indexOf(item.id) < 0;
    });
    session.candidates = session.candidates.filter(function (candidate) {
      return candidate.id !== entry.mergedCandidateId;
    });
    history.splice(entryIndex, 1);
    session.mergeHistory = history;

    // 按原顺序恢复候选框。
    const snapshots = (entry.candidates || []).slice().sort(function (a, b) {
      return (a.index || 0) - (b.index || 0);
    });
    const restoredCandidateIds = [];
    snapshots.forEach(function (snapshot) {
      const saved = snapshot.candidate;
      if (!saved || !saved.id) return;
      if (
        session.candidates.some(function (candidate) {
          return candidate.id === saved.id;
        })
      ) {
        return;
      }
      const restored = {
        id: saved.id,
        seq: saved.seq,
        x: saved.x,
        y: saved.y,
        w: saved.w,
        h: saved.h,
        confidence: saved.confidence,
        uncertain: !!saved.uncertain,
        fallback: !!saved.fallback,
        merged: !!saved.merged,
        mergedParts: Number(saved.mergedParts) || 0,
        mergedFrom: Array.isArray(saved.mergedFrom) ? saved.mergedFrom.slice() : [],
        localLines: Array.isArray(saved.localLines) ? saved.localLines.slice() : []
      };
      const insertAt = Math.max(0, Math.min(Number(snapshot.index) || 0, session.candidates.length));
      session.candidates.splice(insertAt, 0, restored);
      restoredCandidateIds.push(restored.id);
    });

    // 恢复原先已选中的卡片。
    const activeSnapshots = snapshots.filter(function (snapshot) {
      return snapshot.item && snapshot.candidate && snapshot.item.id;
    });
    const restoredItemIds = [];
    if (activeSnapshots.length) {
      const source = await getSessionSource(session);
      for (const snapshot of activeSnapshots) {
        const savedItem = snapshot.item;
        const savedCandidate = snapshot.candidate;
        if (
          session.items.some(function (item) {
            return item.id === savedItem.id;
          })
        ) {
          continue;
        }
        const item = newItem(
          session,
          savedItem.seq,
          savedItem.source || 'manual',
          savedCandidate.x,
          savedCandidate.y,
          savedCandidate.w,
          savedCandidate.h,
          {
            id: savedItem.id,
            candidateId: savedCandidate.id,
            confidence: savedItem.confidence,
            uncertain: !!savedItem.uncertain,
            fallback: !!savedItem.fallback,
            merged: !!savedItem.merged,
            mergedParts: Number(savedItem.mergedParts) || 0,
            preserveBase: savedItem.preserveBase !== false,
            localLines: Array.isArray(savedItem.localLines) ? savedItem.localLines.slice() : []
          }
        );
        await processItem(session, item, source, true);
        session.items.push(item);
        restoredItemIds.push(item.id);
      }
    }
    enrichSession(session);

    sendJson(res, 200, {
      ok: true,
      removedItemIds: removedItemIds,
      removedCandidateIds: [entry.mergedCandidateId],
      restoredItemIds: restoredItemIds,
      restoredCandidateIds: restoredCandidateIds,
      items: session.items.map(function (item) {
        return publicItem(session, item);
      }),
      candidates: session.candidates.map(function (candidate) {
        return publicCandidate(session, candidate);
      }),
      canUndoMerge: mergeUndoCount(session) > 0,
      mergeUndoCount: mergeUndoCount(session),
      summary: summarize(session)
    });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[unmerge]', err);
      fail(res, 500, 'UNMERGE_FAILED', '撤销合并失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleSaveOcrDict(req, res) {
  try {
    const body = await readJson(req);
    const nameJa = cleanMetaText(body.nameJa, 160);
    if (!nameJa) {
      fail(res, 400, 'INVALID_DICT', '标准日文名不能为空');
      return;
    }
    const payload = {
      nameJa: nameJa,
      nameZh: cleanMetaText(body.nameZh, 160),
      character: cleanMetaText(body.character, 40),
      category: cleanMetaText(body.category, 60),
      aliases: cleanMetaText(body.aliases, 300),
      source: 'cutout_tool'
    };
    const controller = new AbortController();
    const timer = setTimeout(function () {
      controller.abort();
    }, 3000);
    let response;
    let data;
    try {
      response = await fetch(ADMIN_URL + '/api/ocr-dict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      data = await response.json().catch(function () {
        return {};
      });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok || !data || data.ok === false) {
      fail(
        res,
        502,
        'DICT_SAVE_FAILED',
        (data && data.error) || '无法保存到后台校正词库（请确认后台 8765 已启动）'
      );
      return;
    }
    let sampleSaved = false;
    try {
      const sampleSessionId = cleanMetaText(body.sessionId, 64);
      const sampleItemId = cleanMetaText(body.itemId, 20);
      if (
        activeSession &&
        sampleSessionId === activeSession.id &&
        sampleItemId
      ) {
        const sampleItem = activeSession.items.find(function (item) {
          return item.id === sampleItemId;
        });
        if (sampleItem) {
          const samplePayload = await buildRecognitionSamplePayload(activeSession, sampleItem, {
            nameJa: nameJa,
            nameZh: cleanMetaText(body.nameZh, 160) || sampleItem.name || '',
            character: payload.character,
            category: payload.category,
            priceJpy: cleanMetaText(body.priceJpy, 40) || sampleItem.priceJpy || ''
          });
          if (samplePayload) sampleSaved = await postRecognitionSamples([samplePayload]);
        }
      }
    } catch (sampleErr) {
      sampleSaved = false;
    }
    backendMetaCache = null;
    sendJson(res, 200, { ok: true, entry: data.entry || null, sampleSaved: sampleSaved });
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[ocr-dict]', err && err.message ? err.message : err);
      fail(res, 502, 'DICT_SAVE_FAILED', '无法保存到后台校正词库（请确认后台 8765 已启动）');
    }
  }
}

async function handleExport(req, res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  busy = true;
  try {
    const session = requireSession(sid);
    const body = await readJson(req);
    const background = body.background || 'transparent';
    if (background !== 'transparent' && background !== 'white') {
      throw httpError(400, 'INVALID_BACKGROUND', '导出格式只能是透明底或白底');
    }
    if (!Array.isArray(body.ids) || !body.ids.length) {
      throw httpError(400, 'NO_SELECTION', '还没有选择要导出的商品');
    }
    const wanted = new Set(body.ids.map(String));
    const selected = session.items
      .filter(function (item) {
        return wanted.has(item.id);
      })
      .sort(function (a, b) {
        return a.seq - b.seq;
      });
    if (!selected.length) {
      throw httpError(400, 'NO_SELECTION', '还没有选择要导出的商品');
    }
    const notReady = selected.filter(function (item) {
      return !item.cutPath || item.error;
    });
    if (notReady.length) {
      throw httpError(
        409,
        'ITEM_NOT_READY',
        '第 ' + notReady.map(function (item) { return item.seq; }).join('、') + ' 个商品抠图未完成，无法导出'
      );
    }
    const metadata = buildExportMetadata(body.metadata, selected);

    const staging = path.join(OUTPUT_DIR, '.partial-' + makeId());
    await fsp.mkdir(staging, { recursive: true });
    try {
      const files = [];
      await mapLimit(selected, 2, async function (item, index) {
        const name = String(index + 1).padStart(2, '0') + '.png';
        const dest = path.join(staging, name);
        let pipeline = sharp(item.cutPath);
        if (background === 'white') {
          pipeline = pipeline.flatten({ background: '#ffffff' });
        }
        const info = await pipeline.png({ compressionLevel: 9 }).toFile(dest);
        files.push({
          name: name,
          itemId: item.id,
          seq: item.seq,
          preserveBase: !!item.preserveBase,
          width: info.width,
          height: info.height
        });
      });
      files.sort(function (a, b) {
        return a.seq - b.seq;
      });
      const manifest = {
        format: 'mengwuji-cutout-export',
        version: 1,
        exportedAt: new Date().toISOString(),
        background: background,
        namePrefix: metadata.namePrefix,
        characterMode: metadata.characterMode,
        uniformCharacter: metadata.uniformCharacter,
        categoryMode: metadata.categoryMode,
        uniformCategory: metadata.uniformCategory,
        uniformNameSuffix: metadata.uniformNameSuffix,
        uniformPriceJpy: metadata.uniformPriceJpy,
        items: files.map(function (file) {
          const itemMeta = metadata.items[file.itemId] || {
            suffix: '',
            name: '',
            nameJa: '',
            character: '',
            category: '',
            priceJpy: null
          };
          return {
            file: file.name,
            seq: file.seq,
            suffix: itemMeta.suffix,
            name: itemMeta.name,
            nameJa: itemMeta.nameJa,
            character: itemMeta.character,
            category: itemMeta.category,
            priceJpy: itemMeta.priceJpy,
            preserveBase: !!file.preserveBase,
            width: file.width,
            height: file.height
          };
        })
      };
      await fsp.writeFile(
        path.join(staging, 'manifest.json'),
        JSON.stringify(manifest, null, 2) + '\n',
        'utf8'
      );

      const finalDir = path.join(OUTPUT_DIR, makeId());
      await fsp.rename(staging, finalDir);
      // 导出确认入库：把本次每张导出商品的裁切图 + 最终字段写入识别样本库（滚动更新）。
      try {
        const samplePayloads = [];
        for (const item of selected) {
          const itemMeta = metadata.items[item.id] || {};
          const samplePayload = await buildRecognitionSamplePayload(session, item, {
            nameJa: itemMeta.nameJa || '',
            nameZh: itemMeta.suffix || '',
            character: itemMeta.character || '',
            category: itemMeta.category || '',
            priceJpy:
              itemMeta.priceJpy === null || itemMeta.priceJpy === undefined
                ? ''
                : String(itemMeta.priceJpy)
          });
          if (samplePayload) samplePayloads.push(samplePayload);
        }
        if (samplePayloads.length) {
          const saved = await postRecognitionSamples(samplePayloads);
          if (saved) backendMetaCache = null;
        }
      } catch (sampleErr) {
        // 样本库写入失败不影响导出结果。
      }
      sendJson(res, 200, {
        ok: true,
        format: background,
        folder: finalDir,
        relativeFolder: path.relative(ROOT, finalDir),
        count: files.length,
        manifest: 'manifest.json',
        files: files
      });
    } catch (err) {
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch (cleanupErr) {
        // 尽力清理半成品。
      }
      throw err;
    }
  } catch (err) {
    if (err.status) {
      fail(res, err.status, err.code, err.message);
    } else {
      console.error('[export]', err);
      fail(res, 500, 'EXPORT_FAILED', '导出失败：' + (err.message || '未知原因'));
    }
  } finally {
    busy = false;
  }
}

async function handleDelete(res, sid) {
  if (busy) {
    fail(res, 409, 'BUSY', '正在处理，请稍候再试');
    return;
  }
  if (activeSession && activeSession.id === sid) {
    try {
      fs.rmSync(activeSession.dir, { recursive: true, force: true });
    } catch (err) {
      // 删除失败不影响结果。
    }
    activeSession = null;
  }
  sendJson(res, 200, { ok: true });
}

// ---------- routing ----------

async function handleRequest(req, res) {
  let url;
  try {
    url = new URL(req.url, 'http://127.0.0.1:' + PORT);
  } catch (err) {
    fail(res, 400, 'BAD_REQUEST', '请求地址无效');
    return;
  }
  const pathname = url.pathname;
  const method = req.method;

  if (!originAllowed(req)) {
    fail(res, 403, 'ORIGIN_FORBIDDEN', '拒绝来自其他页面的请求');
    return;
  }

  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    await sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
    return;
  }
  if (method === 'GET' && pathname === '/app.css') {
    await sendFile(res, path.join(PUBLIC_DIR, 'app.css'));
    return;
  }
  if (method === 'GET' && pathname === '/app.js') {
    await sendFile(res, path.join(PUBLIC_DIR, 'app.js'));
    return;
  }
  if (pathname === '/favicon.ico') {
    res.writeHead(204, baseHeaders());
    res.end();
    return;
  }

  const workMatch = pathname.match(
    /^\/work\/([a-z0-9-]{10,64})\/(source\.png|crops\/r\d{1,3}\.png|cut\/r\d{1,3}\.png|previews\/r\d{1,3}\.png)$/i
  );
  if (method === 'GET' && workMatch) {
    const sid = workMatch[1];
    if (!activeSession || activeSession.id !== sid) {
      fail(res, 404, 'NOT_FOUND', '文件不存在');
      return;
    }
    const filePath = path.resolve(activeSession.dir, workMatch[2]);
    if (!filePath.startsWith(activeSession.dir + path.sep)) {
      fail(res, 404, 'NOT_FOUND', '文件不存在');
      return;
    }
    await sendFile(res, filePath);
    return;
  }

  if (method === 'POST' && pathname === '/api/analyze') {
    await handleAnalyze(req, res);
    return;
  }
  if (method === 'POST' && pathname === '/api/page-images') {
    await handlePageImages(req, res);
    return;
  }
  const pageImageMatch = pathname.match(/^\/api\/page-images\/([a-f0-9]{24})$/i);
  if (method === 'GET' && pageImageMatch) {
    handleCachedPageImage(req, res, pageImageMatch[1]);
    return;
  }
  if (method === 'GET' && pathname === '/api/backend-meta') {
    await handleBackendMeta(res);
    return;
  }
  if (method === 'POST' && pathname === '/api/ocr-dict') {
    await handleSaveOcrDict(req, res);
    return;
  }

  const sessionMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})$/i);
  const regionsMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/regions$/i);
  const exportMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/export$/i);
  const activateMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/activate$/i);
  const deactivateMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/deactivate$/i);
  const mergeMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/merge$/i);
  const unmergeMatch = pathname.match(/^\/api\/sessions\/([a-z0-9-]{10,64})\/unmerge$/i);
  const preserveBaseMatch = pathname.match(
    /^\/api\/sessions\/([a-z0-9-]{10,64})\/items\/([a-z0-9_-]{1,20})\/preserve-base$/i
  );

  if (method === 'GET' && sessionMatch) {
    await handleGetSession(res, sessionMatch[1]);
    return;
  }
  if (method === 'POST' && regionsMatch) {
    await handleAddRegion(req, res, regionsMatch[1]);
    return;
  }
  if (method === 'POST' && activateMatch) {
    await handleActivateCandidates(req, res, activateMatch[1]);
    return;
  }
  if (method === 'POST' && deactivateMatch) {
    await handleDeactivateCandidates(req, res, deactivateMatch[1]);
    return;
  }
  if (method === 'POST' && mergeMatch) {
    await handleMergeCandidates(req, res, mergeMatch[1]);
    return;
  }
  if (method === 'POST' && unmergeMatch) {
    await handleUnmergeCandidates(req, res, unmergeMatch[1]);
    return;
  }
  if (method === 'POST' && preserveBaseMatch) {
    await handleSetPreserveBase(req, res, preserveBaseMatch[1], preserveBaseMatch[2]);
    return;
  }
  if (method === 'POST' && exportMatch) {
    await handleExport(req, res, exportMatch[1]);
    return;
  }
  if (method === 'DELETE' && sessionMatch) {
    await handleDelete(res, sessionMatch[1]);
    return;
  }

  fail(res, 404, 'NOT_FOUND', '页面不存在');
}

const server = http.createServer(function (req, res) {
  handleRequest(req, res).catch(function (err) {
    console.error('[server]', err);
    if (!res.headersSent) {
      fail(res, 500, 'INTERNAL', '服务器处理失败：' + (err.message || '未知原因'));
    } else {
      res.destroy();
    }
  });
});

server.on('error', function (err) {
  if (err.code === 'EADDRINUSE') {
    console.error('端口 ' + PORT + ' 已被占用。');
    console.error('请关闭已经运行的抠图工具，或临时设置 CUTOUT_PORT=其他端口后再启动。');
  } else {
    console.error('抠图工具启动失败：' + err.message);
  }
  process.exit(1);
});

server.listen(PORT, HOST, function () {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const url = 'http://127.0.0.1:' + PORT + '/';
  console.log('萌物集 · 抠图小工具已启动');
  console.log('   地址：' + url);
  console.log('   输出目录：' + OUTPUT_DIR);
  console.log('   关闭此窗口或按 Ctrl+C 即可停止工具');
  if (process.env.CUTOUT_NO_OPEN !== '1' && process.platform === 'win32') {
    try {
      const child = spawn('cmd.exe', ['/c', 'start', '', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true
      });
      child.unref();
    } catch (err) {
      // 自动打开失败时，用户可手动访问上面的地址。
    }
  }
});

process.on('SIGINT', function () {
  if (activeSession) {
    try {
      fs.rmSync(activeSession.dir, { recursive: true, force: true });
    } catch (err) {
      // 尽力清理，启动时还会统一清空。
    }
  }
  process.exit(0);
});
