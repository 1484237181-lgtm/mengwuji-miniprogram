// 本地规则识别：只生成待审核草稿，识别不准时留空，不强制归类。
const { translateText } = require('../scripts/sync-sanx');

const CHARACTER_RULES = [
  { name: '熊妹', re: /コリラックマ|korilakkuma|熊妹|牛奶熊/i },
  { name: '鼻孔鸡', re: /キイロイトリ|kiiroitori|鼻孔鸡|黄色小鸡/i },
  { name: '茶小熊', re: /チャイロイコグマ|chairoikoguma|茶小熊|熊弟/i }
];

const CATEGORY_RULES = [
  { name: '抽赏', re: /くじ|抽選|抽选|抽赏/i },
  { name: '包袋', re: /ポーチ|バッグ|巾着|リュック|トート|包袋|收纳包/i },
  { name: '手玉', re: /てのり|手玉/i },
  { name: '挂件', re: /マスコット|チャーム|ストラップ|キーホルダー|ぶらさげ|挂件|挂饰|钥匙扣/i },
  { name: '毛绒玩偶', re: /ぬいぐるみ|クッション|抱き枕|あみぐるみ|編みぐるみ|毛绒|玩偶/i },
  {
    name: '文具',
    re: /文具|ペン|ノート|シール|マスキング|ふせん|メモ|筆箱|消しゴム|はさみ|ホルダー|ファイル|下敷き|贴纸|笔记本|胶带/i
  },
  {
    name: '餐具',
    re: /食器|マグ|カップ|皿|箸|スプーン|フォーク|ランチ|弁当|丼|プレート|马克杯|杯子|餐具/i
  },
  { name: '杂货', re: /雑貨|ミラー|サシェ|タオル|エコバッグ|杂货|毛巾|镜子|香包/i },
  { name: '美妆', re: /コスメ|化粧|メイク|美妆|化妆/i },
  { name: '联名', re: /コラボ|コラボレーション|联名|聯名/i }
];

const UNMANAGED_CATEGORY_HINT = ['抽赏', '包袋', '周边'];

function normalizeText(value) {
  return String(value == null ? '' : value)
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// 商品名里夹带的发售日/发售说明不是商品名的一部分，先去掉。
function cleanNameJa(value) {
  let out = String(value == null ? '' : value).normalize('NFKC');
  out = out.replace(
    /[（(][^()（）]*?(?:発売|販売|予約|入荷|登場|順次|より)[^()（）]*?[）)]/g,
    ' '
  );
  out = out.replace(
    /\s*(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?(?:より)?(?:順次)?(?:発売|販売|予約開始|入荷)(?:中)?\s*$/g,
    ' '
  );
  out = out.replace(
    /^(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?(?:より)?(?:順次)?(?:発売|販売|予約開始|入荷)(?:中)?[！!・:：\s]*/,
    ''
  );
  return out.replace(/\s+/g, ' ').trim();
}

function hasJapanese(text) {
  return /[぀-ゟ゠-ヿ]/.test(String(text || ''));
}

const JA_LEFTOVER_RE = /発売|販売|予約|入荷|順次|登場|より|ください|こちら/;

// 机械翻译只要还残留日文，就宁可留空，也不把半日半中塞进中文名。
function usableTranslation(nameJa, translated) {
  if (!translated || translated === nameJa) return false;
  if (hasJapanese(translated)) return false;
  if (JA_LEFTOVER_RE.test(translated)) return false;
  return true;
}

function categoryNameSet(categories) {
  const set = new Set();
  (categories || []).forEach(function (item) {
    const name = typeof item === 'string' ? item : item && item.name;
    if (name) set.add(String(name).trim());
  });
  return set;
}

function matchCharacters(text) {
  const source = String(text || '');
  const chars = [];
  if (/コリラックマ|korilakkuma|熊妹|牛奶熊/i.test(source)) chars.push('熊妹');
  else if (/リラックマ|rilakkuma|熊哥|轻松熊/i.test(source)) chars.push('熊哥');
  if (/キイロイトリ|kiiroitori|鼻孔鸡|黄色小鸡/i.test(source)) chars.push('鼻孔鸡');
  if (/チャイロイコグマ|chairoikoguma|茶小熊|熊弟/i.test(source)) chars.push('茶小熊');
  return chars;
}

function detectManagedCategory(text, categories) {
  const names = categoryNameSet(categories);
  const source = String(text || '');
  const matched = CATEGORY_RULES.filter(function (rule) {
    return rule.re.test(source);
  });
  const alternatives = matched.map(function (rule) {
    return rule.name;
  });

  if (!matched.length) {
    return { category: '', confidence: 0, alternatives: [], warnings: [], blocked: false };
  }

  // 包袋 / 抽赏 / 周边 是 San-X 常见分类，但本地类型表里不一定有。
  // 命中这类词时宁可留空，也不要把「ぬいぐるみポーチ」硬归到毛绒玩偶。
  const blocked = matched.filter(function (rule) {
    return UNMANAGED_CATEGORY_HINT.indexOf(rule.name) >= 0 && !names.has(rule.name);
  });
  if (blocked.length) {
    return {
      category: '',
      confidence: 0,
      alternatives: alternatives,
      warnings: [
        '识别到「' +
          blocked
            .map(function (rule) {
              return rule.name;
            })
            .join('/') +
          '」类，但类型管理中不存在，已留空'
      ],
      blocked: true
    };
  }

  const managed = matched.filter(function (rule) {
    return names.has(rule.name);
  });
  if (!managed.length) {
    return {
      category: '',
      confidence: 0,
      alternatives: alternatives,
      warnings: ['识别到的类型不在类型管理中，已留空'],
      blocked: true
    };
  }
  if (managed.length === 1) {
    return {
      category: managed[0].name,
      confidence: 85,
      alternatives: alternatives,
      warnings: [],
      blocked: false
    };
  }

  const set = new Set(
    managed.map(function (rule) {
      return rule.name;
    })
  );
  if (set.has('手玉') && set.has('毛绒玩偶') && /てのり|手玉/i.test(source)) {
    return { category: '手玉', confidence: 80, alternatives: alternatives, warnings: [], blocked: false };
  }
  if (set.has('挂件') && set.has('毛绒玩偶')) {
    return { category: '挂件', confidence: 75, alternatives: alternatives, warnings: [], blocked: false };
  }
  if (set.has('包袋') && set.has('杂货')) {
    return { category: '包袋', confidence: 75, alternatives: alternatives, warnings: [], blocked: false };
  }

  return {
    category: '',
    confidence: 0,
    alternatives: alternatives,
    warnings: ['识别到多个类型关键词，无法确定，已留空'],
    blocked: false
  };
}

function matchSeriesExact(input, seriesList) {
  const list = seriesList || [];
  const sourceUrl = normalizeText(input && input.sourceUrl);
  if (sourceUrl) {
    const byUrl = list.filter(function (series) {
      return series.sourceUrl && normalizeText(series.sourceUrl) === sourceUrl;
    });
    if (byUrl.length === 1) {
      return { series: byUrl[0], matches: byUrl, reason: '来源链接精确匹配' };
    }
    if (byUrl.length > 1) {
      return { series: null, matches: byUrl, reason: '来源链接匹配到多个系列' };
    }
  }

  const titles = [input && input.titleJa, input && input.entryTitle]
    .map(normalizeText)
    .filter(Boolean);
  const matches = list.filter(function (series) {
    const names = [series.name, series.nameJa].map(normalizeText).filter(Boolean);
    return names.some(function (name) {
      return titles.indexOf(name) >= 0;
    });
  });
  if (matches.length === 1) {
    return { series: matches[0], matches: matches, reason: '系列名精确匹配' };
  }
  if (matches.length > 1) {
    return { series: null, matches: matches, reason: '系列名匹配到多个系列' };
  }
  return { series: null, matches: [], reason: '未精确匹配到已有系列' };
}

function average(values) {
  const list = values.filter(function (value) {
    return typeof value === 'number' && !isNaN(value);
  });
  if (!list.length) return 0;
  return list.reduce(function (sum, value) {
    return sum + value;
  }, 0) / list.length;
}

function recognizeCandidate(input) {
  const data = input || {};
  const productName = String(data.productName || '').trim();
  const titleJa = String(data.titleJa || '').trim();
  const entryTitle = String(data.entryTitle || '').trim();
  const dateParts = data.dateParts || null;
  const categories = data.categories || [];
  const seriesList = data.seriesList || [];

  const nameJa = cleanNameJa(productName || titleJa);
  let name = '';
  let nameConfidence = 0;
  let nameReason = '未识别到商品名';
  const warnings = [];

  if (nameJa) {
    const translated = translateText(nameJa);
    if (usableTranslation(nameJa, translated)) {
      name = translated;
      nameConfidence = 55;
      nameReason = '本地词表机械翻译，需人工确认';
      warnings.push('中文名为本地词表机械翻译草稿，请人工确认');
    } else {
      nameConfidence = 0;
      nameReason = '无法可靠翻译，已留空';
      warnings.push('未能生成可靠中文译名，已留空，请手动补');
    }
  } else {
    warnings.push('没有识别到日文商品名，已留空');
  }

  // 优先只看商品名；系列标题常带「リラックマ」，
  // 不能让它把「キイロイトリ シール」误判成熊哥。
  let chars = matchCharacters(productName);
  if (!chars.length) {
    chars = matchCharacters([titleJa, entryTitle].filter(Boolean).join(' '));
  }
  const character = chars[0] || '';
  const characterConfidence = character ? (character === '熊哥' ? 60 : 90) : 0;
  const characterReason = character
    ? '从商品名/日文标题命中「' + character + '」'
    : '没有识别到角色，已留空';
  if (!character) warnings.push('没有识别到角色，已留空');

  let categoryResult = detectManagedCategory(productName, categories);
  if (!categoryResult.category && !categoryResult.blocked) {
    categoryResult = detectManagedCategory([titleJa, entryTitle].filter(Boolean).join(' '), categories);
  }
  if (!categoryResult.category) {
    warnings.push(
      categoryResult.warnings && categoryResult.warnings.length
        ? categoryResult.warnings[0]
        : '没有匹配到已创建的类型，已留空'
    );
  }

  const seriesMatch = matchSeriesExact(
    { titleJa: titleJa, entryTitle: entryTitle, sourceUrl: data.sourceUrl },
    seriesList
  );
  if (!seriesMatch.series) {
    warnings.push(seriesMatch.reason + '，已留空');
  }

  const dateOk = !!(dateParts && dateParts.year);
  if (!dateOk) warnings.push('没有识别到发售日期，已留空');

  const dateValue = dateOk
    ? [dateParts.year, dateParts.month, dateParts.day]
        .filter(function (part) {
          return part !== null && part !== undefined && part !== '';
        })
        .join('-')
    : '';

  const fields = {
    nameJa: {
      value: nameJa,
      confidence: nameJa ? 100 : 0,
      reason: nameJa ? '商品图 alt / 系列标题' : '未识别到日文商品名'
    },
    name: {
      value: name,
      confidence: name ? nameConfidence : 0,
      reason: nameReason
    },
    character: {
      value: character,
      confidence: characterConfidence,
      reason: characterReason
    },
    category: {
      value: categoryResult.category,
      confidence: categoryResult.confidence,
      reason: categoryResult.category
        ? '命中已创建类型「' + categoryResult.category + '」'
        : '未匹配到已创建类型'
    },
    series: {
      value: seriesMatch.series ? seriesMatch.series.name : '',
      seriesId: seriesMatch.series ? seriesMatch.series.id : '',
      confidence: seriesMatch.series ? 100 : 0,
      reason: seriesMatch.reason
    },
    date: {
      value: dateValue,
      confidence: dateOk ? 100 : 0,
      reason: dateOk ? '官网发售日' : '未识别到发售日期'
    }
  };

  const confidence = Math.round(
    average([
      fields.nameJa.confidence,
      fields.name.confidence,
      fields.character.confidence,
      fields.category.confidence,
      fields.series.confidence,
      fields.date.confidence
    ])
  );

  return {
    name: name,
    nameJa: nameJa,
    character: character,
    characters: chars,
    category: categoryResult.category,
    seriesId: seriesMatch.series ? seriesMatch.series.id : '',
    confidence: confidence,
    recognition: {
      version: 1,
      fields: fields,
      alternatives: {
        characters: chars,
        categories: categoryResult.alternatives || [],
        series: seriesMatch.matches.map(function (series) {
          return series.name;
        })
      },
      suggestedSeriesNameJa: titleJa || entryTitle,
      warnings: warnings
    }
  };
}

module.exports = {
  normalizeText: normalizeText,
  cleanNameJa: cleanNameJa,
  usableTranslation: usableTranslation,
  matchCharacters: matchCharacters,
  detectManagedCategory: detectManagedCategory,
  matchSeriesExact: matchSeriesExact,
  recognizeCandidate: recognizeCandidate
};
