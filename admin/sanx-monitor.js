// San-X 低频增量巡检：抓取 → 本地识别 → 自动抠图 → 写入待审核池。
// 这里永远不会写入 items 正式库；只有后台「审核通过」才会调用 db.approvePendingCandidate。
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const sharp = require('sharp');

const db = require('./db');
const { recognizeCandidate } = require('./recognize');
const { cutoutBuffer } = require('./cutout');
const {
  BASE,
  GOODS_URL,
  fetchText,
  sleep,
  parseGoodsList,
  extractProductGroups,
  splitAltNames,
  extractTitle,
  toJstParts
} = require('../scripts/sync-sanx');

const PENDING_DIR = path.join(__dirname, 'pending');
const LOCK_FILE = path.join(PENDING_DIR, '.sync.lock');
const LOCK_TTL_MS = 30 * 60 * 1000;
const SERIES_RECHECK_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const state = {
  running: false,
  phase: 'idle',
  startedAt: '',
  finishedAt: '',
  checked: 0,
  added: 0,
  skippedKnown: 0,
  imagesDownloaded: 0,
  cutouts: 0,
  errors: 0,
  lastError: '',
  dryRun: false
};

function now() {
  return new Date().toISOString();
}

function cloneState() {
  return Object.assign({}, state);
}

function resetState(dryRun) {
  state.running = true;
  state.phase = 'starting';
  state.startedAt = now();
  state.finishedAt = '';
  state.checked = 0;
  state.added = 0;
  state.skippedKnown = 0;
  state.imagesDownloaded = 0;
  state.cutouts = 0;
  state.errors = 0;
  state.lastError = '';
  state.dryRun = !!dryRun;
}

function sha1(value) {
  return crypto.createHash('sha1').update(value).digest('hex');
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function safeSlug(value) {
  return String(value || 'unknown')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '') || 'unknown';
}

function slugFromHref(href) {
  return String(href || '')
    .replace('/special/', '')
    .replace(/\//g, '');
}

function absoluteUrl(src) {
  if (!src) return '';
  try {
    return new URL(src, BASE).toString();
  } catch (err) {
    return '';
  }
}

function randomDelay(min, max) {
  var low = Math.max(0, Number(min) || 0);
  var high = Math.max(low, Number(max) || low);
  return low + Math.floor(Math.random() * (high - low + 1));
}

function seriesSourceKey(slug) {
  return 'sanx:series:' + slug;
}

function candidateSourceKey(slug, imageUrl, nameJa) {
  return (
    'sanx:cand:' +
    slug +
    ':' +
    sha1(normalizeName(imageUrl) + '|' + normalizeName(nameJa)).slice(0, 16)
  );
}

function payloadHash(entry) {
  return sha1(
    JSON.stringify({
      title: entry.title || '',
      imageSrc: entry.imageSrc || '',
      releaseDate: entry.releaseDate || ''
    })
  ).slice(0, 16);
}

function acquireLock() {
  fs.mkdirSync(PENDING_DIR, { recursive: true });
  for (var attempt = 0; attempt < 2; attempt += 1) {
    try {
      fs.writeFileSync(
        LOCK_FILE,
        JSON.stringify({ pid: process.pid, startedAt: now() }),
        { flag: 'wx' }
      );
      return true;
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      var stale = false;
      try {
        var info = JSON.parse(fs.readFileSync(LOCK_FILE, 'utf8'));
        var started = Date.parse(info.startedAt || '');
        stale = !started || Date.now() - started > LOCK_TTL_MS;
      } catch (readErr) {
        stale = true;
      }
      if (stale) {
        try {
          fs.unlinkSync(LOCK_FILE);
        } catch (unlinkErr) {
          // 另一个进程刚释放。
        }
        continue;
      }
      var locked = new Error('San-X 巡检正在运行，请稍后再试');
      locked.code = 'SYNC_LOCKED';
      throw locked;
    }
  }
  var failed = new Error('无法获取 San-X 巡检锁');
  failed.code = 'SYNC_LOCKED';
  throw failed;
}

function releaseLock() {
  try {
    if (fs.existsSync(LOCK_FILE)) fs.unlinkSync(LOCK_FILE);
  } catch (err) {
    // 锁文件清理失败不影响结果。
  }
}

function fetchBuffer(url, redirectsLeft) {
  var remaining = redirectsLeft === undefined ? 5 : redirectsLeft;
  return new Promise(function (resolve, reject) {
    var req = https.get(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
          'Accept-Language': 'ja,en;q=0.8'
        }
      },
      function (res) {
        var status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].indexOf(status) >= 0 && res.headers.location) {
          res.resume();
          if (remaining <= 0) {
            reject(new Error('重定向次数过多: ' + url));
            return;
          }
          var next = new URL(res.headers.location, url).toString();
          fetchBuffer(next, remaining - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error('HTTP ' + status + ': ' + url));
          return;
        }
        var length = Number(res.headers['content-length']) || 0;
        if (length > MAX_IMAGE_BYTES) {
          res.resume();
          reject(new Error('图片超过 8MB: ' + url));
          return;
        }
        var chunks = [];
        var total = 0;
        res.on('data', function (chunk) {
          total += chunk.length;
          if (total > MAX_IMAGE_BYTES) {
            req.destroy(new Error('图片超过 8MB: ' + url));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', function () {
          resolve(Buffer.concat(chunks));
        });
      }
    );
    req.setTimeout(45000, function () {
      req.destroy(new Error('图片请求超时: ' + url));
    });
    req.on('error', reject);
  });
}

async function validateImage(buffer, url) {
  var meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch (err) {
    throw new Error('不是可识别的图片: ' + url);
  }
  var format = meta.format;
  if (format === 'jpeg') format = 'jpg';
  if (['jpg', 'png', 'webp', 'gif'].indexOf(format) < 0) {
    throw new Error('不支持的图片格式 ' + (meta.format || 'unknown') + ': ' + url);
  }
  return { format: format, width: meta.width || 0, height: meta.height || 0 };
}

function relativePending(slug, fileName) {
  return path.posix.join('pending', slug, fileName);
}

function ensurePendingDir(slug) {
  var dir = path.join(PENDING_DIR, slug);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function downloadOriginal(url) {
  var lastError;
  for (var attempt = 0; attempt < 2; attempt += 1) {
    try {
      var buffer = await fetchBuffer(url);
      var info = await validateImage(buffer, url);
      return { buffer: buffer, info: info };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('图片下载失败');
}

function buildCandidates(entry, pageTitle, groups) {
  var list = [];
  var seen = {};
  function push(nameJa, src, kind) {
    var name = String(nameJa || '').trim();
    var image = absoluteUrl(src);
    if (!name || !image || seen[name]) return;
    seen[name] = true;
    list.push({ nameJa: name, imageUrl: image, kind: kind });
  }

  (groups || []).forEach(function (group) {
    var names = splitAltNames(group.alt);
    var kind = names.length === 1 ? 'single_item' : 'group_poster';
    names.forEach(function (name) {
      push(name, group.src, kind);
    });
  });

  if (!list.length) {
    push(pageTitle, entry.imageSrc, 'group_poster');
  }
  return list;
}

async function notifyServerChan(summary) {
  var key = process.env.SERVERCHAN_KEY;
  if (!key) {
    console.log('未配置 SERVERCHAN_KEY，跳过微信提醒。');
    return { sent: false, reason: 'missing' };
  }
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, 5000);
  try {
    var body = new URLSearchParams();
    body.set('title', summary.title);
    body.set('desp', summary.desp);
    var res = await fetch('https://sctapi.ftqq.com/' + encodeURIComponent(key) + '.send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal
    });
    if (!res.ok) throw new Error('Server酱 HTTP ' + res.status);
    return { sent: true };
  } catch (err) {
    console.warn('Server酱提醒失败（不影响待审核流程）：' + err.message);
    return { sent: false, reason: err.message };
  } finally {
    clearTimeout(timer);
  }
}

async function runSanxMonitor(options) {
  var opts = options || {};
  var maxSeries = Number(opts.maxSeries) || 6;
  var maxCandidates = Number(opts.maxCandidates) || 12;
  var maxCutouts = Number(opts.maxCutouts) || 8;
  var minDelayMs = opts.minDelayMs === undefined ? 1800 : Number(opts.minDelayMs) || 0;
  var maxDelayMs = opts.maxDelayMs === undefined ? 4500 : Number(opts.maxDelayMs) || 0;
  var dryRun = !!opts.dryRun;

  if (state.running) {
    var running = new Error('San-X 巡检正在运行');
    running.code = 'SYNC_RUNNING';
    throw running;
  }

  resetState(dryRun);
  var locked = false;
  try {
    // dry-run 不写库、不落文件，也不需要和正式巡检抢锁。
    if (!dryRun) {
      acquireLock();
      locked = true;
    }
    state.phase = 'listing';
    var listHtml = await fetchText(GOODS_URL);
    var goods = parseGoodsList(listHtml);
    if (!goods.length) {
      throw new Error('San-X 列表未解析到轻松熊条目，官网结构可能已变化');
    }
    goods.sort(function (a, b) {
      return Date.parse(b.releaseDate || '') - Date.parse(a.releaseDate || '');
    });
    var selected = goods.slice(0, maxSeries);
    var imageCache = new Map();

    for (var i = 0; i < selected.length; i += 1) {
      if (state.added >= maxCandidates) break;
      var entry = selected[i];
      var slug = safeSlug(slugFromHref(entry.href));
      var sourceUrl = BASE + '/ja' + entry.href + '/';
      var hash = payloadHash(entry);
      var ledger = db.findLedger(seriesSourceKey(slug));
      var lastSeen = ledger ? Date.parse(ledger.last_seen_at || '') : 0;
      if (
        ledger &&
        ledger.payload_hash === hash &&
        lastSeen &&
        Date.now() - lastSeen < SERIES_RECHECK_MS
      ) {
        state.skippedKnown += 1;
        continue;
      }

      state.checked += 1;
      state.phase = 'detail';
      var specialHtml;
      try {
        await sleep(randomDelay(minDelayMs, maxDelayMs));
        specialHtml = await fetchText(sourceUrl);
      } catch (err) {
        state.errors += 1;
        state.lastError = err.message;
        console.warn('详情页抓取失败，跳过：' + err.message);
        continue;
      }

      var pageTitle = extractTitle(specialHtml) || entry.title || '';
      var groups = extractProductGroups(specialHtml);
      var candidates = buildCandidates(entry, pageTitle, groups);
      var dateParts = toJstParts(entry.releaseDate);
      var seriesFailed = false;
      var truncated = false;

      for (var j = 0; j < candidates.length; j += 1) {
        if (state.added >= maxCandidates) {
          truncated = true;
          break;
        }
        var candidate = candidates[j];
        var sourceKey = candidateSourceKey(slug, candidate.imageUrl, candidate.nameJa);
        if (db.findLedger(sourceKey)) {
          state.skippedKnown += 1;
          continue;
        }

        var recognition = recognizeCandidate({
          productName: candidate.nameJa,
          titleJa: pageTitle,
          entryTitle: entry.title,
          dateParts: dateParts,
          categories: db.listCategories(),
          seriesList: db.listSeries(),
          sourceUrl: sourceUrl
        });

        if (dryRun) {
          state.added += 1;
          console.log(
            '[dry-run] ' +
              slug +
              ' | ' +
              candidate.kind +
              ' | ' +
              candidate.nameJa +
              ' | ' +
              JSON.stringify({
                name: recognition.name,
                character: recognition.character,
                category: recognition.category,
                series: recognition.seriesId,
                confidence: recognition.confidence
              })
          );
          continue;
        }

        // 同一轮里多个候选常共用一张合集图，按 URL 只下载一次。
        var downloaded = imageCache.get(candidate.imageUrl);
        if (!downloaded) {
          state.phase = 'download';
          try {
            await sleep(randomDelay(minDelayMs, maxDelayMs));
            downloaded = await downloadOriginal(candidate.imageUrl);
          } catch (err) {
            state.errors += 1;
            state.lastError = err.message;
            seriesFailed = true;
            continue;
          }
          imageCache.set(candidate.imageUrl, downloaded);
          state.imagesDownloaded += 1;
        }

        var originalSha1 = sha1(downloaded.buffer);
        var dir = ensurePendingDir(slug);
        var originalName = 'original-' + originalSha1.slice(0, 10) + '.' + downloaded.info.format;
        var originalPath = path.join(dir, originalName);
        if (!fs.existsSync(originalPath)) fs.writeFileSync(originalPath, downloaded.buffer);
        var originalLocal = relativePending(slug, originalName);

        var candidateId = 'pending-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
        var cutoutLocal = '';
        var cutoutWarning = '';
        var coverLocal = '';
        var coverSource = 'placeholder';

        if (state.cutouts < maxCutouts) {
          state.phase = 'cutout';
          try {
            var cut = await cutoutBuffer(downloaded.buffer, { maxSide: 2000 });
            var cutoutName = candidateId + '-cutout-' + Date.now() + '.png';
            fs.writeFileSync(path.join(dir, cutoutName), cut.buffer);
            cutoutLocal = relativePending(slug, cutoutName);
            coverLocal = cutoutLocal;
            coverSource = 'auto_cutout';
            if (cut.warning) cutoutWarning = cut.warning;
            state.cutouts += 1;
          } catch (err) {
            cutoutWarning = '自动抠图失败：' + err.message;
          }
        }

        if (candidate.kind === 'group_poster') {
          var groupWarning = '合集图抠图草稿，禁止直接作为单品封面';
          cutoutWarning = cutoutWarning ? cutoutWarning + '；' + groupWarning : groupWarning;
        }

        state.phase = 'pending';
        var created;
        try {
          created = db.createPendingCandidate({
            id: candidateId,
            sourceKey: sourceKey,
            sourceType: 'sanx',
            sourceUrl: sourceUrl,
            seriesSlug: slug,
            name: recognition.name,
            nameJa: recognition.nameJa,
            character: recognition.character,
            characters: recognition.characters,
            category: recognition.category,
            seriesId: recognition.seriesId,
            itemNo: '',
            priceJpy: null,
            year: dateParts ? dateParts.year : null,
            releaseMonth: dateParts ? dateParts.month : null,
            releaseDay: dateParts ? dateParts.day : null,
            originalUrl: candidate.imageUrl,
            originalLocal: originalLocal,
            originalSha1: originalSha1,
            originalKind: candidate.kind,
            cutoutLocal: cutoutLocal,
            cutoutWarning: cutoutWarning,
            coverLocal: coverLocal,
            coverSource: coverSource,
            recognition: recognition.recognition,
            confidence: recognition.confidence,
            payloadHash: hash,
            note: 'San-X 自动预生成草稿，必须人工审核'
          });
        } catch (err) {
          state.errors += 1;
          state.lastError = err.message;
          seriesFailed = true;
          continue;
        }

        if (!created) {
          state.skippedKnown += 1;
        } else {
          state.added += 1;
        }
      }

      if (!dryRun && !seriesFailed && !truncated) {
        db.markSeriesSeen({
          sourceKey: seriesSourceKey(slug),
          seriesSlug: slug,
          titleJa: pageTitle,
          sourceUrl: sourceUrl,
          payloadHash: hash,
          note: '巡检完成'
        });
      }
    }

    state.phase = 'done';
    state.finishedAt = now();
    state.running = false;
    if (!dryRun && state.added > 0) {
      await notifyServerChan({
        title: '萌物集：San-X 新增 ' + state.added + ' 条待审核',
        desp:
          '本次巡检新增 ' + state.added + ' 条待审核草稿。\n' +
          '图片下载 ' + state.imagesDownloaded + ' 张，抠图 ' + state.cutouts + ' 张。\n' +
          '请打开萌物集后台「待审核」逐个审核；未通过不会进入正式库。'
      });
    }
    return cloneState();
  } catch (err) {
    state.errors += 1;
    state.lastError = err.message;
    state.phase = 'error';
    state.finishedAt = now();
    state.running = false;
    console.error('San-X 巡检失败：' + err.message);
    throw err;
  } finally {
    if (locked) releaseLock();
    if (state.running) {
      state.running = false;
      state.finishedAt = now();
    }
  }
}

function syncState() {
  return cloneState();
}

module.exports = {
  PENDING_DIR,
  runSanxMonitor,
  syncState,
  notifyServerChan,
  buildCandidates,
  candidateSourceKey,
  seriesSourceKey,
  payloadHash
};
