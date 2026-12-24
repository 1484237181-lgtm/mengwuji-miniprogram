const config = require('./config');
const store = require('./services/store');
const catalog = require('./services/catalog');

function refreshCurrentPage() {
  var pages = getCurrentPages();
  if (!pages || !pages.length) return;
  var top = pages[pages.length - 1];
  if (pages.length === 1 && top && top.route) {
    var options = top.options || {};
    var query = Object.keys(options)
      .map(function (key) {
        return encodeURIComponent(key) + '=' + encodeURIComponent(options[key]);
      })
      .join('&');
    wx.reLaunch({
      url: '/' + top.route + (query ? '?' + query : '')
    });
    return;
  }
  if (top && typeof top.refresh === 'function') top.refresh();
  else if (top && typeof top.onShow === 'function') top.onShow();
}

App({
  globalData: {
    config: config
  },
  onLaunch: function () {
    if (!config.USE_MOCK && wx.cloud) {
      wx.cloud.init({
        env: config.CLOUD_ENV,
        traceUser: true
      });
    }
    // 有完整缓存时才清理本地残留的悬空收藏；离线种子不完整，不能据此删除收藏。
    store.pruneInactiveFavorites();

    // 启动后后台检查 COS 上的公开图鉴版本；失败时继续使用本地缓存或包内种子。
    catalog
      .refreshFromRemote()
      .then(function (result) {
        if (!result || !result.updated) return;
        store.reloadCatalog(result.snapshot);
        if (catalog.isComplete()) store.pruneInactiveFavorites();
        refreshCurrentPage();
      })
      .catch(function (err) {
        var message = String((err && err.message) || err);
        console.warn('[catalog] 更新图鉴失败，继续使用本地数据：' + message);
        // 开发版/预览版把失败原因直接显示出来，方便真机排查域名或下载问题。
        try {
          var info = wx.getAccountInfoSync && wx.getAccountInfoSync();
          var env = info && info.miniProgram && info.miniProgram.envVersion;
          if (env !== 'release') {
            wx.showModal({
              title: '图鉴更新失败',
              content: message,
              showCancel: false
            });
          }
        } catch (showErr) {
          // 忽略展示失败。
        }
      });
  }
});
