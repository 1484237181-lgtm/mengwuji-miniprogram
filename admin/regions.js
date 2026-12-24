// 本地矩形检测：sharp 缩放/旋转后做背景色差值 + 4 邻接连通域。
// 不依赖 ML / 付费 API；检测结果只是候选框，必须人工确认后才能抠图。
const sharp = require('sharp');

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort(function (a, b) {
    return a - b;
  });
  return sorted[Math.floor(sorted.length / 2)];
}

function borderBackground(data, width, height, channels) {
  const red = [];
  const green = [];
  const blue = [];
  const step = Math.max(1, Math.floor(Math.max(width, height) / 300));
  function sample(x, y) {
    const at = (y * width + x) * channels;
    red.push(data[at]);
    green.push(data[at + 1]);
    blue.push(data[at + 2]);
  }
  for (let x = 0; x < width; x += step) {
    sample(x, 0);
    sample(x, height - 1);
  }
  for (let y = 0; y < height; y += step) {
    sample(0, y);
    sample(width - 1, y);
  }
  return { r: median(red), g: median(green), b: median(blue) };
}

function touchesEdges(box, width, height) {
  let count = 0;
  if (box.x <= 1) count += 1;
  if (box.y <= 1) count += 1;
  if (box.x + box.w >= width - 1) count += 1;
  if (box.y + box.h >= height - 1) count += 1;
  return count;
}

function overlapRatio(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  if (right <= left || bottom <= top) return 0;
  const area = (right - left) * (bottom - top);
  return area / Math.min(a.w * a.h, b.w * b.h);
}

function mergeBoxes(boxes) {
  const merged = [];
  boxes
    .slice()
    .sort(function (a, b) {
      return b.pixels - a.pixels;
    })
    .forEach(function (box) {
      for (let i = 0; i < merged.length; i += 1) {
        if (overlapRatio(box, merged[i]) >= 0.65) {
          const other = merged[i];
          const left = Math.min(box.x, other.x);
          const top = Math.min(box.y, other.y);
          const right = Math.max(box.x + box.w, other.x + other.w);
          const bottom = Math.max(box.y + box.h, other.y + other.h);
          other.x = left;
          other.y = top;
          other.w = right - left;
          other.h = bottom - top;
          other.pixels += box.pixels;
          return;
        }
      }
      merged.push(Object.assign({}, box));
    });
  return merged;
}

async function detectRegions(buffer, options) {
  const opts = options || {};
  const maxSide = Number(opts.maxSide) || 1400;
  const threshold = Number(opts.threshold) || 26;
  const prepared = await sharp(buffer)
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const data = prepared.data;
  const width = prepared.info.width;
  const height = prepared.info.height;
  const channels = prepared.info.channels;
  const background = borderBackground(data, width, height, channels);
  const total = width * height;
  const mask = new Uint8Array(total);
  const thresholdSum = threshold * 3;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * channels;
      const alpha = channels > 3 ? data[at + 3] : 255;
      const diff =
        Math.abs(data[at] - background.r) +
        Math.abs(data[at + 1] - background.g) +
        Math.abs(data[at + 2] - background.b);
      if (alpha > 24 && diff > thresholdSum) mask[y * width + x] = 1;
    }
  }

  const queue = new Int32Array(total);
  const boxes = [];
  for (let start = 0; start < total; start += 1) {
    if (!mask[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail] = start;
    tail += 1;
    mask[start] = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    let pixels = 0;

    while (head < tail) {
      const at = queue[head];
      head += 1;
      const x = at % width;
      const y = Math.floor(at / width);
      pixels += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[at - 1]) {
        mask[at - 1] = 0;
        queue[tail] = at - 1;
        tail += 1;
      }
      if (x + 1 < width && mask[at + 1]) {
        mask[at + 1] = 0;
        queue[tail] = at + 1;
        tail += 1;
      }
      if (y > 0 && mask[at - width]) {
        mask[at - width] = 0;
        queue[tail] = at - width;
        tail += 1;
      }
      if (y + 1 < height && mask[at + width]) {
        mask[at + width] = 0;
        queue[tail] = at + width;
        tail += 1;
      }
    }

    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    if (pixels < Math.max(24, total * 0.0008)) continue;
    if (w < 6 || h < 6) continue;
    const box = { x: minX, y: minY, w: w, h: h, pixels: pixels };
    if (touchesEdges(box, width, height) >= 3) continue;
    if ((w * h) / total > 0.9) continue;
    boxes.push(box);
  }

  const merged = mergeBoxes(boxes)
    .sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 40) return a.y - b.y;
      return a.x - b.x;
    })
    .slice(0, 40);

  const orig = await sharp(buffer).rotate().metadata();
  const origWidth = orig.width || width;
  const origHeight = orig.height || height;
  const scaleX = origWidth / width;
  const scaleY = origHeight / height;

  let warning = '';
  let items = merged.map(function (box, index) {
    const compactness = box.pixels / (box.w * box.h);
    const edgeCount = touchesEdges(box, width, height);
    let confidence = 65;
    if (edgeCount === 0 && compactness > 0.3) confidence = 90;
    else if (edgeCount <= 1 && compactness > 0.18) confidence = 75;
    else confidence = 52;
    if (box.w * box.h > total * 0.55) confidence = Math.min(confidence, 55);
    const padX = Math.max(2, Math.round(box.w * 0.02));
    const padY = Math.max(2, Math.round(box.h * 0.02));
    const left = Math.max(0, Math.round((box.x - padX) * scaleX));
    const top = Math.max(0, Math.round((box.y - padY) * scaleY));
    const right = Math.min(origWidth, Math.round((box.x + box.w + padX) * scaleX));
    const bottom = Math.min(origHeight, Math.round((box.y + box.h + padY) * scaleY));
    const w = Math.max(1, right - left);
    const h = Math.max(1, bottom - top);
    return {
      x: left,
      y: top,
      w: w,
      h: h,
      areaRatio: (w * h) / (origWidth * origHeight),
      orderIndex: index,
      detectionConfidence: confidence,
      detectionStats: JSON.stringify({
        compactness: Math.round(compactness * 1000) / 1000,
        edgeCount: edgeCount,
        pixels: box.pixels
      }),
      uncertain: confidence < 50
    };
  });

  if (!items.length) {
    items = [
      {
        x: 0,
        y: 0,
        w: origWidth,
        h: origHeight,
        areaRatio: 1,
        orderIndex: 0,
        detectionConfidence: 40,
        detectionStats: JSON.stringify({ fallback: true }),
        uncertain: true
      }
    ];
    warning = '没有检测到独立商品区域，已退回整图单框，请人工确认';
  }

  return {
    regions: items,
    width: origWidth,
    height: origHeight,
    background: background,
    warning: warning
  };
}

async function prepareSource(buffer) {
  const prepared = await sharp(buffer)
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: prepared.data,
    width: prepared.info.width,
    height: prepared.info.height
  };
}

async function cropPrepared(source, region, options) {
  const opts = options || {};
  const width = source.width;
  const height = source.height;
  const padding = Number(opts.padding) || 0;
  const left = Math.max(0, Math.round(Number(region.x) || 0) - padding);
  const top = Math.max(0, Math.round(Number(region.y) || 0) - padding);
  const right = Math.min(
    width,
    Math.round((Number(region.x) || 0) + (Number(region.w) || 1) + padding)
  );
  const bottom = Math.min(
    height,
    Math.round((Number(region.y) || 0) + (Number(region.h) || 1) + padding)
  );
  const cropWidth = Math.max(1, right - left);
  const cropHeight = Math.max(1, bottom - top);
  const cropped = Buffer.allocUnsafe(cropWidth * cropHeight * 4);
  for (let row = 0; row < cropHeight; row += 1) {
    const start = ((top + row) * width + left) * 4;
    source.data.copy(cropped, row * cropWidth * 4, start, start + cropWidth * 4);
  }
  const out = await sharp(cropped, {
    raw: { width: cropWidth, height: cropHeight, channels: 4 }
  })
    .png({ compressionLevel: 6 })
    .toBuffer({ resolveWithObject: true });
  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height,
    left: left,
    top: top
  };
}

async function cropRegion(buffer, region, options) {
  const source = await prepareSource(buffer);
  return cropPrepared(source, region, options);
}

module.exports = {
  detectRegions: detectRegions,
  prepareSource: prepareSource,
  cropPrepared: cropPrepared,
  cropRegion: cropRegion
};
