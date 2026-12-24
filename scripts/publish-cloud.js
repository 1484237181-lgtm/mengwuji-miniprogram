// 把小程序实际引用的展示图上传到腾讯云 COS，并把导出数据改为 HTTPS。
// 只上传已上架系列/单品引用的图片，不上传原图、草稿、证据图。
// 用法：node scripts/publish-cloud.js [--dry-run] [--force] [--skip-optimize] [--no-build]
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const { optimizeAll } = require('./optimize-images');
const { build, buildSnapshot } = require('./build-user-items');
const { writeHistoryData } = require('./history-data');

const CATALOG_FORMAT = 1;
const CATALOG_CHUNK_CHARS = 400000;

// 桌面代理（Clash 等）常写入 HTTP(S)_PROXY；cos-request 会走该代理，
// 代理不稳定时上传报 tunneling socket ECONNREFUSED。COS 国内可直连，这里忽略代理。
process.env.NO_PROXY = '*';
process.env.no_proxy = '*';

const ROOT = path.join(__dirname, '..');
const ENV_FILE = path.join(ROOT, 'admin', '.env');
const CLOUD_CONFIG = path.join(ROOT, 'admin', 'data', 'cloud-config.json');
const MANIFEST_FILE = path.join(ROOT, 'admin', 'data', 'cloud-manifest.json');
const HISTORY_FILE = path.join(ROOT, 'miniprogram', 'data', 'history-topics.js');
const UPLOAD_ROOT = path.resolve(ROOT, 'admin', 'uploads');

const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
};

// 临时文件 + rename，避免后台同时在读时拿到半截 JSON。
function writeFileAtomic(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    // Windows 上目标被占用时 rename 会失败，退回直接写。
    fs.writeFileSync(file, content, 'utf8');
    fs.rmSync(tmp, { force: true });
  }
}

function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  try {
    process.loadEnvFile(ENV_FILE);
  } catch (err) {
    console.error('[publish-cloud] 读取 admin/.env 失败：' + err.message);
    process.exit(1);
  }
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function loadFresh(file) {
  delete require.cache[require.resolve(file)];
  return require(file);
}

// 从任意 http(s) 图片 URL 反推本地上传文件，兼容旧局域网/旧云存储基址。
function localFromUrl(value, prefix) {
  if (!value || typeof value !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch (err) {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

  const marker = '/uploads/';
  const index = parsed.pathname.lastIndexOf(marker);
  if (index < 0) return null;
  const pathname = parsed.pathname.slice(index);

  const rel = decodeURIComponent(pathname.slice(1));
  const local = path.resolve(ROOT, 'admin', rel);
  if (local !== UPLOAD_ROOT && !local.startsWith(UPLOAD_ROOT + path.sep)) return null;

  return {
    rel: rel,
    local: local,
    pathname: pathname,
    key: (prefix ? prefix + '/' : '') + rel.split(path.sep).join('/')
  };
}

// 小程序界面用到的静态图片（如角色头像）也放 COS，避免占用代码包图片/音频 200KB 额度。
function collectStaticAssets(prefix) {
  const assets = [];
  const dir = path.join(UPLOAD_ROOT, 'avatars');
  if (!fs.existsSync(dir)) return assets;
  fs.readdirSync(dir).forEach(function (file) {
    const local = path.join(dir, file);
    if (!fs.statSync(local).isFile()) return;
    if (!MIME[path.extname(file).toLowerCase()]) return;
    const rel = 'uploads/avatars/' + file;
    assets.push({
      rel: rel,
      local: local,
      pathname: '/' + rel,
      key: (prefix ? prefix + '/' : '') + rel
    });
  });
  return assets;
}

function collectAssets(data, historyRows, prefix) {
  const map = new Map();
  const httpWarnings = [];

  function add(value) {
    const hit = localFromUrl(value, prefix);
    if (!hit) {
      if (/^http:\/\//i.test(value || '')) httpWarnings.push(value);
      return;
    }
    map.set(hit.key, hit);
  }

  data.forEach(function (series) {
    add(series.image);
    (series.posters || []).forEach(function (url) { add(url); });
    (series.seriesItems || []).forEach(function (item) {
      add(item.image);
      add(item.groupImage);
      (item.detailItems || []).forEach(function (detail) {
        add(detail.image);
      });
    });
  });
  (historyRows || []).forEach(function (row) {
    add(row[5]);
  });

  return { assets: Array.from(map.values()), httpWarnings: httpWarnings };
}

async function runPool(items, limit, worker) {
  let next = 0;
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i += 1) {
    workers.push(
      (async function () {
        while (next < items.length) {
          const item = items[next];
          next += 1;
          await worker(item);
        }
      })()
    );
  }
  await Promise.all(workers);
}

function wait(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function uploadOnce(cos, params) {
  return new Promise(function (resolve, reject) {
    cos.putObject(params, function (err, result) {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

function deleteOnce(cos, params) {
  return new Promise(function (resolve) {
    cos.deleteObject(params, function () {
      resolve();
    });
  });
}

async function uploadCatalogOnce(cos, params) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await uploadOnce(cos, params);
      return;
    } catch (err) {
      lastError = err;
      if (attempt < 3) await wait(500 * attempt);
    }
  }
  throw lastError;
}

function splitCatalogChunks(text, size) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    // 不把 UTF-16 代理对拆到两个分片，否则每片单独转 UTF-8 会损坏字符。
    if (end < text.length && end - start > 1) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    }
    chunks.push(text.slice(start, end));
    start = end;
  }
  if (!chunks.length) chunks.push('');
  return chunks;
}

// 图鉴完整快照分片上传到 COS；先传分片、最后更新 version.json，避免小程序读到半份数据。
async function publishCatalogSnapshot(options) {
  const snapshot = buildSnapshot();
  const content = {
    series: Array.isArray(snapshot.series) ? snapshot.series : [],
    historyTopics: Array.isArray(snapshot.historyTopics) ? snapshot.historyTopics : [],
    categories: Array.isArray(snapshot.categories) ? snapshot.categories : [],
    characters: Array.isArray(snapshot.characters) ? snapshot.characters : []
  };
  const contentJson = JSON.stringify(content);
  const hash = crypto.createHash('sha256').update(contentJson).digest('hex');
  const prev = options.manifest.__catalog || null;
  if (
    !options.force &&
    prev &&
    prev.hash === hash &&
    prev.prefix === options.prefix &&
    prev.base === options.publicBase
  ) {
    return {
      skipped: true,
      version: prev.version,
      chunkCount: prev.chunkCount,
      bytes: prev.bytes
    };
  }

  const version = 'v1-' + hash.slice(0, 12);
  const updatedAt = new Date().toISOString();
  const payload = JSON.stringify({
    format: CATALOG_FORMAT,
    version: version,
    generatedAt: updatedAt,
    series: content.series,
    historyTopics: content.historyTopics,
    categories: content.categories,
    characters: content.characters
  });
  const parts = splitCatalogChunks(payload, CATALOG_CHUNK_CHARS);
  const bytes = Buffer.byteLength(payload, 'utf8');
  const keyRoot = (options.prefix ? options.prefix + '/' : '') + 'catalog';
  const acl = options.acl || undefined;

  for (let idx = 0; idx < parts.length; idx += 1) {
    await uploadCatalogOnce(options.cos, {
      Bucket: options.bucket,
      Region: options.region,
      Key: keyRoot + '/chunks/' + version + '/' + idx + '.part',
      Body: Buffer.from(parts[idx], 'utf8'),
      ContentType: 'text/plain; charset=utf-8',
      CacheControl: 'public, max-age=31536000',
      ACL: acl
    });
  }

  const versionDoc = {
    format: CATALOG_FORMAT,
    version: version,
    chunkCount: parts.length,
    bytes: bytes,
    updatedAt: updatedAt
  };
  await uploadCatalogOnce(options.cos, {
    Bucket: options.bucket,
    Region: options.region,
    Key: keyRoot + '/version.json',
    Body: Buffer.from(JSON.stringify(versionDoc), 'utf8'),
    ContentType: 'application/json; charset=utf-8',
    CacheControl: 'no-cache, no-store, max-age=0',
    ACL: acl
  });

  options.manifest.__catalog = {
    hash: hash,
    version: version,
    chunkCount: parts.length,
    bytes: bytes,
    prefix: options.prefix,
    base: options.publicBase,
    updatedAt: updatedAt
  };
  writeFileAtomic(MANIFEST_FILE, JSON.stringify(options.manifest, null, 2));

  if (prev && prev.version && prev.chunkCount) {
    const oldRoot = (options.prefix ? options.prefix + '/' : '') + 'catalog/chunks/' + prev.version;
    for (let idx = 0; idx < prev.chunkCount; idx += 1) {
      await deleteOnce(options.cos, {
        Bucket: options.bucket,
        Region: options.region,
        Key: oldRoot + '/' + idx + '.part'
      });
    }
  }

  return { skipped: false, version: version, chunkCount: parts.length, bytes: bytes };
}

async function main() {
  loadEnv();

  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const force = args.has('--force');
  const skipOptimize = args.has('--skip-optimize');
  // 后台自动同步时由主进程统一重建导出文件，避免两个进程同时写 user-items.js。
  const noBuild = args.has('--no-build');

  const bucket = String(process.env.COS_BUCKET || '').trim();
  const region = String(process.env.COS_REGION || '').trim();
  const prefix = String(process.env.COS_PREFIX || 'mengwuji').replace(/^\/+|\/+$/g, '');
  const secretId = String(process.env.COS_SECRET_ID || '').trim();
  const secretKey = String(process.env.COS_SECRET_KEY || '').trim();
  const acl = String(process.env.COS_ACL || 'public-read').trim();

  if (!bucket || !region) {
    console.error('[publish-cloud] 缺少 COS_BUCKET 或 COS_REGION，请先填写 admin/.env。');
    console.error('  参考 admin/.env.example。');
    process.exit(1);
  }
  if (!dryRun && (!secretId || !secretKey)) {
    console.error('[publish-cloud] 缺少 COS_SECRET_ID 或 COS_SECRET_KEY，请先填写 admin/.env。');
    console.error('  参考 admin/.env.example。');
    process.exit(1);
  }

  const computedBase =
    'https://' +
    bucket +
    '.cos.' +
    region +
    '.myqcloud.com' +
    (prefix ? '/' + prefix : '');
  const publicBase = (process.env.COS_PUBLIC_BASE || computedBase).replace(/\/+$/, '');
  process.env.MWJ_IMAGE_BASE = publicBase;

  if (!skipOptimize) {
    await optimizeAll();
  }

  const tmpFile = path.join(os.tmpdir(), 'mengwuji-user-items-' + process.pid + '.js');
  let data;
  let historyRows = null;
  try {
    build({ outFile: tmpFile });
    data = loadFresh(tmpFile);
    if (fs.existsSync(HISTORY_FILE)) {
      historyRows = loadFresh(HISTORY_FILE);
    }
  } finally {
    try {
      delete require.cache[require.resolve(tmpFile)];
    } catch (err) {
      // 临时文件未进入缓存时忽略。
    }
    fs.rmSync(tmpFile, { force: true });
  }

  const collected = collectAssets(data, historyRows, prefix);
  const seenKeys = new Set(collected.assets.map(function (asset) { return asset.key; }));
  collectStaticAssets(prefix).forEach(function (asset) {
    if (seenKeys.has(asset.key)) return;
    seenKeys.add(asset.key);
    collected.assets.push(asset);
  });
  const assets = collected.assets;
  const missing = [];
  let totalBytes = 0;
  assets.forEach(function (asset) {
    if (!fs.existsSync(asset.local)) {
      missing.push(asset);
      return;
    }
    totalBytes += fs.statSync(asset.local).size;
  });

  console.log('[publish-cloud] 图片基址：' + publicBase);
  console.log(
    '[publish-cloud] 引用图片：' +
      assets.length +
      ' 张 / ' +
      (totalBytes / 1048576).toFixed(2) +
      ' MB'
  );
  if (collected.httpWarnings.length) {
    console.log('[publish-cloud] 警告：存在 HTTP 外链图片，真机不会显示：');
    collected.httpWarnings.forEach(function (url) {
      console.log('  ! ' + url);
    });
  }
  if (missing.length) {
    console.error('[publish-cloud] 以下图片在本地找不到，已停止：');
    missing.forEach(function (asset) {
      console.error('  ! ' + asset.local);
    });
    process.exit(1);
  }
  if (dryRun) {
    assets.slice(0, 10).forEach(function (asset) {
      console.log('  - ' + asset.key);
    });
    if (assets.length > 10) console.log('  … 其余 ' + (assets.length - 10) + ' 张');
    console.log('[publish-cloud] dry run 完成，未上传、未改写数据。');
    return;
  }

  const COS = require('cos-nodejs-sdk-v5');
  const cos = new COS({ SecretId: secretId, SecretKey: secretKey });
  const manifest = readJson(MANIFEST_FILE, {});
  let uploaded = 0;
  let skipped = 0;
  const failures = [];

  const MAX_ATTEMPTS = 4;

  await runPool(assets, 3, async function (asset) {
    const stat = fs.statSync(asset.local);
    const previous = manifest[asset.key];
    if (!force && previous && previous.size === stat.size && previous.mtimeMs === stat.mtimeMs) {
      skipped += 1;
      return;
    }

    let lastError = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        await uploadOnce(cos, {
          Bucket: bucket,
          Region: region,
          Key: asset.key,
          Body: fs.createReadStream(asset.local),
          ContentType:
            MIME[path.extname(asset.local).toLowerCase()] || 'application/octet-stream',
          CacheControl: 'public, max-age=31536000',
          ACL: acl || undefined
        });
        lastError = null;
        break;
      } catch (err) {
        lastError = err;
        if (attempt < MAX_ATTEMPTS) {
          console.log(
            '[publish-cloud] 重试 ' +
              attempt +
              '/' +
              (MAX_ATTEMPTS - 1) +
              ' ' +
              asset.key +
              '：' +
              (err.message || err)
          );
          await wait(1000 * attempt);
        }
      }
    }

    if (lastError) {
      failures.push({ key: asset.key, message: lastError.message || String(lastError) });
      return;
    }

    manifest[asset.key] = {
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      url: publicBase + asset.pathname
    };
    uploaded += 1;
    console.log(
      '[publish-cloud] ' + (uploaded + skipped) + '/' + assets.length + ' ' + asset.key
    );
  });

  if (failures.length) {
    console.error('[publish-cloud] 上传失败：' + failures.length + ' 张，未改写导出数据。');
    failures.forEach(function (failure) {
      console.error('  ! ' + failure.key + '：' + failure.message);
    });
    process.exit(1);
  }

  writeFileAtomic(MANIFEST_FILE, JSON.stringify(manifest, null, 2));
  writeFileAtomic(
    CLOUD_CONFIG,
    JSON.stringify(
      {
        base: publicBase,
        bucket: bucket,
        region: region,
        prefix: prefix,
        updatedAt: new Date().toISOString()
      },
      null,
      2
    )
  );

  let finalResult = null;
  if (!noBuild) {
    finalResult = build();
  }

  if (historyRows) {
    const rows = historyRows.map(function (row) {
      let image = row[5];
      const hit = localFromUrl(image, prefix);
      if (hit) image = publicBase + hit.pathname;
      return [row[0], row[1], row[2], row[3], row[4], image];
    });
    writeHistoryData(HISTORY_FILE, rows);
  }

  const catalogResult = await publishCatalogSnapshot({
    cos: cos,
    bucket: bucket,
    region: region,
    prefix: prefix,
    publicBase: publicBase,
    acl: acl,
    force: force,
    manifest: manifest
  });
  if (catalogResult.skipped) {
    console.log('[publish-cloud] 云端图鉴：内容未变化，跳过上传（版本 ' + catalogResult.version + '）。');
  } else {
    console.log(
      '[publish-cloud] 云端图鉴：已上传 ' +
        catalogResult.chunkCount +
        ' 个分片 / ' +
        Math.max(1, Math.round(catalogResult.bytes / 1024)) +
        ' KB，版本 ' +
        catalogResult.version +
        '。'
    );
  }

  if (noBuild) {
    console.log(
      '[publish-cloud] 完成：上传 ' +
        uploaded +
        ' 张，跳过 ' +
        skipped +
        ' 张；已跳过 user-items.js 重写（--no-build），由后台主进程重建。'
    );
  } else {
    console.log(
      '[publish-cloud] 完成：上传 ' +
        uploaded +
        ' 张，跳过 ' +
        skipped +
        ' 张；' +
        finalResult.series +
        ' 个系列 / ' +
        finalResult.items +
        ' 个单品已改写为 HTTPS。'
    );
  }
  console.log('[publish-cloud] 请重新编译小程序后再测试。');
}

if (require.main === module) {
  main().catch(function (err) {
    console.error('[publish-cloud] 失败：' + (err && err.stack ? err.stack : err));
    process.exit(1);
  });
}

module.exports = {
  publishCatalogSnapshot: publishCatalogSnapshot,
  splitCatalogChunks: splitCatalogChunks
};
