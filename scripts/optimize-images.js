// 把后台上传的原图压成适合卡片展示的远程图片。
// 图片写入 admin/uploads/optimized，由后台/云存储 URL 提供，不再打进小程序包。
// 用法：node scripts/optimize-images.js
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const UPLOAD_DIR = path.join(ROOT, 'admin', 'uploads');
const OUT_DIR = path.join(UPLOAD_DIR, 'optimized');
const MAP_FILE = path.join(ROOT, 'admin', 'data', 'image-map.json');

const IMAGE_EXT = new Set(['.webp', '.png', '.jpg', '.jpeg', '.gif']);

function walk(dir, out) {
  if (!fs.existsSync(dir)) return out;
  fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (full === OUT_DIR) return;
      walk(full, out);
    } else if (IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  });
  return out;
}

async function optimizeAll() {
  const files = walk(UPLOAD_DIR, []).filter(function (file) {
    // 历年专题缩略图由 import-history 单独生成，保留原图尺寸。
    return file.indexOf(path.join(UPLOAD_DIR, 'history') + path.sep) !== 0;
  });
  const map = {};
  let total = 0;
  let updated = 0;

  for (const src of files) {
    const rel = path.relative(UPLOAD_DIR, src).split(path.sep).join('/');
    const ext = path.extname(src);
    const base = path.basename(src, ext);
    const isBanner = /^banner/i.test(base);
    const isCutout = rel.indexOf('cutout/') === 0;
    const maxWidth = isBanner ? 900 : 720;
    const maxHeight = isBanner ? 1260 : 1400;
    const quality = isBanner ? 72 : 68;
    // 抠图结果必须保留透明通道，输出 PNG；其余图片统一输出 JPG。
    const outRel = rel.replace(/\.[^.]+$/, isCutout ? '.png' : '.jpg');
    const dest = path.join(OUT_DIR, outRel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });

    // 上传/抠图一次只新增一张图；已有且比原图新的压缩结果直接复用，
    // 避免每传一张都重新编码整个 uploads 目录。
    const destStat = fs.existsSync(dest) ? fs.statSync(dest) : null;
    if (!destStat || destStat.mtimeMs < fs.statSync(src).mtimeMs) {
      const pipeline = sharp(src).rotate().resize({
        width: maxWidth,
        height: maxHeight,
        fit: 'inside',
        withoutEnlargement: true
      });
      if (isCutout) {
        await pipeline.png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(dest);
      } else {
        await pipeline.jpeg({ quality: quality, mozjpeg: true }).toFile(dest);
      }
      updated += 1;
    }

    const size = fs.statSync(dest).size;
    total += size;
    map['/uploads/' + rel] = '/uploads/optimized/' + outRel;
  }

  fs.mkdirSync(path.dirname(MAP_FILE), { recursive: true });
  const tmpFile = MAP_FILE + '.tmp-' + process.pid;
  fs.writeFileSync(tmpFile, JSON.stringify(map, null, 2), 'utf8');
  try {
    fs.renameSync(tmpFile, MAP_FILE);
  } catch (err) {
    // Windows 上目标被占用时退回直接写。
    fs.writeFileSync(MAP_FILE, JSON.stringify(map, null, 2), 'utf8');
    fs.rmSync(tmpFile, { force: true });
  }
  console.log(
    '[optimize-images] ' +
      files.length +
      ' 张（更新 ' +
      updated +
      ' 张） → ' +
      (total / 1048576).toFixed(2) +
      ' MB；映射写入 ' +
      MAP_FILE
  );
}

if (require.main === module) {
  optimizeAll().catch(function (err) {
    console.error('[optimize-images] 失败：' + err.message);
    process.exit(1);
  });
}

module.exports = { optimizeAll: optimizeAll, OUT_DIR: OUT_DIR };
