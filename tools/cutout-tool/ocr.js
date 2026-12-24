// 上传图片文字识别：识别日语品名并翻译成中文，识别日元价格；
// 返回带坐标的文字行，供逐商品匹配名称、价格和角色/类型。
const path = require('path');
const sharp = require('sharp');
const { createWorker } = require('tesseract.js');
const { suggestName } = require('../../admin/naming');

const TESSDATA_DIR = path.join(__dirname, 'tessdata');
const LANG_PATH = 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/jpn/4.0.0_best_int';
const JA_RE = /[぀-ヿ㐀-鿿]/;
const JA_CHAR = '\\u3040-\\u30ff\\u3400-\\u9fff';
const OCR_MAX_SIDE = 1800;

let workerPromise = null;

function getWorker() {
  if (!workerPromise) {
    workerPromise = createWorker('jpn', 1, {
      cachePath: TESSDATA_DIR,
      langPath: LANG_PATH
    }).catch(function (err) {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

function normalizeLine(value) {
  let out = String(value == null ? '' : value).normalize('NFKC');
  out = out.replace(/\s+/g, ' ').trim();
  // OCR 常在日语字符之间插空格：ぬい ぐる み -> ぬいぐるみ。
  for (let i = 0; i < 8; i += 1) {
    const next = out.replace(
      new RegExp('([' + JA_CHAR + '])\\s+(?=[' + JA_CHAR + '])', 'g'),
      '$1'
    );
    if (next === out) break;
    out = next;
  }
  out = out.replace(/([0-9])\s*,\s*(?=[0-9])/g, '$1,');
  out = out.replace(/([0-9])\s+(?=[0-9])/g, '$1');
  out = out.replace(/\s+([()【】、。・])/g, '$1');
  out = out.replace(/([()【】、。・])\s+/g, '$1');
  return out.replace(/\s+/g, ' ').trim();
}

function parsePriceNumber(digits) {
  if (!/^\d+$/.test(digits)) return '';
  const n = Number(digits);
  if (!Number.isInteger(n) || n <= 0 || n > 9999999) return '';
  return String(n);
}

function cleanPriceDigits(raw) {
  return String(raw || '').replace(/[.,\s]/g, '');
}

function extractPrice(rawText) {
  const text = String(rawText == null ? '' : rawText).normalize('NFKC');
  const patterns = [
    /[¥￥]\s*([0-9][0-9.,]*)/g,
    /([0-9][0-9.,]*)\s*円/g,
    /([0-9][0-9.,]*)\s*\(\s*税込/g,
    /税込\s*([0-9][0-9.,]*)/g
  ];
  const candidates = [];
  patterns.forEach(function (regex, priority) {
    let match;
    while ((match = regex.exec(text))) {
      const value = parsePriceNumber(cleanPriceDigits(match[1]));
      if (!value) continue;
      candidates.push({ value: value, index: match.index, priority: priority });
    }
  });
  if (!candidates.length) return '';
  candidates.sort(function (a, b) {
    return a.index - b.index || a.priority - b.priority;
  });
  return candidates[0].value;
}

function stripPriceParts(line) {
  let out = line;
  out = out.replace(/[()【】][^()【】]*(?:税込|税別|円|¥|￥)[^()【】]*[)】]/g, ' ');
  out = out.replace(/[¥￥]\s*[0-9][0-9.,]*/g, ' ');
  out = out.replace(/(?:各\s*)?[0-9][0-9.,]*\s*円/g, ' ');
  out = out.replace(/全\s*[0-9]+\s*種/g, ' ');
  out = out.replace(/(?:各|税込|税別|本体価格|希望小売価格)/g, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

function scaleBox(bbox, scaleX, scaleY) {
  return {
    x0: Math.round((Number(bbox.x0) || 0) * scaleX),
    y0: Math.round((Number(bbox.y0) || 0) * scaleY),
    x1: Math.round((Number(bbox.x1) || 0) * scaleX),
    y1: Math.round((Number(bbox.y1) || 0) * scaleY)
  };
}

function lineSegments(line, scaleX, scaleY) {
  const words = Array.isArray(line.words)
    ? line.words.filter(function (word) {
        return word && word.text && word.bbox;
      })
    : [];
  const bbox = line.bbox || { x0: 0, y0: 0, x1: 0, y1: 0 };
  const lineHeight = Math.max(8, (Number(bbox.y1) - Number(bbox.y0)) || 20);
  const gapLimit = Math.max(lineHeight * 2, 24);
  const segments = [];

  if (words.length) {
    const sorted = words.slice().sort(function (a, b) {
      return (Number(a.bbox.x0) || 0) - (Number(b.bbox.x0) || 0);
    });
    let group = [];
    let prevRight = null;
    function flush() {
      if (!group.length) return;
      const text = normalizeLine(
        group
          .map(function (word) {
            return word.text;
          })
          .join(' ')
      );
      if (text) {
        const x0 = Math.min.apply(
          null,
          group.map(function (word) {
            return Number(word.bbox.x0) || 0;
          })
        );
        const y0 = Math.min.apply(
          null,
          group.map(function (word) {
            return Number(word.bbox.y0) || 0;
          })
        );
        const x1 = Math.max.apply(
          null,
          group.map(function (word) {
            return Number(word.bbox.x1) || 0;
          })
        );
        const y1 = Math.max.apply(
          null,
          group.map(function (word) {
            return Number(word.bbox.y1) || 0;
          })
        );
        segments.push({
          text: text,
          confidence: Number(line.confidence) || 0,
          bbox: scaleBox({ x0: x0, y0: y0, x1: x1, y1: y1 }, scaleX, scaleY)
        });
      }
      group = [];
    }
    sorted.forEach(function (word) {
      const left = Number(word.bbox.x0) || 0;
      if (prevRight !== null && left - prevRight > gapLimit) flush();
      group.push(word);
      prevRight = Math.max(prevRight === null ? left : prevRight, Number(word.bbox.x1) || 0);
    });
    flush();
    return segments;
  }

  const text = normalizeLine(line.text || '');
  if (!text) return segments;
  segments.push({
    text: text,
    confidence: Number(line.confidence) || 0,
    bbox: scaleBox(bbox, scaleX, scaleY)
  });
  return segments;
}

function collectLines(data, scaleX, scaleY) {
  const lines = [];
  const blocks = Array.isArray(data.blocks) ? data.blocks : [];
  blocks.forEach(function (block) {
    (block.paragraphs || []).forEach(function (paragraph) {
      (paragraph.lines || []).forEach(function (line) {
        if (!line) return;
        lineSegments(line, scaleX, scaleY).forEach(function (segment) {
          lines.push(segment);
        });
      });
    });
  });
  if (!lines.length && data.text) {
    String(data.text)
      .split(/\r?\n/)
      .forEach(function (textLine, index) {
        const text = normalizeLine(textLine);
        if (text) {
          lines.push({
            text: text,
            confidence: 0,
            bbox: {
              x0: 0,
              y0: index * 10,
              x1: Math.round(scaleX * 1000),
              y1: index * 10 + 10
            }
          });
        }
      });
  }
  return lines;
}

function extractName(lines) {
  let best = null;
  lines.forEach(function (entry, index) {
    if (!JA_RE.test(entry.text)) return;
    const candidate = stripPriceParts(entry.text);
    if (!candidate || !JA_RE.test(candidate)) return;
    const result = suggestName(candidate);
    if (!result.nameZh) return;
    const score = result.confidence + (entry.confidence || 0) * 0.2;
    if (
      !best ||
      score > best.score ||
      (score === best.score && index < best.index)
    ) {
      best = {
        nameZh: result.nameZh,
        nameJa: result.nameJa,
        reason: result.reason,
        score: score,
        index: index
      };
    }
  });
  return best;
}

async function prepareOcrImage(image, maxSide, options) {
  const opts = options || {};
  const limit = Number(maxSide) || OCR_MAX_SIDE;
  let meta;
  try {
    meta = await sharp(image).metadata();
  } catch (err) {
    throw err;
  }
  const srcWidth = meta.width || 0;
  const srcHeight = meta.height || 0;
  if (!srcWidth || !srcHeight) {
    return { buffer: image, width: srcWidth, height: srcHeight, scaleX: 1, scaleY: 1 };
  }
  const maxDim = Math.max(srcWidth, srcHeight);
  if (!opts.enhance && maxDim <= limit) {
    return { buffer: image, width: srcWidth, height: srcHeight, scaleX: 1, scaleY: 1 };
  }
  let targetWidth = srcWidth;
  let targetHeight = srcHeight;
  if (opts.enhance && maxDim < 1000) {
    // 小图/局部框先放大再识别，改善小字号假名、汉字和数字的识别率。
    const up = Math.min(2.2, 1200 / maxDim);
    targetWidth = Math.max(1, Math.round(srcWidth * up));
    targetHeight = Math.max(1, Math.round(srcHeight * up));
  }
  const down = Math.min(1, limit / Math.max(targetWidth, targetHeight));
  const outWidth = Math.max(1, Math.round(targetWidth * down));
  const outHeight = Math.max(1, Math.round(targetHeight * down));
  let pipeline = sharp(image)
    .rotate()
    .resize(outWidth, outHeight, { fit: 'fill' });
  if (opts.enhance) {
    pipeline = pipeline.grayscale().normalize().sharpen({ sigma: 0.8 });
  }
  const resized = await pipeline
    .png({ compressionLevel: 3 })
    .toBuffer({ resolveWithObject: true });
  return {
    buffer: resized.data,
    width: resized.info.width,
    height: resized.info.height,
    scaleX: srcWidth / resized.info.width,
    scaleY: srcHeight / resized.info.height
  };
}

async function analyzeImageText(image, options) {
  const opts = options || {};
  const prepared = await prepareOcrImage(image, opts.maxSide);
  const worker = await getWorker();
  const result = await worker.recognize(prepared.buffer, {}, { text: true, blocks: true });
  const data = result && result.data ? result.data : {};
  const rawText = String(data.text || '');
  const lines = collectLines(data, prepared.scaleX, prepared.scaleY);
  const rawForName = lines.length ? lines.map(function (line) { return line.text; }).join('\n') : rawText;
  const name = extractName(lines);
  const firstPriceLine = lines.find(function (line) {
    return !!extractPrice(line.text);
  });
  return {
    ok: true,
    text: rawText.slice(0, 2000),
    lines: lines,
    namePrefix: name ? name.nameZh.trim() : '',
    nameJa: name ? name.nameJa : '',
    nameReason: name ? name.reason : '',
    priceJpy: firstPriceLine ? extractPrice(firstPriceLine.text) : extractPrice(rawForName)
  };
}

// 单框局部 OCR：对商品框（含下方文字带）单独识别，返回换算回整图坐标的文字行。
async function analyzeRegionText(image, offsetX, offsetY, options) {
  const opts = options || {};
  const prepared = await prepareOcrImage(image, opts.maxSide || 1400, { enhance: true });
  const worker = await getWorker();
  const result = await worker.recognize(prepared.buffer, {}, { text: true, blocks: true });
  const data = result && result.data ? result.data : {};
  const dx = Number(offsetX) || 0;
  const dy = Number(offsetY) || 0;
  const lines = collectLines(data, prepared.scaleX, prepared.scaleY).map(function (line) {
    return {
      text: line.text,
      confidence: line.confidence,
      bbox: {
        x0: line.bbox.x0 + dx,
        y0: line.bbox.y0 + dy,
        x1: line.bbox.x1 + dx,
        y1: line.bbox.y1 + dy
      }
    };
  });
  return {
    ok: true,
    text: String(data.text || '').slice(0, 1000),
    lines: lines
  };
}

module.exports = {
  analyzeImageText: analyzeImageText,
  analyzeRegionText: analyzeRegionText,
  normalizeLine: normalizeLine,
  extractPrice: extractPrice,
  stripPriceParts: stripPriceParts,
  extractName: extractName
};
