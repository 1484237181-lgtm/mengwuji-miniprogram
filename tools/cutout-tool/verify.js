// 管线自检：node tools/cutout-tool/verify.js
// 使用现有素材验证 检测 → 裁剪 → 抠图 → 白底合成 → 兜底/透明输入。
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const sharp = require('sharp');
const { detectRegions, cropRegion } = require('../../admin/regions');
const { cutoutBuffer, TRANSPARENT_INPUT } = require('../../admin/cutout');

const FIXTURE = path.join(
  __dirname,
  '../../admin/backup/catalog/2026/2026-10-toy-photo/banner.jpg'
);

function pass(name, detail) {
  console.log('PASS ' + name + (detail ? ' — ' + detail : ''));
}

(async function () {
  const buffer = await fs.promises.readFile(FIXTURE);

  // 1. 整图多商品检测
  const detected = await detectRegions(buffer);
  assert(detected.width > 0 && detected.height > 0, '检测结果尺寸无效');
  assert(detected.regions.length > 0, '素材应至少检测到一个区域');
  detected.regions.forEach(function (region) {
    assert(region.x >= 0 && region.y >= 0 && region.w > 0 && region.h > 0, '区域坐标无效');
    assert(
      region.x + region.w <= detected.width && region.y + region.h <= detected.height,
      '区域超出图片边界'
    );
  });
  pass('detectRegions', detected.regions.length + ' 个区域，' + detected.width + 'x' + detected.height);

  // 2. 裁剪
  const crop = await cropRegion(buffer, detected.regions[0], { padding: 0 });
  const cropMeta = await sharp(crop.buffer).metadata();
  assert.strictEqual(cropMeta.format, 'png', '裁剪结果应为 PNG');
  assert(crop.width > 0 && crop.height > 0, '裁剪尺寸无效');
  pass('cropRegion', crop.width + 'x' + crop.height);

  // 3. 透明抠图
  const cut = await cutoutBuffer(crop.buffer);
  const cutMeta = await sharp(cut.buffer).metadata();
  assert.strictEqual(cutMeta.format, 'png', '抠图结果应为 PNG');
  assert(cutMeta.hasAlpha, '抠图结果应带 alpha 通道');
  const cutStats = await sharp(cut.buffer).stats();
  const alpha = cutStats.channels[cutMeta.channels - 1];
  if (cut.stats.removedRatio > 0) {
    assert.strictEqual(alpha.min, 0, '抠图应包含透明像素');
  }
  assert(alpha.max > 0, '抠图应保留可见像素');
  pass('cutoutBuffer', cut.stats.width + 'x' + cut.stats.height);

  // 3b. 保持画幅抠图：输出尺寸必须与原图一致，便于按原图坐标切分。
  const blob = await sharp({
    create: { width: 100, height: 80, channels: 3, background: '#cc3366' }
  })
    .png()
    .toBuffer();
  const framedInput = await sharp({
    create: { width: 400, height: 300, channels: 3, background: '#ffffff' }
  })
    .composite([{ input: blob, left: 150, top: 110 }])
    .png()
    .toBuffer();
  const framed = await cutoutBuffer(framedInput, { preserveFrame: true });
  assert.strictEqual(framed.stats.width, 400, '保持画幅时宽度不应变化');
  assert.strictEqual(framed.stats.height, 300, '保持画幅时高度不应变化');
  const framedMeta = await sharp(framed.buffer).metadata();
  assert.strictEqual(framedMeta.width, 400);
  assert.strictEqual(framedMeta.height, 300);
  const autoCropped = await cutoutBuffer(framedInput);
  assert(autoCropped.stats.width < 400, '默认模式仍应裁掉透明边');
  pass(
    'preserveFrame',
    framedMeta.width + 'x' + framedMeta.height + '；默认 ' +
      autoCropped.stats.width + 'x' + autoCropped.stats.height
  );

  // 4. 白底合成
  const white = await sharp(cut.buffer).flatten({ background: '#ffffff' }).png().toBuffer();
  const whiteStats = await sharp(white).stats();
  assert.strictEqual(whiteStats.isOpaque, true, '白底图应完全不透明');
  pass('flatten white', 'isOpaque=true');

  // 5. 空白图兜底
  const blank = await sharp({
    create: { width: 500, height: 400, channels: 3, background: '#ffffff' }
  })
    .png()
    .toBuffer();
  const blankDetected = await detectRegions(blank);
  assert.strictEqual(blankDetected.regions.length, 1, '空白图应只有整图兜底框');
  assert(blankDetected.warning.length > 0, '空白图应给出兜底警告');
  assert.strictEqual(blankDetected.regions[0].x, 0);
  assert.strictEqual(blankDetected.regions[0].y, 0);
  pass('fallback', blankDetected.regions[0].w + 'x' + blankDetected.regions[0].h);

  // 6. 透明输入拒绝
  const transparentPng = await sharp({
    create: {
      width: 200,
      height: 200,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 0 }
    }
  })
    .png()
    .toBuffer();
  let code = '';
  try {
    await cutoutBuffer(transparentPng);
  } catch (err) {
    code = err.code;
  }
  assert.strictEqual(code, TRANSPARENT_INPUT, '透明图片应被拒绝');
  pass('transparent input rejected');

  console.log('全部检查通过。');
})().catch(function (err) {
  console.error('FAIL — ' + (err && err.message ? err.message : err));
  process.exit(1);
});
