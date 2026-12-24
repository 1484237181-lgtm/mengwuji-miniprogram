// 逐商品自动识别：全局 OCR + 单框局部 OCR 双层匹配，识别名称/价格/角色/类型/套装，
// 并过滤疑似图标/装饰；词库内置在代码中（角色词库 + 品类词库）。
const { extractPrice, stripPriceParts } = require('./ocr');
const { translateProductName, sanitizeChineseName } = require('./translate');

const JA_RE = /[぀-ヿ㐀-鿿]/;
const JA_CHAR = '\\u3040-\\u30ff\\u3400-\\u9fff';

const DEFAULT_CHARACTERS = [
  '熊哥',
  '熊妹',
  '鼻孔鸡',
  '茶小熊',
  '轻松熊多角色',
  '阿瓦猫',
  'yobi',
  '蓝小狼',
  '樱松鼠',
  '薄荷小鸟',
  '熊熊蜜蜂',
  '角落生物',
  'san-x全明星'
];

// 角色词库（来自后台角色库 + 常见中日文别名）。
const CHARACTER_DICT = [
  {
    role: 'san-x全明星',
    keywords: ['san-x全明星', 'sanx全明星', '全明星', 'サンエックスオールスター', 'オールスター']
  },
  {
    role: '轻松熊多角色',
    keywords: ['轻松熊全员', '轻松熊多角色', 'リラックマファミリー', 'リラックマ全員']
  },
  {
    role: '熊哥',
    keywords: ['轻松熊', '熊哥', '拉拉熊', '松弛熊', 'リラックマ', 'rilakkuma']
  },
  {
    role: '熊妹',
    keywords: ['熊妹', '小白熊', '牛奶熊', '可莉熊', 'コリラックマ', 'korilakkuma']
  },
  {
    role: '鼻孔鸡',
    keywords: ['鼻孔鸡', '小黄鸡', '黄色小鸡', 'キイロイトリ', 'kiiroitori']
  },
  {
    role: '茶小熊',
    keywords: ['茶小熊', '茶色小熊', '小茶熊', '熊弟', 'チャイロイコグマ', 'chairoikoguma']
  },
  { role: '阿瓦猫', keywords: ['阿瓦猫', 'あわわねこ'] },
  { role: 'yobi', keywords: ['yobi', 'よび'] },
  { role: '蓝小狼', keywords: ['蓝小狼', '青狼', 'あおいおおかみ'] },
  { role: '樱松鼠', keywords: ['樱松鼠', 'さくらりす'] },
  { role: '薄荷小鸟', keywords: ['薄荷小鸟', 'ミントとり'] },
  { role: '熊熊蜜蜂', keywords: ['熊熊蜜蜂', 'くまはち'] },
  { role: '角落生物', keywords: ['角落生物', '角落小伙伴', 'すみっコぐらし', 'すみっこ'] }
];

// 品类词库：数组顺序即匹配权重优先级（靠前优先）。
const CATEGORY_DICT = [
  {
    name: '着替',
    keywords: [
      '着替え', '着せ替え', '着せかえ', 'おきがえ', 'ドレス', 'ぬい用服', 'ぬいぐるみ服',
      'ドール服', 'コスチューム', '着替', '替装', '娃衣', '玩偶替换衣服', '换装'
    ]
  },
  {
    name: '吧唧',
    keywords: ['缶バッジ', 'バッジ', 'カンバッジ', 'ピンバッジ', 'ピンズ', '吧唧', '徽章', '马口铁徽章']
  },
  {
    name: '立牌',
    keywords: ['アクリルスタンド', 'スタンド', 'アクスタ', 'アクリルボード', '立牌', '亚克力立牌']
  },
  {
    name: '收藏卡',
    keywords: ['トレカ', 'カード', 'コレクションカード', 'ブロマイド', 'カードダス', '收藏卡', '卡片', '拍立得卡', '特典卡']
  },
  {
    name: '手玉',
    keywords: ['たまぬい', 'てのり', '手のり', 'テノリ', '手玉', '球型毛绒手玉']
  },
  {
    name: '毛绒玩偶',
    keywords: [
      'ぬいぐるみ', 'ぬい', 'プラッシュ', 'マスコット', 'あみぐるみ', '編みぐるみ', '抱き枕',
      '玩偶', '公仔', '毛绒', '大玩偶'
    ]
  },
  {
    name: '挂件',
    keywords: [
      'キーホルダー', 'キーチャーム', 'チャーム', 'ストラップ', 'ラバーストラップ', 'フォンタブ',
      'バッグチャーム', 'ぶらさげ', '挂件', '挂饰', '钥匙扣', '吊饰', '手机挂绳', '包挂'
    ]
  },
  {
    name: '文具手账',
    keywords: [
      '文房具', '文具', 'ノート', 'ペン', 'シール', 'ステッカー', 'マスキングテープ', 'クリアファイル',
      'ファイル', '付箋', 'ふせん', '手帳', 'ペンケース', 'メモ', '筆箱', '消しゴム', 'はさみ', 'ハサミ',
      'レター', '封筒', 'スタンプ', 'はんこ', 'カレンダー', '手账', '笔记本', '笔', '贴纸', '和纸胶带',
      '胶带', '文件夹', '便签', '笔袋'
    ]
  },
  {
    name: '书籍',
    keywords: [
      '本', '絵本', 'コミック', 'ムック', '書籍', 'ブック', '漫画', '雑誌', '写真集', 'ガイドブック',
      '书', '绘本', 'MOOK杂志', '杂志'
    ]
  },
  {
    name: '餐具',
    keywords: [
      '食器', 'マグカップ', 'マグ', 'カップ', 'グラス', 'タンブラー', 'お皿', '皿', 'プレート', 'ボウル',
      'お弁当箱', '弁当', '箸', 'スプーン', 'フォーク', '保存容器', 'コースター', '餐具', '马克杯',
      '杯子', '饭盒', '勺子', '筷子', '盘子', '碗'
    ]
  },
  {
    name: '衣服',
    keywords: [
      '衣類', 'Tシャツ', 'トップス', 'ソックス', 'パーカー', 'キャップ', 'パジャマ', 'ルームウェア',
      'トレーナー', 'スリッパ', '帽子', 'エプロン', 'マフラー', '手袋', '衣服', 'T恤', '上衣', '袜子',
      '卫衣', '服饰', '睡衣', '拖鞋'
    ]
  },
  {
    name: '美妆',
    keywords: [
      'コスメ', 'メイク', '化粧', 'リップ', 'グロス', 'ヘアアクセ', 'ヘアバンド', 'マニキュア', 'ネイル',
      'アイシャドウ', 'チーク', '美妆', '化妆品', '发箍', '发饰', '口红', '化妆'
    ]
  },
  {
    name: '美食',
    keywords: [
      'お菓子', 'チョコ', 'チョコレート', 'キャンディ', '食品', 'グミ', 'ラムネ', 'スイーツ', 'クッキー',
      'ビスケット', 'ドリンク', '美食', '零食', '点心', '糖果', '巧克力', '饼干'
    ]
  },
  {
    name: '微缩食玩',
    keywords: ['食玩', 'ミニチュア', 'フードミニチュア', '微缩食物', '迷你食物配件']
  },
  {
    name: '大场景',
    keywords: ['ジオラマ', 'シーンセット', 'ハウスセット', 'シーン', 'フィギュア', '场景', '场景套装', '小屋布景', '大场景', '手办']
  },
  {
    name: '杂货',
    keywords: [
      '雑貨', 'ポーチ', 'バッグ', 'トートバッグ', 'トート', 'リュック', 'ショルダー', 'ポシェット', '巾着',
      '時計', 'ミラー', '収納', 'クッション', 'ブランケット', 'カードケース', 'カードホルダー', 'パスケース',
      'キーケース', '財布', 'タオル', 'ハンカチ', '傘', '扇子', 'うちわ', 'ボトル', '水筒', 'ケース', 'トレー',
      'ハンガー', 'フック', 'マグネット', 'ライト', 'フォトフレーム', 'アルバム', 'ポストカード', 'スマホケース',
      'サシェ', '雑貨', '收纳包', '托特包', '腕表', '手表', '镜子', '抱枕', '毯子', '卡套', '收纳盒', '包',
      '毛巾', '眼镜', '钱包', '收纳', '伞'
    ]
  },
  { name: '其他', keywords: [] }
];

const DEFAULT_CATEGORIES = CATEGORY_DICT.map(function (entry) {
  return entry.name;
});

const CATEGORY_ALIASES = {
  文具: '文具手账',
  包袋: '杂货',
  周边: '杂货',
  玩偶: '毛绒玩偶',
  挂饰: '挂件',
  徽章: '吧唧'
};

const CHARACTER_HINT_RE = /コリラックマ|リラックマ|キイロイトリ|チャイロイコグマ|korilakkuma|rilakkuma|kiiroitori|chairoikoguma|熊妹|牛奶熊|轻松熊|熊哥|鼻孔鸡|茶小熊|小茶熊/;
const PRODUCT_HINT_RE = /ぬいぐるみ|マスコット|キーホルダー|キーチャーム|チャーム|ストラップ|ポーチ|バッグ|トート|リュック|巾着|タオル|ハンカチ|クッション|抱き枕|あみぐるみ|マグ|カップ|グラス|皿|プレート|ボウル|箸|スプーン|フォーク|食器|弁当|ランチ|タンブラー|コップ|水筒|シール|ステッカー|ノート|メモ|ふせん|ペン|ボールペン|シャープ|筆箱|消しゴム|はさみ|ファイル|下敷き|レター|封筒|手帳|カレンダー|バッジ|缶バッジ|アクスタ|アクリル|カード|トレカ|フィギュア|ジオラマ|ぬい|てのり|ぶらさげ|コレクション|セット|ケース|ミラー|ブラシ|ヘア|財布|エコ|保存容器|傘|うちわ|扇子|時計|ライト|マグネット|ワッペン|エプロン|パジャマ|ソックス|Tシャツ|帽子|手袋|マフラー|着せ替え|おきがえ|ぬい服|ドール服|コスメ|化粧|メイク|グミ|チョコ|キャンディ|クッキー|お菓子|食玩|書籍|ブック|コミック|漫画|雑誌|毛绒|玩偶|挂件|钥匙扣|包包|收纳包|马克杯|杯子|毛巾|贴纸|笔记本|便签|吧唧|立牌|收藏卡|手办|娃衣|睡衣|眼镜|钱包|杂货/;
const TITLE_MARKER_RE = /一番くじ|くじ|コレクション|シリーズ|新作|新商品|発売|全種|セット|ぬいぐるみ|マスコット|フィギュア|ラインナップ|グッズ|アイテム/i;
const NOISE_TITLE_RE = /^(?:©|\(c\)|copyright|https?:|www\.)/i;
const MULTI_WORD_RE = /みんな|みーんな|集合|全員|仲間|なかま|おともだち|いっしょ|ファミリー|family|アソート|コンプリート|オールスター|all\s*star/i;
const SET_FLAG_RE = /全種セット|全種|一式|コンプリート|くじセット|セット|BOX|ボックス|full\s*set|complete\s*set/i;
const OCR_CONFIDENCE_MIN = 72;

// 角色名 → 关键词匹配表（按关键词长度倒序，长词优先，避免“轻松熊全员”被“轻松熊”抢先）。
const CHARACTER_ENTRIES = [];
CHARACTER_DICT.forEach(function (entry) {
  const keywords = [entry.role].concat(entry.keywords || []);
  const seen = {};
  keywords.forEach(function (word) {
    const value = String(word || '').trim();
    if (!value || seen[value]) return;
    seen[value] = true;
    CHARACTER_ENTRIES.push({ role: entry.role, keyword: value });
  });
});
CHARACTER_ENTRIES.sort(function (a, b) {
  return b.keyword.length - a.keyword.length;
});

const CATEGORY_ENTRIES = CATEGORY_DICT.map(function (entry, index) {
  return {
    name: entry.name,
    priority: index,
    keywords: (entry.keywords || []).filter(function (word) {
      return typeof word === 'string' && word.trim();
    })
  };
});

function isKeywordFalsePositive(keyword, text, start) {
  const prev = start > 0 ? text[start - 1] : '';
  const next = start + keyword.length < text.length ? text[start + keyword.length] : '';
  if (keyword === '本') {
    if (prev === '日' || '体日舗当邦格店気来意'.indexOf(next) >= 0) return true;
  }
  if (keyword === '书') {
    if ('包桌法房架签'.indexOf(next) >= 0) return true;
  }
  if (keyword === '包') {
    if (prev === '面' || '面子装裹含'.indexOf(next) >= 0) return true;
  }
  return false;
}

// 返回互不重叠的关键词命中（长词优先）。
function findKeywordMatches(text, entries) {
  const lower = String(text || '').normalize('NFKC').toLowerCase();
  const matches = [];
  entries.forEach(function (entry) {
    const words = Array.isArray(entry.keywords)
      ? entry.keywords
      : entry.keyword
        ? [entry.keyword]
        : [];
    words.forEach(function (rawWord) {
      const word = String(rawWord || '').trim();
      if (!word) return;
      const needle = word.toLowerCase();
      let from = 0;
      while (from <= lower.length) {
        const index = lower.indexOf(needle, from);
        if (index < 0) break;
        if (!isKeywordFalsePositive(needle, lower, index)) {
          matches.push({
            entry: entry,
            keyword: word,
            start: index,
            end: index + needle.length,
            length: needle.length
          });
        }
        from = index + Math.max(1, needle.length);
      }
    });
  });
  matches.sort(function (a, b) {
    if (b.length !== a.length) return b.length - a.length;
    if (a.start !== b.start) return a.start - b.start;
    return (a.entry.priority || 0) - (b.entry.priority || 0);
  });
  const chosen = [];
  matches.forEach(function (match) {
    const overlap = chosen.some(function (picked) {
      return match.start < picked.end && match.end > picked.start;
    });
    if (!overlap) chosen.push(match);
  });
  return chosen;
}

function expandRect(rect, margin) {
  return {
    x0: rect.x - margin,
    y0: rect.y - margin,
    x1: rect.x + rect.w + margin,
    y1: rect.y + rect.h + margin
  };
}

function boxesIntersect(a, b) {
  return a.x0 <= b.x1 && a.x1 >= b.x0 && a.y0 <= b.y1 && a.y1 >= b.y0;
}

function parseStats(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch (err) {
    return {};
  }
}

function rectIntersectionArea(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.w, b.x + b.w);
  const bottom = Math.min(a.y + a.h, b.y + b.h);
  if (right <= left || bottom <= top) return 0;
  return (right - left) * (bottom - top);
}

function regionContains(outer, inner) {
  const area = Math.max(1, inner.w * inner.h);
  return rectIntersectionArea(outer, inner) / area;
}

function unionRect(a, b) {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function rectGap(a, b) {
  const dx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
  const dy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h));
  return {
    dx: dx,
    dy: dy,
    gap: Math.hypot(dx, dy),
    overlapX: Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x),
    overlapY: Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
  };
}

// 检测后处理：把紧贴/邻近的拆分框（如玩偶主体 + 包带）合并为一个包围盒。
// 只合并“一大一小/细长零件”且合并后不吞掉其它候选框的组合，避免把并排商品连片合并。
function mergeNearbyRegions(entries, contentLines, width, height) {
  const total = Math.max(1, width * height);
  const list = entries.slice();
  list.forEach(function (entry) {
    // 始终用原始框评估“是否相邻/是否小零件”，防止合并后的大框把旁边独立商品一路吞进来。
    entry.anchor = entry.anchor || entry.region;
  });
  let guard = 0;
  while (list.length > 1 && guard < 12) {
    guard += 1;
    let best = null;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[i].origIcon && list[j].origIcon) continue;
        const a = list[i].region;
        const b = list[j].region;
        const anchorA = list[i].anchor;
        const anchorB = list[j].anchor;
        const dist = rectGap(anchorA, anchorB);
        const shortA = Math.min(anchorA.w, anchorA.h);
        const shortB = Math.min(anchorB.w, anchorB.h);
        const minShort = Math.min(shortA, shortB);
        const gapLimit = Math.max(6, minShort * 0.4);
        if (dist.gap > gapLimit) continue;
        if (Math.max(dist.overlapX, dist.overlapY) < minShort * 0.2) continue;
        const areaA = anchorA.w * anchorA.h;
        const areaB = anchorB.w * anchorB.h;
        const largeArea = Math.max(areaA, areaB);
        const smallArea = Math.min(areaA, areaB);
        const small = areaA <= areaB ? anchorA : anchorB;
        const smallAspect = small.w / Math.max(1, small.h);
        const sizeRatio = smallArea / Math.max(1, largeArea);
        const extremePart = smallAspect >= 2.0 || smallAspect <= 0.5;
        const mergedEither = !!(list[i].region.merged || list[j].region.merged);
        // 只合并“明显是小零件/细长条”的框：小面积碎片，或细长条且面积明显更小；
        // 已经合并过的框门槛更严，避免把一排相邻的小商品连续吞成一个框。
        const partLike =
          sizeRatio <= 0.3 || (extremePart && sizeRatio <= (mergedEither ? 0.35 : 0.55));
        if (!partLike) continue;
        // 两个框内部都各自压着 OCR 文字时，更像两件独立商品，不合并。
        const hasTextInside = function (rect) {
          return (contentLines || []).some(function (line) {
            if (!line || !line.bbox) return false;
            const cx = (line.bbox.x0 + line.bbox.x1) / 2;
            const cy = (line.bbox.y0 + line.bbox.y1) / 2;
            return cx >= rect.x && cx <= rect.x + rect.w && cy >= rect.y && cy <= rect.y + rect.h;
          });
        };
        if (hasTextInside(a) && hasTextInside(b)) continue;
        const union = unionRect(a, b);
        const unionArea = union.w * union.h;
        if (unionArea > total * 0.42) continue;
        if (unionArea > (areaA + areaB) * 2.6) continue;
        // 如果合并后的框会吃进第三个已有候选框，放弃这次合并。
        const swallows = list.some(function (entry, k) {
          if (k === i || k === j) return false;
          return regionContains(union, entry.region) >= 0.55;
        });
        if (swallows) continue;
        const score = dist.gap / Math.max(1, Math.max(shortA, shortB)) + sizeRatio * 0.2;
        if (!best || score < best.score) best = { i: i, j: j, union: union, score: score };
      }
    }
    if (!best) break;
    const keepEntry = list[best.i];
    const dropEntry = list[best.j];
    const keepParts = Number(keepEntry.region.mergedParts) || 1;
    const dropParts = Number(dropEntry.region.mergedParts) || 1;
    const mergedRegion = Object.assign({}, keepEntry.region, {
      x: best.union.x,
      y: best.union.y,
      w: best.union.w,
      h: best.union.h,
      merged: true,
      mergedParts: keepParts + dropParts,
      detectionStats: JSON.stringify({ merged: true, mergedParts: keepParts + dropParts })
    });
    keepEntry.region = mergedRegion;
    keepEntry.area = best.union.w * best.union.h;
    keepEntry.areaRatio = keepEntry.area / total;
    keepEntry.icon = false;
    keepEntry.reason = '';
    keepEntry.origIcon = !!(keepEntry.origIcon && dropEntry.origIcon);
    const keepAnchorArea = keepEntry.anchor.w * keepEntry.anchor.h;
    const dropAnchorArea = dropEntry.anchor.w * dropEntry.anchor.h;
    if (dropAnchorArea > keepAnchorArea) keepEntry.anchor = dropEntry.anchor;
    list.splice(best.j, 1);
  }
  return list;
}

// 框内商品颜色方差：跳过近白背景，数值越低越像纯文字/贴纸。
function measureRegionColors(image, region) {
  if (!image || !image.data || !image.width || !image.height) return null;
  const x0 = clamp(Math.floor(region.x), 0, image.width);
  const y0 = clamp(Math.floor(region.y), 0, image.height);
  const x1 = clamp(Math.ceil(region.x + region.w), 0, image.width);
  const y1 = clamp(Math.ceil(region.y + region.h), 0, image.height);
  if (x1 <= x0 || y1 <= y0) return null;
  const area = (x1 - x0) * (y1 - y0);
  const step = Math.max(1, Math.floor(Math.sqrt(area / 6000)));
  const data = image.data;
  let samples = 0;
  let bg = 0;
  let opaque = 0;
  const buckets = new Int32Array(4096);
  let sumL = 0;
  let sumL2 = 0;
  let sumC = 0;
  let sumC2 = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const at = (y * image.width + x) * 4;
      if (data[at + 3] < 128) continue;
      const r = data[at];
      const g = data[at + 1];
      const b = data[at + 2];
      opaque += 1;
      buckets[((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4)] += 1;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const chroma = max - min;
      if (min > 242 && chroma < 14) {
        bg += 1;
        continue;
      }
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      samples += 1;
      sumL += luma;
      sumL2 += luma * luma;
      sumC += chroma;
      sumC2 += chroma * chroma;
    }
  }
  if (!samples && !bg) return null;
  let variance = 0;
  let meanChroma = 0;
  if (samples >= 4) {
    const meanL = sumL / samples;
    const meanC = sumC / samples;
    const varL = Math.max(0, sumL2 / samples - meanL * meanL);
    const varC = Math.max(0, sumC2 / samples - meanC * meanC);
    variance = (varL + varC) / (255 * 255);
    meanChroma = meanC;
  }
  let maxBucket = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    if (buckets[i] > maxBucket) maxBucket = buckets[i];
  }
  const bgRatio = Math.round((bg / Math.max(1, samples + bg)) * 100) / 100;
  // dominantRatio：整框（含近白底）像素中占比最高的量化颜色桶，纯文字卡片通常底色占绝对多数。
  const dominantRatio = opaque ? Math.round((maxBucket / opaque) * 100) / 100 : 0;
  return {
    variance: Math.round(variance * 10000) / 10000,
    meanChroma: Math.round(meanChroma * 10) / 10,
    samples: samples,
    opaque: opaque,
    bgRatio: bgRatio,
    fgRatio: Math.round((1 - bgRatio) * 100) / 100,
    dominantRatio: dominantRatio
  };
}

// 找出落在框内的 OCR 文字行（中心在框内，或行框至少 55% 覆盖在框内）。
// 文字信息框过滤不能只看高置信行：浅色/彩色底上的小字、混排型号价格 OCR 置信度可能低于 72。
function collectTextLinesInside(region, lines, minConfidence) {
  const minConf = Number.isFinite(minConfidence) ? minConfidence : 20;
  const result = [];
  (lines || []).forEach(function (raw) {
    if (!raw || !raw.text || !raw.bbox) return;
    const text = String(raw.text).trim();
    if (!text) return;
    if (!JA_RE.test(text) && !/[0-9]/.test(text) && !extractPrice(text)) return;
    const confidence = Number(raw.confidence) || 0;
    if (confidence < minConf) return;
    const bbox = {
      x0: Number(raw.bbox.x0),
      y0: Number(raw.bbox.y0),
      x1: Number(raw.bbox.x1),
      y1: Number(raw.bbox.y1)
    };
    if (![bbox.x0, bbox.y0, bbox.x1, bbox.y1].every(Number.isFinite)) return;
    if (!(bbox.x1 > bbox.x0 && bbox.y1 > bbox.y0)) return;
    const cx = (bbox.x0 + bbox.x1) / 2;
    const cy = (bbox.y0 + bbox.y1) / 2;
    const centerInside =
      cx >= region.x && cx <= region.x + region.w && cy >= region.y && cy <= region.y + region.h;
    const lineRect = {
      x: bbox.x0,
      y: bbox.y0,
      w: Math.max(0, bbox.x1 - bbox.x0),
      h: Math.max(0, bbox.y1 - bbox.y0)
    };
    const inter = rectIntersectionArea(
      { x: region.x, y: region.y, w: region.w, h: region.h },
      lineRect
    );
    const covered = inter / Math.max(1, lineRect.w * lineRect.h) >= 0.55;
    if (!centerInside && !covered) return;
    result.push({ text: text, confidence: confidence, bbox: bbox });
  });
  return result;
}

// 判断一个框是否只是“文本信息区块”（标题/品名/价格文字），返回过滤原因或空字符串。
// 规则同时覆盖：浅色/白底文字框、纯色/彩色底文字框、OCR 把同一行拆成多段、多行标题+价格、低置信 OCR。
function textInfoBlockReason(lines, region, stats) {
  if (!lines || !lines.length || !stats) return '';
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const cleanParts = [];
  let hasPrice = false;
  let hasPriceOnly = false;
  let hasJa = false;
  let topConfidence = 0;
  lines.forEach(function (line) {
    const bbox = line.bbox || {
      x0: line.x0,
      y0: line.y0,
      x1: line.x1,
      y1: line.y1
    };
    if (!bbox || ![bbox.x0, bbox.y0, bbox.x1, bbox.y1].every(Number.isFinite)) return;
    minX = Math.min(minX, Number(bbox.x0));
    minY = Math.min(minY, Number(bbox.y0));
    maxX = Math.max(maxX, Number(bbox.x1));
    maxY = Math.max(maxY, Number(bbox.y1));
    const text = String(line.text || '');
    const price = extractPrice(text);
    const clean = stripPriceParts(text) || '';
    if (price) hasPrice = true;
    if (price && !JA_RE.test(clean)) hasPriceOnly = true;
    if (JA_RE.test(text)) hasJa = true;
    topConfidence = Math.max(topConfidence, Number(line.confidence) || 0);
    cleanParts.push(clean.replace(/\s+/g, ''));
  });
  if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) return '';
  const regionW = Math.max(1, region.w);
  const regionH = Math.max(1, region.h);
  const clippedW = Math.max(0, Math.min(maxX, region.x + regionW) - Math.max(minX, region.x));
  const clippedH = Math.max(0, Math.min(maxY, region.y + regionH) - Math.max(minY, region.y));
  const spanW = clippedW / regionW;
  const spanH = clippedH / regionH;
  const coverage = (clippedW * clippedH) / Math.max(1, regionW * regionH);
  let cleanLen = 0;
  cleanParts.forEach(function (part) {
    cleanLen += Array.from(part).length;
  });
  const joinedClean = cleanParts.join(' ');
  const joinedTight = cleanParts.join('');
  const infoText = !!(
    hasPrice ||
    PRODUCT_HINT_RE.test(joinedClean) ||
    PRODUCT_HINT_RE.test(joinedTight) ||
    CHARACTER_HINT_RE.test(joinedClean) ||
    CHARACTER_HINT_RE.test(joinedTight)
  );
  const genericShort = hasJa && cleanLen <= 24;
  const variance = Number(stats.variance) || 0;
  const bgRatio = Number(stats.bgRatio) || 0;
  const dominantRatio = Number(stats.dominantRatio) || 0;
  const enough = (Number(stats.samples) || 0) >= 4 || (Number(stats.opaque) || 0) >= 20;
  if (!enough) return '';
  // 浅底（白/浅色）文字框：底色占比较高且非底色像素颜色简单（文字+抗锯齿）。
  const lightBacked =
    (bgRatio >= 0.45 && variance < 0.08) ||
    (bgRatio >= 0.30 && variance < 0.025 && (stats.meanChroma < 40 || dominantRatio >= 0.55));
  // 纯色/彩色底文字框：整框绝大多数像素是同一个底色桶（白底字或彩底字都成立）；
  // 浅色底 + 深色字时文字占比可能到 25%，因此方差上限放宽，但仍要求底色高度占优。
  const flatBacked = dominantRatio >= 0.68 && variance < 0.17;
  const strongLight = bgRatio >= 0.50 && variance < 0.04;
  const strongFlat = dominantRatio >= 0.76 && variance < 0.12;
  const weakText = topConfidence < OCR_CONFIDENCE_MIN;
  const multiLine = lines.length >= 2;
  const singleLine = lines.length === 1;
  const textLikeCover = spanW >= 0.45 && spanH >= 0.22 && coverage >= 0.12;
  // 纯价格文字条（如「715円」）：stripPriceParts 会把文字清空，cleanLen 为 0，
  // 必须在 cleanLen 早退之前按价格文字过滤，否则价格框会被当成商品候选。
  if (hasPriceOnly && !cleanLen) {
    if (
      (lightBacked || flatBacked) &&
      spanW >= 0.20 &&
      spanH >= 0.06 &&
      coverage >= 0.02
    ) {
      return '文本信息区块（价格文字）';
    }
    if (textLikeCover) return '文本信息区块（价格文字）';
    return '';
  }
  if (!cleanLen) return '';
  // 纯价格文字条：无论框内空白多少，只要是低复杂度底色上的价格行就过滤。
  if (
    hasPriceOnly &&
    cleanLen <= 30 &&
    spanW >= 0.30 &&
    spanH >= 0.08 &&
    coverage >= 0.03 &&
    (lightBacked || flatBacked)
  ) {
    return '文本信息区块（价格文字）';
  }
  const reasonMulti = '文本信息区块（多行标题/价格文字）';
  const reasonSingle = '文本信息区块（名称/价格文字）';
  if (multiLine) {
    const geometry = spanW >= 0.30 && spanH >= 0.12 && coverage >= 0.04 && cleanLen <= 60;
    if (!geometry) return '';
    if (!weakText && lightBacked) return reasonMulti;
    // 彩色纯色底文字框：含价格或文字几乎铺满框体时按文本信息框过滤；
    // 只占纯色本子/周边一小块的大字印刷标题不会满足铺满条件，继续保留为商品。
    if (
      !weakText &&
      flatBacked &&
      (hasPrice || textLikeCover) &&
      spanW >= 0.35 &&
      spanH >= 0.18 &&
      coverage >= 0.06
    ) {
      return reasonMulti;
    }
    if (
      weakText &&
      strongLight &&
      (infoText || (hasJa && cleanLen <= 60)) &&
      spanW >= 0.35 &&
      spanH >= 0.14 &&
      coverage >= 0.05
    ) {
      return reasonMulti;
    }
    if (
      weakText &&
      strongFlat &&
      (hasPrice || textLikeCover) &&
      spanW >= 0.35 &&
      spanH >= 0.14 &&
      coverage >= 0.05
    ) {
      return reasonMulti;
    }
    if (weakText && genericShort && strongLight && spanW >= 0.40 && spanH >= 0.20 && coverage >= 0.08) {
      return reasonMulti;
    }
    return '';
  }
  if (singleLine) {
    const lightGeometry =
      spanW >= 0.30 && spanH >= 0.14 && coverage >= 0.06 && cleanLen <= 40;
    const flatGeometry =
      spanW >= 0.32 && spanH >= 0.22 && coverage >= 0.08 && cleanLen <= 40;
    if (!lightGeometry) return '';
    if (!weakText && lightBacked) return reasonSingle;
    if (!weakText && flatBacked && (hasPrice || textLikeCover) && flatGeometry) return reasonSingle;
    if (
      weakText &&
      strongLight &&
      (infoText || (hasJa && cleanLen <= 40)) &&
      spanW >= 0.35 &&
      spanH >= 0.16 &&
      coverage >= 0.06 &&
      cleanLen <= 40
    ) {
      return reasonSingle;
    }
    if (
      weakText &&
      strongFlat &&
      (hasPrice || textLikeCover) &&
      spanW >= 0.35 &&
      spanH >= 0.16 &&
      coverage >= 0.06 &&
      cleanLen <= 40
    ) {
      return reasonSingle;
    }
    if (
      weakText &&
      genericShort &&
      strongLight &&
      spanW >= 0.40 &&
      spanH >= 0.20 &&
      coverage >= 0.08 &&
      cleanLen <= 40
    ) {
      return reasonSingle;
    }
  }
  return '';
}

function filterRegions(regions, lines, width, height, image) {
  if (!regions || !regions.length) {
    return { regions: regions || [], filteredCount: 0, warning: '' };
  }
  const total = Math.max(1, width * height);
  const diag = Math.hypot(width, height);
  const minSideLimit = Math.max(18, Math.min(width, height) * 0.025);
  // 面积阈值随图片分辨率缩放：小拼图按 0.25% 取（600×419 约 628px），高分辨率最多 4000px；
  // 兼顾过滤极小文字/装饰与保留拼图里的小挂件，误删可在后台过滤日志复核。
  const minAreaLimit = Math.round(Math.min(4000, Math.max(240, total * 0.0025)));
  const TEXT_STICKER_VARIANCE_MAX = 0.015;
  const contentLines = (lines || []).filter(function (line) {
    return line && line.text && (JA_RE.test(line.text) || /[0-9]/.test(line.text));
  });
  const hasAnyText = contentLines.length > 0;
  const analyzed = regions.map(function (region, index) {
    const stats = parseStats(region.detectionStats);
    const areaRatio = (region.w * region.h) / total;
    const area = region.w * region.h;
    const aspect = region.w / Math.max(1, region.h);
    const minSide = Math.min(region.w, region.h);
    const compactness =
      Number.isFinite(Number(stats.compactness)) && stats.compactness !== undefined
        ? Number(stats.compactness)
        : 0.5;
    const margin = Math.max(region.w, region.h) * 0.4 + diag * 0.03 + 20;
    const box = expandRect(region, margin);
    const near = contentLines.filter(function (line) {
      return line.bbox && boxesIntersect(box, line.bbox);
    });
    const hasPrice = near.some(function (line) {
      return !!extractPrice(line.text);
    });
    const hasProductWord = near.some(function (line) {
      return PRODUCT_HINT_RE.test(line.text);
    });
    const insideHighConf = contentLines.filter(function (line) {
      if (!line.bbox) return false;
      const confidence = Number(line.confidence) || 0;
      if (confidence < OCR_CONFIDENCE_MIN) return false;
      const cx = (line.bbox.x0 + line.bbox.x1) / 2;
      const cy = (line.bbox.y0 + line.bbox.y1) / 2;
      if (cx >= region.x && cx <= region.x + region.w && cy >= region.y && cy <= region.y + region.h) {
        return true;
      }
      const lineRect = bboxToRect(line.bbox);
      const inter = rectIntersectionArea(
        { x: region.x, y: region.y, w: region.w, h: region.h },
        lineRect
      );
      return inter / Math.max(1, lineRect.w * lineRect.h) >= 0.55;
    });
    const strongestLine = insideHighConf.slice().sort(function (a, b) {
      return (Number(b.confidence) || 0) - (Number(a.confidence) || 0);
    })[0];
    const colorStats = measureRegionColors(image, region);
    const lineBBox = strongestLine && strongestLine.bbox;
    const lineW = lineBBox ? Math.max(0, lineBBox.x1 - lineBBox.x0) : 0;
    const lineH = lineBBox ? Math.max(0, lineBBox.y1 - lineBBox.y0) : 0;
    const lineArea = lineBBox
      ? rectIntersectionArea(
          { x: region.x, y: region.y, w: region.w, h: region.h },
          {
            x: lineBBox.x0,
            y: lineBBox.y0,
            w: Math.max(0, lineBBox.x1 - lineBBox.x0),
            h: Math.max(0, lineBBox.y1 - lineBBox.y0)
          }
        )
      : 0;
    const textCoversRegion =
      !!strongestLine &&
      lineW >= region.w * 0.45 &&
      lineH >= region.h * 0.32 &&
      lineArea / Math.max(1, area) >= 0.28;
    const priceOnlyLine =
      !!strongestLine &&
      !!extractPrice(strongestLine.text) &&
      !JA_RE.test(stripPriceParts(strongestLine.text || ''));
    // 文本信息区块：白底/浅底、彩色纯色底、OCR 低置信或把一行拆成多段、单行名称+价格、多行标题/价格。
    // 使用原图颜色统计 + 框内文字几何覆盖，避免把价格/标题文字框当成商品候选。
    const insideTextLines = collectTextLinesInside(region, contentLines, 10);
    const textBlockReason = textInfoBlockReason(insideTextLines, region, colorStats);
    // 没有外框的标题/价格文字会被连通域检测拆成单个字符或字块：框体大部分落在 OCR 行框内时同样按文本过滤。
    let glyphTextLine = null;
    contentLines.forEach(function (line) {
      if (glyphTextLine || !line.bbox || (Number(line.confidence) || 0) < 10) return;
      if (String(line.text || '').trim().length < 2) return;
      const cover =
        rectIntersectionArea(
          { x: region.x, y: region.y, w: region.w, h: region.h },
          bboxToRect(line.bbox)
        ) / Math.max(1, area);
      if (cover >= 0.70) glyphTextLine = line;
    });
    const glyphTextRegion = !!glyphTextLine;
    const displayLine =
      strongestLine ||
      insideTextLines.slice().sort(function (a, b) {
        return (Number(b.confidence) || 0) - (Number(a.confidence) || 0);
      })[0] ||
      glyphTextLine;
    let icon = false;
    let reason = '';
    if (areaRatio < 0.0015) {
      icon = true;
      reason = '区域过小';
    } else if (area < minAreaLimit) {
      icon = true;
      reason = '面积过小（疑似文字/装饰）';
    } else if (minSide < minSideLimit) {
      icon = true;
      reason = '碎片框过小';
    } else if (aspect > 5 || aspect < 0.2) {
      icon = true;
      reason = '细长条（长宽比超过5:1）';
    } else if ((aspect > 4.2 || aspect < 0.24) && areaRatio < 0.055) {
      icon = true;
      reason = 'logo/文字条形状';
    } else if (priceOnlyLine && textCoversRegion) {
      icon = true;
      reason = '文本信息区块（价格文字）';
    } else if (textBlockReason) {
      icon = true;
      reason = textBlockReason;
    } else if (glyphTextRegion) {
      icon = true;
      reason = '文本信息区块（文字字符/标题局部）';
    } else if (
      strongestLine &&
      textCoversRegion &&
      colorStats &&
      colorStats.samples >= 10 &&
      colorStats.variance < 0.006 &&
      stripPriceParts(strongestLine.text || '').length <= 30
    ) {
      icon = true;
      reason = '文本信息区块（标题/文案）';
    } else if (
      strongestLine &&
      textCoversRegion &&
      colorStats &&
      colorStats.samples >= 10 &&
      colorStats.variance < TEXT_STICKER_VARIANCE_MAX
    ) {
      icon = true;
      reason = '纯文字/贴纸（高置信文字且颜色方差低）';
    } else if (
      hasAnyText &&
      areaRatio < 0.012 &&
      aspect >= 0.68 &&
      aspect <= 1.47 &&
      compactness > 0.62 &&
      !hasPrice &&
      !hasProductWord
    ) {
      icon = true;
      reason = '小方形图标';
    } else if (areaRatio < 0.0045 && compactness > 0.5 && !hasPrice && !hasProductWord) {
      icon = true;
      reason = '小装饰块';
    }
    return {
      region: region,
      index: index,
      icon: icon,
      reason: reason,
      areaRatio: areaRatio,
      area: area,
      aspect: aspect,
      ocrText: displayLine ? String(displayLine.text || '').slice(0, 80) : '',
      ocrConfidence: displayLine ? Math.round(Number(displayLine.confidence) || 0) : 0,
      colorVariance: colorStats ? colorStats.variance : null
    };
  });

  // NMS：小框大部分落在保留的大商品框内部时直接抑制（如图标/水印贴在商品上）。
  const byArea = analyzed.slice().sort(function (a, b) {
    return b.area - a.area;
  });
  const acceptedLarge = [];
  byArea.forEach(function (entry) {
    if (entry.icon) return;
    const containHit = acceptedLarge.some(function (large) {
      if (entry.area >= large.area * 0.45) return false;
      return regionContains(large.region, entry.region) >= 0.7;
    });
    if (containHit) {
      entry.icon = true;
      entry.reason = '被大商品框包含';
      return;
    }
    acceptedLarge.push(entry);
  });

  let kept = analyzed.filter(function (entry) {
    return !entry.icon;
  });
  let filtered = analyzed.filter(function (entry) {
    return entry.icon;
  });
  // 极端情况下所有候选都被判成图标：仅当最大候选不是新增硬过滤项（过小/细长条/纯文字贴纸）时保留，避免误把垃圾框变成卡片。
  const HARD_DROP_REASONS = [
    '区域过小',
    '面积过小（疑似文字/装饰）',
    '细长条（长宽比超过5:1）',
    '文本信息区块（价格文字）',
    '文本信息区块（多行标题/价格文字）',
    '文本信息区块（名称/价格文字）',
    '文本信息区块（文字字符/标题局部）',
    '文本信息区块（标题/文案）',
    '纯文字/贴纸（高置信文字且颜色方差低）'
  ];
  if (!kept.length && analyzed.length) {
    const largest = analyzed.slice().sort(function (a, b) {
      return b.areaRatio - a.areaRatio;
    })[0];
    if (HARD_DROP_REASONS.indexOf(largest.reason) < 0) {
      largest.icon = false;
      largest.reason = '';
      kept = [largest];
      filtered = analyzed.filter(function (entry) {
        return entry !== largest;
      });
    }
  }
  // 过滤后再做邻近框合并：解决同一商品（玩偶+包带/底座）被拆成多个框。
  // 细长/碎片候选如果内部没有 OCR 文字且紧邻大商品框，先放行参与合并（如包带），合并不上仍会回到过滤列表。
  const recoverable = [];
  filtered = filtered.filter(function (entry) {
    if (
      entry.reason !== 'logo/文字条形状' &&
      entry.reason !== '碎片框过小' &&
      entry.reason !== '细长条（长宽比超过5:1）'
    ) {
      return true;
    }
    const hasText = contentLines.some(function (line) {
      if (!line || !line.bbox) return false;
      const cx = (line.bbox.x0 + line.bbox.x1) / 2;
      const cy = (line.bbox.y0 + line.bbox.y1) / 2;
      const r = entry.region;
      return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
    });
    if (hasText) return true;
    entry.origIcon = true;
    recoverable.push(entry);
    return false;
  });
  const mergedEntries = mergeNearbyRegions(
    kept.concat(recoverable),
    contentLines,
    width,
    height
  );
  kept = mergedEntries.filter(function (entry) {
    return !entry.icon;
  });
  mergedEntries.forEach(function (entry) {
    if (entry.icon) filtered.push(entry);
  });
  filtered.sort(function (a, b) {
    return a.index - b.index;
  });
  const sortedRegions = kept
    .map(function (entry) {
      return entry.region;
    })
    .sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 40) return a.y - b.y;
      return a.x - b.x;
    });
  const mergedCount = sortedRegions.filter(function (region) {
    return !!region.merged;
  }).length;
  const warningParts = [];
  if (filtered.length) {
    warningParts.push('已自动过滤 ' + filtered.length + ' 个疑似图标/装饰');
  }
  if (mergedCount) {
    warningParts.push('已自动合并 ' + mergedCount + ' 个邻近拆分框');
  }
  const warning = warningParts.length
    ? warningParts.join('，') + '；若漏掉商品可手动补框'
    : '';
  return {
    regions: sortedRegions,
    filteredCount: filtered.length,
    mergedCount: mergedCount,
    filteredList: filtered.map(function (entry) {
      const r = entry.region;
      return {
        index: entry.index + 1,
        x: r.x,
        y: r.y,
        w: r.w,
        h: r.h,
        reason: entry.reason,
        area: Math.round(entry.area || r.w * r.h),
        aspect: Math.round((entry.aspect || r.w / Math.max(1, r.h)) * 100) / 100,
        ocrText: entry.ocrText || '',
        ocrConfidence: entry.ocrConfidence || 0,
        colorVariance: entry.colorVariance === null || entry.colorVariance === undefined ? null : entry.colorVariance
      };
    }),
    warning: warning
  };
}

function localBand(item) {
  const padX = Math.max(10, item.w * 0.12);
  const padTop = Math.max(8, item.h * 0.08);
  const below = Math.max(56, item.h * 0.75);
  return {
    x0: item.x - padX,
    x1: item.x + item.w + padX,
    y0: item.y - padTop,
    y1: item.y + item.h + below
  };
}

function lineInLocalBand(line, item) {
  if (!line || !line.bbox) return false;
  const band = localBand(item);
  const cx = (line.bbox.x0 + line.bbox.x1) / 2;
  const cy = (line.bbox.y0 + line.bbox.y1) / 2;
  return cx >= band.x0 && cx <= band.x1 && cy >= band.y0 && cy <= band.y1;
}

function distanceToItem(line, item) {
  const cx = (line.bbox.x0 + line.bbox.x1) / 2;
  const cy = (line.bbox.y0 + line.bbox.y1) / 2;
  const dx = cx < item.x ? item.x - cx : cx > item.x + item.w ? cx - (item.x + item.w) : 0;
  const dy = cy < item.y ? item.y - cy : cy > item.y + item.h ? cy - (item.y + item.h) : 0;
  return Math.hypot(dx, dy);
}

function normalizeForDedupe(text) {
  return String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '');
}

function textSimilarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (longer.indexOf(shorter) >= 0) return shorter.length / longer.length;
  const counts = new Map();
  for (const ch of shorter) counts.set(ch, (counts.get(ch) || 0) + 1);
  let common = 0;
  for (const ch of longer) {
    const count = counts.get(ch) || 0;
    if (count > 0) {
      common += 1;
      counts.set(ch, count - 1);
    }
  }
  return common / Math.max(a.length, b.length);
}

function groupRows(items) {
  const sorted = items
    .slice()
    .sort(function (a, b) {
      return a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x;
    });
  const rows = [];
  sorted.forEach(function (item) {
    const cy = item.y + item.h / 2;
    let row = null;
    for (let i = 0; i < rows.length; i += 1) {
      const ref = rows[i].ref;
      const overlap =
        Math.min(item.y + item.h, ref.y + ref.h) - Math.max(item.y, ref.y);
      const refCy = ref.y + ref.h / 2;
      if (
        overlap > Math.min(item.h, ref.h) * 0.35 ||
        Math.abs(cy - refCy) <= Math.min(item.h, ref.h) * 0.45
      ) {
        row = rows[i];
        break;
      }
    }
    if (!row) {
      row = { ref: item, items: [] };
      rows.push(row);
    }
    row.items.push(item);
  });
  rows.forEach(function (row) {
    row.items.sort(function (a, b) {
      return a.x - b.x;
    });
  });
  return rows;
}

function findRowShared(rows, globalLines) {
  const priceLines = globalLines
    .map(function (line) {
      return { line: line, price: extractPrice(line.text) };
    })
    .filter(function (entry) {
      return !!entry.price;
    });
  const sharedSet = new Set();
  const byItem = {};
  rows.forEach(function (row) {
    if (row.items.length < 2) return;
    const rowBottom = Math.max.apply(
      null,
      row.items.map(function (item) {
        return item.y + item.h;
      })
    );
    const rowLeft = Math.min.apply(
      null,
      row.items.map(function (item) {
        return item.x;
      })
    );
    const rowRight = Math.max.apply(
      null,
      row.items.map(function (item) {
        return item.x + item.w;
      })
    );
    const rowWidth = Math.max(1, rowRight - rowLeft);
    const rowHeight = Math.max.apply(
      null,
      row.items.map(function (item) {
        return item.h;
      })
    );
    const below = priceLines.filter(function (entry) {
      const b = entry.line.bbox;
      if (!b) return false;
      const cy = (b.y0 + b.y1) / 2;
      return (
        cy >= rowBottom - Math.max(8, rowHeight * 0.05) &&
        b.y0 <= rowBottom + rowHeight * 1.4 + 80 &&
        b.x1 >= rowLeft - rowWidth * 0.05 &&
        b.x0 <= rowRight + rowWidth * 0.05
      );
    });
    if (below.length !== 1) return;
    const pick = below[0];
    const b = pick.line.bbox;
    const coveredItems = row.items.filter(function (item) {
      return b.x1 >= item.x - item.w * 0.08 && b.x0 <= item.x + item.w + item.w * 0.08;
    }).length;
    const lineCenterX = (b.x0 + b.x1) / 2;
    const rowCenterX = (rowLeft + rowRight) / 2;
    const centered = Math.abs(lineCenterX - rowCenterX) <= rowWidth * 0.28;
    const sharedHint =
      /各|均一/.test(pick.line.text || '') || coveredItems >= 2 || centered;
    if (!sharedHint) return;
    sharedSet.add(pick.line);
    row.items.forEach(function (item) {
      byItem[item.id] = {
        price: pick.price,
        line: pick.line
      };
    });
  });
  return { sharedSet: sharedSet, byItem: byItem };
}

function buildTitleInfo(items, globalLines, width, height) {
  const notLocal = globalLines.filter(function (line) {
    const text = stripPriceParts((line && line.text) || '');
    if (!text || text.length < 2) return false;
    if (NOISE_TITLE_RE.test(text)) return false;
    if (!JA_RE.test(text) && !/[A-Za-z]{2,}/.test(text)) return false;
    const localToItem = items.some(function (item) {
      return lineInLocalBand(line, item);
    });
    return !localToItem;
  });
  let candidates = notLocal.filter(function (line) {
    const top = height && line.bbox && line.bbox.y1 <= height * 0.26;
    return top || TITLE_MARKER_RE.test(line.text || '');
  });
  if (!candidates.length) {
    candidates = notLocal.filter(function (line) {
      return TITLE_MARKER_RE.test(line.text || '');
    });
  }
  candidates.sort(function (a, b) {
    return a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0;
  });
  const titleLines = candidates.slice(0, 3);
  const titleText = titleLines
    .map(function (line) {
      return line.text;
    })
    .join(' ')
    .trim();
  const globalText = notLocal
    .map(function (line) {
      return line.text;
    })
    .join(' ');
  return {
    titleLines: titleLines,
    titleText: titleText,
    globalText: titleText + ' ' + globalText
  };
}

function pickTitleName(titleLines) {
  if (!titleLines || !titleLines.length) return { nameZh: '', nameJa: '', raw: '', confidence: 0 };
  const texts = [];
  titleLines.forEach(function (line) {
    const text = stripPriceParts(line.text || '');
    if (text) texts.push({ text: text, confidence: Number(line.confidence) || 0 });
  });
  if (titleLines.length > 1) {
    const joined = stripPriceParts(
      titleLines
        .map(function (line) {
          return line.text;
        })
        .join(' ')
    );
    const minConfidence = Math.min.apply(
      null,
      titleLines.map(function (line) {
        return Number(line.confidence) || 0;
      })
    );
    if (joined) texts.push({ text: joined, confidence: minConfidence });
  }
  let best = null;
  texts.forEach(function (entry) {
    if (!JA_RE.test(entry.text)) return;
    const translated = translateProductName(entry.text);
    if (!translated.nameZh) return;
    const length = Array.from(translated.nameZh).length;
    if (
      !best ||
      length > best.length ||
      (length === best.length && translated.matched && !best.matched)
    ) {
      best = {
        nameZh: translated.nameZh,
        nameJa: translated.nameJa || '',
        raw: entry.text || '',
        length: length,
        matched: !!translated.matched,
        confidence: entry.confidence
      };
    }
  });
  return best
    ? {
        nameZh: best.nameZh,
        nameJa: best.nameJa,
        raw: best.raw,
        confidence: best.confidence || 0
      }
    : { nameZh: '', nameJa: '', raw: '', confidence: 0 };
}

function assignLinesToItems(items, lines, width, height) {
  const diag = Math.hypot(width || 1, height || 1);
  items.forEach(function (item) {
    item.lines = [];
  });
  (lines || []).forEach(function (line) {
    if (!line || !line.text || !line.bbox) return;
    let best = null;
    items.forEach(function (item) {
      const dist = distanceToItem(line, item);
      const limit = Math.max(item.w, item.h) * 0.95 + diag * 0.03 + 40;
      if (dist <= limit && (!best || dist < best.dist)) {
        best = { item: item, dist: dist };
      }
    });
    if (best) {
      const price = extractPrice(line.text);
      best.item.lines.push({
        text: line.text,
        confidence: line.confidence || 0,
        bbox: line.bbox,
        dist: best.dist,
        price: price,
        cleanText: stripPriceParts(line.text),
        local: false
      });
    }
  });
  items.forEach(function (item) {
    item.lines.sort(function (a, b) {
      return a.dist - b.dist || a.bbox.y0 - b.bbox.y0;
    });
  });
}

function assignLocalAndNearbyLines(items, globalLines, width, height, sharedInfo, titleLines) {
  const diag = Math.hypot(width || 1, height || 1);
  const titleSet = new Set(titleLines || []);
  const localByItem = new Map();
  globalLines.forEach(function (line) {
    if (!line || !line.text || !line.bbox || sharedInfo.sharedSet.has(line) || titleSet.has(line)) return;
    let best = null;
    items.forEach(function (item) {
      if (!lineInLocalBand(line, item)) return;
      const dist = distanceToItem(line, item);
      if (!best || dist < best.dist) best = { item: item, dist: dist };
    });
    if (!best) return;
    const list = localByItem.get(best.item.id) || [];
    list.push({ line: line, dist: best.dist * 0.3 });
    localByItem.set(best.item.id, list);
  });

  const assignedGlobal = new Set();
  items.forEach(function (item) {
    const entries = [];
    function addEntry(line, local, dist) {
      if (!line || !line.text || !line.bbox) return;
      const key = normalizeForDedupe(line.text);
      const cx = (line.bbox.x0 + line.bbox.x1) / 2;
      const cy = (line.bbox.y0 + line.bbox.y1) / 2;
      const duplicateIndex = entries.findIndex(function (existing) {
        const eb = existing.bbox;
        const ex = (eb.x0 + eb.x1) / 2;
        const ey = (eb.y0 + eb.y1) / 2;
        if (Math.hypot(cx - ex, cy - ey) >= 60) return false;
        const existingKey = normalizeForDedupe(existing.text);
        return existingKey === key || textSimilarity(existingKey, key) >= 0.7;
      });
      if (duplicateIndex >= 0) {
        const existing = entries[duplicateIndex];
        if (key.length > normalizeForDedupe(existing.text).length) {
          existing.text = line.text;
          existing.cleanText = stripPriceParts(line.text);
          existing.price = extractPrice(line.text);
          existing.confidence = line.confidence || existing.confidence || 0;
          existing.local = existing.local || !!local;
        }
        return;
      }
      entries.push({
        text: line.text,
        confidence: line.confidence || 0,
        bbox: line.bbox,
        dist: dist,
        price: extractPrice(line.text),
        cleanText: stripPriceParts(line.text),
        local: !!local
      });
    }
    (item.localLines || []).forEach(function (line) {
      addEntry(line, true, 5);
    });
    const direct = localByItem.get(item.id) || [];
    direct.forEach(function (entry) {
      assignedGlobal.add(entry.line);
      addEntry(entry.line, true, entry.dist);
    });
    item.lines = entries;
  });

  globalLines.forEach(function (line) {
    if (!line || !line.text || !line.bbox || sharedInfo.sharedSet.has(line) || titleSet.has(line)) return;
    if (assignedGlobal.has(line)) return;
    let best = null;
    items.forEach(function (item) {
      const dist = distanceToItem(line, item);
      const limit = Math.max(item.w, item.h) * 0.95 + diag * 0.03 + 40;
      if (dist <= limit && (!best || dist < best.dist)) best = { item: item, dist: dist };
    });
    if (!best) return;
    best.item.lines.push({
      text: line.text,
      confidence: line.confidence || 0,
      bbox: line.bbox,
      dist: best.dist,
      price: extractPrice(line.text),
      cleanText: stripPriceParts(line.text),
      local: false
    });
  });

  items.forEach(function (item) {
    item.lines.sort(function (a, b) {
      if (a.local !== b.local) return a.local ? -1 : 1;
      return a.dist - b.dist || a.bbox.y0 - b.bbox.y0;
    });
  });
}

function bboxToRect(bbox) {
  if (!bbox) return null;
  return {
    x: Number(bbox.x0) || 0,
    y: Number(bbox.y0) || 0,
    w: Math.max(0, (Number(bbox.x1) || 0) - (Number(bbox.x0) || 0)),
    h: Math.max(0, (Number(bbox.y1) || 0) - (Number(bbox.y0) || 0))
  };
}

function makeTextLineEntry(line, extra) {
  if (!line || !line.text || !line.bbox) return null;
  const text = String(line.text).trim();
  if (!text) return null;
  if (!(Number(line.bbox.x1) > Number(line.bbox.x0) && Number(line.bbox.y1) > Number(line.bbox.y0))) {
    return null;
  }
  if (!JA_RE.test(text) && !/[0-9]/.test(text) && !extractPrice(text)) return null;
  return Object.assign(
    {
      text: text,
      confidence: Number(line.confidence) || 0,
      bbox: {
        x0: Number(line.bbox.x0),
        y0: Number(line.bbox.y0),
        x1: Number(line.bbox.x1),
        y1: Number(line.bbox.y1)
      },
      price: extractPrice(text),
      cleanText: stripPriceParts(text),
      local: false,
      groupAssigned: false
    },
    extra || {}
  );
}

// 提取整张图的公共文字信息：一般情况下同一张图只有一个价格、一个商品名和一个商品类型。
// 全图只有一个不同价格时，取与价格写在同一行/最靠近价格的名称作为全图名称，用于给缺名称的子框兜底。
function deriveImageMeta(globalLines) {
  const entries = (globalLines || [])
    .map(function (line) {
      return makeTextLineEntry(line);
    })
    .filter(Boolean);
  const confidentEntries = entries.filter(function (entry) {
    return isConfidentOcrLine(entry);
  });
  const priceEntries = confidentEntries.filter(function (entry) {
    return !!entry.price;
  });
  const priceValues = Array.from(
    new Set(
      priceEntries.map(function (entry) {
        return entry.price;
      })
    )
  );
  const uniqueNames = [];
  confidentEntries.forEach(function (entry) {
    if (!entry.cleanText || !isOutsideNameEligible(entry)) return;
    const key = normalizeJaText(entry.cleanText);
    const existing = uniqueNames.find(function (item) {
      return item.key === key;
    });
    if (!existing) {
      uniqueNames.push({ key: key, entry: entry });
    } else if ((Number(entry.confidence) || 0) > (Number(existing.entry.confidence) || 0)) {
      existing.entry = entry;
    }
  });
  const result = { price: '', nameEntry: null, categoryText: '' };
  const sameLineNames = confidentEntries.filter(function (entry) {
    return !!entry.price && !!entry.cleanText && isOutsideNameEligible(entry);
  });
  let chosenName = null;
  if (uniqueNames.length === 1) {
    chosenName = uniqueNames[0].entry;
  } else if (sameLineNames.length) {
    // 名称和价格写在同一行时最可靠，优先取这一行。
    chosenName = sameLineNames
      .slice()
      .sort(function (a, b) {
        return (
          (Number(b.confidence) || 0) - (Number(a.confidence) || 0) ||
          scoreNameLine(b) - scoreNameLine(a)
        );
      })[0];
  } else if (uniqueNames.length > 1) {
    if (priceValues.length === 1) {
      // 全图只有一个价格时取最靠近该价格的名称。
      let best = null;
      uniqueNames.forEach(function (item) {
        priceEntries.forEach(function (priceEntry) {
          const gap = rectGap(bboxToRect(item.entry.bbox), bboxToRect(priceEntry.bbox)).gap;
          const score = -gap + (Number(item.entry.confidence) || 0) * 0.2;
          if (!best || score > best.score) best = { entry: item.entry, score: score };
        });
      });
      if (best) chosenName = best.entry;
    } else {
      let best = null;
      uniqueNames.forEach(function (item) {
        const score = scoreNameLine(item.entry);
        if (!best || score > best.score) best = { entry: item.entry, score: score };
      });
      if (best) chosenName = best.entry;
    }
  }
  if (chosenName) {
    result.nameEntry = chosenName;
    result.categoryText = chosenName.cleanText || '';
  }
  // 同一张图只统一生成一个价格：仅有一个价格直接采用；多个价格时优先取与名称同行/最近的，
  // 否则取置信度最高的价格行，保证同图所有子框价格一致（之后仍可在界面手动修改）。
  if (priceValues.length === 1) {
    result.price = priceValues[0];
  } else if (priceEntries.length) {
    let chosenPrice = null;
    if (chosenName && chosenName.price) {
      chosenPrice = chosenName.price;
    } else if (chosenName) {
      let best = null;
      priceEntries.forEach(function (entry) {
        const gap = rectGap(bboxToRect(chosenName.bbox), bboxToRect(entry.bbox)).gap;
        const score = -gap + (Number(entry.confidence) || 0) * 0.2;
        if (!best || score > best.score) best = { price: entry.price, score: score };
      });
      if (best) chosenPrice = best.price;
    }
    if (!chosenPrice) {
      const best = priceEntries
        .slice()
        .sort(function (a, b) {
          return (
            (Number(b.confidence) || 0) - (Number(a.confidence) || 0) ||
            a.bbox.y0 - b.bbox.y0
          );
        })[0];
      chosenPrice = best ? best.price : '';
    }
    result.price = chosenPrice;
  }
  return result;
}

function pushLineEntry(entries, entry) {
  if (!entry) return;
  const key = normalizeForDedupe(entry.text);
  const cx = (entry.bbox.x0 + entry.bbox.x1) / 2;
  const cy = (entry.bbox.y0 + entry.bbox.y1) / 2;
  const duplicateIndex = entries.findIndex(function (existing) {
    const eb = existing.bbox;
    const ex = (eb.x0 + eb.x1) / 2;
    const ey = (eb.y0 + eb.y1) / 2;
    if (Math.hypot(cx - ex, cy - ey) >= 60) return false;
    const existingKey = normalizeForDedupe(existing.text);
    return existingKey === key || textSimilarity(existingKey, key) >= 0.7;
  });
  if (duplicateIndex >= 0) {
    const existing = entries[duplicateIndex];
    if (key.length > normalizeForDedupe(existing.text).length) {
      existing.text = entry.text;
      existing.cleanText = entry.cleanText;
      existing.price = entry.price;
      existing.confidence = entry.confidence || existing.confidence || 0;
    }
    if (entry.local) {
      existing.local = true;
      existing.dist = Math.min(existing.dist, entry.dist);
      existing.groupAssigned = false;
    }
    return;
  }
  entries.push(entry);
}

// 文本信息区块分组：姓名/价格等同一商品的文字碎片（同一行相邻、或上下堆叠的品名+价格）
// 合并为一个文本组，后续只整体分配给最近的一个商品，绝不单独生成商品卡片。
function shouldGroupTextLines(a, b) {
  const ra = bboxToRect(a.bbox);
  const rb = bboxToRect(b.bbox);
  if (!ra || !rb) return false;
  const hA = Math.max(1, ra.h);
  const hB = Math.max(1, rb.h);
  const maxH = Math.max(hA, hB);
  const minH = Math.min(hA, hB);
  if (maxH > minH * 2.8) return false;
  const gap = rectGap(ra, rb);
  const minW = Math.max(1, Math.min(ra.w, rb.w));
  const centerDistance = Math.abs(
    (ra.x + ra.w / 2) - (rb.x + rb.w / 2)
  );
  // 同一行文字碎片：纵向重叠明显且横向间隙很小。
  if (gap.overlapY >= minH * 0.45 && gap.dx <= maxH * 1.6 + 12) return true;
  // 品名 + 价格上下堆叠：横向有重叠或中心对齐，纵向间隙不超过约 1.7 行高。
  if (
    gap.dy <= maxH * 1.7 + 16 &&
    (gap.overlapX >= minW * 0.25 || centerDistance <= Math.max(40, minW * 0.5))
  ) {
    return true;
  }
  return false;
}

function buildTextGroups(lines) {
  const entries = (lines || [])
    .map(function (line) {
      return makeTextLineEntry(line);
    })
    .filter(Boolean);
  const rawGroups = [];
  entries.forEach(function (entry) {
    let target = null;
    for (let i = 0; i < rawGroups.length; i += 1) {
      if (
        rawGroups[i].lines.some(function (member) {
          return shouldGroupTextLines(member, entry);
        })
      ) {
        target = rawGroups[i];
        break;
      }
    }
    if (!target) {
      target = { lines: [] };
      rawGroups.push(target);
    }
    target.lines.push(entry);
  });
  const groups = rawGroups.map(function (raw) {
    raw.lines.sort(function (a, b) {
      return a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0;
    });
    let rect = null;
    raw.lines.forEach(function (entry) {
      const r = bboxToRect(entry.bbox);
      rect = rect ? unionRect(rect, r) : r;
    });
    let nameEntry = null;
    let nameScore = -Infinity;
    let priceEntry = null;
    raw.lines.forEach(function (entry) {
      const clean = entry.cleanText || '';
      if (!isConfidentOcrLine(entry)) return;
      // 框外文本组的“名称”取非描述/非说明句式的日文行（出现文字一般就是商品名）；描述文字不参与名称。
      if (clean && isOutsideNameEligible(entry)) {
        const score = scoreNameLine({
          cleanText: clean,
          dist: 0,
          local: false,
          confidence: entry.confidence,
          price: entry.price
        });
        if (score > nameScore) {
          nameScore = score;
          nameEntry = entry;
        }
      }
      if (entry.price && !priceEntry) priceEntry = entry;
    });
    const hasPrice = raw.lines.some(function (entry) {
      return !!entry.price && isConfidentOcrLine(entry);
    });
    const price = priceEntry ? priceEntry.price : '';
    const rawText = raw.lines
      .map(function (entry) {
        return entry.text;
      })
      .join(' ');
    const nameText = nameEntry ? nameEntry.cleanText : '';
    const confidence = nameEntry
      ? Number(nameEntry.confidence) || 0
      : priceEntry
      ? Number(priceEntry.confidence) || 0
      : Math.max.apply(
          null,
          raw.lines.map(function (entry) {
            return Number(entry.confidence) || 0;
          })
        );
    return {
      id: '',
      bbox: {
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        w: Math.round(rect.w),
        h: Math.round(rect.h)
      },
      lines: raw.lines,
      rawText: rawText,
      hasName: !!nameText,
      nameText: nameText,
      hasPrice: hasPrice,
      price: price,
      pair: !!nameText && hasPrice,
      confidence: confidence
    };
  });
  groups.sort(function (a, b) {
    return a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x;
  });
  groups.forEach(function (group, index) {
    group.id = 'g' + (index + 1);
  });
  return groups;
}

function itemOwnTextStatus(item, ownEntries) {
  const picked = pickNameEntry({ lines: ownEntries, w: item.w, h: item.h });
  const hasName = !!(picked.text && Number(picked.confidence) >= OCR_CONFIDENCE_MIN);
  const hasPrice = ownEntries.some(function (entry) {
    return !!entry.price && isConfidentOcrLine(entry);
  });
  return { hasName: hasName, hasPrice: hasPrice };
}

// 区块分组 + 就近一对一绑定：
// 商品框内部/局部 OCR 文字归属该商品；框外剩余文字先按“品名+价格成对”分组，
// 再贪心绑定到最近且尚未分配到文本组的商品（一个文本组只给一个商品，不重复抢占）。
// 疑似“文本信息区块”商品框：框内高置信文字至少两行拼成大片文字区域，且框内颜色方差很低
// （白底/浅底的标题+价格排版）。这类框不应吸走文字信息，文字要释放给附近真正的商品框。
function looksLikeTextInfoItem(item, entries, cutFrame, sourceFrame) {
  if (!item || item.source !== 'auto') return false;
  const inside = [];
  function consider(line) {
    if (!line || !line.bbox) return;
    const confidence = Number(line.confidence) || 0;
    if (confidence < 20) return;
    const bbox = {
      x0: Number(line.bbox.x0),
      y0: Number(line.bbox.y0),
      x1: Number(line.bbox.x1),
      y1: Number(line.bbox.y1)
    };
    if (![bbox.x0, bbox.y0, bbox.x1, bbox.y1].every(Number.isFinite)) return;
    if (!(bbox.x1 > bbox.x0 && bbox.y1 > bbox.y0)) return;
    const cx = (bbox.x0 + bbox.x1) / 2;
    const cy = (bbox.y0 + bbox.y1) / 2;
    const centerInside =
      cx >= item.x && cx <= item.x + item.w && cy >= item.y && cy <= item.y + item.h;
    const lineRect = {
      x: bbox.x0,
      y: bbox.y0,
      w: bbox.x1 - bbox.x0,
      h: bbox.y1 - bbox.y0
    };
    const inter = rectIntersectionArea(
      { x: item.x, y: item.y, w: item.w, h: item.h },
      lineRect
    );
    const covered = inter / Math.max(1, lineRect.w * lineRect.h) >= 0.55;
    if (!centerInside && !covered) return;
    const key = normalizeForDedupe(line.text || '');
    const duplicate = inside.some(function (existing) {
      return (
        Math.hypot(cx - existing.cx, cy - existing.cy) < 60 &&
        (existing.key === key || textSimilarity(existing.key, key) >= 0.7)
      );
    });
    if (duplicate) return;
    const text = String(line.text || '').trim();
    if (!text) return;
    inside.push({
      key: key,
      text: text,
      confidence: confidence,
      cleanText: stripPriceParts(text),
      price: extractPrice(text),
      cx: cx,
      cy: cy,
      bbox: bbox,
      x0: bbox.x0,
      y0: bbox.y0,
      x1: bbox.x1,
      y1: bbox.y1
    });
  }
  (entries || []).forEach(consider);
  (item.localLines || []).forEach(consider);
  if (!inside.length) return false;
  const stats = measureRegionColors(sourceFrame || cutFrame, item);
  return !!textInfoBlockReason(inside, item, stats);
}

function assignTextGroups(items, globalLines, width, height, cutFrame, sourceFrame) {
  const diag = Math.hypot(width || 1, height || 1);
  const maxGroupDistance = Math.max(220, diag * 0.55);
  const ownByItem = new Map();
  items.forEach(function (item) {
    item.lines = [];
    item.textGroupId = '';
    item.textGroupBBox = null;
    ownByItem.set(item.id, []);
  });
  const entries = [];
  (globalLines || []).forEach(function (line) {
    const entry = makeTextLineEntry(line);
    if (entry) entries.push(entry);
  });

  // 先识别疑似文本信息区块（仅自动框，手动/合并框保持原归属规则）。
  const textInfoIds = new Set();
  items.forEach(function (item) {
    const suspected = looksLikeTextInfoItem(item, entries, cutFrame, sourceFrame);
    item.textInfoSuspected = suspected;
    if (suspected) textInfoIds.add(item.id);
  });

  const assignedGlobal = new Set();
  // 1) 商品框内自身 OCR 文字与局部 OCR 文字：专属该商品。
  //    疑似文本信息区块不占有文字：其局部 OCR 文字释放到剩余文字池，统一就近绑定给真正的商品。
  items.forEach(function (item) {
    if (textInfoIds.has(item.id)) {
      (item.localLines || []).forEach(function (line) {
        const entry = makeTextLineEntry(line, { local: false });
        if (!entry || !isUsefulExternalEntry(entry)) return;
        const cx = (entry.bbox.x0 + entry.bbox.x1) / 2;
        const cy = (entry.bbox.y0 + entry.bbox.y1) / 2;
        const duplicate = entries.some(function (existing) {
          const eb = existing.bbox;
          const ex = (eb.x0 + eb.x1) / 2;
          const ey = (eb.y0 + eb.y1) / 2;
          if (Math.hypot(cx - ex, cy - ey) >= 60) return false;
          return textSimilarity(normalizeForDedupe(existing.text), normalizeForDedupe(entry.text)) >= 0.7;
        });
        if (!duplicate) entries.push(entry);
      });
      return;
    }
    const own = ownByItem.get(item.id);
    (item.localLines || []).forEach(function (line) {
      const entry = makeTextLineEntry(line, { local: true, dist: 2 });
      if (!entry) return;
      // 局部 OCR 会带上商品框下方文字带：落在框外的普通文字不绑定，只保留商品名/价格类文字。
      if (!lineCenterInsideItem(item, entry) && !isUsefulExternalEntry(entry)) return;
      pushLineEntry(own, entry);
    });
  });
  entries.forEach(function (entry) {
    const cx = (entry.bbox.x0 + entry.bbox.x1) / 2;
    const cy = (entry.bbox.y0 + entry.bbox.y1) / 2;
    let best = null;
    items.forEach(function (item) {
      if (textInfoIds.has(item.id)) return;
      if (cx < item.x || cx > item.x + item.w || cy < item.y || cy > item.y + item.h) return;
      const area = item.w * item.h;
      if (!best || area < best.area) best = { item: item, area: area };
    });
    if (!best) return;
    assignedGlobal.add(entry);
    const own = ownByItem.get(best.item.id);
    const gap = rectGap(
      { x: best.item.x, y: best.item.y, w: best.item.w, h: best.item.h },
      bboxToRect(entry.bbox)
    ).gap;
    entry.local = true;
    entry.dist = gap;
    pushLineEntry(own, entry);
  });

  // 2) 框外剩余文字按空间邻近分组（品名 + 价格优先成组）。
  const remaining = entries.filter(function (entry) {
    return !assignedGlobal.has(entry);
  });
  const groups = buildTextGroups(remaining);
  const needsByItem = new Map();
  const ownStatusById = new Map();
  items.forEach(function (item) {
    if (textInfoIds.has(item.id)) return;
    const status = itemOwnTextStatus(item, ownByItem.get(item.id));
    ownStatusById.set(item.id, status);
    if (!status.hasName || !status.hasPrice) needsByItem.set(item.id, {
      needName: !status.hasName,
      needPrice: !status.hasPrice
    });
  });

  // 3) 贪心就近绑定：成对文本组优先（cost 减 bonus），一个组只分配给一个商品。
  const pairs = [];
  items.forEach(function (item) {
    if (!needsByItem.has(item.id)) return;
    groups.forEach(function (group) {
      if (!group.hasPrice && !group.hasName) return;
      const gap = rectGap(
        { x: item.x, y: item.y, w: item.w, h: item.h },
        group.bbox
      ).gap;
      if (gap > maxGroupDistance) return;
      // 没有价格的纯名称组必须紧邻商品，避免页面远处标题被绑定过来。
      if (!group.hasPrice && gap > Math.max(item.w, item.h) * 0.9 + 60) return;
      const bonus = group.pair ? 70 : group.hasName ? 35 : 0;
      pairs.push({ item: item, group: group, gap: gap, cost: gap - bonus });
    });
  });
  pairs.sort(function (a, b) {
    return a.cost - b.cost || a.gap - b.gap;
  });
  const usedGroups = new Set();
  const assignedByItem = new Map();
  pairs.forEach(function (pair) {
    if (usedGroups.has(pair.group.id)) return;
    const ownStatus = ownStatusById.get(pair.item.id) || { hasName: false, hasPrice: false };
    const current = assignedByItem.get(pair.item.id) || {
      groups: [],
      hasName: ownStatus.hasName,
      hasPrice: ownStatus.hasPrice,
      gap: pair.gap
    };
    // 名称和价格可能分属两个文本组（例如名称下方另起一行写「715円」）：
    // 只要该组还能补齐商品缺少的字段，就允许同一商品接收第二个组；每个组仍只给一个商品。
    const providesName = pair.group.hasName && !current.hasName;
    const providesPrice = pair.group.hasPrice && !current.hasPrice;
    if (!providesName && !providesPrice) return;
    if (providesName) current.hasName = true;
    if (providesPrice) current.hasPrice = true;
    current.groups.push(pair.group);
    current.gap = Math.min(current.gap, pair.gap);
    assignedByItem.set(pair.item.id, current);
    usedGroups.add(pair.group.id);
  });

  items.forEach(function (item) {
    const own = ownByItem.get(item.id);
    const assignment = assignedByItem.get(item.id);
    if (assignment && assignment.groups.length) {
      item.textGroupId = assignment.groups
        .map(function (group) {
          return group.id;
        })
        .join(',');
      item.textGroupBBox = assignment.groups.reduce(function (acc, group) {
        return acc ? unionRect(acc, group.bbox) : group.bbox;
      }, null);
      assignment.groups.forEach(function (group) {
        group.lines.forEach(function (lineEntry) {
          // 同一组里的普通说明文字不绑定，只带价格行和真正像商品名的行。
          if (!lineEntry.price && !isOutsideNameEligible(lineEntry)) return;
          pushLineEntry(own, {
            text: lineEntry.text,
            confidence: lineEntry.confidence,
            bbox: lineEntry.bbox,
            price: lineEntry.price,
            cleanText: lineEntry.cleanText,
            local: false,
            groupAssigned: true,
            dist: Math.max(4, assignment.gap)
          });
        });
      });
    }
    own.sort(function (a, b) {
      if (!!a.local !== !!b.local) return a.local ? -1 : 1;
      return (a.dist || 0) - (b.dist || 0) || a.bbox.y0 - b.bbox.y0;
    });
    item.lines = own;
  });

  return { groups: groups, assignedByItem: assignedByItem };
}

// 多个候选框合并为一个商品单元：取最小外接矩形并保留原框列表。
function mergeRegionBoxes(regions) {
  const list = (regions || []).filter(function (region) {
    return (
      region &&
      Number.isFinite(Number(region.x)) &&
      Number.isFinite(Number(region.y)) &&
      Number(region.w) > 0 &&
      Number(region.h) > 0
    );
  });
  if (!list.length) return null;
  let rect = null;
  list.forEach(function (region) {
    const r = {
      x: Number(region.x),
      y: Number(region.y),
      w: Number(region.w),
      h: Number(region.h)
    };
    rect = rect ? unionRect(rect, r) : r;
  });
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.w),
    h: Math.round(rect.h),
    merged: list.length > 1,
    mergedParts: list.length,
    parts: list.map(function (region) {
      return {
        x: Number(region.x),
        y: Number(region.y),
        w: Number(region.w),
        h: Number(region.h)
      };
    })
  };
}

function isNoiseNameLine(text) {
  const value = String(text || '').trim();
  if (!value || !JA_RE.test(value)) return true;
  if (/^[\d\s,，.．\-ー~〜]+$/.test(value)) return true;
  if (/^(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?(?:より)?(?:順次)?(?:発売|販売|予約|入荷)/.test(value)) {
    return true;
  }
  if (/^(?:発売|販売|予約|入荷|登場|お知らせ|ニュース|information)/i.test(value)) {
    return true;
  }
  // 卖场/页面里的标题、说明、活动文案等普通文字，不应被当成商品名。
  if (/[。！？!?]/.test(value)) return true;
  if (/^[※＊*●◆■▼△☆★♪]/.test(value)) return true;
  if (/(?:です|ます|ください|ません|でした|でしょう)[。、！？!?]?$/.test(value)) return true;
  if (Array.from(value.replace(/\s+/g, '')).length > 50) return true;
  if (
    /(?:について|詳細|ご案内|公式|サイト|フォロー|プレゼント|キャンペーン|開催|期間|対象|注意|特集|新商品|商品一覧|ラインナップ|ピックアップ|おすすめ|ランキング|一覧|こちら|チェックして|今すぐ|限定販売|発売中|好評|シリーズ展開|コレクション情報|お問い合わせ|ご購入|販売店|画像はイメージ|イメージです|店舗|送料|在庫|入荷予定|販売日|発売日|商品情報|商品詳細|サイズ|素材|仕様|対象年齢|パッケージ|SNS|公式アカウント|リポスト|当選|応募|締切|数量限定|お一人様|会員|ポイント)/.test(
      value
    )
  ) {
    return true;
  }
  if (/^(?:特集|シリーズ|新商品|商品一覧|ラインナップ|お知らせ|ニュース|関連情報|詳細|ご案内)$/.test(value)) {
    return true;
  }
  return false;
}

// 判断一个 OCR 文本条目是否像真正的商品名称/价格信息（用于框外普通文字绑定）。
// 规则：框选商品附近出现的日文文字一般就是商品名称，直接作为名称候选（不再要求必须命中商品词/角色词）；
// 带标点/说明句式、过长或明显属于商品描述/店铺说明的文字在这里过滤掉，不绑定到商品。
function isOutsideNameEligible(entry) {
  if (!entry) return false;
  const clean = String(entry.cleanText != null ? entry.cleanText : stripPriceParts(entry.text || '')).trim();
  if (!clean || isNoiseNameLine(clean)) return false;
  if (!JA_RE.test(clean)) return false;
  const length = Array.from(clean.replace(/\s+/g, '')).length;
  if (length < 2 || length > 50) return false;
  return true;
}

function isUsefulExternalEntry(entry) {
  if (!entry) return false;
  if (entry.price) return true;
  return isOutsideNameEligible(entry);
}

function lineCenterInsideItem(item, entry) {
  if (!item || !entry || !entry.bbox) return false;
  const cx = (Number(entry.bbox.x0) + Number(entry.bbox.x1)) / 2;
  const cy = (Number(entry.bbox.y0) + Number(entry.bbox.y1)) / 2;
  return (
    cx >= item.x &&
    cx <= item.x + item.w &&
    cy >= item.y &&
    cy <= item.y + item.h
  );
}

function scoreNameLine(entry) {
  const candidate = entry.cleanText || '';
  if (isNoiseNameLine(candidate)) return -1;
  const length = Array.from(candidate.replace(/\s+/g, '')).length;
  if (length < 2) return -1;
  let score = 10 / (1 + entry.dist / 120);
  if (entry.local) score += 4;
  score += (entry.confidence || 0) * 0.08;
  if (entry.price) score += 3.5;
  if (PRODUCT_HINT_RE.test(candidate)) score += 2.5;
  if (CHARACTER_HINT_RE.test(candidate)) score += 1.2;
  if (length > 45) score -= 1.5;
  return score;
}

function pickNameEntry(item) {
  const candidates = (item.lines || [])
    .map(function (entry) {
      return { entry: entry, score: scoreNameLine(entry) };
    })
    .filter(function (itemEntry) {
      if (itemEntry.score < 0) return false;
      // 商品框外的文字必须是商品名/价格类信息才允许参与命名，普通说明文字直接忽略。
      if (
        item &&
        !lineCenterInsideItem(item, itemEntry.entry) &&
        !isOutsideNameEligible(itemEntry.entry)
      ) {
        return false;
      }
      return true;
    });
  // 有高置信度候选时只在其中选择；全部低置信度时保留候选用于展示 OCR 原文，但不写入名称。
  const confident = candidates.filter(function (itemEntry) {
    return isConfidentOcrLine(itemEntry.entry);
  });
  const entries = (confident.length ? confident : candidates).sort(function (a, b) {
    return b.score - a.score;
  });
  if (!entries.length) return { text: '', nameJa: '', nameZh: '', confidence: 0 };
  const best = entries[0].entry;
  let combined = best.cleanText || '';
  let combinedConfidence = Number(best.confidence) || 0;
  if (entries[1] && best.bbox && entries[1].entry.bbox) {
    const second = entries[1].entry;
    const b1 = best.bbox;
    const b2 = second.bbox;
    const h1 = Math.max(1, b1.y1 - b1.y0);
    const h2 = Math.max(1, b2.y1 - b2.y0);
    const verticalGap = Math.max(b2.y0 - b1.y1, b1.y0 - b2.y1, 0);
    const centerDistance = Math.abs((b1.x0 + b1.x1) / 2 - (b2.x0 + b2.x1) / 2);
    const combinedLength = Array.from((combined + (second.cleanText || '')).replace(/\s+/g, '')).length;
    if (
      entries[1].score >= entries[0].score * 0.55 &&
      verticalGap <= Math.max(h1, h2) * 1.25 &&
      centerDistance <= Math.max(item.w * 0.55, h1 * 8) &&
      combinedLength <= 60 &&
      !second.price &&
      !combined.includes(second.cleanText || '@@')
    ) {
      const ordered = b2.y0 < b1.y0 ? second.cleanText + ' ' + combined : combined + ' ' + second.cleanText;
      combined = ordered.trim();
      combinedConfidence = Math.min(
        combinedConfidence,
        Number(second.confidence) || combinedConfidence
      );
    }
  }
  const translated = translateProductName(combined);
  return {
    text: combined,
    nameJa: translated.nameJa || best.cleanText || '',
    nameZh: translated.nameZh || '',
    translatedZh: translated.nameZh || '',
    matched: !!translated.matched,
    confidence: combinedConfidence,
    groupAssigned: !!best.groupAssigned,
    entry: best
  };
}

function detectCharacterText(text) {
  const raw = String(text || '').normalize('NFKC');
  if (!raw) return null;
  const matches = findKeywordMatches(raw, CHARACTER_ENTRIES);
  const names = [];
  matches
    .slice()
    .sort(function (a, b) {
      return a.start - b.start;
    })
    .forEach(function (match) {
      if (names.indexOf(match.entry.role) < 0) names.push(match.entry.role);
    });
  if (!names.length) return null;
  if (names.length >= 2) return { multi: true, names: names };
  const only = names[0];
  const isMultiRole = only === '轻松熊多角色' || only === 'san-x全明星';
  if (isMultiRole || MULTI_WORD_RE.test(raw) || /[&＆]/.test(raw)) {
    return { multi: true, name: only, names: names };
  }
  return { multi: false, name: only, names: names };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function rgbToHsv(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return { h: h, s: s, v: max };
}

// 不透明前景像素 K-Means（k=2），返回两个主色簇的 RGB 中心与权重。
function kMeansTwoColors(pixels) {
  if (!pixels.length) return [];
  if (pixels.length === 1) return [{ center: pixels[0].slice(), weight: 1 }];
  let mean = [0, 0, 0];
  pixels.forEach(function (p) {
    mean[0] += p[0];
    mean[1] += p[1];
    mean[2] += p[2];
  });
  mean = mean.map(function (v) {
    return v / pixels.length;
  });
  const dist2 = function (a, b) {
    const dr = a[0] - b[0];
    const dg = a[1] - b[1];
    const db = a[2] - b[2];
    return dr * dr + dg * dg + db * db;
  };
  let c0 = pixels[0];
  let bestD = -1;
  pixels.forEach(function (p) {
    const d = dist2(p, mean);
    if (d > bestD) {
      bestD = d;
      c0 = p;
    }
  });
  let c1 = pixels[0];
  bestD = -1;
  pixels.forEach(function (p) {
    const d = dist2(p, c0);
    if (d > bestD) {
      bestD = d;
      c1 = p;
    }
  });
  let centerA = c0.slice();
  let centerB = (bestD > 0 ? c1 : pixels[0]).slice();
  let countA = 0;
  let countB = 0;
  for (let iter = 0; iter < 8; iter += 1) {
    let sumA = [0, 0, 0];
    let sumB = [0, 0, 0];
    countA = 0;
    countB = 0;
    pixels.forEach(function (p) {
      if (dist2(p, centerA) <= dist2(p, centerB)) {
        sumA[0] += p[0];
        sumA[1] += p[1];
        sumA[2] += p[2];
        countA += 1;
      } else {
        sumB[0] += p[0];
        sumB[1] += p[1];
        sumB[2] += p[2];
        countB += 1;
      }
    });
    if (countA) centerA = sumA.map(function (v) { return v / countA; });
    if (countB) centerB = sumB.map(function (v) { return v / countB; });
    if (!countA || !countB) break;
  }
  const total = Math.max(1, countA + countB);
  return [
    { center: centerA, weight: countA / total },
    { center: centerB, weight: countB / total }
  ];
}

// 图像特征兜底：抠图后过滤透明像素，取不透明像素 K-Means Top2 主色转 HSV，按角色 HSV 区间判断。
// 文本/词库命中时不会调用；颜色过于接近或跨多个角色区间时返回 ambiguous，由人工手选。
function analyzeCutoutColors(frame, item) {
  if (!frame || !frame.data) return null;
  const x0 = clamp(Math.round(item.x), 0, frame.width - 1);
  const y0 = clamp(Math.round(item.y), 0, frame.height - 1);
  const x1 = clamp(Math.round(item.x + item.w), 1, frame.width);
  const y1 = clamp(Math.round(item.y + item.h), 1, frame.height);
  if (x1 <= x0 || y1 <= y0) return null;
  const area = (x1 - x0) * (y1 - y0);
  const step = Math.max(1, Math.floor(Math.sqrt(area / 6000)));
  const pixels = [];
  const data = frame.data;
  const width = frame.width;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      const at = (y * width + x) * 4;
      if (data[at + 3] < 128) continue;
      pixels.push([data[at], data[at + 1], data[at + 2]]);
    }
  }
  if (pixels.length < 24) return null;
  const clusters = kMeansTwoColors(pixels);
  const weights = { white: 0, pink: 0, yellow: 0, lightBrown: 0, darkBrown: 0 };
  const colors = clusters.map(function (cluster) {
    const hsv = rgbToHsv(cluster.center[0], cluster.center[1], cluster.center[2]);
    const w = cluster.weight;
    let kind = 'other';
    if (hsv.s < 0.16 && hsv.v > 0.8) {
      kind = 'white';
    } else if ((hsv.h >= 335 || hsv.h < 10) && hsv.s >= 0.14 && hsv.v >= 0.45) {
      kind = 'pink';
    } else if (hsv.h >= 28 && hsv.h <= 65 && hsv.s >= 0.28 && hsv.v >= 0.5) {
      kind = 'yellow';
    } else if (hsv.h >= 10 && hsv.h <= 28 && hsv.s >= 0.12 && hsv.s <= 0.8) {
      kind = hsv.v >= 0.5 ? 'lightBrown' : 'darkBrown';
    }
    if (weights[kind] !== undefined) weights[kind] += w;
    return {
      h: Math.round(hsv.h * 10) / 10,
      s: Math.round(hsv.s * 100) / 100,
      v: Math.round(hsv.v * 100) / 100,
      weight: Math.round(w * 100) / 100,
      kind: kind
    };
  });

  // 多个不同角色色系同时占比较高（例如黄色+粉色、粉色+棕色），可能为多角色组合，交由人工选择。
  const families = [];
  if (weights.pink >= 0.15) families.push('熊妹');
  if (weights.yellow >= 0.15) families.push('鼻孔鸡');
  if (weights.lightBrown >= 0.15) families.push('熊哥');
  if (weights.darkBrown >= 0.15) families.push('熊弟');
  if (families.length >= 2 && weights.white < 0.55) {
    return { multi: false, name: '', ambiguous: true, confidence: 0, colors: colors };
  }

  const scores = [];
  if (weights.pink >= 0.08 && weights.white >= 0.18) {
    scores.push({ name: '熊妹', score: weights.pink * 1.6 + weights.white * 1.0 });
  } else if (weights.pink >= 0.2 && weights.white >= 0.08) {
    scores.push({ name: '熊妹', score: weights.pink * 1.3 + weights.white * 0.5 });
  }
  if (weights.yellow >= 0.18) {
    scores.push({ name: '鼻孔鸡', score: weights.yellow * 1.8 + weights.white * 0.15 });
  }
  if (weights.lightBrown >= 0.18) {
    scores.push({ name: '熊哥', score: weights.lightBrown * 1.7 + weights.white * 0.2 });
  }
  if (weights.darkBrown >= 0.18) {
    scores.push({ name: '熊弟', score: weights.darkBrown * 1.7 + weights.white * 0.2 });
  }
  scores.sort(function (a, b) {
    return b.score - a.score;
  });
  if (!scores.length) {
    return { multi: false, name: '', ambiguous: true, confidence: 0, colors: colors };
  }
  const top = scores[0];
  const second = scores[1];
  const close = !!second && second.score >= top.score * 0.72;
  if (top.score < 0.24 || close) {
    return {
      multi: false,
      name: '',
      ambiguous: true,
      confidence: Math.round(top.score * 100) / 100,
      colors: colors
    };
  }
  return {
    multi: false,
    name: top.name,
    ambiguous: false,
    confidence: Math.round(top.score * 100) / 100,
    colors: colors
  };
}

function colorSignatureFromVisual(visual) {
  if (!visual || !Array.isArray(visual.colors)) return null;
  const weights = { white: 0, pink: 0, yellow: 0, lightBrown: 0, darkBrown: 0, other: 0 };
  visual.colors.forEach(function (color) {
    const kind = color && weights[color.kind] !== undefined ? color.kind : 'other';
    weights[kind] += Number(color && color.weight) || 0;
  });
  Object.keys(weights).forEach(function (key) {
    weights[key] = Math.round(weights[key] * 1000) / 1000;
  });
  return { weights: weights, colors: visual.colors };
}

function colorSignatureFromFrame(frame, item) {
  return colorSignatureFromVisual(analyzeCutoutColors(frame, item));
}

function normalizeSignature(value) {
  if (!value) return null;
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (err) {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const source = parsed.weights && typeof parsed.weights === 'object' ? parsed.weights : parsed;
  const weights = { white: 0, pink: 0, yellow: 0, lightBrown: 0, darkBrown: 0, other: 0 };
  let total = 0;
  Object.keys(weights).forEach(function (key) {
    const n = Number(source[key]) || 0;
    weights[key] = n;
    total += Math.abs(n);
  });
  if (total <= 0) return null;
  return { weights: weights };
}

function signatureDistance(a, b) {
  const left = normalizeSignature(a);
  const right = normalizeSignature(b);
  if (!left || !right) return Infinity;
  const keys = ['white', 'pink', 'yellow', 'lightBrown', 'darkBrown', 'other'];
  let sum = 0;
  keys.forEach(function (key) {
    sum += Math.abs((left.weights[key] || 0) - (right.weights[key] || 0));
  });
  return sum;
}

function resolveCategoryName(name, categories) {
  const list = Array.isArray(categories) && categories.length ? categories : DEFAULT_CATEGORIES;
  const target = CATEGORY_ALIASES[name] || name;
  return list.indexOf(target) >= 0 ? target : '';
}

function resolveCharacterName(name, characters) {
  const list = Array.isArray(characters) && characters.length ? characters : DEFAULT_CHARACTERS;
  if (name === '多人物') {
    return pickMultiCharacter(list);
  }
  if (list.indexOf(name) >= 0) return name;
  // 后台沿用「茶小熊」作为正式角色名，兼容「熊弟 / 茶色小熊 / 小茶熊」等叫法。
  if (name === '熊弟' || name === '茶色小熊' || name === '小茶熊') {
    const aliases = ['茶小熊', '熊弟', '茶色小熊', '小茶熊'];
    for (let i = 0; i < aliases.length; i += 1) {
      if (list.indexOf(aliases[i]) >= 0) return aliases[i];
    }
  }
  return '';
}

function pickMultiCharacter(characters) {
  const list = Array.isArray(characters) && characters.length ? characters : DEFAULT_CHARACTERS;
  if (list.indexOf('轻松熊多角色') >= 0) return '轻松熊多角色';
  if (list.indexOf('多人物') >= 0) return '多人物';
  if (list.indexOf('san-x全明星') >= 0) return 'san-x全明星';
  return '';
}

function resolveDetectedCharacter(detected, characters) {
  if (!detected) return '';
  if (detected.multi) {
    if (detected.name === 'san-x全明星') {
      const resolved = resolveCharacterName('san-x全明星', characters);
      if (resolved) return resolved;
    }
    if (detected.name === '轻松熊多角色') {
      const resolved = resolveCharacterName('轻松熊多角色', characters);
      if (resolved) return resolved;
    }
    return pickMultiCharacter(characters);
  }
  return resolveCharacterName(detected.name, characters);
}

function classifyCategory(text, categories) {
  const value = String(text || '').normalize('NFKC');
  if (!value) return '';
  const matches = findKeywordMatches(value, CATEGORY_ENTRIES);
  if (!matches.length) return '';
  const ranked = matches.slice().sort(function (a, b) {
    if (a.entry.priority !== b.entry.priority) return a.entry.priority - b.entry.priority;
    return b.length - a.length;
  });
  for (let i = 0; i < ranked.length; i += 1) {
    const resolved = resolveCategoryName(ranked[i].entry.name, categories);
    if (resolved) return resolved;
  }
  return '';
}

function detectSetFlag(text) {
  return SET_FLAG_RE.test(String(text || '').normalize('NFKC'));
}

function isLowConfidenceLine(line) {
  const confidence = Number(line && line.confidence) || 0;
  return confidence > 0 && confidence < OCR_CONFIDENCE_MIN;
}

// 不确定/低置信度的 OCR 行不写入名称和价格（置信度为 0 同样视为不确定）。
function isConfidentOcrLine(line) {
  return (Number(line && line.confidence) || 0) >= OCR_CONFIDENCE_MIN;
}

function collectText(item) {
  const lines = item.lines || [];
  const pieces = [];
  lines.forEach(function (line) {
    if (line.cleanText && !isLowConfidenceLine(line)) pieces.push(line.cleanText);
  });
  return pieces.join(' ');
}

function collectLocalText(item) {
  const lines = item.lines || [];
  const pieces = [];
  lines.forEach(function (line) {
    if (line.local && line.cleanText && !isLowConfidenceLine(line)) pieces.push(line.cleanText);
  });
  return pieces.join(' ');
}

function normalizeJaText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s　・･.,，。、:：;；!！?？'"“”‘’()（）【】\[\]{}<>＜＞\-ー_/\\|]/g, '');
}

function levenshteinDistance(a, b) {
  const left = Array.from(a);
  const right = Array.from(b);
  if (!left.length) return right.length;
  if (!right.length) return left.length;
  let prev = new Array(right.length + 1);
  for (let j = 0; j <= right.length; j += 1) prev[j] = j;
  for (let i = 1; i <= left.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[right.length];
}

// 人工校正词库：只按标准日文和别名做精确/编辑距离模糊匹配；中文译名只用于展示和填表。
function matchReviewDict(text, reviewDict) {
  const clean = normalizeJaText(text);
  if (!clean || clean.length < 2 || !Array.isArray(reviewDict) || !reviewDict.length) return null;
  let best = null;
  reviewDict.forEach(function (rawEntry) {
    if (!rawEntry) return;
    const nameJa = String(rawEntry.nameJa || rawEntry.name_ja || '').trim();
    if (!nameJa) return;
    const aliasRaw = Array.isArray(rawEntry.aliases)
      ? rawEntry.aliases.join(',')
      : rawEntry.aliases || '';
    const terms = [nameJa]
      .concat(String(aliasRaw).split(/[,，、|]/))
      .map(function (term) {
        return String(term || '').trim();
      })
      .filter(Boolean);
    terms.forEach(function (term) {
      const needle = normalizeJaText(term);
      if (!needle || needle.length < 2) return;
      let score = 0;
      if (clean === needle) score = 1;
      else if (clean.length >= 3 && needle.length >= 3 && (clean.indexOf(needle) >= 0 || needle.indexOf(clean) >= 0)) {
        score = Math.min(clean.length, needle.length) / Math.max(clean.length, needle.length);
        score = Math.max(score, 0.88);
      } else if (needle.length >= 3 && Math.abs(clean.length - needle.length) <= 3) {
        const distance = levenshteinDistance(clean, needle);
        score = 1 - distance / Math.max(clean.length, needle.length);
      }
      if (score < 0.84) return;
      if (!best || score > best.score) {
        best = { entry: rawEntry, score: score, matchedTerm: term };
      }
    });
  });
  return best && best.score >= 0.84 ? best : null;
}

function matchRecognitionSample(text, samples) {
  if (!Array.isArray(samples) || !samples.length) return null;
  const aliasSamples = samples
    .map(function (sample) {
      const nameJa = String(sample.nameJa || '').trim();
      const ocrRaw = String(sample.ocrRaw || '').trim();
      if (!nameJa) return null;
      const aliases = [];
      if (ocrRaw && normalizeJaText(ocrRaw) !== normalizeJaText(nameJa) && ocrRaw.length <= 200) {
        aliases.push(ocrRaw);
      }
      return {
        nameJa: nameJa,
        nameZh: sample.nameZh,
        character: sample.character,
        category: sample.category,
        priceJpy: sample.priceJpy,
        colorSignature: sample.colorSignature,
        aliases: aliases
      };
    })
    .filter(Boolean);
  return matchReviewDict(text, aliasSamples);
}

function findVisualSampleCharacter(visual, samples) {
  const signature = colorSignatureFromVisual(visual);
  if (!signature || !Array.isArray(samples) || !samples.length) return null;
  let best = null;
  samples.forEach(function (sample) {
    if (!sample) return;
    const role = String(sample.character || '').trim();
    if (!role) return;
    const distance = signatureDistance(signature, sample.colorSignature);
    if (!Number.isFinite(distance) || distance > 0.38) return;
    if (!best || distance < best.distance) best = { entry: sample, role: role, distance: distance };
  });
  return best;
}

function normalizeHistoryEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const status = String(raw.status || '').trim().toLowerCase();
  if (status === 'rejected' || status === 'disabled' || status === 'draft') return null;
  const nameJa = String(raw.nameJa || raw.name_ja || '').trim();
  const rawZh = String(raw.nameZh || raw.name_zh || '').trim();
  let nameZh = sanitizeChineseName(rawZh);
  if (!nameZh && nameJa) {
    const translated = translateProductName(nameJa);
    nameZh = sanitizeChineseName(translated.nameZh);
  }
  if (!nameJa && !nameZh) return null;
  const aliases = Array.isArray(raw.aliases) ? raw.aliases.join(',') : String(raw.aliases || '');
  const priceNum = Math.round(Number(raw.priceJpy || raw.price_jpy) || 0);
  return {
    nameJa: nameJa,
    nameZh: nameZh,
    aliases: aliases.trim(),
    character: String(raw.character || '').trim(),
    category: String(raw.category || '').trim(),
    priceJpy: priceNum > 0 ? String(priceNum) : '',
    source: String(raw.source || '').trim(),
    status: status || 'approved'
  };
}

function topCountKey(counts) {
  let best = '';
  let bestCount = 0;
  counts.forEach(function (count, key) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  });
  return best;
}

// 后台历史已审核数据（approved 优先）和默认值（最高频角色/分类/价格），只用于兜底填充。
function normalizeHistory(rawHistory, rawDefaults) {
  const entries = (Array.isArray(rawHistory) ? rawHistory : [])
    .map(normalizeHistoryEntry)
    .filter(Boolean);
  entries.sort(function (a, b) {
    if ((a.status === 'approved') === (b.status === 'approved')) return 0;
    return a.status === 'approved' ? -1 : 1;
  });
  const defaults = { character: '', category: '', priceJpy: '' };
  if (rawDefaults && typeof rawDefaults === 'object') {
    defaults.character = String(rawDefaults.character || '').trim();
    defaults.category = String(rawDefaults.category || '').trim();
    const priceNum = Math.round(Number(rawDefaults.priceJpy || rawDefaults.price_jpy) || 0);
    defaults.priceJpy = priceNum > 0 ? String(priceNum) : '';
  }
  if (!defaults.character || !defaults.category || !defaults.priceJpy) {
    const approved = entries.filter(function (entry) {
      return entry.status === 'approved';
    });
    const pool = approved.length ? approved : entries;
    const charCounts = new Map();
    const catCounts = new Map();
    const priceCounts = new Map();
    pool.forEach(function (entry) {
      if (entry.character) charCounts.set(entry.character, (charCounts.get(entry.character) || 0) + 1);
      if (entry.category) catCounts.set(entry.category, (catCounts.get(entry.category) || 0) + 1);
      if (entry.priceJpy) priceCounts.set(entry.priceJpy, (priceCounts.get(entry.priceJpy) || 0) + 1);
    });
    if (!defaults.character) defaults.character = topCountKey(charCounts);
    if (!defaults.category) defaults.category = topCountKey(catCounts);
    if (!defaults.priceJpy) defaults.priceJpy = topCountKey(priceCounts);
  }
  return { entries: entries, defaults: defaults };
}

function enrichItems(items, context) {
  const ctx = context || {};
  const width = ctx.width || 0;
  const height = ctx.height || 0;
  const characters = ctx.characters || DEFAULT_CHARACTERS;
  const categories = ctx.categories || DEFAULT_CATEGORIES;
  const globalLines = (ctx.lines || []).map(function (line) {
    return {
      text: line.text,
      confidence: line.confidence || 0,
      bbox: line.bbox,
      price: extractPrice(line.text)
    };
  });

  // 先分区：商品框自身文字专属；框外文字分组成文本块并就近一对一绑定，文本块不单独生成卡片。
  // 疑似文本信息区块（仅自动框）不占据框内文字，文字释放后可就近绑定给真正的商品。
  assignTextGroups(items, globalLines, width, height, ctx.cutFrame, ctx.sourceFrame);
  const imageMeta = deriveImageMeta(globalLines, width, height);
  let imageCategory = imageMeta.categoryText
    ? classifyCategory(imageMeta.categoryText, categories)
    : '';
  if (!imageCategory) {
    const globalCleanText = globalLines
      .map(function (line) {
        return stripPriceParts(line.text || '');
      })
      .filter(function (part) {
        return part && !isNoiseNameLine(part);
      })
      .join(' ');
    if (globalCleanText) imageCategory = classifyCategory(globalCleanText, categories);
  }
  const globalSetFlag = detectSetFlag(
    globalLines
      .map(function (line) {
        return line.text;
      })
      .join(' ')
  );

  const reviewDict = Array.isArray(ctx.reviewDict) ? ctx.reviewDict : [];
  const samples = (Array.isArray(ctx.samples) ? ctx.samples : [])
    .map(function (entry) {
      if (!entry || typeof entry !== 'object') return null;
      const nameJa = String(entry.nameJa || entry.name_ja || '').trim();
      const nameZh = String(entry.nameZh || entry.name_zh || '').trim();
      const ocrRaw = String(entry.ocrRaw || entry.ocr_raw || '').trim();
      if (!nameJa && !ocrRaw) return null;
      return {
        nameJa: nameJa || ocrRaw,
        nameZh: nameZh,
        character: String(entry.character || '').trim(),
        category: String(entry.category || '').trim(),
        priceJpy: String(entry.priceJpy || entry.price_jpy || '').trim(),
        ocrRaw: ocrRaw,
        colorSignature: normalizeSignature(entry.colorSignature || entry.color_signature)
      };
    })
    .filter(Boolean);
  const history = normalizeHistory(ctx.history, ctx.historyDefaults);
  const historyApproved = history.entries.filter(function (entry) {
    return entry.status === 'approved';
  });
  const historyAll = history.entries;
  const historyDefaults = history.defaults;

  items.forEach(function (item) {
    const primary = pickNameEntry(item);
    const primaryRaw = primary.text || '';
    const primaryConfidence = Number(primary.confidence) || 0;
    const primaryLow = !!(primaryRaw && primaryConfidence < OCR_CONFIDENCE_MIN);
    let selected = primaryRaw
      ? {
          raw: primaryRaw,
          confidence: primaryConfidence,
          low: primaryLow,
          source: primary.groupAssigned ? 'group_text' : 'box_text',
          nameJa: primary.nameJa || '',
          nameZh: primary.nameZh || '',
          ref: primary.translatedZh || primary.nameZh || ''
        }
      : null;
    // 同一张图一般只有一个名称：自身/就近文本组都没拿到名称时，用全图名称（价格附近的文字）直接翻译填入。
    if (!selected && imageMeta.nameEntry) {
      const globalRaw = imageMeta.nameEntry.cleanText || '';
      if (globalRaw) {
        const globalConfidence = Number(imageMeta.nameEntry.confidence) || 0;
        const globalTranslated = translateProductName(globalRaw);
        selected = {
          raw: globalRaw,
          confidence: globalConfidence,
          low: globalConfidence < OCR_CONFIDENCE_MIN,
          source: 'image_text',
          nameJa: globalTranslated.nameJa || globalRaw,
          nameZh: globalTranslated.nameZh || '',
          ref: globalTranslated.nameZh || ''
        };
      }
    }

    const ocrRaw = selected ? selected.raw : '';
    const translatedRaw =
      (selected && selected.ref) ||
      (ocrRaw ? translateProductName(ocrRaw).nameZh : '');
    // 中文翻译只输出纯中文（+型号字母数字），去掉 $/》/假名/日文汉字等乱码。
    const translationRef = sanitizeChineseName(translatedRaw);
    let nameZh = '';
    let referenceZh = translationRef;
    let nameJa = '';
    let nameSource = selected ? selected.source : '';
    let nameZhSource = '';
    const nameConfidence = selected ? Number(selected.confidence) || 0 : 0;
    const textInfoSuspected = !!item.textInfoSuspected;
    let reviewEntry = null;
    let sampleEntry = null;
    let historyEntry = null;
    if (textInfoSuspected) {
      // 疑似文本信息区块不当作商品匹配字段（其文字已释放给附近商品）。
      nameZh = '';
      nameJa = '';
      referenceZh = '';
      nameSource = '';
    } else if (selected && selected.low) {
      // 低置信度视为不确定：不写入名称，仅在折叠详情里保留 OCR 原文和翻译参考。
      nameZh = '';
      nameJa = '';
      nameSource = '';
    } else if (selected) {
      nameJa = selected.nameJa || '';
      // 历史审核匹配独立解析：即使名称已被词库/样本库决定，仍可用历史条目的分类/角色/价格补全字段。
      if (selected.raw && historyAll.length) {
        const historyMatch =
          matchReviewDict(selected.raw, historyApproved) ||
          matchReviewDict(selected.raw, historyAll);
        if (historyMatch) historyEntry = historyMatch.entry;
      }
      const reviewMatch = selected.raw ? matchReviewDict(selected.raw, reviewDict) : null;
      if (reviewMatch) {
        reviewEntry = reviewMatch.entry;
        const entryJa = String(reviewEntry.nameJa || reviewEntry.name_ja || '').trim();
        const entryZh = sanitizeChineseName(reviewEntry.nameZh || reviewEntry.name_zh || '');
        if (entryJa) nameJa = entryJa;
        nameSource = 'review_dict';
        // 词库命中：人工审核过的中文直接进入「入库中文名」，不再机器翻译/不填参考中文名。
        if (entryZh) {
          nameZh = entryZh;
          referenceZh = '';
          nameZhSource = 'review_dict';
        }
      }
      if (!nameZh && selected.raw && samples.length) {
        const sampleMatch = matchRecognitionSample(selected.raw, samples);
        if (sampleMatch) {
          sampleEntry = sampleMatch.entry;
          nameJa = String(sampleEntry.nameJa || '').trim() || nameJa;
          const entryZh = sanitizeChineseName(sampleEntry.nameZh || '');
          if (entryZh) {
            nameZh = entryZh;
            referenceZh = '';
            nameZhSource = 'sample_lib';
            nameSource = 'sample_lib';
          }
        }
      }
      // 历史已审核数据兜底：命中后台审核通过的日文名/别名时直接采用其纯中文名与角色/分类/价格。
      if (!nameZh && historyEntry) {
        if (historyEntry.nameJa) nameJa = historyEntry.nameJa || nameJa;
        const entryZh = sanitizeChineseName(historyEntry.nameZh || '');
        if (entryZh) {
          nameZh = entryZh;
          referenceZh = '';
          nameZhSource = 'history';
          nameSource = 'history';
        }
      }
      // 无法决策时用纯中文翻译作为入库中文名兜底（保证每件商品都有中文名）。
      if (!nameZh && translationRef) {
        nameZh = translationRef;
        nameZhSource = 'translation';
      }
    }
    item.ocrRaw = ocrRaw;
    item.translationRef = translationRef;
    item.referenceZh = referenceZh;
    item.name = nameZh;
    item.nameJa = nameJa;
    item.nameSource = nameSource;
    item.nameZhSource = nameZhSource;
    item.textInfoSuspected = textInfoSuspected;
    item.ocrConfidence = Math.round(nameConfidence);
    item.ocrLowConfidence = !!(selected && selected.low);

    const primaryText = primaryLow ? '' : primaryRaw;
    const rawBoxText = [primaryText, collectText(item)].filter(Boolean).join(' ');
    const boxText = textInfoSuspected ? '' : rawBoxText;
    const itemSet = !textInfoSuspected && detectSetFlag(rawBoxText);
    const isSet = !textInfoSuspected && (globalSetFlag || itemSet);
    let category = '';
    let categorySource = '';
    if (!textInfoSuspected) {
      category = isSet ? '' : classifyCategory(boxText, categories);
      if (category) categorySource = 'text';
      if (!isSet && reviewEntry) {
        const reviewCategory = resolveCategoryName(String(reviewEntry.category || '').trim(), categories);
        if (reviewCategory) {
          category = reviewCategory;
          categorySource = 'review_dict';
        }
      } else if (!isSet && sampleEntry) {
        const sampleCategory = resolveCategoryName(String(sampleEntry.category || '').trim(), categories);
        if (sampleCategory) {
          category = sampleCategory;
          categorySource = 'sample_lib';
        }
      }
      if (!isSet && historyEntry) {
        const historyCategory = resolveCategoryName(historyEntry.category || '', categories);
        if (historyCategory) {
          category = historyCategory;
          categorySource = 'history';
        }
      }
      if (!isSet && !category && imageCategory) {
        category = imageCategory;
        categorySource = 'image_text';
      }
      if (!category) {
        // 无法决策时按历史已审核数据最高频分类兜底，再兜底「其他」，保证每件商品都有分类。
        const defaultCategory = resolveCategoryName(historyDefaults.category || '', categories);
        if (defaultCategory) {
          category = defaultCategory;
          categorySource = 'history_default';
        } else {
          const fallbackCategory = resolveCategoryName('其他', categories) || categories[0] || '';
          if (fallbackCategory) {
            category = fallbackCategory;
            categorySource = 'default';
          }
        }
      }
    }
    item.isSet = isSet;
    item.category = category || '';
    item.categorySource = categorySource;

    let character = '';
    let source = '';
    if (!textInfoSuspected) {
      const reviewCharacter = reviewEntry
        ? resolveCharacterName(String(reviewEntry.character || '').trim(), characters)
        : '';
      const sampleCharacter = sampleEntry
        ? resolveCharacterName(String(sampleEntry.character || '').trim(), characters)
        : '';
      const itemChar = detectCharacterText(boxText);
      // 角色优先级：人工校正词库 > 识别样本库 > 框内文本词库 > 预设 HSV 颜色规则 > 样本颜色签名兜底
      // > 历史已审核数据 > 历史默认角色 > 内置默认角色。
      if (reviewCharacter) {
        character = reviewCharacter;
        source = 'review_dict';
      } else if (sampleCharacter) {
        character = sampleCharacter;
        source = 'sample_lib';
      } else if (itemChar) {
        character = resolveDetectedCharacter(itemChar, characters);
        source = 'text';
      }
      if (!character) {
        const visual = analyzeCutoutColors(ctx.cutFrame, item);
        source = 'image';
        if (visual && !visual.ambiguous) {
          character = resolveDetectedCharacter(visual, characters);
        }
        if (!character && visual && samples.length) {
          const visualSample = findVisualSampleCharacter(visual, samples);
          if (visualSample) {
            character = resolveCharacterName(visualSample.role, characters) || visualSample.role;
            source = 'sample_lib';
          }
        }
        if (!character && historyEntry) {
          const historyCharacter = resolveCharacterName(historyEntry.character || '', characters);
          if (historyCharacter) {
            character = historyCharacter;
            source = 'history';
          }
        }
        if (!character) {
          const defaultCharacter = resolveCharacterName(historyDefaults.character || '', characters);
          if (defaultCharacter) {
            character = defaultCharacter;
            source = 'history_default';
          } else {
            const fallbackCharacter =
              resolveCharacterName(DEFAULT_CHARACTERS[0], characters) || characters[0] || '';
            if (fallbackCharacter) {
              character = fallbackCharacter;
              source = 'default';
            }
          }
        }
      }
    }
    const characterAmbiguous = !character;
    item.character = character || '';
    item.characterSource = source;
    item.characterAmbiguous = characterAmbiguous;

    const ownPriceLines = (item.lines || []).filter(function (line) {
      return line.local && !line.groupAssigned && line.price && isConfidentOcrLine(line);
    });
    const localPrices = Array.from(
      new Set(
        ownPriceLines.map(function (line) {
          return line.price;
        })
      )
    );
    const groupPriceLine = (item.lines || []).find(function (line) {
      return line.groupAssigned && line.price && isConfidentOcrLine(line);
    });
    const groupPrice = groupPriceLine ? groupPriceLine.price : '';
    item.priceConflict = localPrices.length > 1;
    item.priceOptions = localPrices.length ? localPrices : groupPrice ? [groupPrice] : [];
    let priceJpy = '';
    let priceSource = '';
    if (ownPriceLines[0]) {
      priceJpy = ownPriceLines[0].price;
      priceSource = 'local';
    } else if (groupPrice) {
      priceJpy = groupPrice;
      priceSource = 'nearest_group';
    } else if (imageMeta.price) {
      // 整张图只有一个价格时，缺价格字段的子框统一填入该价格。
      priceJpy = imageMeta.price;
      priceSource = 'image_text';
    }
    // 价格只取当前图片中高置信度 OCR 识别到的内容；找不到/不确定时留空，不用历史/样本/默认值补写。
    const hasOcrContent = !!(
      !textInfoSuspected &&
      (ocrRaw ||
        nameJa ||
        nameZh ||
        translationRef ||
        priceJpy ||
        (item.lines && item.lines.length))
    );
    item.priceJpy = priceJpy || '';
    item.priceSource = priceJpy ? priceSource : '';
    item.name = nameZh;
    item.nameZhSource = nameZhSource;

    item.defaultSelected =
      !textInfoSuspected &&
      (item.source === 'manual' || item.source === 'merged' || !!item.merged || hasOcrContent);
  });

  // 同一张图里的商品类型与价格统一生成一致（识别结果保持一致，之后可在界面逐张手动修改）。
  let sharedCategory = imageCategory || '';
  let sharedCategorySource = sharedCategory ? 'image_text' : '';
  if (!sharedCategory) {
    const priority = function (src) {
      if (src === 'review_dict') return 6;
      if (src === 'sample_lib') return 5;
      if (src === 'history') return 4;
      if (src === 'text') return 3;
      if (src === 'history_default') return 2;
      if (src === 'default') return 1;
      return 0;
    };
    const ranked = items
      .filter(function (item) {
        return !item.textInfoSuspected && !item.isSet && item.category;
      })
      .sort(function (a, b) {
        return priority(b.categorySource) - priority(a.categorySource);
      });
    if (ranked.length) {
      sharedCategory = ranked[0].category;
      sharedCategorySource = ranked[0].categorySource;
    }
  }
  if (sharedCategory) {
    items.forEach(function (item) {
      if (item.textInfoSuspected || item.isSet) return;
      item.category = sharedCategory;
      item.categorySource = sharedCategorySource;
    });
  }
  if (imageMeta.price) {
    items.forEach(function (item) {
      if (item.textInfoSuspected) return;
      if (item.priceJpy !== imageMeta.price) {
        item.priceJpy = imageMeta.price;
        item.priceSource = 'image_text';
      }
    });
  } else {
    const firstPriced = items.find(function (item) {
      return !item.textInfoSuspected && item.priceJpy !== '';
    });
    if (firstPriced) {
      items.forEach(function (item) {
        if (item.textInfoSuspected) return;
        if (item.priceJpy !== firstPriced.priceJpy) {
          item.priceJpy = firstPriced.priceJpy;
          item.priceSource = firstPriced.priceSource;
        }
      });
    }
  }

  return items;
}

module.exports = {
  DEFAULT_CHARACTERS: DEFAULT_CHARACTERS,
  DEFAULT_CATEGORIES: DEFAULT_CATEGORIES,
  OCR_CONFIDENCE_MIN: OCR_CONFIDENCE_MIN,
  filterRegions: filterRegions,
  assignLinesToItems: assignLinesToItems,
  buildTextGroups: buildTextGroups,
  assignTextGroups: assignTextGroups,
  mergeRegionBoxes: mergeRegionBoxes,
  colorSignatureFromFrame: colorSignatureFromFrame,
  colorSignatureFromVisual: colorSignatureFromVisual,
  signatureDistance: signatureDistance,
  matchRecognitionSample: matchRecognitionSample,
  enrichItems: enrichItems,
  classifyCategory: classifyCategory,
  detectCharacterText: detectCharacterText,
  detectSetFlag: detectSetFlag,
  analyzeCutoutColors: analyzeCutoutColors,
  matchReviewDict: matchReviewDict,
  translateProductName: translateProductName,
  sanitizeChineseName: sanitizeChineseName
};
