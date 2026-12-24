// 从 admin/history-all.json 生成历年专题图片与数据。
// admin/history-all.json 由 San-X 官方 Rilakkuma History 分页（?page=1..5）提取。
// 图片源目录：D:\Amwjqsx\history（San-X 官方 Rilakkuma History 页面缓存）。
// 专题元数据写入本地后台数据库；图片写入后台图片目录，由 URL 远程读取。
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const db = require('../admin/db');
const { resolveAssetBase } = require('./asset-base');
const { writeHistoryData } = require('./history-data');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_DIR = 'D:/Amwjqsx/history';
const META_FILE = path.join(ROOT, 'admin', 'history-all.json');
const TITLE_ZH_FILE = path.join(ROOT, 'admin', 'history-titles-zh.json');
const OUT_IMAGE_DIR = path.join(ROOT, 'admin', 'uploads', 'history');
const OUT_DATA_FILE = path.join(ROOT, 'miniprogram', 'data', 'history-topics.js');
const IMAGE_SIZE = 360;
const IMAGE_QUALITY = 76;

function walk(dir, out) {
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    var full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.webp$/i.test(entry.name)) out.push(full);
  });
  return out;
}

function sourceName(url) {
  return String(url || '').split('/').pop().toLowerCase();
}

function readTitleZh() {
  return JSON.parse(fs.readFileSync(TITLE_ZH_FILE, 'utf8'));
}

async function main() {
  var imageBase = resolveAssetBase();
  var entries = JSON.parse(fs.readFileSync(META_FILE, 'utf8'));
  var titleZh = readTitleZh();
  var files = walk(SOURCE_DIR, []);
  var byName = {};
  files.forEach(function (file) {
    byName[path.basename(file).toLowerCase()] = file;
  });

  fs.mkdirSync(OUT_IMAGE_DIR, { recursive: true });

  var rows = [];
  var missing = [];

  for (var i = 0; i < entries.length; i++) {
    var entry = entries[i];
    var source = byName[sourceName(entry.listImageUrl)];
    if (!source) {
      missing.push(entry.id + ' ' + entry.title);
      continue;
    }

    var date = new Date(entry.publishedAt);
    var outFile = path.join(OUT_IMAGE_DIR, entry.id + '.jpg');
    await sharp(source)
      .resize(IMAGE_SIZE, IMAGE_SIZE, {
        fit: 'contain',
        background: '#FFF8EC'
      })
      .jpeg({ quality: IMAGE_QUALITY, mozjpeg: true })
      .toFile(outFile);

    var imagePath = '/uploads/history/' + entry.id + '.jpg';
    var topic = {
      id: entry.id,
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      titleJa: String(entry.title || '').trim(),
      titleZh: titleZh[String(entry.id)] || String(entry.title || '').trim(),
      image: imagePath,
      sourceUrl: entry.specialPageUrl || '',
      description: String(entry.description || '').trim(),
      publishedAt: entry.publishedAt || null
    };
    db.saveHistoryTopic(topic);

    rows.push({
      id: topic.id,
      year: topic.year,
      month: topic.month,
      titleJa: topic.titleJa,
      titleZh: topic.titleZh,
      image: imageBase + imagePath
    });
  }

  db.bindTopicsByMonth();

  rows.sort(function (a, b) {
    if (a.year !== b.year) return b.year - a.year;
    if (a.month !== b.month) return b.month - a.month;
    return b.id - a.id;
  });

  var content = writeHistoryData(
    OUT_DATA_FILE,
    rows.map(function (row) {
      return [row.id, row.year, row.month, row.titleJa, row.titleZh, row.image];
    })
  );

  console.log('topics:', rows.length);
  console.log('images:', OUT_IMAGE_DIR);
  console.log('data: ' + (Buffer.byteLength(content) / 1024).toFixed(1) + ' KB');
  if (missing.length) {
    console.log('missing:');
    missing.forEach(function (line) {
      console.log('  ' + line);
    });
  }
}

if (require.main === module) {
  main().catch(function (error) {
    console.error(error);
    process.exit(1);
  });
} else {
  module.exports = { main: main };
}
