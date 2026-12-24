const mockItems = require('../mock/items');
const officialItems = require('../data/official-items');
const mockRecords = require('../mock/records');
const constants = require('../utils/constants');
const format = require('../utils/format');
const pending = require('../utils/pending');
const catalog = require('./catalog');
const CATEGORY_ORDER = require('../data/user-categories');

const RECORDS_KEY = 'mwj_records_v1';
const FAVORITES_KEY = 'mwj_favorites_v1';
const FAVORITE_BUDGETS_KEY = 'mwj_favorite_budgets_v1';
const COLLECTION_ORDER_KEY = 'mwj_collection_order_v1';
const COLLECTION_SORT_KEY = 'mwj_collection_sort_v1';
const CUSTOM_ITEMS_KEY = 'mwj_custom_items_v1';
const CUSTOM_STATUSES = ['owned', 'pending', 'wish', 'sold'];
const PURE_MODE_KEY = 'mwj_pure_mode';

// 活动专区：只认后台显式填写的商品大类，不根据名称或标签推断。
const ACTIVITY_TYPES = ['event', 'limited', 'collab', 'prize', 'license', 'store'];
const ACTIVITY_TYPE_LABELS = {
  event: '活动',
  limited: '快闪店',
  collab: '联名',
  prize: '景品',
  license: '授权',
  store: '门店限定'
};

// 一个系列可以同时属于多个专区；productTypes 由后台导出，旧数据回退到单一商品大类。
function seriesZones(series) {
  var zones = series && series.productTypes;
  if (!zones || !zones.length) {
    zones = [series && series.productType ? series.productType : 'goods'];
  }
  return zones;
}

// 图鉴数据来自 catalog 服务（COS 缓存 / 包内离线种子，必要时回退 San-X 同步数据）。
// 以下变量会在 reloadCatalog 时整体替换，页面读取时始终拿到最新快照。
var hasOfficialItems = false;
var seriesList = [];
var catalogItems = [];
var historyTopics = [];
var characters = [];
// 大场景详情子商品只挂在父单品下，不进入 catalogItems / seriesItems。
var detailParentById = {};
var detailItemsById = {};

function normalizeHistoryRows(rows) {
  return (Array.isArray(rows) ? rows : []).map(function (row) {
    return {
      id: Number(row[0]),
      year: Number(row[1]),
      month: Number(row[2]),
      monthText: row[2] < 10 ? '0' + row[2] : String(row[2]),
      titleJa: row[3] || '',
      titleZh: row[4] || row[3] || '',
      image: row[5] || ''
    };
  });
}

function applyCategoryOrder(categories) {
  if (!Array.isArray(categories) || !categories.length) return;
  // 原地修改，让所有 require 过 user-categories 的页面也同步到后台最新顺序。
  CATEGORY_ORDER.length = 0;
  categories.forEach(function (name) {
    CATEGORY_ORDER.push(name);
  });
}

function applyCatalogSnapshot(snapshot) {
  var rawSeries = snapshot && Array.isArray(snapshot.series) ? snapshot.series : [];
  var source = rawSeries.length ? rawSeries : officialItems;
  hasOfficialItems = !!(source && source.length);
  seriesList = hasOfficialItems ? source : [];

  // 官方条目是「系列 → 单品占位」两层；图鉴与详情只认单品，系列海报只留在系列页。
  // 一个单品可以绑定多个系列，导出时会在多个 seriesItems 里重复出现，这里按 id 去重。
  var flatItems = [];
  var seenItemIds = {};
  seriesList.forEach(function (series) {
    (series.seriesItems || []).forEach(function (item) {
      if (seenItemIds[item.id]) return;
      seenItemIds[item.id] = true;
      flatItems.push(item);
    });
  });
  catalogItems = hasOfficialItems
    ? flatItems.length
      ? flatItems
      : seriesList
    : mockItems;
  detailParentById = {};
  detailItemsById = {};
  catalogItems.forEach(function (parent) {
    (parent.detailItems || []).forEach(function (child) {
      if (!child || !child.id) return;
      detailParentById[child.id] = parent;
      detailItemsById[child.id] = child;
    });
  });
  historyTopics = normalizeHistoryRows(
    snapshot && Array.isArray(snapshot.historyTopics) ? snapshot.historyTopics : []
  );
  if (snapshot && Array.isArray(snapshot.categories)) {
    applyCategoryOrder(snapshot.categories);
  }
  characters = snapshot && Array.isArray(snapshot.characters) ? snapshot.characters : [];
}

applyCatalogSnapshot(catalog.getCurrent().snapshot);

// 启动后从 COS 下载到新快照时，替换图鉴数据而不触碰任何本地用户存储。
function reloadCatalog(snapshot) {
  applyCatalogSnapshot(snapshot);
}

function seriesThemeLabels(series) {
  var labels = [series && series.topicName, series && series.customTheme];
  var map = (series && series.themeByType) || {};
  Object.keys(map).forEach(function (key) {
    labels.push(map[key]);
  });
  var out = [];
  labels.forEach(function (label) {
    var text = String(label || '').trim();
    if (text && out.indexOf(text) < 0) out.push(text);
  });
  return out;
}

function normalizeThemeText(value) {
  return String(value == null ? '' : value).trim();
}

// 故事主题 = 系列专区「历年专题」里的专题；按中/日文标题匹配。
function getTopicByTheme(theme) {
  var target = normalizeThemeText(theme).toLowerCase();
  if (!target) return null;
  for (var i = 0; i < historyTopics.length; i += 1) {
    var topic = historyTopics[i];
    if (
      normalizeThemeText(topic.titleZh).toLowerCase() === target ||
      normalizeThemeText(topic.titleJa).toLowerCase() === target
    ) {
      return topic;
    }
  }
  return null;
}

// 非故事主题：只汇总标注了该主题的系列，不进入系列专区故事专题列表。
function getSeriesByTheme(theme) {
  var target = normalizeThemeText(theme).toLowerCase();
  if (!target) return [];
  return seriesList.filter(function (series) {
    return seriesThemeLabels(series).some(function (label) {
      return label.toLowerCase() === target;
    });
  });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function readRecords() {
  var raw = wx.getStorageSync(RECORDS_KEY);
  if (raw === '' || raw === null || raw === undefined) {
    var seeded = hasOfficialItems ? [] : clone(mockRecords);
    wx.setStorageSync(RECORDS_KEY, seeded);
    return seeded;
  }
  return raw || [];
}

function writeRecords(records) {
  wx.setStorageSync(RECORDS_KEY, records);
}

function releaseKey(item) {
  return (
    item.year * 10000 + (item.releaseMonth || 0) * 100 + (item.releaseDay || 0)
  );
}

function categoryRank(name) {
  if (name === '未分类') return CATEGORY_ORDER.length + 1;
  var index = CATEGORY_ORDER.indexOf(name);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

function readFavorites() {
  var raw = wx.getStorageSync(FAVORITES_KEY);
  if (raw === '' || raw === null || raw === undefined) {
    // 兼容旧版：以前只有“心愿”记录，没有独立的收藏集合。
    var wishIds = readRecords()
      .filter(function (record) {
        return record.status === 'wish';
      })
      .map(function (record) {
        return record.itemId;
      });
    wx.setStorageSync(FAVORITES_KEY, wishIds);
    return wishIds;
  }
  return Array.isArray(raw) ? raw : [];
}

function writeFavorites(ids) {
  wx.setStorageSync(FAVORITES_KEY, ids);
}

function isFavorite(itemId) {
  return readFavorites().indexOf(itemId) >= 0;
}

function readFavoriteBudgets() {
  var raw = wx.getStorageSync(FAVORITE_BUDGETS_KEY);
  return raw && typeof raw === 'object' ? raw : {};
}

function getFavoriteBudget(itemId) {
  var budgets = readFavoriteBudgets();
  return Number(budgets[itemId] || 0);
}

function setFavoriteBudget(itemId, amount) {
  var budgets = readFavoriteBudgets();
  var value = Number(amount || 0);
  if (value > 0) budgets[itemId] = value;
  else delete budgets[itemId];
  wx.setStorageSync(FAVORITE_BUDGETS_KEY, budgets);
}

function readCollectionOrders() {
  var raw = wx.getStorageSync(COLLECTION_ORDER_KEY);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

function getCollectionOrder(status) {
  var list = readCollectionOrders()[status];
  if (!Array.isArray(list)) return [];
  return list.filter(function (key) {
    return typeof key === 'string' && key;
  });
}

function saveCollectionOrder(status, keys) {
  var orders = readCollectionOrders();
  var seen = {};
  orders[status] = (keys || []).filter(function (key) {
    if (typeof key !== 'string' || !key || seen[key]) return false;
    seen[key] = true;
    return true;
  });
  wx.setStorageSync(COLLECTION_ORDER_KEY, orders);
}

// 记住收藏页上次选择的排序方式，避免拖动后的自定义顺序重进页面就看不到。
function getCollectionSort() {
  var value = wx.getStorageSync(COLLECTION_SORT_KEY);
  return value === 'name' || value === 'custom' ? value : 'latest';
}

function saveCollectionSort(value) {
  wx.setStorageSync(
    COLLECTION_SORT_KEY,
    value === 'name' || value === 'custom' ? value : 'latest'
  );
}

function toggleFavorite(itemId) {
  var ids = readFavorites();
  var index = ids.indexOf(itemId);
  if (index >= 0) {
    ids.splice(index, 1);
    setFavoriteBudget(itemId, 0);
  } else {
    ids.push(itemId);
  }
  writeFavorites(ids);
  return index < 0;
}

function addFavorites(itemIds) {
  var ids = readFavorites();
  var added = 0;
  (itemIds || []).forEach(function (itemId) {
    if (!itemId || ids.indexOf(itemId) >= 0 || !getItem(itemId)) return;
    ids.push(itemId);
    added += 1;
  });
  if (added) writeFavorites(ids);
  return added;
}

function removeFavorites(itemIds) {
  var removeMap = {};
  (itemIds || []).forEach(function (itemId) {
    if (itemId) removeMap[itemId] = true;
  });
  var ids = readFavorites();
  var removed = [];
  var next = ids.filter(function (itemId) {
    if (!removeMap[itemId]) return true;
    removed.push(itemId);
    return false;
  });
  if (!removed.length) return 0;
  writeFavorites(next);

  var budgets = readFavoriteBudgets();
  var budgetChanged = false;
  removed.forEach(function (itemId) {
    if (budgets[itemId] !== undefined) {
      delete budgets[itemId];
      budgetChanged = true;
    }
  });
  if (budgetChanged) wx.setStorageSync(FAVORITE_BUDGETS_KEY, budgets);
  return removed.length;
}

// 后台删除单品后，本地收藏里可能留下悬空 id；查询时顺手清理，避免收藏页出现空白卡片。
// 只有拿到完整图鉴快照（COS 缓存或刚下载）时才清理；离线种子不完整，清理会误删用户收藏。
function pruneInactiveFavorites() {
  if (!catalog.isComplete()) return 0;
  var ids = readFavorites();
  var valid = ids.filter(function (itemId) {
    return !!getItem(itemId);
  });
  if (valid.length === ids.length) return 0;

  var removed = ids.filter(function (itemId) {
    return valid.indexOf(itemId) < 0;
  });
  writeFavorites(valid);

  var budgets = readFavoriteBudgets();
  var budgetChanged = false;
  removed.forEach(function (itemId) {
    if (budgets[itemId] !== undefined) {
      delete budgets[itemId];
      budgetChanged = true;
    }
  });
  if (budgetChanged) wx.setStorageSync(FAVORITE_BUDGETS_KEY, budgets);

  return removed.length;
}

function hasRecordStatus(itemId, status) {
  return readRecords().some(function (record) {
    return record.itemId === itemId && record.status === status;
  });
}

function isOwned(itemId) {
  return hasRecordStatus(itemId, 'owned');
}

function decorateItem(item) {
  var records = readRecords();
  var flags = {};
  records.forEach(function (record) {
    if (record.itemId === item.id) flags[record.status] = true;
  });
  return Object.assign({}, item, {
    isFavorite: isFavorite(item.id),
    isOwned: !!flags.owned,
    isPending: !!flags.pending
  });
}

function getFavoriteEntries() {
  pruneInactiveFavorites();
  return readFavorites()
    .map(function (itemId) {
      var item = getItem(itemId);
      if (!item) return null;
      var wishRecord = null;
      var records = readRecords();
      for (var i = 0; i < records.length; i++) {
        if (records[i].itemId === itemId && records[i].status === 'wish') {
          wishRecord = records[i];
          break;
        }
      }
      var budget = getFavoriteBudget(itemId);
      if (!budget && wishRecord) budget = Number(wishRecord.budget || 0);
      return Object.assign(decorateItem(item), {
        budget: budget,
        budgetText: budget ? format.cny(budget) : '未设预算',
        wishRecord: wishRecord
      });
    })
    .filter(Boolean);
}

// 历史数据里可能用全角逗号或顿号分隔角色，筛选时按单个角色名匹配。
function itemHasCharacter(item, name) {
  var values = [item.character].concat(item.characters || []);
  for (var i = 0; i < values.length; i += 1) {
    var names = String(values[i] || '').split(/[,，、]/);
    for (var j = 0; j < names.length; j += 1) {
      if (names[j].trim() === name) return true;
    }
  }
  return false;
}

function getItems(keyword, character, sortBy, filters) {
  var list = catalogItems.slice();
  var kw = (keyword || '').trim().toLowerCase();
  var ch = character || '全部';
  var f = filters || {};

  if (ch !== '全部') {
    list = list.filter(function (item) {
      return itemHasCharacter(item, ch);
    });
  }

  if (f.series && f.series !== '全部') {
    list = list.filter(function (item) {
      var names = item.seriesNames || [item.series];
      return names.indexOf(f.series) >= 0;
    });
  }

  if (f.category && f.category !== '全部') {
    list = list.filter(function (item) {
      return item.category === f.category;
    });
  }

  if (f.year && f.year !== '全部') {
    list = list.filter(function (item) {
      return String(item.year) === String(f.year);
    });
  }

  if (kw) {
    list = list.filter(function (item) {
      var haystack = [
        item.name,
        item.nameJa,
        item.series,
        (item.seriesNames || []).join(' '),
        item.category,
        item.itemNo,
        item.character,
        item.year,
        (item.tags || []).join(' ')
      ]
        .join(' ')
        .toLowerCase();
      return haystack.indexOf(kw) >= 0;
    });
  }

  // 排序（最新发售 / 最旧发售 / 名称）优先，类型顺序仅作为同排序值时的次级顺序。
  if (sortBy === 'latest' || sortBy === 'oldest' || sortBy === 'name') {
    var indexed = list.map(function (item, index) {
      return { item: item, index: index };
    });
    indexed.sort(function (a, b) {
      if (sortBy === 'latest') {
        var dateDiff = releaseKey(b.item) - releaseKey(a.item);
        if (dateDiff) return dateDiff;
      } else if (sortBy === 'oldest') {
        var oldestDiff = releaseKey(a.item) - releaseKey(b.item);
        if (oldestDiff) return oldestDiff;
      } else {
        var nameA = a.item.name || '';
        var nameB = b.item.name || '';
        if (nameA < nameB) return -1;
        if (nameA > nameB) return 1;
      }
      var rankDiff = categoryRank(a.item.category) - categoryRank(b.item.category);
      if (rankDiff) return rankDiff;
      return a.index - b.index;
    });
    list = indexed.map(function (entry) {
      return entry.item;
    });
  }

  return list;
}

function getItem(id) {
  for (var i = 0; i < catalogItems.length; i++) {
    if (catalogItems[i].id === id) return catalogItems[i];
  }
  if (detailItemsById[id]) return detailItemsById[id];
  // 兼容拆分单品前建在系列上的旧记录。
  for (var j = 0; j < seriesList.length; j++) {
    if (seriesList[j].id === id) return seriesList[j];
  }
  return null;
}

function getDetailItems(parentId) {
  var parent = getItem(parentId);
  return parent && Array.isArray(parent.detailItems) ? parent.detailItems : [];
}

function getParentItem(childId) {
  return detailParentById[childId] || null;
}

function newCustomId(prefix) {
  return (
    prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
  );
}

function cleanCustomName(value) {
  return String(value || '').trim();
}

function cleanCustomStatus(value) {
  return CUSTOM_STATUSES.indexOf(value) >= 0 ? value : '';
}

function cleanCustomPrice(value) {
  if (value === undefined || value === null || value === '') return 0;
  var price = Number(value);
  if (!isFinite(price) || price < 0) return 0;
  return Math.round(price * 100) / 100;
}

// 我的物品：用户上传图片自行定义，独立于官方图鉴，仅存本机微信账号；status 表示收入哪个收藏模块。
function readCustomItems() {
  var raw = wx.getStorageSync(CUSTOM_ITEMS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(function (item) {
      return !!(item && item.id);
    })
    .map(function (item) {
      return {
        id: item.id,
        name: cleanCustomName(item.name),
        note: cleanCustomName(item.note),
        image: String(item.image || ''),
        status: cleanCustomStatus(item.status) || 'owned',
        price: cleanCustomPrice(item.price),
        createdAt: Number(item.createdAt) || 0,
        updatedAt: Number(item.updatedAt) || 0
      };
    });
}

function writeCustomItems(items) {
  wx.setStorageSync(CUSTOM_ITEMS_KEY, items);
}

function getCustomItems() {
  return readCustomItems().sort(function (a, b) {
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
}

function getCustomItemsByStatus(status) {
  return getCustomItems().filter(function (item) {
    return item.status === status;
  });
}

function getCustomItem(id) {
  var items = readCustomItems();
  for (var i = 0; i < items.length; i += 1) {
    if (items[i].id === id) return items[i];
  }
  return null;
}

function createCustomItem(data) {
  var name = cleanCustomName(data && data.name);
  var status = cleanCustomStatus(data && data.status);
  if (!name || !status) return null;
  var items = readCustomItems();
  var now = Date.now();
  var item = {
    id: newCustomId('ci'),
    name: name,
    note: cleanCustomName(data && data.note),
    image: String((data && data.image) || ''),
    status: status,
    price: cleanCustomPrice(data && data.price),
    createdAt: now,
    updatedAt: now
  };
  items.unshift(item);
  writeCustomItems(items);
  return item;
}

function updateCustomItem(id, data) {
  var items = readCustomItems();
  var index = -1;
  for (var i = 0; i < items.length; i += 1) {
    if (items[i].id === id) {
      index = i;
      break;
    }
  }
  if (index < 0) return null;
  var name = cleanCustomName(data && data.name);
  if (!name) return null;
  var item = items[index];
  if (data.status !== undefined) {
    var status = cleanCustomStatus(data.status);
    if (!status) return null;
    item.status = status;
  }
  item.name = name;
  if (data.note !== undefined) item.note = cleanCustomName(data.note);
  if (data.image !== undefined) item.image = String(data.image || '');
  if (data.price !== undefined) item.price = cleanCustomPrice(data.price);
  item.updatedAt = Date.now();
  writeCustomItems(items);
  return item;
}

function deleteCustomItem(id) {
  var items = readCustomItems();
  var index = -1;
  for (var i = 0; i < items.length; i += 1) {
    if (items[i].id === id) {
      index = i;
      break;
    }
  }
  if (index < 0) return null;
  var removed = items.splice(index, 1)[0];
  writeCustomItems(items);
  return removed;
}

function getLatest(limit) {
  return catalogItems
    .slice()
    .sort(function (a, b) {
      return releaseKey(b) - releaseKey(a);
    })
    .slice(0, limit || 6);
}

// 图鉴首页轮播只投放系列海报：有海报的系列按最新单品发售时间排序。
function getLatestSeries(limit) {
  return seriesList
    .filter(function (series) {
      return !!series.image;
    })
    .slice()
    .sort(function (a, b) {
      return seriesReleaseKey(b) - seriesReleaseKey(a);
    })
    .slice(0, limit || 6);
}

function seriesReleaseKey(series) {
  var key = (Number(series.year) || 0) * 10000;
  (series.seriesItems || []).forEach(function (item) {
    key = Math.max(key, releaseKey(item));
  });
  return key;
}

function getSeriesList() {
  return seriesList;
}

function getSeries(id) {
  for (var i = 0; i < seriesList.length; i++) {
    if (seriesList[i].id === id || seriesList[i].seriesId === id) return seriesList[i];
  }
  return null;
}

function getSeriesItems(id) {
  var series = getSeries(id);
  return series && series.seriesItems ? series.seriesItems : [];
}

function getHistoryTopics() {
  return historyTopics;
}

function getHistoryTopic(id) {
  var topicId = Number(id);
  for (var i = 0; i < historyTopics.length; i++) {
    if (historyTopics[i].id === topicId) return historyTopics[i];
  }
  return null;
}

// 系列专区层级：专题 → 系列 → 商品；系列可以不属于任何专题。
function getTopicSeries(id) {
  var topicId = Number(id);
  return seriesList.filter(function (series) {
    return Number(series.topicId) === topicId;
  });
}

function getTopicSeriesCounts() {
  var byTopic = {};
  var progressByTopic = {};
  var ownedMap = buildOwnedMap();
  seriesList.forEach(function (series) {
    if (!series.topicId) return;
    var key = String(series.topicId);
    byTopic[key] = (byTopic[key] || 0) + 1;
    if (!progressByTopic[key]) {
      progressByTopic[key] = { owned: 0, total: 0 };
    }
    var progress = progressByTopic[key];
    var seen = {};
    (series.seriesItems || []).forEach(function (item) {
      if (!item || !item.id || seen[item.id]) return;
      seen[item.id] = true;
      progress.total += 1;
      if (ownedMap[item.id]) progress.owned += 1;
    });
  });
  Object.keys(progressByTopic).forEach(function (key) {
    var progress = progressByTopic[key];
    progress.percent = progress.total
      ? Math.round((progress.owned / progress.total) * 100)
      : 0;
    progress.text = progress.owned + '/' + progress.total;
  });
  return { byTopic: byTopic, progressByTopic: progressByTopic };
}

// 抽赏专区：只认后台显式填写的商品大类，不根据名称或类型推断。
function getLotterySeries() {
  return seriesList.filter(function (series) {
    return seriesZones(series).indexOf('lottery') >= 0;
  });
}

function getSeriesProgress(seriesId) {
  var series = getSeries(seriesId);
  var itemIds = {};
  var total = 0;
  (series && series.seriesItems ? series.seriesItems : []).forEach(function (item) {
    if (!item || !item.id || itemIds[item.id]) return;
    itemIds[item.id] = true;
    total += 1;
  });
  var ownedIds = {};
  var owned = 0;
  readRecords().forEach(function (record) {
    if (record.status !== 'owned' || !itemIds[record.itemId] || ownedIds[record.itemId]) return;
    ownedIds[record.itemId] = true;
    owned += 1;
  });
  return {
    owned: owned,
    total: total,
    percent: total ? Math.round((owned / total) * 100) : 0,
    text: owned + '/' + total
  };
}

function naturalCompare(a, b) {
  var left = String(a || '').toLowerCase().match(/(\d+|\D+)/g) || [];
  var right = String(b || '').toLowerCase().match(/(\d+|\D+)/g) || [];
  var length = Math.max(left.length, right.length);
  for (var i = 0; i < length; i += 1) {
    var lv = left[i] === undefined ? '' : left[i];
    var rv = right[i] === undefined ? '' : right[i];
    var lNum = /^\d+$/.test(lv);
    var rNum = /^\d+$/.test(rv);
    if (lNum && rNum) {
      var diff = Number(lv) - Number(rv);
      if (diff) return diff;
    } else if (lv !== rv) {
      return lv < rv ? -1 : 1;
    }
  }
  return 0;
}

function buildOwnedMap() {
  var ownedMap = {};
  readRecords().forEach(function (record) {
    if (record.status === 'owned') ownedMap[record.itemId] = true;
  });
  return ownedMap;
}

function buildSeriesRow(series, ownedMap) {
  var seen = {};
  var owned = 0;
  var total = 0;
  (series.seriesItems || []).forEach(function (item) {
    if (!item || !item.id || seen[item.id]) return;
    seen[item.id] = true;
    total += 1;
    if (ownedMap[item.id]) owned += 1;
  });
  return {
    id: series.id,
    name: series.name,
    nameJa: series.nameJa || '',
    image: series.image || '',
    year: series.year,
    category: series.category || '',
    productType: series.productType || '',
    productTypes: seriesZones(series),
    topicId: series.topicId || null,
    topicName: series.topicName || '',
    topicNameJa: series.topicNameJa || '',
    topicYear: series.topicYear || null,
    topicMonth: series.topicMonth || null,
    lotteryLine: String(series.lotteryLine || '').trim(),
    lotteryPart: String(series.lotteryPart || '').trim(),
    customTheme: String(series.customTheme || '').trim(),
    themeByType: series.themeByType || {},
    seriesPart: String(series.seriesPart || '').trim(),
    itemCount: total,
    ownedCount: owned,
    progressText: owned + '/' + total,
    percent: total ? Math.round((owned / total) * 100) : 0
  };
}

// 三个专区系列行展示同一组字段：类型、分类、弹数、年份、件数、进度；主题单独可点击。
function commonSeriesRowMeta(row, zone) {
  var themeText = '';
  var typeLabel = '';
  var part = row.seriesPart;
  if (zone === 'lottery') {
    themeText =
      (row.themeByType && row.themeByType.lottery) ||
      row.customTheme ||
      row.topicName;
    typeLabel = '抽赏';
    part = row.lotteryPart || row.seriesPart;
  } else if (zone === 'activity') {
    var primary = primaryActivityType(row);
    themeText = (row.themeByType && row.themeByType[primary]) || '';
    if (!themeText) {
      for (var i = 0; i < ACTIVITY_TYPES.length; i += 1) {
        var type = ACTIVITY_TYPES[i];
        themeText = (row.themeByType && row.themeByType[type]) || '';
        if (themeText) break;
      }
    }
    themeText = themeText || row.customTheme || row.topicName;
    typeLabel =
      activityTypesOf(row)
        .map(function (type) {
          return ACTIVITY_TYPE_LABELS[type] || '';
        })
        .filter(Boolean)
        .join(' / ') || '活动';
  } else {
    themeText =
      (row.themeByType && row.themeByType.goods) ||
      row.topicName ||
      row.customTheme;
    typeLabel = '普通商品';
  }
  return {
    themeText: String(themeText || '').trim(),
    metaText: [
      typeLabel,
      row.category,
      part,
      row.year ? String(row.year) : '',
      row.itemCount + ' 件',
      '已拥有 ' + row.progressText
    ]
      .filter(Boolean)
      .join(' · ')
  };
}

function summarizeRows(rows) {
  var itemCount = 0;
  var ownedCount = 0;
  rows.forEach(function (row) {
    itemCount += row.itemCount;
    ownedCount += row.ownedCount;
  });
  return {
    seriesCount: rows.length,
    itemCount: itemCount,
    ownedCount: ownedCount
  };
}

function buildGroupedTree(entries, config) {
  var groups = [];
  var groupMap = {};
  entries.forEach(function (entry) {
    var primary = config.primary(entry);
    if (!groupMap[primary.key]) {
      groupMap[primary.key] = {
        key: primary.key,
        label: primary.label,
        missing: !!primary.missing,
        sortYear: Number(primary.sortYear) || 0,
        sortMonth: Number(primary.sortMonth) || 0,
        children: [],
        childMap: {}
      };
      groups.push(groupMap[primary.key]);
    }
    var group = groupMap[primary.key];
    group.sortYear = Math.max(group.sortYear, Number(primary.sortYear) || 0);
    group.sortMonth = Math.max(group.sortMonth, Number(primary.sortMonth) || 0);

    var secondary = config.secondary(entry);
    if (!group.childMap[secondary.key]) {
      group.childMap[secondary.key] = {
        key: secondary.key,
        label: secondary.label,
        missing: !!secondary.missing,
        sortYear: Number(secondary.sortYear) || 0,
        sortMonth: Number(secondary.sortMonth) || 0,
        items: []
      };
      group.children.push(group.childMap[secondary.key]);
    }
    var child = group.childMap[secondary.key];
    child.sortYear = Math.max(child.sortYear, Number(secondary.sortYear) || 0);
    child.sortMonth = Math.max(child.sortMonth, Number(secondary.sortMonth) || 0);
    child.items.push(entry);
  });

  groups.sort(config.comparePrimary);
  groups.forEach(function (group) {
    group.children.sort(config.compareSecondary);
    group.children.forEach(function (child) {
      child.items.sort(config.compareItems);
    });
    delete group.childMap;
  });
  return groups;
}

function missingLast(a, b) {
  if (a.missing === b.missing) return 0;
  return a.missing ? 1 : -1;
}

function compareLineGroups(a, b) {
  return missingLast(a, b) || b.sortYear - a.sortYear || naturalCompare(a.label, b.label);
}

function compareActivityYearGroups(a, b) {
  return missingLast(a, b) || Number(b.label) - Number(a.label);
}

function compareNaturalGroups(a, b) {
  return missingLast(a, b) || naturalCompare(a.label, b.label);
}

function compareActivityTopicGroups(a, b) {
  return (
    missingLast(a, b) ||
    b.sortYear - a.sortYear ||
    b.sortMonth - a.sortMonth ||
    naturalCompare(a.label, b.label)
  );
}

function compareLotteryRows(a, b) {
  return (
    (a.lotteryPart ? 0 : 1) - (b.lotteryPart ? 0 : 1) ||
    naturalCompare(a.lotteryPart, b.lotteryPart) ||
    naturalCompare(a.name, b.name)
  );
}

function compareActivityRows(a, b) {
  return (
    (a.seriesPart ? 0 : 1) - (b.seriesPart ? 0 : 1) ||
    naturalCompare(a.seriesPart, b.seriesPart) ||
    naturalCompare(a.name, b.name)
  );
}

function lotteryLineInfo(entry) {
  return entry.lotteryLine
    ? {
        key: 'line:' + entry.lotteryLine,
        label: entry.lotteryLine,
        missing: false,
        sortYear: entry.year
      }
    : { key: 'line:__missing__', label: '其他抽赏线', missing: true };
}

function lotteryYearInfo(entry) {
  return entry.year
    ? {
        key: 'year:' + entry.year,
        label: String(entry.year),
        missing: false,
        sortYear: entry.year
      }
    : { key: 'year:__missing__', label: '其他年份', missing: true };
}

function activityYearInfo(entry) {
  return entry.year
    ? {
        key: 'year:' + entry.year,
        label: String(entry.year),
        missing: false,
        sortYear: entry.year
      }
    : { key: 'year:__missing__', label: '其他年份', missing: true };
}

function themeInfo(entry) {
  if (entry.topicId) {
    return {
      key: 'topic:' + entry.topicId,
      label: entry.topicName || '未命名专题',
      missing: false,
      sortYear: entry.topicYear || entry.year,
      sortMonth: entry.topicMonth
    };
  }
  if (entry.customTheme) {
    return {
      key: 'theme:' + entry.customTheme,
      label: entry.customTheme,
      missing: false,
      sortYear: entry.year
    };
  }
  return { key: 'theme:__missing__', label: '其他主题', missing: true };
}

// 后台按商品大类填写的展示主题；该专区没有填写时返回 null。
function themeAssignment(entry, type) {
  var label = entry.themeByType && entry.themeByType[type];
  if (!label) return null;
  return {
    key: 'theme:' + label,
    label: label,
    missing: false,
    sortYear: entry.year
  };
}

// 普通商品专区：先看该专区手动指定的主题，没有再按历年专题 → 自定义主题。
function goodsThemeInfo(entry) {
  return themeAssignment(entry, 'goods') || themeInfo(entry);
}

// 活动专区：先看主活动类型及其余活动类型手动指定的主题，再按自定义主题 → 历年专题。
function activityThemeInfo(entry) {
  var assigned = themeAssignment(entry, primaryActivityType(entry));
  if (assigned) return assigned;
  for (var i = 0; i < ACTIVITY_TYPES.length; i += 1) {
    assigned = themeAssignment(entry, ACTIVITY_TYPES[i]);
    if (assigned) return assigned;
  }
  if (entry.customTheme) {
    return {
      key: 'theme:' + entry.customTheme,
      label: entry.customTheme,
      missing: false,
      sortYear: entry.year
    };
  }
  return themeInfo(entry);
}

function activityTypesOf(entry) {
  return seriesZones(entry).filter(function (type) {
    return ACTIVITY_TYPES.indexOf(type) >= 0;
  });
}

function primaryActivityType(entry) {
  if (ACTIVITY_TYPES.indexOf(entry.productType) >= 0) return entry.productType;
  return activityTypesOf(entry)[0] || '';
}

function getLotteryGroups(keyword, mode) {
  var kw = String(keyword || '').trim().toLowerCase();
  var treeMode = mode === 'year' ? 'year' : 'line';
  var ownedMap = buildOwnedMap();
  var entries = getLotterySeries().map(function (series) {
    var row = buildSeriesRow(series, ownedMap);
    var meta = commonSeriesRowMeta(row, 'lottery');
    row.badge = '';
    row.badgeKey = '';
    row.themeText = meta.themeText;
    row.metaText = meta.metaText;
    return row;
  });

  if (kw) {
    entries = entries.filter(function (entry) {
      return [
        entry.name,
        entry.nameJa,
        entry.year,
        entry.lotteryLine,
        entry.lotteryPart,
        entry.customTheme,
        entry.topicName,
        entry.topicNameJa
      ]
        .join(' ')
        .toLowerCase()
        .indexOf(kw) >= 0;
    });
  }

  var stats = summarizeRows(entries);
  var linePrimary = treeMode === 'line';
  var tree = buildGroupedTree(entries, {
    primary: linePrimary ? lotteryLineInfo : lotteryYearInfo,
    secondary: linePrimary ? lotteryYearInfo : lotteryLineInfo,
    comparePrimary: linePrimary ? compareLineGroups : compareActivityYearGroups,
    compareSecondary: linePrimary ? compareActivityYearGroups : compareNaturalGroups,
    compareItems: compareLotteryRows
  });

  return {
    tree: tree,
    childUnit: linePrimary ? '年份' : '抽赏线',
    seriesCount: stats.seriesCount,
    itemCount: stats.itemCount,
    ownedCount: stats.ownedCount,
    searching: !!kw,
    mode: treeMode
  };
}

function getActivitySeries() {
  return seriesList.filter(function (series) {
    return activityTypesOf(series).length > 0;
  });
}

function getActivityTypeCounts() {
  var counts = { all: 0, event: 0, limited: 0, collab: 0, prize: 0, license: 0, store: 0 };
  getActivitySeries().forEach(function (series) {
    counts.all += 1;
    seriesZones(series).forEach(function (type) {
      if (counts[type] !== undefined) counts[type] += 1;
    });
  });
  return counts;
}

function getActivityGroups(keyword, mode, type) {
  var kw = String(keyword || '').trim().toLowerCase();
  var treeMode = mode === 'theme' ? 'theme' : 'year';
  var typeKey = ACTIVITY_TYPES.indexOf(type) >= 0 ? type : 'all';
  var ownedMap = buildOwnedMap();
  var entries = getActivitySeries().map(function (series) {
    var row = buildSeriesRow(series, ownedMap);
    var meta = commonSeriesRowMeta(row, 'activity');
    row.badge = '';
    row.badgeKey = '';
    row.themeText = meta.themeText;
    row.metaText = meta.metaText;
    return row;
  });

  if (kw) {
    entries = entries.filter(function (entry) {
      return [
        entry.name,
        entry.nameJa,
        entry.year,
        entry.year ? entry.year + '年' : '',
        entry.category,
        ACTIVITY_TYPE_LABELS[entry.productType] || '',
        activityTypesOf(entry).map(function (type) {
          return ACTIVITY_TYPE_LABELS[type] || '';
        }).join(' '),
        entry.customTheme,
        entry.seriesPart,
        entry.topicName,
        entry.topicNameJa
      ]
        .join(' ')
        .toLowerCase()
        .indexOf(kw) >= 0;
    });
  }

  var typeCounts = { all: entries.length, event: 0, limited: 0, collab: 0, prize: 0, license: 0, store: 0 };
  entries.forEach(function (entry) {
    activityTypesOf(entry).forEach(function (type) {
      if (typeCounts[type] !== undefined) {
        typeCounts[type] += 1;
      }
    });
  });

  if (typeKey !== 'all') {
    entries = entries.filter(function (entry) {
      return activityTypesOf(entry).indexOf(typeKey) >= 0;
    });
  }

  var stats = summarizeRows(entries);
  var yearPrimary = treeMode === 'year';
  var tree = buildGroupedTree(entries, {
    primary: yearPrimary ? activityYearInfo : activityThemeInfo,
    secondary: yearPrimary ? activityThemeInfo : activityYearInfo,
    comparePrimary: yearPrimary ? compareActivityYearGroups : compareActivityTopicGroups,
    compareSecondary: yearPrimary ? compareActivityTopicGroups : compareActivityYearGroups,
    compareItems: compareActivityRows
  });

  return {
    tree: tree,
    childUnit: yearPrimary ? '主题' : '年份',
    seriesCount: stats.seriesCount,
    itemCount: stats.itemCount,
    ownedCount: stats.ownedCount,
    typeCounts: typeCounts,
    searching: !!kw,
    mode: treeMode,
    type: typeKey
  };
}

function getGoodsSeries() {
  return seriesList.filter(function (series) {
    return seriesZones(series).indexOf('goods') >= 0;
  });
}

function getGoodsGroups(keyword, mode) {
  var kw = String(keyword || '').trim().toLowerCase();
  var treeMode = mode === 'topic' ? 'topic' : 'year';
  var ownedMap = buildOwnedMap();
  var entries = getGoodsSeries().map(function (series) {
    var row = buildSeriesRow(series, ownedMap);
    var meta = commonSeriesRowMeta(row, 'goods');
    row.badge = '';
    row.badgeKey = '';
    row.themeText = meta.themeText;
    row.metaText = meta.metaText;
    return row;
  });

  if (kw) {
    entries = entries.filter(function (entry) {
      return [
        entry.name,
        entry.nameJa,
        entry.year,
        entry.year ? entry.year + '年' : '',
        entry.category,
        entry.seriesPart,
        entry.customTheme,
        entry.topicName,
        entry.topicNameJa
      ]
        .join(' ')
        .toLowerCase()
        .indexOf(kw) >= 0;
    });
  }

  var stats = summarizeRows(entries);
  var yearPrimary = treeMode === 'year';
  var tree = buildGroupedTree(entries, {
    primary: yearPrimary ? activityYearInfo : goodsThemeInfo,
    secondary: yearPrimary ? goodsThemeInfo : activityYearInfo,
    comparePrimary: yearPrimary ? compareActivityYearGroups : compareActivityTopicGroups,
    compareSecondary: yearPrimary ? compareActivityTopicGroups : compareActivityYearGroups,
    compareItems: compareActivityRows
  });

  return {
    tree: tree,
    childUnit: yearPrimary ? '主题' : '年份',
    seriesCount: stats.seriesCount,
    itemCount: stats.itemCount,
    ownedCount: stats.ownedCount,
    searching: !!kw,
    mode: treeMode
  };
}

function getSeriesForItem(itemId) {
  for (var i = 0; i < seriesList.length; i++) {
    var items = seriesList[i].seriesItems || [];
    for (var j = 0; j < items.length; j++) {
      if (items[j].id === itemId) return seriesList[i];
    }
  }
  // 详情子商品不在 seriesItems 里，用继承的 seriesId 找到所属系列。
  var item = getItem(itemId);
  if (item && item.seriesId) {
    for (var k = 0; k < seriesList.length; k++) {
      if (seriesList[k].id === item.seriesId) return seriesList[k];
    }
  }
  return null;
}

function getRecords() {
  return readRecords();
}

function getRecord(id) {
  var records = readRecords();
  for (var i = 0; i < records.length; i++) {
    if (records[i].id === id) return records[i];
  }
  return null;
}

function recordAmount(record) {
  if (record.status === 'owned') {
    return Number(record.price || 0) + Number(record.shipping || 0);
  }
  if (record.status === 'pending') {
    return pending.summarizePending(record).price;
  }
  if (record.status === 'sold') {
    return Number(record.price || 0);
  }
  return Number(record.budget || 0);
}

function isDateString(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isAwaitingArrival(record, today) {
  return !!(
    record &&
    record.status === 'owned' &&
    record.inTransit === true &&
    isDateString(record.expectedArrivalDate) &&
    record.expectedArrivalDate > (today || format.today())
  );
}

function decorate(record) {
  var item = getItem(record.itemId);
  var meta = constants.STATUS[record.status] || constants.STATUS.wish;
  var amount = recordAmount(record);
  var awaitingArrival = isAwaitingArrival(record);
  var pendingInfo =
    record.status === 'pending' ? pending.summarizePending(record) : null;
  var pendingBalanceText = '';
  var pendingBreakdownText = '';
  if (pendingInfo) {
    if (pendingInfo.state === 'partial') {
      pendingBalanceText = '尾款 ' + format.cny(pendingInfo.balance);
    } else if (pendingInfo.state === 'settled') {
      pendingBalanceText = '已付清';
    }
    if (pendingInfo.total > 0 && pendingInfo.shipping > 0) {
      pendingBreakdownText =
        '预计总价 ' +
        format.cny(pendingInfo.total) +
        ' + 运费 ' +
        format.cny(pendingInfo.shipping);
    }
  }
  var dateText = '';
  if (record.status === 'owned') dateText = record.acquiredDate;
  else if (record.status === 'sold') dateText = record.soldDate;
  else if (record.status === 'pending') dateText = record.expectedArrivalDate;
  else dateText = record.createdAt;

  return Object.assign({}, record, {
    item: item,
    itemName: item ? item.name : '条目已下架',
    itemCharacter: item ? item.character : '',
    itemColor: item ? item.color : '#F3E8DA',
    itemImage: item ? item.image : '',
    itemSeries: item ? item.series : '',
    isFavorite: item ? isFavorite(item.id) : false,
    isOwned: record.status === 'owned',
    statusLabel: meta.label,
    statusClass: meta.className,
    amount: amount,
    pendingState: pendingInfo ? pendingInfo.state : '',
    pendingBalance: pendingInfo ? pendingInfo.balance : 0,
    pendingBalanceText: pendingBalanceText,
    pendingBreakdownText: pendingBreakdownText,
    awaitingArrival: awaitingArrival,
    awaitingArrivalText: awaitingArrival ? '未到货' : '',
    budgetText: format.cny(record.budget || 0),
    amountText:
      record.status === 'wish'
        ? '预算 ' + format.cny(amount)
        : record.status === 'sold'
        ? '售出 ' + format.cny(amount)
        : format.cny(amount),
    dateLabel:
      record.status === 'owned'
        ? '入手日'
        : record.status === 'sold'
        ? '售出日'
        : record.status === 'pending'
        ? '预计到货'
        : '创建日',
    dateText: format.date(dateText)
  });
}

// 后台删除单品后，本地记录可能指向已不存在的条目；查询时过滤掉，避免收藏页残留空白卡片。
function getActiveRecords() {
  return readRecords().filter(function (record) {
    return !!getItem(record.itemId);
  });
}

function getRecordsWithItems() {
  return getActiveRecords()
    .slice()
    .sort(function (a, b) {
      return (b.updatedAt || '').localeCompare(a.updatedAt || '');
    })
    .map(decorate);
}

function getRecordsByStatus(status) {
  return getRecordsWithItems().filter(function (record) {
    return record.status === status;
  });
}

function newRecord(itemId, status) {
  var now = format.today();
  return {
    id: 'rec-' + Date.now(),
    itemId: itemId,
    status: status || 'wish',
    qty: 1,
    createdAt: now,
    updatedAt: now,
    isDemo: false,
    logs: [{ from: '', to: status || 'wish', at: now }]
  };
}

function saveRecord(record) {
  var records = readRecords();
  var now = format.today();
  // 未到货标记只保留在「已拥有 + 未来预计到货日」的记录上，过期或改状态后自动清理。
  if (record.inTransit !== undefined && !isAwaitingArrival(record, now)) {
    delete record.inTransit;
  }
  var index = -1;
  for (var i = 0; i < records.length; i++) {
    if (records[i].id === record.id) {
      index = i;
      break;
    }
  }
  record.updatedAt = now;
  if (index >= 0) {
    records[index] = record;
  } else {
    record.createdAt = record.createdAt || now;
    if (!record.logs) record.logs = [{ from: '', to: record.status, at: now }];
    records.push(record);
  }
  writeRecords(records);
  return record;
}

function removeRecord(id) {
  var records = readRecords().filter(function (record) {
    return record.id !== id;
  });
  writeRecords(records);
}

function removeRecords(ids) {
  var removeMap = {};
  (ids || []).forEach(function (id) {
    if (id) removeMap[id] = true;
  });
  var records = readRecords();
  var next = records.filter(function (record) {
    return !removeMap[record.id];
  });
  var removed = records.length - next.length;
  if (removed) writeRecords(next);
  return removed;
}

function applyStatusTransition(record, toStatus, today) {
  var from = record.status;
  if (from === toStatus) return false;
  var now = today || format.today();
  record.status = toStatus;
  record.updatedAt = now;
  if (!record.logs) record.logs = [];
  record.logs.push({ from: from, to: toStatus, at: now });
  delete record.inTransit;

  // 待到货转已拥有：按「预计总价 + 运费」记入成本，入手价填预计总价，运费保留。
  if (toStatus === 'owned' && from === 'pending') {
    var pendingInfo = pending.summarizePending(record);
    record.acquiredDate = now;
    if (pendingInfo.total > 0) {
      record.price = pendingInfo.total;
      record.cost = pendingInfo.price;
    } else {
      var fallbackPrice = pendingInfo.paid > 0 ? pendingInfo.paid : Number(record.price || 0);
      record.price = fallbackPrice;
      record.cost = fallbackPrice + pendingInfo.shipping;
    }
  } else if (toStatus === 'owned' && !record.acquiredDate) {
    record.acquiredDate = now;
    record.cost =
      Number(record.price || record.paid || 0) + Number(record.shipping || 0);
  }
  if (toStatus === 'sold' && !record.soldDate) {
    record.soldDate = now;
  }
  if (toStatus === 'sold' && from === 'owned') {
    // 已拥有转已卖出：原入手价 + 运费转为成本价；有想售价时优先作为售出价。
    var acquisitionCost = Number(record.price || 0) + Number(record.shipping || 0);
    if (acquisitionCost) record.cost = acquisitionCost;
    var askingPrice = Number(record.askingPrice || 0);
    if (askingPrice > 0) record.price = askingPrice;
  }
  return true;
}

function changeStatus(id, toStatus) {
  var records = readRecords();
  var now = format.today();
  for (var i = 0; i < records.length; i++) {
    if (records[i].id !== id) continue;
    var record = records[i];
    if (record.status === toStatus) return record;
    applyStatusTransition(record, toStatus, now);
    records[i] = record;
    writeRecords(records);
    return record;
  }
  return null;
}

function batchChangeStatus(ids, toStatus) {
  var records = readRecords();
  var now = format.today();
  var target = {};
  var total = 0;
  (ids || []).forEach(function (id) {
    if (id && !target[id]) {
      target[id] = true;
      total += 1;
    }
  });
  var result = { changed: 0, skipped: 0 };
  var found = {};
  records.forEach(function (record) {
    if (!target[record.id]) return;
    found[record.id] = true;
    if (applyStatusTransition(record, toStatus, now)) result.changed += 1;
    else result.skipped += 1;
  });
  result.skipped += total - Object.keys(found).length;
  if (result.changed) writeRecords(records);
  return result;
}

// 批量付清尾款：填写了合法预计到货日的转为已拥有；日期在未来则标记未到货。
function batchSettlePending(ids, today) {
  var records = readRecords();
  var now = today || format.today();
  var target = {};
  var total = 0;
  (ids || []).forEach(function (id) {
    if (id && !target[id]) {
      target[id] = true;
      total += 1;
    }
  });
  var result = { settled: 0, converted: 0, inTransit: 0, skipped: 0 };
  var changed = false;
  records.forEach(function (record) {
    if (!target[record.id]) return;
    delete target[record.id];
    if (record.status !== 'pending') {
      result.skipped += 1;
      return;
    }
    var info = pending.summarizePending(record);
    if (info.state !== 'partial') {
      result.skipped += 1;
      return;
    }
    record.paid = info.total;
    record.updatedAt = now;
    delete record.inTransit;
    result.settled += 1;
    changed = true;
    if (isDateString(record.expectedArrivalDate)) {
      applyStatusTransition(record, 'owned', now);
      result.converted += 1;
      if (record.expectedArrivalDate > now) {
        record.inTransit = true;
        result.inTransit += 1;
      }
    }
  });
  result.skipped += total - result.settled - result.skipped;
  if (changed) writeRecords(records);
  return result;
}

function nextRecordId(records, seed) {
  var value = seed;
  var id = 'rec-' + value;
  while (records.some(function (record) {
    return record.id === id;
  })) {
    value += 1;
    id = 'rec-' + value;
  }
  return id;
}

// 心愿单批量标记已拥有：跳过已下架或已有拥有记录的条目，批量生成不重复 id。
function batchCreateOwned(itemIds, today) {
  var records = readRecords();
  var now = today || format.today();
  var result = { created: 0, skipped: 0 };
  var seen = {};
  var seed = Date.now();
  (itemIds || []).forEach(function (itemId) {
    if (!itemId || seen[itemId]) return;
    seen[itemId] = true;
    if (!getItem(itemId)) {
      result.skipped += 1;
      return;
    }
    var hasOwned = records.some(function (record) {
      return record.itemId === itemId && record.status === 'owned';
    });
    if (hasOwned) {
      result.skipped += 1;
      return;
    }
    var id = nextRecordId(records, seed);
    seed = Number(id.slice(4)) + 1;
    records.push({
      id: id,
      itemId: itemId,
      status: 'owned',
      qty: 1,
      acquiredDate: now,
      createdAt: now,
      updatedAt: now,
      isDemo: false,
      logs: [{ from: '', to: 'owned', at: now }]
    });
    result.created += 1;
  });
  if (result.created) writeRecords(records);
  return result;
}

function getStats() {
  var records = getActiveRecords();
  var counts = { wish: 0, pending: 0, owned: 0, sold: 0 };
  var ownedCost = 0;
  var pendingPaid = 0;
  var pendingBalance = 0;
  var wishBudget = 0;
  var soldIncome = 0;
  var soldCost = 0;
  var byCharacter = {};

  records.forEach(function (record) {
    counts[record.status] = (counts[record.status] || 0) + 1;
    if (record.status === 'owned') {
      ownedCost += recordAmount(record);
    }
    if (record.status === 'pending') {
      var pendingAmount =
        Number(record.paid || 0) + Number(record.shipping || 0);
      pendingPaid += pendingAmount;
      pendingBalance += pending.summarizePending(record).balance;
    }
    if (record.status === 'wish') {
      wishBudget += Number(record.budget || 0);
    }
    if (record.status === 'sold') {
      soldIncome += Number(record.price || 0);
      soldCost += Number(record.cost || 0);
    }
    var item = getItem(record.itemId);
    if (item && record.status !== 'sold') {
      var ch = item.character;
      byCharacter[ch] = (byCharacter[ch] || 0) + 1;
    }
  });

  // 心愿单以独立收藏为准，旧版 wish 记录只作为预算兼容来源。
  var favorites = getFavoriteEntries();
  counts.wish = favorites.length;
  wishBudget = favorites.reduce(function (sum, item) {
    return sum + Number(item.budget || 0);
  }, 0);

  var characters = Object.keys(byCharacter)
    .map(function (name) {
      return { name: name, count: byCharacter[name] };
    })
    .sort(function (a, b) {
      return b.count - a.count;
    });

  var maxCharacter = characters.length ? characters[0].count : 1;
  // 尾款待补在正式转为「已拥有」前不计入拥有花费和净花费。
  // 已卖出物品的原成本（soldCost）仍属于已花出的钱，净花费 = 拥有花费 + 卖出成本 - 卖出收入。
  var netSpend = ownedCost + soldCost - soldIncome;

  return {
    total: records.length,
    counts: counts,
    ownedCost: ownedCost,
    ownedCostText: format.cny(ownedCost),
    pendingPaid: pendingPaid,
    pendingPaidText: format.cny(pendingPaid),
    pendingBalance: pendingBalance,
    pendingBalanceText: format.cny(pendingBalance),
    pendingEstimate: pendingBalance,
    pendingEstimateText: format.cny(pendingBalance),
    netSpend: netSpend,
    netSpendText: format.cny(netSpend),
    wishBudget: wishBudget,
    wishBudgetText: format.cny(wishBudget),
    soldProfit: soldIncome - soldCost,
    soldProfitText: format.cny(soldIncome - soldCost),
    soldIncome: soldIncome,
    soldIncomeText: format.cny(soldIncome),
    characters: characters.map(function (entry) {
      entry.percent = Math.round((entry.count / maxCharacter) * 100);
      return entry;
    })
  };
}

function isOfficialCatalog() {
  return hasOfficialItems;
}

function isPureMode() {
  return wx.getStorageSync(PURE_MODE_KEY) === true;
}

function setPureMode(on) {
  wx.setStorageSync(PURE_MODE_KEY, !!on);
}

function resetDemoData() {
  writeRecords(clone(mockRecords));
}

function clearAllRecords() {
  writeRecords([]);
}

module.exports = {
  reloadCatalog: reloadCatalog,
  getItems: getItems,
  getItem: getItem,
  getDetailItems: getDetailItems,
  getParentItem: getParentItem,
  getCustomItems: getCustomItems,
  getCustomItemsByStatus: getCustomItemsByStatus,
  getCustomItem: getCustomItem,
  createCustomItem: createCustomItem,
  updateCustomItem: updateCustomItem,
  deleteCustomItem: deleteCustomItem,
  getSeriesList: getSeriesList,
  getSeries: getSeries,
  getSeriesItems: getSeriesItems,
  getCharacters: function () {
    return characters.slice();
  },
  getHistoryTopics: getHistoryTopics,
  getHistoryTopic: getHistoryTopic,
  getTopicByTheme: getTopicByTheme,
  getSeriesByTheme: getSeriesByTheme,
  getTopicSeries: getTopicSeries,
  getTopicSeriesCounts: getTopicSeriesCounts,
  getLotterySeries: getLotterySeries,
  getLotteryGroups: getLotteryGroups,
  getActivitySeries: getActivitySeries,
  getActivityTypeCounts: getActivityTypeCounts,
  getActivityGroups: getActivityGroups,
  getGoodsSeries: getGoodsSeries,
  getGoodsGroups: getGoodsGroups,
  getSeriesProgress: getSeriesProgress,
  getSeriesForItem: getSeriesForItem,
  getLatest: getLatest,
  getLatestSeries: getLatestSeries,
  decorateItem: decorateItem,
  isFavorite: isFavorite,
  toggleFavorite: toggleFavorite,
  addFavorites: addFavorites,
  removeFavorites: removeFavorites,
  pruneInactiveFavorites: pruneInactiveFavorites,
  getFavoriteBudget: getFavoriteBudget,
  setFavoriteBudget: setFavoriteBudget,
  getCollectionOrder: getCollectionOrder,
  saveCollectionOrder: saveCollectionOrder,
  getCollectionSort: getCollectionSort,
  saveCollectionSort: saveCollectionSort,
  isOwned: isOwned,
  getFavoriteEntries: getFavoriteEntries,
  getRecords: getRecords,
  getRecord: getRecord,
  getRecordsWithItems: getRecordsWithItems,
  getRecordsByStatus: getRecordsByStatus,
  newRecord: newRecord,
  saveRecord: saveRecord,
  removeRecord: removeRecord,
  removeRecords: removeRecords,
  changeStatus: changeStatus,
  batchChangeStatus: batchChangeStatus,
  batchSettlePending: batchSettlePending,
  batchCreateOwned: batchCreateOwned,
  getStats: getStats,
  isOfficialCatalog: isOfficialCatalog,
  isPureMode: isPureMode,
  setPureMode: setPureMode,
  resetDemoData: resetDemoData,
  clearAllRecords: clearAllRecords
};
