// 我的物品图片只缓存到小程序本机用户目录；同一微信账号在本机可见，不跨设备同步。
function customImageDir() {
  var base = wx.env && wx.env.USER_DATA_PATH;
  return base ? base + '/custom-items' : '';
}

function saveLocalImage(tempPath) {
  return new Promise(function (resolve, reject) {
    if (!tempPath) {
      reject(new Error('缺少图片'));
      return;
    }
    var dir = customImageDir();
    if (!dir) {
      resolve(tempPath);
      return;
    }
    var fs = wx.getFileSystemManager();
    try {
      fs.mkdirSync(dir, true);
    } catch (e) {
      // 目录已存在时忽略
    }
    var match = String(tempPath).match(/\.([a-zA-Z0-9]+)(?:\?.*)?$/);
    var ext = match ? match[1].toLowerCase() : 'jpg';
    if (['jpg', 'jpeg', 'png', 'webp', 'gif'].indexOf(ext) < 0) ext = 'jpg';
    var dest =
      dir +
      '/ci_' +
      Date.now() +
      '_' +
      Math.random().toString(36).slice(2, 8) +
      '.' +
      ext;
    try {
      fs.copyFileSync(tempPath, dest);
      resolve(dest);
    } catch (err) {
      reject(err);
    }
  });
}

function removeLocalImage(path) {
  if (!path) return;
  var dir = customImageDir();
  if (!dir || String(path).indexOf(dir + '/') !== 0) return;
  try {
    wx.getFileSystemManager().unlinkSync(path);
  } catch (e) {
    // 文件已不存在时忽略
  }
}

module.exports = {
  saveLocalImage: saveLocalImage,
  removeLocalImage: removeLocalImage
};
