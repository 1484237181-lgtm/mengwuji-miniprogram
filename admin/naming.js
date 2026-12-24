// 纯本地译名建议：只复用现有词表，不调用任何在线翻译/付费 API。
// 覆盖不足、残留假名、仍夹带发售说明时中文名留空，保留日文名和直译参考。
const { TITLE_WORDS } = require('../scripts/sync-sanx');
const { cleanNameJa, usableTranslation } = require('./recognize');

const JA_LEFTOVER_RE = /発売|販売|予約|入荷|順次|登場|より|ください|こちら/;
const KANA_RE = /[぀-ゟ゠-ヿ]/;
const COUNT_RE = /[぀-ゟ゠-ヿ一-鿿A-Za-z0-9]/;

function sortWords() {
  return TITLE_WORDS.slice().sort(function (a, b) {
    return b[0].length - a[0].length;
  });
}

const WORDS = sortWords();

function countChars(value) {
  return Array.from(String(value || '')).filter(function (ch) {
    return COUNT_RE.test(ch);
  }).length;
}

function suggestName(input) {
  const nameJa = cleanNameJa(input);
  if (!nameJa) {
    return {
      nameZh: '',
      nameJa: '',
      gloss: '',
      reason: '没有日文名，无法给译名建议',
      confidence: 0,
      leaveBlank: true,
      unknownTokens: [],
      coverage: 0
    };
  }

  let translated = nameJa.normalize('NFKC');
  let matchedChars = 0;
  WORDS.forEach(function (pair) {
    const source = pair[0];
    if (translated.indexOf(source) < 0) return;
    const parts = translated.split(source);
    matchedChars += source.length * (parts.length - 1);
    translated = parts.join(pair[1]);
  });
  translated = translated.replace(/\s+/g, ' ').trim();

  const totalChars = countChars(nameJa);
  const coverage = totalChars ? Math.min(1, matchedChars / totalChars) : 0;
  const unknownTokens = translated.match(/[぀-ゟ゠-ヿ]+/g) || [];
  const leftover = JA_LEFTOVER_RE.test(translated);
  const reliable =
    usableTranslation(nameJa, translated) &&
    !KANA_RE.test(translated) &&
    !leftover;

  if (reliable && coverage >= 0.85) {
    return {
      nameZh: translated,
      nameJa: nameJa,
      gloss: translated,
      reason: '本地词表覆盖约 ' + Math.round(coverage * 100) + '%，中文名可作草稿',
      confidence: 90,
      leaveBlank: false,
      unknownTokens: unknownTokens,
      coverage: coverage
    };
  }
  if (reliable && coverage >= 0.6) {
    return {
      nameZh: translated,
      nameJa: nameJa,
      gloss: translated,
      reason: '本地词表只覆盖约 ' + Math.round(coverage * 100) + '%，部分直译，需人工确认',
      confidence: 60,
      leaveBlank: false,
      unknownTokens: unknownTokens,
      coverage: coverage
    };
  }

  const reason = unknownTokens.length
    ? '仍有未识别日文片段：' + unknownTokens.join('、') + '，中文名已留空'
    : coverage < 0.6
      ? '本地词表覆盖不足 ' + Math.round(coverage * 100) + '%，中文名已留空'
      : '直译仍夹带发售/假名等非商品名内容，中文名已留空';
  return {
    nameZh: '',
    nameJa: nameJa,
    gloss: translated,
    reason: reason,
    confidence: 0,
    leaveBlank: true,
    unknownTokens: unknownTokens,
    coverage: coverage
  };
}

function planNameFields(input) {
  const result = suggestName(input);
  return {
    name: result.nameZh,
    nameJa: result.nameJa,
    nameGloss: result.gloss,
    nameConfidence: result.confidence,
    nameReason: result.reason
  };
}

module.exports = {
  suggestName: suggestName,
  planNameFields: planNameFields,
  JA_LEFTOVER_RE: JA_LEFTOVER_RE
};
