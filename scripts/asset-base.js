// 统一解析小程序图片基址：环境变量 → 云存储配置 → 局域网后台。
const fs = require('fs');
const path = require('path');
const { getLanIp } = require('../admin/network');

const ROOT = path.join(__dirname, '..');
const CLOUD_CONFIG = path.join(ROOT, 'admin', 'data', 'cloud-config.json');

function readCloudBase() {
  try {
    const config = JSON.parse(fs.readFileSync(CLOUD_CONFIG, 'utf8'));
    return config && config.base ? String(config.base) : '';
  } catch (err) {
    return '';
  }
}

function resolveAssetBase() {
  return (
    process.env.MWJ_IMAGE_BASE ||
    process.env.MWJ_ASSET_BASE ||
    readCloudBase() ||
    'http://' + getLanIp() + ':8765'
  ).replace(/\/+$/, '');
}

module.exports = { resolveAssetBase: resolveAssetBase, CLOUD_CONFIG: CLOUD_CONFIG };
