/**
 * 从 San-X 官方 goods-info 同步轻松熊系列条目。
 *
 * 用法：node scripts/sync-sanx.js
 * 输出：miniprogram/data/official-items.js
 *
 * 说明：
 * - 只抓取官网当前展示的月份，已同步过的旧月份会保留（按 id 合并）。
 * - 官网是系列级信息，没有单品价格 / 型番，priceJpy 记为 null。
 * - 图片直接引用 San-X 官方 URL，仅用于商品识别，保留来源链接。
 */
const fs = require('fs');
const path = require('path');
const https = require('https');

const BASE = 'https://www.san-x.co.jp';
const GOODS_URL = BASE + '/ja/goods-info/';
const OUT_FILE = path.join(__dirname, '..', 'miniprogram', 'data', 'official-items.js');

const RLK_KEYWORDS = ['リラックマ', 'コリラックマ', 'キイロイトリ', 'チャイロイコグマ', 'リラッくじ'];

const CATEGORY_RULES = [
  { name: '抽赏', re: /(くじ|抽選)/g },
  { name: '毛绒', re: /(ぬいぐるみ|クッション|抱き枕|てのり)/g },
  { name: '挂件', re: /(マスコット|チャーム|ストラップ|キーホルダー|ぶらさげ)/g },
  {
    name: '文具',
    re: /(文具|ペン|ノート|シール|マスキング|ふせん|メモ|筆箱|消しゴム|はさみ|ホルダー|ファイル|下敷き)/g
  },
  { name: '餐具', re: /(食器|マグ|カップ|皿|箸|スプーン|フォーク|ランチ|弁当|丼|プレート)/g },
  { name: '包袋', re: /(ポーチ|バッグ|巾着|リュック|トート)/g },
  { name: '杂货', re: /(雑貨|ミラー|サシェ|タオル|エコバッグ)/g }
];

const CHAR_COLORS = {
  熊哥: '#E8D5C4',
  熊妹: '#F3D9C6',
  鼻孔鸡: '#F7E6A8',
  茶小熊: '#D9B38C'
};

// 已知系列的固定中文名；新系列可在这里补充。
const TITLE_ZH = {
  goods_2026_12_kuji: 'Neo 轻松熊抽赏 Part14／角落小伙伴抽赏 Part12（12/25 起）',
  goods_2612_rk: '轻松熊「熊妹的衣柜」',
  goods_2612_oshogatsu: '轻松熊新年／角落小伙伴新年系列',
  goods_2611_rk_knit: '轻松熊「BASIC RILAKKUMA 针织精选」'
};

// 未命中固定译名时的常用词替换，未知部分保留日文。长词放前面。
const TITLE_WORDS = [
  ['コリラックマ', '熊妹'],
  ['リラックマ', '轻松熊'],
  ['キイロイトリ', '鼻孔鸡'],
  ['チャイロイコグマ', '茶小熊'],
  ['クローゼットマスコットコレクション', '衣柜挂件系列'],
  ['リール付IDカードホルダー', '伸缩线证件卡套'],
  ['折りたたみメガネケース', '折叠眼镜盒'],
  ['ノートレターセット', '信纸套装'],
  ['スライドミラー', '滑盖镜'],
  ['バニティポーチ', '化妆包'],
  ['トートバッグ', '托特包'],
  ['ミニタオル', '小毛巾'],
  ['ペンポーチ', '笔袋'],
  ['メモパッド', '便签本'],
  ['クリアホルダー', '透明文件夹'],
  ['もこもこシール', '毛绒贴纸'],
  ['ミニ富士っくま', '迷你富士熊'],
  ['あみぐるみ', '编织玩偶'],
  ['フェイス', '脸形'],
  ['フラット', '扁平'],
  ['フェルト', '毛毡'],
  ['クローゼット', '衣柜'],
  ['お正月', '新年'],
  ['おきがえ', '换装'],
  ['あつめて', '收集'],
  ['てのり', '手玉'],
  ['ぶらさげ', '挂件'],
  ['くじ', '抽赏'],
  ['コレクション', '系列'],
  ['セレクション', '精选'],
  ['ベーシック', '基础款'],
  ['ニット', '针织'],
  ['ぬいぐるみ', '毛绒玩偶'],
  ['マスコット', '挂件'],
  ['ポーチ', '收纳包'],
  ['バッグ', '包袋'],
  ['マグ', '马克杯'],
  ['カップ', '杯子'],
  ['シール', '贴纸'],
  ['ノート', '笔记本'],
  ['タオル', '毛巾'],
  ['ミラー', '镜子'],
  ['サシェ', '香包'],
  ['チャーム', '挂饰'],
  ['キーホルダー', '钥匙扣'],
  ['ストラップ', '挂绳'],
  ['クッション', '靠垫'],
  ['抱き枕', '抱枕'],
  ['シュシュ', '发圈'],
  ['ハンドタオル', '手帕'],
  ['フェイスタオル', '洗脸毛巾'],
  ['バスタオル', '浴巾'],
  ['エコバッグ', '环保袋'],
  ['ショルダーバッグ', '斜挎包'],
  ['リュック', '双肩包'],
  ['巾着', '束口袋'],
  ['ルームウェア', '家居服'],
  ['パジャマ', '睡衣'],
  ['ソックス', '袜子'],
  ['エプロン', '围裙'],
  ['ヘアバンド', '发带'],
  ['ヘアゴム', '发绳'],
  ['ヘアブラシ', '梳子'],
  ['スマホケース', '手机壳'],
  ['スマホリング', '手机支架'],
  ['カードケース', '卡包'],
  ['パスケース', '卡套'],
  ['コインケース', '零钱包'],
  ['キーケース', '钥匙包'],
  ['ペンケース', '笔袋'],
  ['メモ帳', '记事本'],
  ['ふせん', '便签'],
  ['レターセット', '信纸套装'],
  ['ポストカード', '明信片'],
  ['カレンダー', '日历'],
  ['アクリルスタンド', '亚克力立牌'],
  ['アクスタ', '亚克力立牌'],
  ['アクリルキーホルダー', '亚克力钥匙扣'],
  ['ぬいぐるみキーホルダー', '毛绒挂件'],
  ['ラバーストラップ', '橡胶挂件'],
  ['缶バッジ', '吧唧'],
  ['マグネット', '磁铁'],
  ['クリアファイル', '透明文件夹'],
  ['マスキングテープ', '和纸胶带'],
  ['ランチボックス', '便当盒'],
  ['スプーン', '勺子'],
  ['フォーク', '叉子'],
  ['コップ', '杯子'],
  ['茶碗', '饭碗'],
  ['箸', '筷子'],
  ['クッキー', '饼干'],
  ['タンブラー', '随行杯'],
  ['水筒', '水壶'],
  ['傘', '雨伞'],
  ['うちわ', '团扇'],
  ['ランチクロス', '便当布'],
  ['セット', '套装']
];

const PRODUCT_ALT_RE =
  /(ぬいぐるみ|マスコット|ポーチ|バッグ|シール|ノート|メモ|ホルダー|タオル|ミラー|サシェ|ケース|チャーム|キーホルダー|ストラップ|クッション|マグ|カップ|皿|箸|スプーン|文具|ペン|コレクション|くじ|セット)/;

function translateText(text) {
  var out = text;
  TITLE_WORDS.forEach(function (pair) {
    out = out.split(pair[0]).join(pair[1]);
  });
  return out.replace(/\s+/g, ' ').trim();
}

function translateTitle(slug, titleJa) {
  if (TITLE_ZH[slug]) return TITLE_ZH[slug];
  return translateText(titleJa);
}

function sleep(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

function fetchText(url, redirectsLeft) {
  var remaining = redirectsLeft === undefined ? 5 : redirectsLeft;
  return new Promise(function (resolve, reject) {
    var req = https.get(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
          'Accept-Language': 'ja,en;q=0.8'
        }
      },
      function (res) {
        var status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].indexOf(status) >= 0 && res.headers.location) {
          res.resume();
          if (remaining <= 0) {
            reject(new Error('重定向次数过多: ' + url));
            return;
          }
          var next = new URL(res.headers.location, url).toString();
          fetchText(next, remaining - 1).then(resolve, reject);
          return;
        }
        if (status !== 200) {
          res.resume();
          reject(new Error('HTTP ' + status + ': ' + url));
          return;
        }
        var chunks = [];
        res.setEncoding('utf8');
        res.on('data', function (chunk) {
          chunks.push(chunk);
        });
        res.on('end', function () {
          resolve(chunks.join(''));
        });
      }
    );
    req.setTimeout(60000, function () {
      req.destroy(new Error('请求超时: ' + url));
    });
    req.on('error', reject);
  });
}

function parseGoodsList(html) {
  // Next.js 会把数据转义后写进 HTML，先还原被转义的引号。
  var text = html.replace(/\\"/g, '"');
  var re =
    /"href":"(\/special\/goods_[^"]+)","title":"([^"]*)","imageSrc":"([^"]*)","date":"\$D([^"]*)","releaseDate":"\$D([^"]*)"/g;
  var list = [];
  var seen = {};
  var match;

  while ((match = re.exec(text))) {
    var href = match[1];
    var title = match[2];
    if (seen[href]) continue;
    seen[href] = true;
    if (!isRilakkuma(title)) continue;
    list.push({
      href: href,
      title: title,
      imageSrc: match[3],
      releaseDate: match[5] || match[4]
    });
  }

  return list;
}

function isRilakkuma(title) {
  for (var i = 0; i < RLK_KEYWORDS.length; i++) {
    if (title.indexOf(RLK_KEYWORDS[i]) >= 0) return true;
  }
  return false;
}

function matchCharacters(text) {
  var chars = [];
  if (text.indexOf('コリラックマ') >= 0) chars.push('熊妹');
  else if (text.indexOf('リラックマ') >= 0) chars.push('熊哥');
  if (text.indexOf('キイロイトリ') >= 0) chars.push('鼻孔鸡');
  if (text.indexOf('チャイロイコグマ') >= 0) chars.push('茶小熊');
  return chars;
}

function detectCharacters(text) {
  var chars = matchCharacters(text);
  if (!chars.length) chars.push('熊哥');
  return chars;
}

function detectCategory(text) {
  var best = '周边';
  var bestCount = 0;
  CATEGORY_RULES.forEach(function (rule) {
    var matches = text.match(rule.re);
    var count = matches ? matches.length : 0;
    if (count > bestCount) {
      best = rule.name;
      bestCount = count;
    }
  });
  return best;
}

function extractAlts(html) {
  var alts = [];
  var re = /<img[^>]*\balt="([^"]+)"/g;
  var match;
  while ((match = re.exec(html))) {
    var alt = match[1].trim();
    if (alt && alts.indexOf(alt) < 0) alts.push(alt);
  }
  return alts;
}

// 返回「合集图 src + 商品名清单 alt」组合，仅用于拆分占位单品，不作为单品封面。
function extractProductGroups(html) {
  var groups = [];
  var re = /<img\b[^>]*>/g;
  var tag;
  while ((tag = re.exec(html))) {
    var altMatch = tag[0].match(/\balt="([^"]+)"/);
    var srcMatch = tag[0].match(/\bsrc="([^"]+)"/);
    if (!altMatch || !srcMatch) continue;
    var alt = altMatch[1].trim();
    var src = srcMatch[1].trim();
    if (!alt || !src || src.indexOf('data:') === 0) continue;
    if (!PRODUCT_ALT_RE.test(alt)) continue;
    // 抽赏标题图、发售说明不是商品清单。
    if (/(より|発売|Part|part)/.test(alt)) continue;
    groups.push({ src: src, alt: alt });
  }
  return groups;
}

function splitAltNames(alt) {
  var names = [];
  alt.split(/[,、／]/).forEach(function (raw) {
    var name = raw.trim();
    if (name && names.indexOf(name) < 0) names.push(name);
  });
  return names;
}

// 合集图只能拆分出「占位单品」：没有单品图，不把整张海报当封面。
function buildSeriesItems(
  slug,
  titleZh,
  titleJa,
  characters,
  groups,
  sourceUrl,
  parts,
  seriesCategory
) {
  var seriesId = 'sx-' + slug.replace(/_/g, '-');
  var items = [];
  var seen = {};
  groups.forEach(function (group) {
    splitAltNames(group.alt).forEach(function (nameJa) {
      if (items.length >= 8) return;
      if (seen[nameJa]) return;
      seen[nameJa] = true;
      var idx = items.length + 1;
      var category = detectCategory(nameJa);
      if (category === '周边' && seriesCategory !== '周边') category = seriesCategory;
      items.push({
        id: seriesId + '-item-' + idx,
        itemNo: slug.replace(/_/g, '-').toUpperCase() + '-P' + idx,
        name: translateText(nameJa),
        nameJa: nameJa,
        character: characters[0],
        characters: characters,
        series: titleZh,
        seriesId: seriesId,
        theme: '',
        year: parts.year,
        releaseMonth: parts.month,
        releaseDay: parts.day,
        category: category,
        modelNo: '',
        priceJpy: null,
        size: '',
        material: '',
        limitedType: '',
        channels: 'San-X 官网 / リラックマストア',
        tags: ['待补单品图', category],
        verifyStatus: '待核验',
        rightsStatus: '暂无单品图',
        sourceUrl: sourceUrl,
        image: '',
        imageStatus: 'placeholder',
        imageType: 'placeholder',
        imageNote: '待补单品图',
        cropNeeded: false,
        subjectPosition: '',
        suggestedName: titleZh + ' · ' + translateText(nameJa),
        groupImage: BASE + group.src,
        imageSearchHint: titleZh + ' · ' + nameJa,
        color: CHAR_COLORS[characters[0]] || '#E8D5C4',
        wishes: 0,
        owns: 0,
        hot: 0,
        hot7d: 0,
        isDemo: false,
        isOfficial: true,
        isPlaceholder: true
      });
    });
  });
  // 合集页没有可拆的商品清单（例如抽赏）时，保留一个占位条目，系列页不至于是空的。
  if (!items.length) {
    items.push({
      id: seriesId + '-item-1',
      itemNo: slug.replace(/_/g, '-').toUpperCase() + '-P1',
      name: titleZh + '（待补单品）',
      nameJa: titleJa,
      character: characters[0],
      characters: characters,
      series: titleZh,
      seriesId: seriesId,
      theme: '',
      year: parts.year,
      releaseMonth: parts.month,
      releaseDay: parts.day,
      category: seriesCategory,
      modelNo: '',
      priceJpy: null,
      size: '',
      material: '',
      limitedType: '',
      channels: 'San-X 官网 / リラックマストア',
      tags: ['待补单品图', seriesCategory],
      verifyStatus: '待核验',
      rightsStatus: '暂无单品图',
      sourceUrl: sourceUrl,
      image: '',
      imageStatus: 'placeholder',
      imageType: 'placeholder',
      imageNote: '待补单品图',
      cropNeeded: false,
      subjectPosition: '',
      suggestedName: titleZh,
      groupImage: '',
      imageSearchHint: titleZh,
      color: CHAR_COLORS[characters[0]] || '#E8D5C4',
      wishes: 0,
      owns: 0,
      hot: 0,
      hot7d: 0,
      isDemo: false,
      isOfficial: true,
      isPlaceholder: true
    });
  }
  return items;
}

function extractTitle(html) {
  var match = html.match(/<title>([^<]*)<\/title>/);
  return match ? match[1].replace(/\s*\|\s*San-xネット\s*$/, '').trim() : '';
}

function toJstParts(iso) {
  var d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  var jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  return {
    year: jst.getUTCFullYear(),
    month: jst.getUTCMonth() + 1,
    day: jst.getUTCDate()
  };
}

function buildItem(entry, specialHtml) {
  var slug = entry.href.replace('/special/', '').replace(/\//g, '');
  var alts = specialHtml ? extractAlts(specialHtml) : [];
  var groups = specialHtml ? extractProductGroups(specialHtml) : [];
  var pageTitle = specialHtml ? extractTitle(specialHtml) : '';
  var titleJa = pageTitle || entry.title;
  var titleZh = translateTitle(slug, titleJa);
  var text = [titleJa, entry.title].concat(alts).join(' ');
  var characters = detectCharacters(text);
  var character = characters[0];
  var category = detectCategory(text);
  var parts = toJstParts(entry.releaseDate) || { year: 0, month: 0, day: 0 };
  var sourceUrl = BASE + '/ja' + entry.href + '/';
  var id = 'sx-' + slug.replace(/_/g, '-');
  var seriesItems = buildSeriesItems(
    slug,
    titleZh,
    titleJa,
    characters,
    groups,
    sourceUrl,
    parts,
    category
  );

  return {
    id: id,
    seriesId: id,
    itemNo: slug.replace(/_/g, '-').toUpperCase(),
    name: titleZh,
    nameJa: titleJa,
    character: character,
    characters: characters,
    series: titleZh,
    theme: '',
    year: parts.year,
    releaseMonth: parts.month,
    releaseDay: parts.day,
    category: category,
    modelNo: '',
    priceJpy: null,
    size: '',
    material: '',
    limitedType: '',
    channels: 'San-X 官网 / リラックマストア',
    tags: ['官方同步', category],
    verifyStatus: '待核验',
    rightsStatus: '官方图·仅识别',
    sourceUrl: sourceUrl,
    image: BASE + entry.imageSrc,
    imageStatus: 'series-banner',
    imageType: 'group_poster',
    imageNote: '系列宣传图，仅用于系列页顶部 banner',
    cropNeeded: false,
    subjectPosition: '',
    detailLoaded: !!specialHtml,
    seriesItems: seriesItems,
    isSeries: true,
    color: CHAR_COLORS[character] || '#E8D5C4',
    wishes: 0,
    owns: 0,
    hot: 0,
    hot7d: 0,
    isDemo: false,
    isOfficial: true
  };
}

// 人工补录过真实单品图的条目，重新同步时保留图片字段，避免被占位覆盖。
function preserveManualImages(nextItems, prevItems) {
  if (!nextItems || !prevItems) return;
  var prevMap = {};
  prevItems.forEach(function (item) {
    prevMap[item.id] = item;
  });
  nextItems.forEach(function (item) {
    var old = prevMap[item.id];
    if (!old || old.nameJa !== item.nameJa) return;
    if (!old.image || old.imageStatus === 'placeholder') return;
    [
      'image',
      'imageStatus',
      'imageType',
      'imageNote',
      'cropNeeded',
      'subjectPosition',
      'suggestedName',
      'isPlaceholder',
      'sourceUrl',
      'rightsStatus',
      'tags'
    ].forEach(function (key) {
      if (old[key] !== undefined) item[key] = old[key];
    });
  });
}

function loadExisting() {
  try {
    delete require.cache[require.resolve(OUT_FILE)];
    var data = require(OUT_FILE);
    return Array.isArray(data) ? data : [];
  } catch (err) {
    return [];
  }
}

function writeOutput(items) {
  var dir = path.dirname(OUT_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  var header =
    '// 由 scripts/sync-sanx.js 生成；单品图字段可按 docs/image-sourcing.md 人工补录。\n' +
    '// 生成时间：' +
    new Date().toISOString() +
    '\n\n';
  fs.writeFileSync(
    OUT_FILE,
    header + 'module.exports = ' + JSON.stringify(items, null, 2) + ';\n',
    'utf8'
  );
}

async function main() {
  console.log('拉取 ' + GOODS_URL);
  var html = await fetchText(GOODS_URL);
  var goods = parseGoodsList(html);
  console.log('官网当前轻松熊相关条目：' + goods.length + ' 条');

  var synced = [];
  for (var i = 0; i < goods.length; i++) {
    var entry = goods[i];
    var specialUrl = BASE + '/ja' + entry.href + '/';
    var specialHtml = '';
    try {
      console.log('  [' + (i + 1) + '/' + goods.length + '] ' + entry.title);
      specialHtml = await fetchText(specialUrl);
    } catch (err) {
      console.warn('  详情页抓取失败，使用列表信息：' + err.message);
    }
    synced.push(buildItem(entry, specialHtml));
    await sleep(300);
  }

  var merged = {};
  loadExisting().forEach(function (item) {
    merged[item.id] = item;
  });
  synced.forEach(function (item) {
    var prev = merged[item.id];
    // 详情页偶发超时时会退回「周边」，保留上一次更具体的分类。
    if (prev && item.category === '周边' && prev.category && prev.category !== '周边') {
      item.category = prev.category;
      item.tags = ['官方同步', item.category];
    }
    // 详情页抓取失败时不覆盖上一次已拆出的单品。
    if (!item.detailLoaded && prev && prev.seriesItems && prev.seriesItems.length) {
      item.seriesItems = prev.seriesItems;
    } else if (prev) {
      preserveManualImages(item.seriesItems, prev.seriesItems);
    }
    merged[item.id] = item;
  });

  var items = Object.keys(merged)
    .map(function (id) {
      return merged[id];
    })
    .sort(function (a, b) {
      return (
        b.year * 10000 + (b.releaseMonth || 0) * 100 + (b.releaseDay || 0) -
        (a.year * 10000 + (a.releaseMonth || 0) * 100 + (a.releaseDay || 0))
      );
    });

  writeOutput(items);
  console.log('已写入 ' + path.relative(process.cwd(), OUT_FILE) + '，共 ' + items.length + ' 条。');
  console.log('如旧示例记录不再需要，可在小程序「设置 → 清空全部记录」中清除。');
}

if (require.main === module) {
  main().catch(function (err) {
    console.error('同步失败：' + err.message);
    process.exit(1);
  });
}

module.exports = {
  BASE: BASE,
  GOODS_URL: GOODS_URL,
  TITLE_WORDS: TITLE_WORDS,
  fetchText: fetchText,
  sleep: sleep,
  parseGoodsList: parseGoodsList,
  matchCharacters: matchCharacters,
  detectCharacters: detectCharacters,
  detectCategory: detectCategory,
  extractProductGroups: extractProductGroups,
  splitAltNames: splitAltNames,
  extractTitle: extractTitle,
  toJstParts: toJstParts,
  translateText: translateText
};
