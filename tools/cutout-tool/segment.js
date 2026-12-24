// 本地 AI 抠图：@imgly/background-removal-node（ONNX 模型，模型随 npm 包内置，离线可用）。
// 只取模型输出的 alpha 蒙版：高 alpha 保护为不透明原图 RGB，低 alpha 透明，仅中间窄带做前景反解去背景污染。
// 失败时由调用方回退到旧的纯色底抠图。
const sharp = require('sharp');
const { removeBackground } = require('@imgly/background-removal-node');

const DEFAULT_MODEL = process.env.CUTOUT_MODEL === 'medium' ? 'medium' : 'small';
// 保守策略：低 alpha 直接透明；高 alpha 保护为不透明原图；只对中间窄带做前景反解。
const ALPHA_DROP = 0.1;
const ALPHA_SOLID = 0.7;
// 低清晰度商品：不做前景反解，直接按硬阈值二值化，避免主体半透明/漂白。
const BLUR_ALPHA_HARD = 0.4;
const BLUR_LAPLACIAN_THRESHOLD = 45;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

// 8 位灰度拉普拉斯方差：只统计区域内像素（跳过纯白背景），越低表示越模糊。
function laplacianVariance(frame, region) {
  const data = frame.data;
  const fw = frame.width;
  const fh = frame.height;
  const x0 = clamp(Math.floor(region.x), 1, fw - 2);
  const y0 = clamp(Math.floor(region.y), 1, fh - 2);
  const x1 = clamp(Math.ceil(region.x + region.w), 2, fw - 1);
  const y1 = clamp(Math.ceil(region.y + region.h), 2, fh - 1);
  if (x1 - x0 < 2 || y1 - y0 < 2) return null;
  const area = (x1 - x0) * (y1 - y0);
  const step = Math.max(1, Math.floor(Math.sqrt(area / 50000)));
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const at = (y * fw + x) * 4;
      const luma = function (px, py) {
        const p = (py * fw + px) * 4;
        return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      };
      const c = luma(x, y);
      const up = luma(x, y - 1);
      const down = luma(x, y + 1);
      const left = luma(x - 1, y);
      const right = luma(x + 1, y);
      if (c > 250 && up > 250 && down > 250 && left > 250 && right > 250) continue;
      const lap = 4 * c - up - down - left - right;
      count += 1;
      sum += lap;
      sumSq += lap * lap;
    }
  }
  if (count < 12) return null;
  const mean = sum / count;
  return Math.max(0, sumSq / count - mean * mean);
}

async function decodeRaw(buffer, width, height) {
  let pipeline = sharp(buffer).ensureAlpha();
  if (width && height) {
    const meta = await pipeline.metadata();
    if (meta.width !== width || meta.height !== height) {
      pipeline = sharp(buffer)
        .ensureAlpha()
        .resize(width, height, { fit: 'fill' });
    }
  }
  return pipeline.raw().toBuffer({ resolveWithObject: true });
}

// 修补主体内部被误判为背景的“空洞”（例如本子粉色底图被抠掉、只留下图案和边框）：
// 先从原图四边按底色相近像素洪泛出真正的外部背景；凡不在外部背景里、原图颜色又不是底色的
// 透明/半透明像素，说明它其实是商品本体，恢复为不透明原图 RGB。
function restoreInteriorHoles(composed, original, width, height, bgR, bgG, bgB) {
  const total = width * height;
  const holeTolSq = 28 * 28;
  const bgConnected = new Uint8Array(total);
  const bgQueue = new Int32Array(total);
  let bgHead = 0;
  let bgTail = 0;
  function origDistSq(offset) {
    const dr = original[offset] - bgR;
    const dg = original[offset + 1] - bgG;
    const db = original[offset + 2] - bgB;
    return dr * dr + dg * dg + db * db;
  }
  function seedBg(index) {
    if (bgConnected[index]) return;
    const offset = index * 4;
    if (original[offset + 3] < 128) return;
    if (origDistSq(offset) > holeTolSq) return;
    bgConnected[index] = 1;
    bgQueue[bgTail++] = index;
  }
  for (let x = 0; x < width; x += 1) {
    seedBg(x);
    if (height > 1) seedBg((height - 1) * width + x);
  }
  for (let y = 0; y < height; y += 1) {
    seedBg(y * width);
    if (width > 1) seedBg(y * width + width - 1);
  }
  while (bgHead < bgTail) {
    const index = bgQueue[bgHead++];
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) seedBg(index - 1);
    if (x < width - 1) seedBg(index + 1);
    if (y > 0) seedBg(index - width);
    if (y < height - 1) seedBg(index + width);
  }
  let restored = 0;
  for (let pixel = 0; pixel < total; pixel += 1) {
    if (bgConnected[pixel]) continue;
    const at = pixel * 4;
    if (original[at + 3] < 128) continue;
    if (origDistSq(at) <= holeTolSq) continue;
    if (composed[at + 3] >= 252) continue;
    const x = pixel % width;
    const y = (pixel - x) / width;
    const touchesOutside =
      (x > 0 && bgConnected[pixel - 1]) ||
      (x < width - 1 && bgConnected[pixel + 1]) ||
      (y > 0 && bgConnected[pixel - width]) ||
      (y < height - 1 && bgConnected[pixel + width]);
    // 贴着外部背景的半透明边缘保留原软边；内部空洞（或边缘处几乎全透明的像素）恢复主体。
    if (touchesOutside && composed[at + 3] > 72) continue;
    composed[at] = original[at];
    composed[at + 1] = original[at + 1];
    composed[at + 2] = original[at + 2];
    composed[at + 3] = 255;
    restored += 1;
  }
  return restored;
}

async function segmentImage(buffer, options) {
  const opts = options || {};
  const model = opts.model === 'medium' || opts.model === 'small' ? opts.model : DEFAULT_MODEL;
  const blob = new Blob([buffer], { type: 'image/png' });
  const resultBlob = await removeBackground(blob, {
    model: model,
    output: {
      format: 'image/png',
      type: 'foreground'
    }
  });
  const output = Buffer.from(await resultBlob.arrayBuffer());
  const maskRaw = await sharp(output).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = Number(opts.width) || maskRaw.info.width;
  const height = Number(opts.height) || maskRaw.info.height;
  const mask = await decodeRaw(output, width, height);
  const original = await decodeRaw(buffer, width, height);

  const total = width * height;
  const step = Math.max(1, Math.floor(total / 20000));

  // 只用蒙版明确为背景（低 alpha）的原图像素估计底色，优先取四周边缘带，避免商品浅色区域污染底色。
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgCount = 0;
  let fallbackR = 0;
  let fallbackG = 0;
  let fallbackB = 0;
  let fallbackCount = 0;
  const borderX = Math.max(1, Math.round(width * 0.12));
  const borderY = Math.max(1, Math.round(height * 0.12));
  const bgStep = Math.max(1, Math.floor(total / 6000));
  for (let pixel = 0; pixel < total; pixel += bgStep) {
    const at = pixel * 4;
    if (original.data[at + 3] === 0 || mask.data[at + 3] > 6) continue;
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    const border = x < borderX || x >= width - borderX || y < borderY || y >= height - borderY;
    const r = original.data[at];
    const g = original.data[at + 1];
    const b = original.data[at + 2];
    if (border) {
      fallbackR += r;
      fallbackG += g;
      fallbackB += b;
      fallbackCount += 1;
    }
    bgR += r;
    bgG += g;
    bgB += b;
    bgCount += 1;
  }
  if (fallbackCount >= 8) {
    bgR = fallbackR;
    bgG = fallbackG;
    bgB = fallbackB;
    bgCount = fallbackCount;
  }
  if (bgCount > 0) {
    bgR /= bgCount;
    bgG /= bgCount;
    bgB /= bgCount;
  } else {
    bgR = 255;
    bgG = 255;
    bgB = 255;
  }

  // 按检测框计算清晰度；模糊框内改用硬 alpha 阈值，清晰框保持三段保守反解。
  const hardMask = new Uint8Array(total);
  const blurRects = [];
  const blurThreshold =
    Number.isFinite(Number(opts.blurThreshold)) && Number(opts.blurThreshold) > 0
      ? Number(opts.blurThreshold)
      : BLUR_LAPLACIAN_THRESHOLD;
  const frame = { data: original.data, width: width, height: height };
  const regions = Array.isArray(opts.regions) ? opts.regions : [];
  if (regions.length) {
    regions.forEach(function (region) {
      if (!region || !region.w || !region.h) return;
      const variance = laplacianVariance(frame, region);
      if (variance !== null && variance < blurThreshold) {
        blurRects.push({
          x: clamp(Math.floor(region.x), 0, width),
          y: clamp(Math.floor(region.y), 0, height),
          w: clamp(Math.ceil(region.w), 0, width),
          h: clamp(Math.ceil(region.h), 0, height),
          variance: Math.round(variance * 10) / 10
        });
      }
    });
  } else {
    const variance = laplacianVariance(frame, { x: 0, y: 0, w: width, h: height });
    if (variance !== null && variance < blurThreshold) {
      blurRects.push({ x: 0, y: 0, w: width, h: height, variance: Math.round(variance * 10) / 10 });
    }
  }
  blurRects.forEach(function (rect) {
    const x0 = clamp(rect.x, 0, width);
    const y0 = clamp(rect.y, 0, height);
    const x1 = clamp(rect.x + rect.w, 0, width);
    const y1 = clamp(rect.y + rect.h, 0, height);
    for (let y = y0; y < y1; y += 1) {
      hardMask.fill(1, y * width + x0, y * width + x1);
    }
  });

  const composed = Buffer.allocUnsafe(width * height * 4);
  let covered = 0;
  let sampled = 0;
  for (let pixel = 0; pixel < total; pixel += 1) {
    const at = pixel * 4;
    const srcAlpha = original.data[at + 3];
    const maskAlpha = mask.data[at + 3];
    const rawAlpha = Math.round((maskAlpha * srcAlpha) / 255);
    const a = rawAlpha / 255;
    let alpha = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    if (hardMask[pixel]) {
      // 低清晰度商品：硬阈值二值化并保留原图 RGB，不做前景反解，宁可边缘略带底色也不漂白主体。
      if (a < BLUR_ALPHA_HARD) {
        alpha = 0;
      } else {
        alpha = 255;
        r = original.data[at];
        g = original.data[at + 1];
        b = original.data[at + 2];
      }
    } else if (a < ALPHA_DROP) {
      // 低透明区域直接透明。
      alpha = 0;
    } else if (a >= ALPHA_SOLID) {
      // 主体/实心区域：强制不透明并保留原图 RGB，绝不把主体压成半透明或做反解。
      alpha = 255;
      r = original.data[at];
      g = original.data[at + 1];
      b = original.data[at + 2];
    } else {
      // 只有中间窄带才视为半透明边缘：保留原 alpha，并按 I = a*F + (1-a)*B 反解前景色去背景污染。
      alpha = rawAlpha;
      r = original.data[at];
      g = original.data[at + 1];
      b = original.data[at + 2];
      if (srcAlpha === 255 && bgCount > 0) {
        const fr = Math.max(0, Math.min(255, (r - (1 - a) * bgR) / a));
        const fg = Math.max(0, Math.min(255, (g - (1 - a) * bgG) / a));
        const fb = Math.max(0, Math.min(255, (b - (1 - a) * bgB) / a));
        r = Math.round(fr);
        g = Math.round(fg);
        b = Math.round(fb);
      }
    }
    composed[at] = r;
    composed[at + 1] = g;
    composed[at + 2] = b;
    composed[at + 3] = alpha;
    if (pixel % step === 0) {
      sampled += 1;
      if (alpha > 16) covered += 1;
    }
  }

  const restoredHoles = restoreInteriorHoles(
    composed,
    original.data,
    width,
    height,
    bgR,
    bgG,
    bgB
  );

  const finalBuffer = await sharp(composed, {
    raw: { width: width, height: height, channels: 4 }
  })
    .png({ compressionLevel: 6 })
    .toBuffer();

  return {
    buffer: finalBuffer,
    data: composed,
    width: width,
    height: height,
    model: model,
    foregroundRatio: sampled ? covered / sampled : 0,
    blurRegions: blurRects,
    restoredHoles: restoredHoles
  };
}

function median(values) {
  values.sort(function (a, b) {
    return a - b;
  });
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : Math.round((values[mid - 1] + values[mid]) / 2);
}

// 保留商品内部原底色：仍按原图四边洪泛抠掉与画框边缘连通的外部背景（外部透明），
// 但画框内不与外部背景连通的商品本体（含被 AI 抠掉的粉色底图/印刷底色）全部恢复为不透明原图 RGB。
async function preserveCropBase(cropBuffer, cutBuffer) {
  const originalRaw = await sharp(cropBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const width = originalRaw.info.width;
  const height = originalRaw.info.height;
  const original = originalRaw.data;
  const total = width * height;
  let cut = null;
  if (cutBuffer) {
    const cutRaw = await sharp(cutBuffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (cutRaw.info.width === width && cutRaw.info.height === height) cut = cutRaw.data;
  }

  const samples = [];
  function addSample(x, y) {
    const offset = (y * width + x) * 4;
    samples.push({
      r: original[offset],
      g: original[offset + 1],
      b: original[offset + 2],
      a: original[offset + 3],
      cutAlpha: cut ? cut[offset + 3] : 255
    });
  }
  for (let x = 0; x < width; x += 1) {
    addSample(x, 0);
    if (height > 1) addSample(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    addSample(0, y);
    if (width > 1) addSample(width - 1, y);
  }
  const solid = samples.filter(function (sample) {
    return sample.a >= 128;
  });
  const exteriorSamples = solid.filter(function (sample) {
    return sample.cutAlpha <= 16;
  });
  const bgSamples = exteriorSamples.length >= 8 ? exteriorSamples : solid;

  const exterior = new Uint8Array(total);
  const removed = { count: 0 };
  if (bgSamples.length) {
    const bgR = median(bgSamples.map(function (s) { return s.r; }));
    const bgG = median(bgSamples.map(function (s) { return s.g; }));
    const bgB = median(bgSamples.map(function (s) { return s.b; }));
    const tolSq = 16 * 16;
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    function isExteriorColor(index) {
      const offset = index * 4;
      if (original[offset + 3] < 128) return true;
      const dr = original[offset] - bgR;
      const dg = original[offset + 1] - bgG;
      const db = original[offset + 2] - bgB;
      return dr * dr + dg * dg + db * db <= tolSq;
    }
    function seed(index) {
      if (exterior[index]) return;
      if (!isExteriorColor(index)) return;
      exterior[index] = 1;
      queue[tail++] = index;
    }
    for (let x = 0; x < width; x += 1) {
      seed(x);
      if (height > 1) seed((height - 1) * width + x);
    }
    for (let y = 0; y < height; y += 1) {
      seed(y * width);
      if (width > 1) seed(y * width + width - 1);
    }
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = (index - x) / width;
      if (x > 0) seed(index - 1);
      if (x < width - 1) seed(index + 1);
      if (y > 0) seed(index - width);
      if (y < height - 1) seed(index + width);
    }
    for (let index = 0; index < total; index += 1) {
      if (exterior[index]) removed.count += 1;
    }
    // 极端情况下（如白底白商品）纯色洪泛不可靠，退回 AI 蒙版排除的外部透明区域。
    if ((removed.count / total > 0.97 || removed.count / total < 0.005) && cut) {
      exterior.fill(0);
      removed.count = 0;
      const q2 = new Int32Array(total);
      let h2 = 0;
      let t2 = 0;
      function seedCut(index) {
        if (exterior[index]) return;
        if (cut[index * 4 + 3] > 16) return;
        exterior[index] = 1;
        q2[t2++] = index;
      }
      for (let x = 0; x < width; x += 1) {
        seedCut(x);
        if (height > 1) seedCut((height - 1) * width + x);
      }
      for (let y = 0; y < height; y += 1) {
        seedCut(y * width);
        if (width > 1) seedCut(y * width + width - 1);
      }
      while (h2 < t2) {
        const index = q2[h2++];
        const x = index % width;
        const y = (index - x) / width;
        if (x > 0) seedCut(index - 1);
        if (x < width - 1) seedCut(index + 1);
        if (y > 0) seedCut(index - width);
        if (y < height - 1) seedCut(index + width);
      }
      for (let index = 0; index < total; index += 1) {
        if (exterior[index]) removed.count += 1;
      }
    }
  }

  const output = Buffer.allocUnsafe(total * 4);
  for (let pixel = 0; pixel < total; pixel += 1) {
    const offset = pixel * 4;
    if (exterior[pixel]) {
      output[offset] = 0;
      output[offset + 1] = 0;
      output[offset + 2] = 0;
      output[offset + 3] = 0;
      continue;
    }
    output[offset] = original[offset];
    output[offset + 1] = original[offset + 1];
    output[offset + 2] = original[offset + 2];
    let alpha = 255;
    if (cut) {
      const x = pixel % width;
      const y = (pixel - x) / width;
      const touchesExterior =
        (x > 0 && exterior[pixel - 1]) ||
        (x < width - 1 && exterior[pixel + 1]) ||
        (y > 0 && exterior[pixel - width]) ||
        (y < height - 1 && exterior[pixel + width]);
      if (touchesExterior) {
        const cutAlpha = cut[offset + 3];
        if (cutAlpha >= 32 && cutAlpha < 255) alpha = cutAlpha;
      }
    }
    output[offset + 3] = alpha;
  }

  const buffer = await sharp(output, {
    raw: { width: width, height: height, channels: 4 }
  })
    .png({ compressionLevel: 6 })
    .toBuffer();
  return {
    buffer: buffer,
    width: width,
    height: height,
    removedPixels: removed.count
  };
}

module.exports = {
  segmentImage: segmentImage,
  restoreInteriorHoles: restoreInteriorHoles,
  preserveCropBase: preserveCropBase
};
