// 萌物集本地图鉴后台。启动：node admin/server.js
// 打开 http://127.0.0.1:8765/ 上传图片、编辑单品、导出小程序数据。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { URL } = require('url');
const db = require('./db');
const { getLanIp } = require('./network');
const { build } = require('../scripts/build-user-items');
const { runImport } = require('../scripts/import-2026');
const { optimizeAll } = require('../scripts/optimize-images');
const { cutoutBuffer, TRANSPARENT_INPUT } = require('./cutout');
const monitor = require('./sanx-monitor');
const backlog = require('./sanx-backlog');
const topicWorkspace = require('./topic-workspace');
const packFlow = require('./pack-flow');
const cutoutImport = require('./cutout-import');
const workbenchApi = require('./workbench-api');
const { createCloudSync } = require('./cloud-sync');

const LAN_IP = getLanIp();
const HOST = process.env.MWJ_HOST || '0.0.0.0';
const PORT = Number(process.env.MWJ_PORT) || 8765;
const ASSET_BASE = (
  process.env.MWJ_ASSET_BASE || 'http://' + LAN_IP + ':' + PORT
).replace(/\/+$/, '');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const PENDING_DIR = path.join(__dirname, 'pending');
const MAX_BODY = 30 * 1024 * 1024;
const ENV_FILE = path.join(__dirname, '.env');

// 只检查 admin/.env 里是否填了 COS 配置，不解析、不保存密钥。
function detectCloudConfig() {
  try {
    const text = fs.readFileSync(ENV_FILE, 'utf8');
    return (
      /^COS_BUCKET\s*=\s*\S/m.test(text) &&
      /^COS_REGION\s*=\s*\S/m.test(text) &&
      /^COS_SECRET_ID\s*=\s*\S/m.test(text) &&
      /^COS_SECRET_KEY\s*=\s*\S/m.test(text)
    );
  } catch (err) {
    return false;
  }
}
const CLOUD_CONFIGURED = detectCloudConfig();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function sendFile(res, filePath, noStore) {
  fs.stat(filePath, function (err, stat) {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control':
        noStore || ext === '.html' ? 'no-store' : 'public, max-age=3600'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function readBody(req) {
  return new Promise(function (resolve, reject) {
    const chunks = [];
    let size = 0;
    req.on('data', function (chunk) {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error('上传文件超过 30MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', function () {
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function readJson(req) {
  return readBody(req).then(function (buf) {
    if (!buf.length) return {};
    return JSON.parse(buf.toString('utf8'));
  });
}

function safeFileName(name) {
  const base = path.basename(String(name || 'image'));
  const cleaned = base.replace(/[^\w.\-一-龥]+/g, '_');
  return cleaned.slice(-80) || 'image';
}

const UPLOAD_FORMAT_EXT = {
  jpeg: '.jpg',
  png: '.png',
  webp: '.webp',
  gif: '.gif'
};

async function saveUpload(buffer, originalName, contentType) {
  // 按真实图片内容判断格式，不信任文件名后缀/Content-Type（网页抓取的图片可能没有后缀或类型不准）。
  let output = buffer;
  let format = '';
  try {
    const meta = await sharp(buffer).metadata();
    format = String(meta.format || '').toLowerCase();
  } catch (err) {
    throw new Error('不是可识别的图片（支持 JPG / PNG / WebP / GIF）');
  }
  if (!UPLOAD_FORMAT_EXT[format]) {
    // AVIF / HEIF / TIFF / SVG 等浏览器可保存但后台流程不直接支持的格式，统一转成 PNG 保存。
    try {
      output = await sharp(buffer).rotate().png().toBuffer();
      format = 'png';
    } catch (err) {
      throw new Error('图片格式不支持，请换成 JPG / PNG / WebP 图片');
    }
  }
  const dir = path.join(UPLOAD_DIR, 'manual');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = Date.now() + '-' + crypto.randomBytes(4).toString('hex');
  const originalFile = stamp + UPLOAD_FORMAT_EXT[format];
  fs.writeFileSync(path.join(dir, originalFile), output);

  // 数据库记录原图路径；导出时由 image-map 换成包内压缩 JPG。
  return '/uploads/manual/' + originalFile;
}

function resolveLocalUpload(url) {
  if (!url || typeof url !== 'string' || url.indexOf('/uploads/') !== 0) {
    throw new Error('只支持本机上传的图片，请先上传单品图');
  }
  const rel = decodeURIComponent(url.slice('/uploads/'.length).split('?')[0]);
  const root = path.resolve(UPLOAD_DIR);
  const filePath = path.resolve(UPLOAD_DIR, rel);
  if (filePath.indexOf(root + path.sep) !== 0) {
    throw new Error('图片路径不合法');
  }
  if (filePath.indexOf(path.join(root, 'optimized') + path.sep) === 0) {
    throw new Error('不能对已优化图片抠图，请使用上传的原图');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error('找不到这张图片，请重新上传');
  }
  return filePath;
}

async function saveCutout(url) {
  const source = resolveLocalUpload(url);
  const base = path
    .basename(source, path.extname(source))
    .replace(/[^\w.\-一-龥]+/g, '_')
    .slice(-60) || 'image';
  const dir = path.join(UPLOAD_DIR, 'cutout');
  fs.mkdirSync(dir, { recursive: true });
  const name = base + '-cutout-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex') + '.png';
  const result = await cutoutBuffer(await fs.promises.readFile(source));
  await fs.promises.writeFile(path.join(dir, name), result.buffer);
  await optimizeAll();
  cloudSync.schedule('cutout');
  return {
    url: '/uploads/cutout/' + name,
    stats: result.stats,
    warning: result.warning
  };
}

function autoBuild() {
  const result = build();
  cloudSync.schedule('autoBuild');
  return { series: result.series, items: result.items };
}

// 自动同步只上传、不重写 user-items.js；成功后再由主进程 build() 一次，
// 让新的云存储基址写进导出文件，也不会再次触发同步。
const cloudSync = createCloudSync({
  enabled: CLOUD_CONFIGURED,
  debounceMs: 1200,
  onSuccess: function () {
    const result = build();
    console.log(
      '[cloud-sync] 云存储图片已同步，导出 ' +
        result.series +
        ' 个系列 / ' +
        result.items +
        ' 个单品'
    );
  }
});

function safeSlug(value) {
  return (
    String(value || 'unknown')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/^_+|_+$/g, '') || 'unknown'
  );
}

function pendingAssetPath(pending, kind) {
  const map = {
    original: pending.originalLocal,
    cutout: pending.cutoutLocal,
    upload: pending.uploadLocal,
    cover: pending.coverLocal
  };
  const rel = map[kind];
  if (!rel) {
    const err = new Error('图片不存在');
    err.code = 'ASSET_MISSING';
    throw err;
  }
  const normalized = String(rel).replace(/\\/g, '/');
  const root = path.resolve(PENDING_DIR);
  const full = path.resolve(__dirname, normalized);
  if (normalized.indexOf('pending/') !== 0 || (full !== root && full.indexOf(root + path.sep) !== 0)) {
    const err = new Error('图片路径不合法');
    err.code = 'ASSET_INVALID';
    throw err;
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    const err = new Error('图片不存在');
    err.code = 'ASSET_MISSING';
    throw err;
  }
  return full;
}

function pendingAssetUrl(pending, kind) {
  const map = {
    original: pending.originalLocal,
    cutout: pending.cutoutLocal,
    upload: pending.uploadLocal,
    cover: pending.coverLocal
  };
  if (!map[kind]) return '';
  return (
    '/api/pending/asset?id=' +
    encodeURIComponent(pending.id) +
    '&kind=' +
    encodeURIComponent(kind)
  );
}

function serializePending(pending) {
  const out = Object.assign({}, pending);
  delete out.originalLocal;
  delete out.cutoutLocal;
  delete out.uploadLocal;
  delete out.coverLocal;
  delete out.originalSha1;
  out.assetUrls = {
    original: pendingAssetUrl(pending, 'original'),
    cutout: pendingAssetUrl(pending, 'cutout'),
    upload: pendingAssetUrl(pending, 'upload'),
    cover: pendingAssetUrl(pending, 'cover')
  };
  if (pending.topicSlug) {
    const topic = db.getTopicQueue(pending.topicSlug);
    out.topicTitle = topic ? topic.title : '';
  }
  return out;
}

async function validateImageBuffer(buffer) {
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

function cleanupPendingAssets(slug) {
  if (!slug || db.countPendingBySlug(slug) > 0) return;
  const root = path.resolve(PENDING_DIR);
  const dir = path.resolve(root, safeSlug(slug));
  if (dir.indexOf(root + path.sep) !== 0) return;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.warn('待审核图片清理失败：' + err.message);
  }
}

function validateApproval(pending, body) {
  const name = String(body.name !== undefined ? body.name : pending.name || '').trim();
  if (!name) throw new Error('单品名称不能为空');
  const seriesId = body.seriesId || pending.seriesId;
  const series = seriesId ? db.getSeries(seriesId) : null;
  if (!series) throw new Error('请选择归属系列');
  const character = String(
    body.character !== undefined ? body.character : pending.character || ''
  ).trim();
  if (!character) throw new Error('请选择主角色');
  const category = String(
    body.category !== undefined ? body.category : pending.category || series.category || ''
  ).trim();
  if (!category) throw new Error('请选择商品类型（类型需先在「类型管理」中创建）');
  if (!db.categoryExists(category)) {
    throw new Error('类型「' + category + '」不存在，请先在「类型管理」中创建');
  }
  const placeholder = body.placeholder === true || body.placeholder === 1;
  if (pending.originalKind === 'group_poster' && !placeholder && pending.coverSource === 'auto_cutout') {
    const err = new Error(
      '合集图自动抠图只能预览，不能直接作为单品封面；请上传替换图、重新抠图或使用占位卡'
    );
    err.code = 'GROUP_POSTER_COVER';
    throw err;
  }
  if (!placeholder && !pending.coverLocal) {
    throw new Error('审核通过前需要确认封面图，或改为占位卡');
  }
  return { name: name, seriesId: seriesId, series: series, category: category, placeholder: placeholder };
}

async function approvePendingDraft(id, body) {
  const pending = db.getPendingCandidate(id || '');
  if (!pending) {
    const err = new Error('待审核记录不存在');
    err.code = 'PENDING_NOT_FOUND';
    throw err;
  }
  const input = body && typeof body === 'object' ? body : {};
  const checked = validateApproval(pending, input);

  let imageUrl = '';
  let publishedPath = '';
  if (!checked.placeholder) {
    const sourcePath = pendingAssetPath(pending, 'cover');
    const png = await sharp(await fs.promises.readFile(sourcePath))
      .rotate()
      .resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const dir = path.join(UPLOAD_DIR, 'cutout');
    fs.mkdirSync(dir, { recursive: true });
    const fileName = pending.id + '-approved-' + Date.now() + '.png';
    publishedPath = path.join(dir, fileName);
    fs.writeFileSync(publishedPath, png);
    imageUrl = '/uploads/cutout/' + fileName;
  }

  let item;
  try {
    item = db.approvePendingCandidate(pending.id, Object.assign({}, input, {
      name: checked.name,
      seriesId: checked.seriesId,
      category: checked.category,
      image: imageUrl,
      imageStatus: checked.placeholder
        ? 'placeholder'
        : pending.coverSource === 'manual_upload'
          ? 'manual_upload'
          : 'cutout_approved',
      imageType: checked.placeholder ? 'placeholder' : 'single_item',
      imageNote: checked.placeholder ? '待补单品图' : '审核确认封面',
      isPlaceholder: checked.placeholder,
      placeholder: checked.placeholder,
      coverSource: checked.placeholder ? 'placeholder' : pending.coverSource,
      sourceUrl: input.sourceUrl !== undefined ? input.sourceUrl : pending.sourceUrl,
      groupImage: ''
    }));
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

  cleanupPendingAssets(pending.seriesSlug);
  try {
    packFlow.syncLegacyPack(pending.seriesSlug);
  } catch (syncErr) {
    console.warn('同步旧专题包状态失败：' + syncErr.message);
  }
  return item;
}

function pendingErrorStatus(err) {
  if (err.status) return err.status;
  if (
    err.code === 'PENDING_NOT_FOUND' ||
    err.code === 'ASSET_MISSING' ||
    err.code === 'WORKSPACE_NOT_FOUND' ||
    err.code === 'ITEM_NOT_FOUND'
  ) {
    return 404;
  }
  if (err.code === 'ASSET_INVALID') return 403;
  if (err.code === 'GROUP_POSTER_COVER' || err.code === 'TRANSPARENT_INPUT') return 422;
  if (err.code === 'SYNC_LOCKED' || err.code === 'SYNC_RUNNING') return 409;
  if (
    err.code === 'BACKLOG_RUNNING' ||
    err.code === 'TOPIC_NOT_CLEARED' ||
    err.code === 'WORKSPACE_EXISTS' ||
    err.code === 'ITEM_LOCKED'
  ) {
    return 409;
  }
  if (err.code === 'TOPIC_QUEUE_EMPTY' || err.code === 'TOPIC_NOT_FOUND') return 404;
  if (err.code === 'SAME_AS_ORIGINAL') return 409;
  return 400;
}

function activeWorkspaceSlug() {
  const active = db.getActiveTopic();
  if (!active) {
    const err = new Error('当前没有 active 专题，请先发放下一个专题');
    err.code = 'WORKSPACE_NOT_FOUND';
    err.status = 404;
    throw err;
  }
  return active.slug;
}

function sendWorkspaceError(res, err) {
  return sendJson(res, pendingErrorStatus(err), {
    ok: false,
    error: err.message || '专题工作区操作失败',
    code: err.code || ''
  });
}

function handleApi(req, res, url) {
  return workbenchApi
    .handle(req, res, url, {
      sendJson: sendJson,
      sendFile: sendFile,
      readJson: readJson,
      readBody: readBody,
      optimizeAll: optimizeAll,
      autoBuild: autoBuild,
      UPLOAD_DIR: UPLOAD_DIR
    })
    .then(function (handled) {
      if (handled) return null;
      return handleLegacyApi(req, res, url);
    })
    .catch(function (err) {
      if (res.headersSent) return null;
      return sendJson(res, 500, {
        ok: false,
        error: err.message || '工作台接口异常',
        code: err.code || ''
      });
    });
}

function handleLegacyApi(req, res, url) {
  const route = url.pathname;

  if (route === '/api/state' && req.method === 'GET') {
    const data = db.allData();
    data.assetBase = ASSET_BASE;
    return sendJson(res, 200, Object.assign({ ok: true }, data));
  }

  if (route === '/api/pending' && req.method === 'GET') {
    const pending = db.listPendingCandidates().map(serializePending);
    return sendJson(res, 200, {
      ok: true,
      pending: pending,
      count: pending.length,
      sync: monitor.syncState(),
      backlog: backlog.backlogState()
    });
  }

  if (route === '/api/pending/asset' && req.method === 'GET') {
    try {
      const pending = db.getPendingCandidate(url.searchParams.get('id') || '');
      if (!pending) {
        const err = new Error('待审核记录不存在');
        err.code = 'PENDING_NOT_FOUND';
        throw err;
      }
      const kind = url.searchParams.get('kind') || '';
      if (['original', 'cutout', 'upload', 'cover'].indexOf(kind) < 0) {
        const err = new Error('图片类型不合法');
        err.code = 'ASSET_INVALID';
        throw err;
      }
      return sendFile(res, pendingAssetPath(pending, kind), true);
    } catch (err) {
      return sendJson(res, pendingErrorStatus(err), {
        ok: false,
        error: err.message,
        code: err.code || ''
      });
    }
  }

  if (route === '/api/pending/sync' && req.method === 'POST') {
    if (monitor.syncState().running) {
      return sendJson(res, 202, { ok: true, running: true, sync: monitor.syncState() });
    }
    monitor.runSanxMonitor().catch(function (err) {
      console.warn('后台巡检失败：' + err.message);
    });
    return sendJson(res, 202, { ok: true, started: true, sync: monitor.syncState() });
  }

  if (route === '/api/pending/sync' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, sync: monitor.syncState() });
  }

  if (route === '/api/pending/backlog' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, backlog: backlog.backlogState() });
  }

  if (route === '/api/pending/backlog/scan' && req.method === 'POST') {
    if (backlog.scanState().running) {
      return sendJson(res, 202, {
        ok: true,
        running: true,
        backlog: backlog.backlogState()
      });
    }
    backlog.scanTopicQueue().catch(function (err) {
      console.warn('专题列表扫描失败：' + err.message);
    });
    return sendJson(res, 202, {
      ok: true,
      started: true,
      backlog: backlog.backlogState()
    });
  }

  if (route === '/api/pending/backlog/next' && req.method === 'POST') {
    return (async function () {
      try {
        const result = await backlog.releaseNextTopic();
        return sendJson(
          res,
          200,
          Object.assign({ ok: true, backlog: backlog.backlogState() }, result)
        );
      } catch (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || '',
          backlog: backlog.backlogState()
        });
      }
    })();
  }

  if (route === '/api/pending/backlog/skip' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const topic = backlog.skipTopic((body && body.slug) || '');
        return sendJson(res, 200, {
          ok: true,
          topic: topic,
          backlog: backlog.backlogState()
        });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || '',
          backlog: backlog.backlogState()
        });
      });
  }

  if (route === '/api/pending/backlog/workspace' && req.method === 'GET') {
    try {
      const active = db.getActiveTopic();
      const ws = active ? topicWorkspace.loadWorkspace(active.slug) : null;
      return sendJson(res, 200, {
        ok: true,
        slug: active ? active.slug : '',
        workspace: ws ? topicWorkspace.serialize(ws) : null
      });
    } catch (err) {
      return sendWorkspaceError(res, err);
    }
  }

  if (route === '/api/pending/backlog/workspace/asset' && req.method === 'GET') {
    try {
      const slug = url.searchParams.get('slug') || '';
      const filePath = topicWorkspace.assetPath(
        slug,
        url.searchParams.get('id') || '',
        url.searchParams.get('kind') || ''
      );
      return sendFile(res, filePath, true);
    } catch (err) {
      return sendWorkspaceError(res, err);
    }
  }

  if (route === '/api/pending/backlog/workspace/series' && req.method === 'POST') {
    return readJson(req)
      .then(async function (body) {
        const slug = activeWorkspaceSlug();
        const result = topicWorkspace.saveSeriesFromWorkspace(slug, body || {});
        await optimizeAll();
        const buildInfo = autoBuild();
        return sendJson(res, 200, {
          ok: true,
          series: result.series,
          workspace: result.workspace,
          build: buildInfo
        });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/settings' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const workspace = topicWorkspace.updateSettings(activeWorkspaceSlug(), body || {});
        return sendJson(res, 200, { ok: true, workspace: workspace });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/item/meta' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const workspace = topicWorkspace.updateItemMeta(activeWorkspaceSlug(), body || {});
        return sendJson(res, 200, { ok: true, workspace: workspace });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/item/upload' && req.method === 'POST') {
    const itemId = url.searchParams.get('id') || '';
    const name = url.searchParams.get('name') || 'upload';
    return readBody(req)
      .then(function (buffer) {
        return topicWorkspace.uploadItem(activeWorkspaceSlug(), itemId, buffer, name);
      })
      .then(function (workspace) {
        return sendJson(res, 200, { ok: true, workspace: workspace });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/item/cutout' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        return topicWorkspace.cutoutItem(activeWorkspaceSlug(), body || {});
      })
      .then(function (result) {
        return sendJson(res, 200, {
          ok: true,
          workspace: result.workspace,
          warning: result.warning || '',
          stats: result.stats || null
        });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/item/box' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        return topicWorkspace.boxItem(activeWorkspaceSlug(), body || {});
      })
      .then(function (result) {
        return sendJson(res, 200, {
          ok: true,
          workspace: result.workspace,
          warning: result.warning || '',
          stats: result.stats || null,
          crop: result.crop || null
        });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/submit' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const result = topicWorkspace.submitItems(activeWorkspaceSlug(), body || {});
        return sendJson(res, 200, result);
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/pending/backlog/workspace/finish' && req.method === 'POST') {
    return readJson(req)
      .then(function () {
        const slug = activeWorkspaceSlug();
        const result = topicWorkspace.finishWorkspace(slug);
        return sendJson(res, 200, {
          ok: true,
          removed: result.removed,
          backlog: backlog.backlogState()
        });
      })
      .catch(function (err) {
        return sendWorkspaceError(res, err);
      });
  }

  if (route === '/api/cutout-import/packages' && req.method === 'GET') {
    try {
      return sendJson(res, 200, {
        ok: true,
        packages: cutoutImport.listPackages(),
        maxImport: cutoutImport.MAX_IMPORT
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (route === '/api/cutout-import' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        return cutoutImport.importPackage((body && body.folder) || '');
      })
      .then(function (result) {
        return sendJson(res, 200, result);
      })
      .catch(function (err) {
        return sendJson(res, err.status || 400, {
          ok: false,
          error: err.message || '导入失败'
        });
      });
  }

  if (route === '/api/cutout-import/delete' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const result = cutoutImport.deletePackage((body && body.folder) || '');
        return sendJson(res, 200, result);
      })
      .catch(function (err) {
        return sendJson(res, err.status || 400, {
          ok: false,
          error: err.message || '删除导出包失败'
        });
      });
  }

  if (route === '/api/pending/save' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const pending = db.getPendingCandidate(body.id || '');
        if (!pending) {
          const err = new Error('待审核记录不存在');
          err.code = 'PENDING_NOT_FOUND';
          throw err;
        }
        if (body.seriesId && !db.getSeries(body.seriesId)) {
          throw new Error('归属系列不存在');
        }
        if (body.category && !db.categoryExists(body.category)) {
          throw new Error('类型不存在，请先在「类型管理」中创建');
        }
        const updated = db.updatePendingCandidate(pending.id, body);
        return sendJson(res, 200, { ok: true, pending: serializePending(updated) });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/upload' && req.method === 'POST') {
    const id = url.searchParams.get('id') || '';
    const originalName = safeFileName(url.searchParams.get('name') || 'image');
    return readBody(req)
      .then(async function (buf) {
        if (!buf.length) throw new Error('文件为空');
        const pending = db.getPendingCandidate(id);
        if (!pending) {
          const err = new Error('待审核记录不存在');
          err.code = 'PENDING_NOT_FOUND';
          throw err;
        }
        const info = await validateImageBuffer(buf);
        const digest = crypto.createHash('sha1').update(buf).digest('hex');
        if (pending.originalSha1 && digest === pending.originalSha1) {
          const err = new Error('这张图与缓存的官网原图相同，不能直接用官网原图冒充单品封面');
          err.code = 'SAME_AS_ORIGINAL';
          throw err;
        }
        const slug = safeSlug(pending.seriesSlug);
        const dir = path.join(PENDING_DIR, slug);
        fs.mkdirSync(dir, { recursive: true });
        const fileName =
          pending.id + '-manual-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex') + '.' + info.format;
        fs.writeFileSync(path.join(dir, fileName), buf);
        const rel = path.posix.join('pending', slug, fileName);
        const updated = db.setPendingCover(pending.id, {
          uploadLocal: rel,
          coverLocal: rel,
          coverSource: 'manual_upload',
          cutoutLocal: '',
          cutoutWarning: ''
        });
        return sendJson(res, 200, { ok: true, pending: serializePending(updated), uploadName: originalName });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/cutout' && req.method === 'POST') {
    return readJson(req)
      .then(async function (body) {
        const pending = db.getPendingCandidate(body.id || '');
        if (!pending) {
          const err = new Error('待审核记录不存在');
          err.code = 'PENDING_NOT_FOUND';
          throw err;
        }
        const source = body.source === 'upload' ? 'upload' : 'original';
        const sourcePath =
          source === 'upload'
            ? pending.uploadLocal
              ? pendingAssetPath(pending, 'upload')
              : ''
            : pending.originalLocal
              ? pendingAssetPath(pending, 'original')
              : '';
        if (!sourcePath) {
          throw new Error(source === 'upload' ? '请先上传替换图' : '找不到官网原图');
        }
        const result = await cutoutBuffer(await fs.promises.readFile(sourcePath), {
          maxSide: 2000
        });
        const slug = safeSlug(pending.seriesSlug);
        const dir = path.join(PENDING_DIR, slug);
        fs.mkdirSync(dir, { recursive: true });
        const fileName = pending.id + '-cutout-' + Date.now() + '.png';
        fs.writeFileSync(path.join(dir, fileName), result.buffer);
        const rel = path.posix.join('pending', slug, fileName);
        let warning = result.warning || '';
        if (source === 'original' && pending.originalKind === 'group_poster') {
          warning = (warning ? warning + '；' : '') + '合集图抠图草稿，禁止直接作为单品封面';
        }
        const updated = db.setPendingCover(pending.id, {
          cutoutLocal: rel,
          cutoutWarning: warning,
          coverLocal: rel,
          coverSource:
            source === 'upload' || pending.sourceType === 'cutout_tool'
              ? 'manual_cutout'
              : 'auto_cutout'
        });
        return sendJson(res, 200, {
          ok: true,
          pending: serializePending(updated),
          stats: result.stats,
          warning: warning || null
        });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/placeholder' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const updated = db.setPendingCover(body.id || '', {
          coverLocal: '',
          coverSource: 'placeholder'
        });
        if (!updated) {
          const err = new Error('待审核记录不存在');
          err.code = 'PENDING_NOT_FOUND';
          throw err;
        }
        return sendJson(res, 200, { ok: true, pending: serializePending(updated) });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/approve' && req.method === 'POST') {
    return readJson(req)
      .then(async function (body) {
        const item = await approvePendingDraft(body.id || '', body);
        let buildResult = null;
        let buildError = '';
        try {
          await optimizeAll();
          buildResult = autoBuild();
        } catch (err) {
          buildError = err.message;
          console.warn('审核通过后导出失败：' + err.message);
        }
        return sendJson(res, 200, {
          ok: true,
          item: item,
          build: buildResult,
          buildError: buildError,
          pendingCount: db.pendingCount()
        });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/batch-meta' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const ids = Array.from(new Set(
          (Array.isArray(body && body.ids) ? body.ids : [])
            .map(function (id) { return String(id || '').trim(); })
            .filter(Boolean)
        ));
        if (!ids.length) {
          const err = new Error('请先勾选要批量设置的草稿');
          err.status = 400;
          throw err;
        }
        const category = String((body && body.category) || '').trim();
        const seriesId = String((body && body.seriesId) || '').trim();
        if (!category && !seriesId) {
          const err = new Error('请选择要批量设置的类型或归属系列');
          err.status = 400;
          throw err;
        }
        if (category && !db.categoryExists(category)) {
          const err = new Error('类型不存在，请先在「类型管理」中创建');
          err.status = 400;
          throw err;
        }
        if (seriesId && !db.getSeries(seriesId)) {
          const err = new Error('归属系列不存在');
          err.status = 400;
          throw err;
        }
        const patch = {};
        if (category) patch.category = category;
        if (seriesId) patch.seriesId = seriesId;
        let updated = 0;
        let missing = 0;
        ids.forEach(function (id) {
          const pending = db.getPendingCandidate(id);
          if (!pending) {
            missing += 1;
            return;
          }
          if (db.updatePendingCandidate(id, patch)) updated += 1;
        });
        return sendJson(res, 200, {
          ok: true,
          selected: ids.length,
          updated: updated,
          missing: missing,
          category: category,
          seriesId: seriesId
        });
      })
      .catch(function (err) {
        return sendJson(res, err.status || 400, {
          ok: false,
          error: err.message || '批量设置失败'
        });
      });
  }

  if (route === '/api/pending/approve-batch' && req.method === 'POST') {
    return readJson(req)
      .then(async function (body) {
        const rawItems = Array.isArray(body && body.items) ? body.items : [];
        const items = [];
        const seen = {};
        rawItems.forEach(function (entry) {
          if (!entry) return;
          const id = typeof entry === 'string' ? entry : String(entry.id || '').trim();
          if (!id || seen[id]) return;
          seen[id] = true;
          items.push({
            id: id,
            body: typeof entry === 'object' ? entry : {}
          });
        });
        if (!items.length) {
          const err = new Error('请先勾选要审核通过的草稿');
          err.status = 400;
          throw err;
        }
        const results = [];
        let approved = 0;
        for (const entry of items) {
          try {
            const item = await approvePendingDraft(entry.id, entry.body);
            approved += 1;
            results.push({
              id: entry.id,
              ok: true,
              itemId: item.id,
              name: item.name
            });
          } catch (err) {
            results.push({
              id: entry.id,
              ok: false,
              error: err.message || '审核失败',
              code: err.code || ''
            });
          }
        }
        let buildResult = null;
        let buildError = '';
        if (approved > 0) {
          try {
            await optimizeAll();
            buildResult = autoBuild();
          } catch (err) {
            buildError = err.message;
            console.warn('批量审核通过后导出失败：' + err.message);
          }
        }
        return sendJson(res, 200, {
          ok: true,
          approved: approved,
          failed: results.length - approved,
          results: results,
          build: buildResult,
          buildError: buildError,
          pendingCount: db.pendingCount()
        });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message || '批量审核失败',
          code: err.code || ''
        });
      });
  }

  if (route === '/api/pending/reject' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const pending = db.rejectPendingCandidate(body.id || '');
        cleanupPendingAssets(pending.seriesSlug);
        try {
          packFlow.syncLegacyPack(pending.seriesSlug);
        } catch (syncErr) {
          console.warn('同步旧专题包状态失败：' + syncErr.message);
        }
        return sendJson(res, 200, { ok: true, pendingCount: db.pendingCount() });
      })
      .catch(function (err) {
        return sendJson(res, pendingErrorStatus(err), {
          ok: false,
          error: err.message,
          code: err.code || ''
        });
      });
  }

  if (route === '/api/categories' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const category = db.saveCategory(body);
        return sendJson(res, 200, {
          ok: true,
          category: category,
          build: autoBuild()
        });
      })
      .catch(function (err) {
        const status = err.code === 'CATEGORY_DUPLICATE' ? 409 : 400;
        return sendJson(res, status, { ok: false, error: err.message });
      });
  }

  if (route === '/api/categories' && req.method === 'DELETE') {
    try {
      const category = db.deleteCategory(url.searchParams.get('id') || '');
      return sendJson(res, 200, {
        ok: true,
        category: category,
        build: autoBuild()
      });
    } catch (err) {
      const status = err.code === 'CATEGORY_IN_USE' ? 409 : 400;
      return sendJson(res, status, {
        ok: false,
        error: err.message,
        usage: err.usage || null
      });
    }
  }

  if (route === '/api/name-prefixes' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const namePrefix = db.saveNamePrefix(body);
        return sendJson(res, 200, { ok: true, namePrefix: namePrefix });
      })
      .catch(function (err) {
        const status = err.code === 'NAME_PREFIX_DUPLICATE' ? 409 : 400;
        return sendJson(res, status, { ok: false, error: err.message, code: err.code || '' });
      });
  }

  if (route === '/api/name-prefixes' && req.method === 'DELETE') {
    try {
      const namePrefix = db.deleteNamePrefix(url.searchParams.get('id') || '');
      return sendJson(res, 200, { ok: true, namePrefix: namePrefix });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (route === '/api/characters' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const character = db.saveCharacterType(body);
        return sendJson(res, 200, {
          ok: true,
          character: character,
          build: autoBuild()
        });
      })
      .catch(function (err) {
        const status = err.code === 'CHARACTER_DUPLICATE' ? 409 : 400;
        return sendJson(res, status, { ok: false, error: err.message });
      });
  }

  if (route === '/api/characters' && req.method === 'DELETE') {
    try {
      const character = db.deleteCharacterType(url.searchParams.get('id') || '');
      return sendJson(res, 200, {
        ok: true,
        character: character,
        build: autoBuild()
      });
    } catch (err) {
      const status = err.code === 'CHARACTER_IN_USE' ? 409 : 400;
      return sendJson(res, status, {
        ok: false,
        error: err.message,
        usage: err.usage || null
      });
    }
  }

  if (route === '/api/ocr-dict' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, entries: db.listOcrNameReviews() });
  }

  if (route === '/api/ocr-dict' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const entry = db.saveOcrNameReview(body);
        return sendJson(res, 200, { ok: true, entry: entry });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message || '保存校正词条失败' });
      });
  }

  if (route === '/api/recognition-history' && req.method === 'GET') {
    const limit = Number(url.searchParams.get('limit')) || 2000;
    const data = db.listRecognitionHistory(limit);
    return sendJson(res, 200, { ok: true, entries: data.entries, defaults: data.defaults });
  }

  if (route === '/api/cutout-filter-logs' && req.method === 'GET') {
    const limit = Number(url.searchParams.get('limit')) || 100;
    return sendJson(res, 200, { ok: true, entries: db.listCutoutFilterLogs(limit) });
  }

  if (route === '/api/cutout-filter-logs' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const count = db.saveCutoutFilterLogs(body);
        return sendJson(res, 200, { ok: true, count: count });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message || '保存过滤日志失败' });
      });
  }

  if (route === '/api/recognition-samples' && req.method === 'GET') {
    const limit = Number(url.searchParams.get('limit')) || 100;
    return sendJson(res, 200, {
      ok: true,
      limit: db.RECOGNITION_SAMPLE_LIMIT,
      entries: db.listRecognitionSamples(limit)
    });
  }

  if (route === '/api/recognition-samples' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const entries = db.saveRecognitionSamples(body);
        if (!entries.length) throw new Error('没有可保存的识别样本');
        return sendJson(res, 200, {
          ok: true,
          count: entries.length,
          entry: entries[0] || null,
          entries: entries
        });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message || '保存识别样本失败' });
      });
  }

  const sampleImageMatch = route.match(/^\/api\/recognition-samples\/(\d+)\/image$/);
  if (sampleImageMatch && req.method === 'GET') {
    const image = db.getRecognitionSampleImage(Number(sampleImageMatch[1]));
    if (!image) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': image.mime,
      'Content-Length': image.buffer.length,
      'Cache-Control': 'private, max-age=60'
    });
    res.end(image.buffer);
    return;
  }

  if (route === '/api/series' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        if (!String(body.name || '').trim()) throw new Error('系列名不能为空');
        if (!Number(body.year)) throw new Error('系列必须选择年份');
        if (body.category && !db.categoryExists(body.category)) {
          throw new Error('类型不存在，请先在类型管理里创建');
        }
        const series = db.saveSeries(body);
        return sendJson(res, 200, { ok: true, series: series, build: autoBuild() });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/series' && req.method === 'DELETE') {
    db.deleteSeries(url.searchParams.get('id') || '');
    return sendJson(res, 200, { ok: true, build: autoBuild() });
  }

  if (route === '/api/items' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const seriesIds =
          body.seriesIds && body.seriesIds.length
            ? body.seriesIds
            : body.seriesId
            ? [body.seriesId]
            : [];
        if (!seriesIds.length) throw new Error('单品必须选择归属系列');
        seriesIds.forEach(function (seriesId) {
          if (!db.getSeries(seriesId)) throw new Error('归属系列不存在');
        });
        if (!body.seriesId || seriesIds.indexOf(body.seriesId) < 0) {
          body.seriesId = seriesIds[0];
        }
        body.seriesIds = seriesIds;
        if (body.category && !db.categoryExists(body.category)) {
          throw new Error('类型不存在，请先在类型管理里创建');
        }
        if (body.status && db.ITEM_STATUSES.indexOf(body.status) < 0) {
          throw new Error('单品状态不合法');
        }
        const item = db.saveItemWithDetails(body);
        return sendJson(res, 200, { ok: true, item: item, build: autoBuild() });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/items/batch' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const items = Array.isArray(body.items) ? body.items : [];
        if (!items.length) throw new Error('没有可生成的单品');
        if (items.length > 30) throw new Error('单次最多批量生成 30 条单品');
        const results = [];
        items.forEach(function (item, index) {
          try {
            const seriesIds =
              item.seriesIds && item.seriesIds.length
                ? item.seriesIds
                : item.seriesId
                ? [item.seriesId]
                : [];
            if (!seriesIds.length) throw new Error('缺少归属系列');
            seriesIds.forEach(function (seriesId) {
              if (!db.getSeries(seriesId)) throw new Error('归属系列不存在');
            });
            if (!item.seriesId || seriesIds.indexOf(item.seriesId) < 0) {
              item.seriesId = seriesIds[0];
            }
            item.seriesIds = seriesIds;
            if (item.category && !db.categoryExists(item.category)) {
              throw new Error('类型不存在');
            }
            if (item.status && db.ITEM_STATUSES.indexOf(item.status) < 0) {
              throw new Error('单品状态不合法');
            }
            const saved = db.saveItem(item);
            results.push({ index: index, ok: true, id: saved.id, name: saved.name });
          } catch (err) {
            results.push({ index: index, ok: false, error: err.message, name: item.name || '' });
          }
        });
        const created = results.filter(function (entry) { return entry.ok; }).length;
        return sendJson(res, 200, {
          ok: true,
          created: created,
          failed: results.length - created,
          results: results,
          build: autoBuild()
        });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/items/batch-update' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        const ids = Array.isArray(body.ids) ? body.ids : [];
        const fields = body.fields || {};
        if (!ids.length) throw new Error('请先勾选单品');
        if (fields.status && db.ITEM_STATUSES.indexOf(fields.status) < 0) {
          throw new Error('单品状态不合法');
        }
        const results = [];
        ids.forEach(function (id) {
          const item = db.getItem(id);
          if (!item) {
            results.push({ id: id, ok: false, error: '单品不存在' });
            return;
          }
          try {
            db.saveItem(Object.assign({}, item, fields));
            results.push({ id: id, ok: true });
          } catch (err) {
            results.push({ id: id, ok: false, error: err.message });
          }
        });
        const updated = results.filter(function (entry) { return entry.ok; }).length;
        return sendJson(res, 200, {
          ok: true,
          updated: updated,
          failed: results.length - updated,
          results: results,
          build: autoBuild()
        });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/items' && req.method === 'DELETE') {
    db.deleteItem(url.searchParams.get('id') || '');
    return sendJson(res, 200, { ok: true, build: autoBuild() });
  }

  if (route === '/api/upload' && req.method === 'POST') {
    const name = url.searchParams.get('name') || 'image';
    return readBody(req)
      .then(async function (buf) {
        if (!buf.length) throw new Error('文件为空');
        const fileUrl = await saveUpload(
          buf,
          safeFileName(name),
          req.headers['content-type']
        );
        await optimizeAll();
        cloudSync.schedule('upload');
        return sendJson(res, 200, { ok: true, url: fileUrl });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/cutout' && req.method === 'POST') {
    return readJson(req)
      .then(function (body) {
        return saveCutout(body.url)
          .then(function (result) {
            return sendJson(res, 200, Object.assign({ ok: true }, result));
          })
          .catch(function (err) {
            const status = err.code === TRANSPARENT_INPUT ? 422 : 400;
            return sendJson(res, status, { ok: false, error: err.message });
          });
      })
      .catch(function (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      });
  }

  if (route === '/api/publish/status' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, status: cloudSync.status() });
  }

  if (route === '/api/publish' && req.method === 'POST') {
    if (!CLOUD_CONFIGURED) {
      return sendJson(res, 400, {
        ok: false,
        error: '未配置 COS，请先填写 admin/.env',
        code: 'COS_CONFIG_MISSING'
      });
    }
    cloudSync.publish('manual');
    return sendJson(res, 202, { ok: true, status: cloudSync.status() });
  }

  if (route === '/api/build' && req.method === 'POST') {
    return (async function () {
      try {
        await cloudSync.publish('build');
        const result = build();
        return sendJson(res, 200, {
          ok: true,
          build: { series: result.series, items: result.items },
          cloud: cloudSync.status()
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    })();
  }

  if (route === '/api/import-2026' && req.method === 'POST') {
    return (async function () {
      try {
        const imported = runImport();
        await optimizeAll();
        return sendJson(res, 200, {
          ok: true,
          imported: imported,
          build: autoBuild()
        });
      } catch (err) {
        return sendJson(res, 500, { ok: false, error: err.message });
      }
    })();
  }

  return sendJson(res, 404, { ok: false, error: '接口不存在' });
}

const server = http.createServer(function (req, res) {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));

  if (url.pathname.indexOf('/api/') === 0) {
    try {
      return handleApi(req, res, url);
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  if (url.pathname.indexOf('/uploads/') === 0) {
    const rel = decodeURIComponent(url.pathname.replace(/^\/uploads\//, ''));
    const filePath = path.resolve(UPLOAD_DIR, rel);
    if (filePath.indexOf(path.resolve(UPLOAD_DIR) + path.sep) !== 0) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    return sendFile(res, filePath, true);
  }

  const htmlPath = path.join(PUBLIC_DIR, 'index.html');
  return sendFile(res, htmlPath);
});

server.listen(PORT, HOST, function () {
  console.log('电脑访问：http://127.0.0.1:' + PORT + '/');
  console.log('手机访问（同一 Wi-Fi）：http://' + LAN_IP + ':' + PORT + '/');
  console.log('图片基址：' + ASSET_BASE);
  console.log('数据库：' + db.DB_FILE);
  console.log(
    '云图同步：' +
      (CLOUD_CONFIGURED ? '已启用（上传 / 保存后自动同步 COS）' : '未配置（请填写 admin/.env）')
  );
});
