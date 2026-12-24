// 本地纯色底抠图：从图片四边洪泛填充识别背景，输出透明 PNG。
// 只适合白底/纯色底商品图；复杂背景会由 borderUniformity 警告提示。
const sharp = require('sharp');

const TRANSPARENT_INPUT = 'TRANSPARENT_INPUT';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function median(values) {
  values.sort(function (a, b) {
    return a - b;
  });
  const mid = values.length >> 1;
  return values.length % 2 ? values[mid] : Math.round((values[mid - 1] + values[mid]) / 2);
}

async function cutoutBuffer(input, options) {
  const opts = options || {};
  const tolerance = clamp(Number(opts.tolerance) || 15, 5, 80);
  const maxSide = Number(opts.maxSide) || 1600;
  const preserveFrame = opts.preserveFrame === true;
  const tolSq = tolerance * tolerance;

  let image = sharp(input).rotate();
  const meta = await image.metadata();
  if (Math.max(meta.width || 0, meta.height || 0) > maxSide) {
    image = image.resize({
      width: maxSide,
      height: maxSide,
      fit: 'inside',
      withoutEnlargement: true
    });
  }
  const raw = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const data = raw.data;
  const width = raw.info.width;
  const height = raw.info.height;
  const total = width * height;

  const xStep = Math.max(1, Math.floor(width / 4000));
  const yStep = Math.max(1, Math.floor(height / 4000));
  const samples = [];
  const transparentBorder = { count: 0, total: 0 };

  function collect(x, y) {
    const offset = (y * width + x) * 4;
    transparentBorder.total += 1;
    if (data[offset + 3] < 250) transparentBorder.count += 1;
    samples.push(offset);
  }

  for (let x = 0; x < width; x += xStep) {
    collect(x, 0);
    if (height > 1) collect(x, height - 1);
  }
  for (let y = 0; y < height; y += yStep) {
    collect(0, y);
    if (width > 1) collect(width - 1, y);
  }

  if (
    transparentBorder.count > 0 &&
    transparentBorder.count / transparentBorder.total > 0.1
  ) {
    const err = new Error('图片已经有透明背景，无需抠图');
    err.code = TRANSPARENT_INPUT;
    throw err;
  }

  const reds = [];
  const greens = [];
  const blues = [];
  samples.forEach(function (offset) {
    if (data[offset + 3] < 128) return;
    reds.push(data[offset]);
    greens.push(data[offset + 1]);
    blues.push(data[offset + 2]);
  });
  if (!reds.length) {
    const err = new Error('无法识别图片背景');
    err.code = TRANSPARENT_INPUT;
    throw err;
  }
  const bg = { r: median(reds), g: median(greens), b: median(blues) };

  function distSq(offset) {
    const dr = data[offset] - bg.r;
    const dg = data[offset + 1] - bg.g;
    const db = data[offset + 2] - bg.b;
    return dr * dr + dg * dg + db * db;
  }

  let uniform = 0;
  samples.forEach(function (offset) {
    if (data[offset + 3] >= 128 && distSq(offset) <= tolSq) uniform += 1;
  });
  const borderUniformity = samples.length ? uniform / samples.length : 0;

  const mask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  function seed(x, y) {
    const offset = (y * width + x) * 4;
    if (data[offset + 3] < 128) return;
    if (distSq(offset) > tolSq) return;
    const index = y * width + x;
    if (mask[index]) return;
    mask[index] = 1;
    queue[tail++] = index;
  }

  for (let x = 0; x < width; x += 1) {
    seed(x, 0);
    if (height > 1) seed(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    seed(0, y);
    if (width > 1) seed(width - 1, y);
  }

  function tryFill(index) {
    if (mask[index]) return;
    const offset = index * 4;
    if (distSq(offset) > tolSq) return;
    mask[index] = 1;
    queue[tail++] = index;
  }

  while (head < tail) {
    const index = queue[head++];
    const x = index % width;
    const y = (index - x) / width;
    if (x > 0) tryFill(index - 1);
    if (x < width - 1) tryFill(index + 1);
    if (y > 0) tryFill(index - width);
    if (y < height - 1) tryFill(index + width);
  }

  let removed = 0;
  for (let index = 0; index < total; index += 1) {
    if (mask[index]) removed += 1;
  }

  // 只在紧邻背景、且颜色仍接近背景的边界像素上做半透明过渡，减少白边。
  const output = Buffer.from(data);
  for (let index = 0; index < total; index += 1) {
    const offset = index * 4;
    if (mask[index]) {
      output[offset + 3] = 0;
      continue;
    }
    const x = index % width;
    const y = (index - x) / width;
    let neighbors = 0;
    if (x > 0 && mask[index - 1]) neighbors += 1;
    if (x < width - 1 && mask[index + 1]) neighbors += 1;
    if (y > 0 && mask[index - width]) neighbors += 1;
    if (y < height - 1 && mask[index + width]) neighbors += 1;
    if (!neighbors) continue;
    const distance = Math.sqrt(distSq(offset));
    if (distance >= tolerance * 1.6) continue;
    const alpha = Math.round(
      clamp((distance - tolerance * 0.35) / (tolerance * 1.25), 0, 1) * 255
    );
    if (alpha < output[offset + 3]) output[offset + 3] = alpha;
  }

  // 裁掉透明边，并在四周补相同留白，让主体在缩略图里视觉居中。
  // preserveFrame 时保持原始画幅，便于调用方按原图坐标继续裁切。
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let index = 0; index < total; index += 1) {
    if (output[index * 4 + 3] <= 8) continue;
    const x = index % width;
    const y = (index - x) / width;
    if (x < left) left = x;
    if (x > right) right = x;
    if (y < top) top = y;
    if (y > bottom) bottom = y;
  }
  const hasContent = right >= left && bottom >= top;
  let finalWidth = width;
  let finalHeight = height;
  let rendered = sharp(output, { raw: { width: width, height: height, channels: 4 } });
  if (!preserveFrame && hasContent && removed > 0) {
    const cropWidth = right - left + 1;
    const cropHeight = bottom - top + 1;
    const padding = Math.max(8, Math.round(Math.max(cropWidth, cropHeight) * 0.04));
    finalWidth = cropWidth + padding * 2;
    finalHeight = cropHeight + padding * 2;
    rendered = rendered
      .extract({ left: left, top: top, width: cropWidth, height: cropHeight })
      .extend({
        top: padding,
        bottom: padding,
        left: padding,
        right: padding,
        background: { r: 0, g: 0, b: 0, alpha: 0 }
      });
  }
  // 这只是中间结果，导出时还会压缩一次；用默认压缩级别换速度。
  const buffer = await rendered.png({ compressionLevel: 6 }).toBuffer();

  const removedRatio = total ? removed / total : 0;
  const warnings = [];
  if (borderUniformity < 0.85) {
    warnings.push('背景不够均匀（边缘一致度 ' + Math.round(borderUniformity * 100) + '%），请检查边缘是否残留');
  }
  if (removedRatio < 0.02) warnings.push('几乎没有识别到背景，这张图可能不适合自动抠图');
  if (removedRatio > 0.97) warnings.push('几乎整张图都被识别为背景，请检查原图或换一张');

  return {
    buffer: buffer,
    stats: {
      width: finalWidth,
      height: finalHeight,
      background: bg,
      tolerance: tolerance,
      borderUniformity: borderUniformity,
      removedRatio: removedRatio
    },
    warning: warnings.join('；') || null
  };
}

module.exports = { cutoutBuffer: cutoutBuffer, TRANSPARENT_INPUT: TRANSPARENT_INPUT };
