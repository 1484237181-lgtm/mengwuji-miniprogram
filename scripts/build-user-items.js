// 把本地后台数据库导出成小程序可用的图鉴数据。
// 完整图鉴由 publish-cloud 上传到 COS，小程序运行时下载并缓存；
// 包内的 user-items.js 只保留少量最新系列作为离线备用种子，避免主包超过大小限制。
// 用法：node scripts/build-user-items.js
const fs = require('fs');
const path = require('path');
const db = require('../admin/db');
const { resolveAssetBase } = require('./asset-base');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'miniprogram', 'data', 'user-items.js');
const CATEGORY_OUT = path.join(ROOT, 'miniprogram', 'data', 'user-categories.js');
const HISTORY_FILE = path.join(ROOT, 'miniprogram', 'data', 'history-topics.js');
const MAP_FILE = path.join(ROOT, 'admin', 'data', 'image-map.json');
const SEED_SERIES = 5;
const DETAIL_PARENT_CATEGORIES = ['大场景', '套装'];
// 图片全部走远程 URL：默认局域网图片服务；执行 publish-cloud 后会读取
// admin/data/cloud-config.json，自动改写成云存储 HTTPS 基址。

let IMAGE_MAP = {};
function loadImageMap() {
  try {
    IMAGE_MAP = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
  } catch (err) {
    IMAGE_MAP = {};
  }
}

const COLORS = {
  熊哥: '#E8D5C4',
  熊妹: '#F3D9C6',
  茶小熊: '#D9B38C',
  鼻孔鸡: '#F7E6A8'
};

function asset(url, base) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  const prefix = base || resolveAssetBase();
  if (IMAGE_MAP[url]) {
    return prefix + IMAGE_MAP[url];
  }
  return prefix + (url.charAt(0) === '/' ? url : '/' + url);
}

function buildData(assetBase) {
  const seriesRows = db.listSeries();
  const items = db.listItems('').filter(function (item) {
    return (item.status || 'approved') === 'approved';
  });
  const seriesById = {};
  seriesRows.forEach(function (series) {
    seriesById[series.id] = series;
  });
  const topicById = {};
  db.listHistoryTopics().forEach(function (topic) {
    topicById[topic.id] = topic;
  });

  // 多对多：一个单品可以出现在多个系列专题里，但图鉴总表只保留一份。
  const grouped = {};
  items.forEach(function (item) {
    const ids = item.seriesIds && item.seriesIds.length ? item.seriesIds : [item.seriesId];
    ids.forEach(function (seriesId) {
      if (!grouped[seriesId]) grouped[seriesId] = [];
      grouped[seriesId].push(item);
    });
  });

  const output = seriesRows.map(function (series) {
    const list = (grouped[series.id] || []).map(function (item) {
      const seriesNames = (item.seriesIds || [item.seriesId])
        .map(function (seriesId) {
          return seriesById[seriesId] ? seriesById[seriesId].name : '';
        })
        .filter(Boolean);
      const base = {
        id: item.id,
        itemNo: item.itemNo,
        name: item.name || '未命名单品',
        nameJa: item.nameJa,
        character: item.character,
        characters: [item.character],
        series: seriesNames[0] || series.name,
        seriesNames: seriesNames,
        seriesId: item.seriesId,
        seriesIds: item.seriesIds,
        year: item.year,
        releaseMonth: item.releaseMonth,
        releaseDay: item.releaseDay,
        category: item.category || series.category,
        prizeGrade: item.prizeGrade,
        tags: item.tags,
        priceJpy: item.priceJpy,
        image: asset(item.image, assetBase),
        imageStatus: item.imageStatus,
        imageType: item.imageType,
        imageNote: item.imageNote,
        sourceUrl: item.sourceUrl,
        groupImage: asset(item.groupImage, assetBase),
        historyTopicIds: db.listTopicIdsForItem(item.id),
        isPlaceholder: item.isPlaceholder,
        isOfficial: true,
        color: COLORS[item.character] || '#F3E8DA'
      };
      // 大场景 / 套装详情子商品：继承父单品全部属性，无官方价格，只挂在父单品下导出。
      if (DETAIL_PARENT_CATEGORIES.indexOf(base.category) >= 0 && item.detailItems && item.detailItems.length) {
        base.detailItems = item.detailItems.map(function (detail) {
          return Object.assign({}, base, {
            id: detail.id,
            name: detail.name || '未命名详情商品',
            nameJa: detail.nameJa || '',
            image: asset(detail.image, assetBase),
            imageStatus:
              detail.imageStatus || (detail.image ? 'official_item' : 'placeholder'),
            imageType: detail.imageType || (detail.image ? 'single_item' : 'placeholder'),
            imageNote: detail.imageNote || '',
            sourceUrl: detail.sourceUrl || '',
            groupImage: '',
            isPlaceholder: !!(detail.isPlaceholder || !detail.image),
            priceJpy: null,
            hidePrice: true,
            isDetailItem: true,
            parentItemId: item.id
          });
        });
      }
      return base;
    });

    const topic = series.topicId ? topicById[series.topicId] : null;
    return {
      id: series.id,
      seriesId: series.id,
      name: series.name,
      nameJa: series.nameJa,
      year: series.year,
      category: series.category,
      productType: series.productType,
      productTypes: [series.productType].concat(
        (series.extraProductTypes || []).filter(function (type) {
          return type && type !== series.productType;
        })
      ),
      lotteryLine: series.lotteryLine,
      lotteryPart: series.lotteryPart,
      customTheme: series.customTheme,
      themeByType: series.themeByType || {},
      seriesPart: series.seriesPart,
      topicId: topic ? topic.id : null,
      topicName: topic ? topic.titleZh || topic.titleJa : '',
      topicNameJa: topic ? topic.titleJa : '',
      topicYear: topic ? topic.year : null,
      topicMonth: topic ? topic.month : null,
      image: asset(series.banner, assetBase),
      posters: (series.posters || [])
        .map(function (url) { return asset(url, assetBase); })
        .filter(Boolean),
      imageStatus: series.banner ? 'series-banner' : 'placeholder',
      imageType: series.banner ? 'group_poster' : 'placeholder',
      sourceUrl: series.sourceUrl,
      note: series.note,
      isSeries: true,
      itemCount: list.length,
      seriesItems: list
    };
  });

  const categoryNames = db.listCategories().map(function (row) {
    return row.name;
  });
  return { output: output, items: items.length, categoryNames: categoryNames };
}

function seriesLatestKey(series) {
  let key = (Number(series.year) || 0) * 10000;
  (series.seriesItems || []).forEach(function (item) {
    const itemKey =
      (Number(item.year) || 0) * 10000 +
      (Number(item.releaseMonth) || 0) * 100 +
      (Number(item.releaseDay) || 0);
    if (itemKey > key) key = itemKey;
  });
  return key;
}

function selectSeedSeries(output) {
  return output
    .filter(function (series) {
      return series.seriesItems && series.seriesItems.length;
    })
    .slice()
    .sort(function (a, b) {
      return seriesLatestKey(b) - seriesLatestKey(a);
    })
    .slice(0, SEED_SERIES);
}

function loadFreshModule(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try {
    delete require.cache[require.resolve(file)];
    return require(file);
  } catch (err) {
    return fallback;
  }
}

// 完整图鉴快照：供 publish-cloud 上传到 COS。
function buildSnapshot() {
  loadImageMap();
  const data = buildData(resolveAssetBase());
  const historyTopics = loadFreshModule(HISTORY_FILE, []);
  return {
    series: data.output,
    categories: data.categoryNames,
    characters: db.listCharacterTypes().map(function (row) {
      return {
        id: row.id,
        name: row.name,
        sortOrder: row.sortOrder,
        itemCount: row.itemCount
      };
    }),
    historyTopics: Array.isArray(historyTopics) ? historyTopics : []
  };
}

function build(options) {
  loadImageMap();
  const assetBase = resolveAssetBase();
  const explicitOut = options && options.outFile;
  const outFile = explicitOut || OUT;
  const full = !!explicitOut;
  const data = buildData(assetBase);
  const seriesToWrite = full ? data.output : selectSeedSeries(data.output);

  const body =
    (full
      ? '// 由 admin 后台数据库导出（完整图鉴临时文件）；请勿手改。\n'
      : '// 仅离线备用种子（最多 ' + SEED_SERIES + ' 个最新系列）；完整图鉴由后台同步到 COS 后运行时下载，请勿手改。\n') +
    '// 图片从远程图片服务读取，基址：' +
    assetBase +
    '。\n' +
    'module.exports = ' +
    JSON.stringify(seriesToWrite, null, full ? 2 : 0) +
    ';\n';

  fs.writeFileSync(outFile, body, 'utf8');

  const categoryBody =
    '// 由 admin 后台「类型管理」导出，顺序即后台排序；请勿手改。\n' +
    'module.exports = ' +
    JSON.stringify(data.categoryNames, null, 2) +
    ';\n';
  fs.writeFileSync(CATEGORY_OUT, categoryBody, 'utf8');

  return {
    series: data.output.length,
    items: data.items,
    categories: data.categoryNames.length,
    file: outFile,
    seedSeries: seriesToWrite.length
  };
}

if (require.main === module) {
  const result = build();
  console.log(
    '[build-user-items] 全量 ' +
      result.series +
      ' 个系列 / ' +
      result.items +
      ' 个单品 / ' +
      result.categories +
      ' 个类型；包内写入 ' +
      result.seedSeries +
      ' 个离线备用系列 → ' +
      result.file
  );
}

module.exports = {
  build: build,
  buildSnapshot: buildSnapshot,
  asset: asset,
  resolveAssetBase: resolveAssetBase
};
