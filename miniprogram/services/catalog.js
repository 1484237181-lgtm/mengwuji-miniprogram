// 图鉴数据加载：优先读本地缓存的 COS 完整快照；没有缓存时用包内少量离线备用种子。
// 启动后在后台检查 COS 上的 version.json，有更新则下载分片并原子替换缓存。
// 这里只处理公开图鉴数据，不读写任何用户收藏/记录。
const config = require('../config');

const BUNDLED_SNAPSHOT = {
  series: require('../data/user-items'),
  historyTopics: require('../data/history-topics'),
  categories: require('../data/user-categories')
};

const CACHE_FILE = 'mwj-catalog-cache-v1.json';
const CLOUD_FORMAT = 1;
const MAX_CHUNKS = 200;
const CHUNK_CONCURRENCY = 3;

function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (
    !Array.isArray(raw.series) ||
    !Array.isArray(raw.historyTopics) ||
    !Array.isArray(raw.categories)
  ) {
    return null;
  }
  return {
    series: raw.series,
    historyTopics: raw.historyTopics,
    categories: raw.categories,
    characters: Array.isArray(raw.characters) ? raw.characters : []
  };
}

function getFs() {
  if (typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') {
    return null;
  }
  return wx.getFileSystemManager();
}

function cachePath() {
  if (typeof wx === 'undefined' || !wx.env || !wx.env.USER_DATA_PATH) return '';
  return wx.env.USER_DATA_PATH + '/' + CACHE_FILE;
}

function readCache() {
  var file = cachePath();
  var fs = getFs();
  if (!file || !fs) return null;
  try {
    var parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed.version !== 'string' || !parsed.version) return null;
    var snapshot = normalizeSnapshot(parsed.snapshot);
    if (!snapshot) return null;
    return { version: parsed.version, snapshot: snapshot };
  } catch (err) {
    return null;
  }
}

function writeCache(version, snapshot) {
  var file = cachePath();
  var fs = getFs();
  if (!file || !fs) return;
  var text = JSON.stringify({
    version: version,
    savedAt: Date.now(),
    snapshot: snapshot
  });
  var tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    try {
      fs.renameSync(tmp, file);
    } catch (renameErr) {
      fs.writeFileSync(file, text, 'utf8');
      try {
        fs.unlinkSync(tmp);
      } catch (unlinkErr) {
        // 临时文件清理失败不影响已写入的缓存。
      }
    }
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch (unlinkErr) {
      // 忽略临时文件清理失败。
    }
  }
}

var cached = readCache();
var current = cached
  ? { version: cached.version, snapshot: cached.snapshot, source: 'cache' }
  : { version: '', snapshot: BUNDLED_SNAPSHOT, source: 'bundled' };

function getCurrent() {
  return current;
}

// 只有来自 COS 的完整快照（缓存或刚下载）才算完整图鉴；包内种子不完整，不能据此清理收藏。
function isComplete() {
  return current.source === 'cache' || current.source === 'remote';
}

function downloadText(url) {
  return new Promise(function (resolve, reject) {
    if (typeof wx === 'undefined' || typeof wx.downloadFile !== 'function') {
      reject(new Error('当前环境不支持下载图鉴数据'));
      return;
    }
    wx.downloadFile({
      url: url,
      success: function (res) {
        if (!res || !res.tempFilePath) {
          reject(new Error('图鉴下载失败：没有返回临时文件'));
          return;
        }
        if (res.statusCode && res.statusCode !== 200) {
          reject(new Error('图鉴下载失败（HTTP ' + res.statusCode + '）'));
          return;
        }
        try {
          var fs = getFs();
          if (!fs) throw new Error('文件系统不可用');
          var text = fs.readFileSync(res.tempFilePath, 'utf8');
          resolve(typeof text === 'string' ? text : String(text));
        } catch (err) {
          reject(err);
        }
      },
      fail: function (err) {
        reject(new Error((err && err.errMsg) || '图鉴下载失败'));
      }
    });
  });
}

function downloadChunks(base, version, total, parts) {
  var next = 0;
  function worker() {
    if (next >= total) return Promise.resolve();
    var idx = next;
    next += 1;
    var url = base + '/chunks/' + version + '/' + idx + '.part';
    return downloadText(url).then(function (text) {
      parts[idx] = text;
      return worker();
    });
  }
  var workers = [];
  var count = Math.min(CHUNK_CONCURRENCY, total);
  for (var i = 0; i < count; i += 1) {
    workers.push(worker());
  }
  return Promise.all(workers);
}

function fetchRemoteSnapshot() {
  var base = String(config.CATALOG_BASE_URL || '').replace(/\/+$/, '');
  if (!base) return Promise.resolve({ updated: false, disabled: true });

  return downloadText(base + '/version.json?t=' + Date.now()).then(function (text) {
    var meta;
    try {
      meta = JSON.parse(text);
    } catch (err) {
      throw new Error('图鉴版本文件解析失败');
    }
    if (!meta || Number(meta.format) !== CLOUD_FORMAT) {
      throw new Error('图鉴版本格式不支持');
    }
    var version = typeof meta.version === 'string' ? meta.version : '';
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(version)) {
      throw new Error('图鉴版本号无效');
    }
    var total = Number(meta.chunkCount);
    if (!isFinite(total) || total < 1 || total > MAX_CHUNKS || Math.floor(total) !== total) {
      throw new Error('图鉴分片数量异常');
    }
    if (version === current.version) {
      return { updated: false, version: version };
    }

    var parts = new Array(total);
    return downloadChunks(base, version, total, parts).then(function () {
      for (var i = 0; i < total; i += 1) {
        if (typeof parts[i] !== 'string') {
          throw new Error('图鉴分片缺失：' + i);
        }
      }
      var payload;
      try {
        payload = JSON.parse(parts.join(''));
      } catch (err) {
        throw new Error('图鉴数据解析失败');
      }
      if (
        !payload ||
        Number(payload.format) !== CLOUD_FORMAT ||
        payload.version !== version
      ) {
        throw new Error('图鉴版本校验失败');
      }
      var snapshot = normalizeSnapshot(payload);
      if (!snapshot) throw new Error('图鉴数据格式错误');

      writeCache(version, snapshot);
      current = { version: version, snapshot: snapshot, source: 'remote' };
      return { updated: true, version: version, snapshot: snapshot };
    });
  });
}

var inflight = null;

function refreshFromRemote() {
  if (inflight) return inflight;
  inflight = fetchRemoteSnapshot().then(
    function (result) {
      inflight = null;
      return result;
    },
    function (err) {
      inflight = null;
      throw err;
    }
  );
  return inflight;
}

module.exports = {
  getCurrent: getCurrent,
  isComplete: isComplete,
  refreshFromRemote: refreshFromRemote
};
