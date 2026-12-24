const store = require('../../services/store');
const format = require('../../utils/format');
const layout = require('../../utils/export-layout');
const dragSort = require('../../utils/drag-sort');
const CATEGORY_ORDER = require('../../data/user-categories');

const TEMPLATES = {
  owned: {
    name: '已拥有图鉴',
    desc: '图片网格 · 入手价 / 售卖价',
    supportsGroup: true
  },
  wish: {
    name: '心愿单',
    desc: '图片网格 · 意向预算价',
    supportsGroup: true
  }
};

const TEMPLATE_LIST = ['owned', 'wish'].map(function (key) {
  return Object.assign({ key: key }, TEMPLATES[key]);
});

// 从系列详情进入时使用：整条系列的全部单品，不读取个人台账。
const SERIES_TEMPLATE = {
  name: '系列图鉴',
  supportsGroup: true
};

const GROUP_MODES = [
  { key: 'none', label: '连续平铺' },
  { key: 'category', label: '按类型' },
  { key: 'seriesType', label: '系列+类型' },
  { key: 'character', label: '按角色' },
  { key: 'year', label: '按年份' }
];

const PRICE_MODES = [
  { key: 'price', label: '入手价' },
  { key: 'askingPrice', label: '售卖价' }
];

const MAX_CANVAS_SIDE = 4096;
const MIN_SCALE = 0.5;

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fillCircle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

function drawPaw(ctx, x, y, size, color) {
  ctx.save();
  ctx.fillStyle = color;
  fillCircle(ctx, x + size * 0.5, y + size * 0.7, size * 0.28);
  fillCircle(ctx, x + size * 0.18, y + size * 0.34, size * 0.12);
  fillCircle(ctx, x + size * 0.4, y + size * 0.18, size * 0.13);
  fillCircle(ctx, x + size * 0.65, y + size * 0.18, size * 0.13);
  fillCircle(ctx, x + size * 0.86, y + size * 0.38, size * 0.12);
  ctx.restore();
}

function ellipsis(ctx, text, maxWidth) {
  const value = String(text == null ? '' : text);
  if (ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && ctx.measureText(cut + '…').width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return cut + '…';
}

function formatDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return date.getFullYear() + '.' + month + '.' + day;
}

// 全图斜向水印：低透明度，铺在所有内容之上但不影响阅读。
function drawWatermark(ctx, width, height) {
  ctx.save();
  ctx.fillStyle = 'rgba(122, 91, 63, 0.05)';
  ctx.font = '600 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let row = 0;
  for (let y = 60; y < height + 80; y += 160, row += 1) {
    const offset = row % 2 ? 120 : 0;
    for (let x = -30 + offset; x < width + 180; x += 240) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-Math.PI / 6);
      ctx.fillText('萌物集', 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
}

function drawHeader(ctx, metrics, options) {
  const left = metrics.padding;
  drawPaw(ctx, left, 38, 20, '#B5654A');
  ctx.fillStyle = '#5A4636';
  ctx.font = '700 26px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('萌物集', left + 30, 62);
  ctx.fillStyle = '#A28C76';
  ctx.font = '400 12px sans-serif';
  ctx.fillText('MENGWUJI · 私人收藏图鉴', left + 30, 83);

  const label = options.templateName + ' · ' + options.count + ' 条';
  ctx.font = '500 12px sans-serif';
  const pillW = ctx.measureText(label).width + 28;
  const pillX = metrics.width - metrics.padding - pillW;
  ctx.fillStyle = '#F3E4D0';
  roundRect(ctx, pillX, 38, pillW, 30, 15);
  ctx.fill();
  ctx.fillStyle = '#7A5B3F';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, pillX + pillW / 2, 54);

  ctx.strokeStyle = '#EEDFCB';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, 112);
  ctx.lineTo(metrics.width - left, 112);
  ctx.stroke();

  ctx.fillStyle = '#A28C76';
  ctx.font = '400 12px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('把收藏整理成一张干净的长图', left, 140);
}

function drawFooter(ctx, measured, options) {
  const m = measured.metrics;
  const y = measured.footerY;
  ctx.strokeStyle = '#EEDFCB';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(m.padding, y);
  ctx.lineTo(m.width - m.padding, y);
  ctx.stroke();

  drawPaw(ctx, m.padding, y + 28, 15, '#C89B6D');
  ctx.fillStyle = '#6B4B2E';
  ctx.font = '600 14px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('萌物集 · 私人收藏图鉴', m.padding + 26, y + 40);

  ctx.fillStyle = '#A28C76';
  ctx.font = '400 10px sans-serif';
  ctx.fillText('记录仅保存在本机 · 非官方收录 · 请勿商用', m.padding + 26, y + 62);
  ctx.textAlign = 'right';
  ctx.fillText(formatDate(options.now || new Date()), m.width - m.padding, y + 62);
}

function drawAspectFit(ctx, img, x, y, size) {
  const iw = img.width || size;
  const ih = img.height || size;
  const ratio = Math.min(size / iw, size / ih);
  const w = iw * ratio;
  const h = ih * ratio;
  ctx.drawImage(img, x + (size - w) / 2, y + (size - h) / 2, w, h);
}

function drawTile(ctx, tile, m, image, options) {
  const pad = m.cardPad;
  ctx.fillStyle = '#FFFEFA';
  roundRect(ctx, tile.x, tile.y, tile.w, tile.h, 14);
  ctx.fill();
  ctx.strokeStyle = '#F0E3D2';
  ctx.lineWidth = 1;
  ctx.stroke();

  const ix = tile.x + pad;
  const iy = tile.y + pad;
  const size = m.imageSize;
  ctx.fillStyle = '#FFF8EE';
  roundRect(ctx, ix, iy, size, size, 10);
  ctx.fill();

  if (image) {
    drawAspectFit(ctx, image, ix, iy, size);
  } else {
    ctx.fillStyle = '#C3B09C';
    ctx.font = '400 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('官图待收录', ix + size / 2, iy + size / 2);
  }

  // 每张商品图右下角的奶油色小章，保证水印贴合每张卡片。
  const stampW = 50;
  const stampH = 18;
  const sx = ix + size - stampW - 4;
  const sy = iy + size - stampH - 4;
  ctx.fillStyle = 'rgba(255, 248, 236, 0.84)';
  roundRect(ctx, sx, sy, stampW, stampH, 9);
  ctx.fill();
  ctx.strokeStyle = 'rgba(122, 91, 63, 0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#8A6B4F';
  ctx.font = '500 10px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('萌物集', sx + stampW / 2, sy + stampH / 2 + 0.5);

  const nameY = iy + size + m.imageGap + 18;
  ctx.fillStyle = '#5A4636';
  ctx.font = '500 13px sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(ellipsis(ctx, tile.entry.name, size), ix, nameY);

  if (m.showPrice) {
    const priceY = iy + size + m.imageGap + m.nameH;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#A28C76';
    ctx.font = '400 9px sans-serif';
    ctx.fillText(options.priceLabel, tile.x + tile.w / 2, priceY + 12);
    ctx.fillStyle = '#8A5A3B';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(tile.entry.priceText || '未填写', tile.x + tile.w / 2, priceY + 30);
  }
}

function drawLongImage(ctx, measured, images, options) {
  const m = measured.metrics;
  ctx.fillStyle = '#FFFBF4';
  ctx.fillRect(0, 0, m.width, measured.height);

  drawHeader(ctx, m, options);

  measured.groups.forEach(function (group) {
    if (group.title) {
      ctx.fillStyle = '#C89B6D';
      roundRect(ctx, m.padding, group.titleY - 19, 5, 24, 2.5);
      ctx.fill();
      ctx.fillStyle = '#5A4636';
      ctx.font = '700 19px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(
        ellipsis(ctx, group.title, m.width - m.padding * 2 - 24),
        m.padding + 14,
        group.titleY
      );
    }
    group.tiles.forEach(function (tile) {
      drawTile(ctx, tile, m, images[tile.entry.image], options);
    });
  });

  drawFooter(ctx, measured, options);
  drawWatermark(ctx, m.width, measured.height);
}

// 逐张下载再解码，限制并发，避免几十张图同时占内存。
// 直接交给 Canvas 2D 加载网络图：COS 域名必须在小程序后台配置为 downloadFile 合法域名，
// 开发者工具模拟器则需勾选「不校验合法域名」。
function loadImage(canvas, src) {
  return new Promise(function (resolve) {
    if (!src) {
      resolve(null);
      return;
    }
    const img = canvas.createImage();
    let done = false;
    const timer = setTimeout(function () {
      if (done) return;
      done = true;
      console.warn('[export] 图片加载超时', src);
      resolve(null);
    }, 12000);
    img.onload = function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = function (err) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      console.warn('[export] 图片加载失败', src, err);
      resolve(null);
    };
    img.src = src;
  });
}

function loadImages(canvas, records) {
  const urls = [];
  records.forEach(function (entry) {
    if (entry.image && urls.indexOf(entry.image) < 0) urls.push(entry.image);
  });
  const result = {};
  let next = 0;

  function worker() {
    if (next >= urls.length) return Promise.resolve();
    const url = urls[next];
    next += 1;
    return loadImage(canvas, url).then(function (img) {
      result[url] = img;
      return worker();
    });
  }

  const workers = [];
  const limit = Math.min(4, urls.length);
  for (let i = 0; i < limit; i += 1) workers.push(worker());
  return Promise.all(workers).then(function () {
    return result;
  });
}

function normalizeSeries(item) {
  if (!item) return [];
  const source = Array.isArray(item.seriesNames) ? item.seriesNames : item.seriesList;
  const names = Array.isArray(source) ? source.filter(Boolean) : [];
  if (names.length) return names;
  return item.series ? [item.series] : [];
}

function entryCategory(entry) {
  return String((entry && entry.category) || '').trim() || '未分类';
}

// 用户自定义上传的物品只进入对应的个人模板（我拥有 / 心愿单），与官方图鉴条目分开。
function customExportRecords(status, field, emptyText) {
  return store.getCustomItemsByStatus(status).map(function (item) {
    const value = Number(item.price || 0);
    return {
      key: 'ci-' + item.id,
      id: item.id,
      source: 'custom',
      field: field,
      name: item.name || '未命名物品',
      image: item.image,
      character: '自定义物品',
      series: '',
      seriesList: [],
      year: '',
      category: '',
      priceValue: value ? String(value) : '',
      priceText: value ? format.cny(value) : emptyText
    };
  });
}

// 与系列详情页的类型排序保持一致：后台类型管理顺序，未分类最后。
function categoryRank(name) {
  if (name === '未分类') return CATEGORY_ORDER.length + 1;
  const index = CATEGORY_ORDER.indexOf(name);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

// 系列导出：按单品类型汇总勾选状态，方便整类勾选 / 取消。
function buildTypeOptions(records, typeOrder) {
  const order = Array.isArray(typeOrder) ? typeOrder : [];
  function ranked(label) {
    const index = order.indexOf(label);
    if (index >= 0) return index;
    return order.length ? order.length + categoryRank(label) : categoryRank(label);
  }
  const map = {};
  (records || []).forEach(function (entry) {
    const label = entryCategory(entry);
    if (!map[label]) {
      map[label] = { key: label, label: label, total: 0, selected: 0, checked: false };
    }
    map[label].total += 1;
    if (entry.selected !== false) map[label].selected += 1;
  });
  return Object.keys(map)
    .sort(function (a, b) {
      return ranked(a) - ranked(b) || layout.naturalCompare(a, b);
    })
    .map(function (label) {
      const option = map[label];
      option.checked = option.total > 0 && option.selected === option.total;
      return option;
    });
}

function hierarchyThemeOf(series) {
  if (!series) return '未归主题';
  if (series.topicId && series.topicName) return String(series.topicName).trim() || '未归主题';
  const custom = String(series.customTheme || '').trim();
  if (custom) return custom;
  const topic = String(series.topicName || '').trim();
  return topic || '未归主题';
}

function isMissingHierarchyLabel(label) {
  return label === '未标年份' || label === '未归主题';
}

function sortHierarchyLabels(labels, numericDesc) {
  return labels.slice().sort(function (a, b) {
    const missA = isMissingHierarchyLabel(a);
    const missB = isMissingHierarchyLabel(b);
    if (missA !== missB) return missA ? 1 : -1;
    if (numericDesc) {
      const na = Number(a);
      const nb = Number(b);
      if (isFinite(na) && isFinite(nb) && na !== nb) return nb - na;
    }
    return layout.naturalCompare(a, b);
  });
}

// 导出记录里出现的系列按「年份 → 主题 → 系列」归类，供系列筛选使用。
function buildSeriesHierarchy(records) {
  const metaByName = {};
  store.getSeriesList().forEach(function (series) {
    if (series && series.name) metaByName[series.name] = series;
  });
  const tree = {};
  layout.collectSeries(records).forEach(function (name) {
    const series = metaByName[name];
    const year = series && Number(series.year) ? String(series.year) : '未标年份';
    const theme = hierarchyThemeOf(series);
    if (!tree[year]) tree[year] = {};
    if (!tree[year][theme]) tree[year][theme] = [];
    tree[year][theme].push(name);
  });
  return tree;
}

function hierarchyScopedNames(tree, year, theme) {
  const years = year ? [year] : Object.keys(tree);
  const names = [];
  years.forEach(function (y) {
    const themes = tree[y] || {};
    const themeNames = theme ? [theme] : Object.keys(themes);
    themeNames.forEach(function (t) {
      (themes[t] || []).forEach(function (name) {
        if (names.indexOf(name) < 0) names.push(name);
      });
    });
  });
  return names;
}

function filterRecordsBySeriesNames(records, allowedNames) {
  if (!allowedNames) return (records || []).slice();
  const allowed = {};
  allowedNames.forEach(function (name) {
    allowed[name] = true;
  });
  return (records || []).filter(function (entry) {
    return normalizeSeries(entry).some(function (name) {
      return !!allowed[name];
    });
  });
}

function optionIndexOf(options, value) {
  for (let i = 0; i < (options || []).length; i += 1) {
    if (options[i].value === value) return i;
  }
  return 0;
}

function sameOrder(listA, listB) {
  if (!listA || !listB || listA.length !== listB.length) return false;
  for (let i = 0; i < listA.length; i += 1) {
    if (listA[i] !== listB[i]) return false;
  }
  return true;
}

Page({
  data: {
    template: 'owned',
    templates: TEMPLATE_LIST,
    groupModes: GROUP_MODES,
    groupMode: 'category',
    supportsGroup: true,
    priceModes: PRICE_MODES,
    priceMode: 'price',
    showPrice: true,
    showNickname: true,
    pureMode: false,
    records: [],
    visibleRecords: [],
    groups: [],
    typeOptions: [],
    selectedCount: 0,
    seriesOptions: [{ label: '全部系列', value: '' }],
    selectedSeries: '',
    selectedYear: '',
    selectedTheme: '',
    yearOptions: [{ label: '全部年份', value: '' }],
    yearIndex: 0,
    themeOptions: [{ label: '全部主题', value: '' }],
    themeIndex: 0,
    seriesIndex: 0,
    settingsOpen: false,
    settingsSummary: '',
    templateName: TEMPLATES.owned.name,
    priceLabel: '入手价',
    seriesMode: false,
    generating: false,
    dragKey: '',
    dragOverKey: '',
    ghostX: 0,
    ghostY: 0,
    ghostImage: '',
    ghostText: '',
    pageStyle: '',
    typeDragKey: '',
    typeDragOverLabel: '',
    typeGhostX: 0,
    typeGhostY: 0
  },

  onLoad: function (options) {
    this._excluded = {};
    this._orderKeys = [];
    this._typeOrder = [];
    this._scrollTop = 0;
    this._windowHeight = 667;
    this._maxScroll = 0;
    try {
      const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
      if (info && info.windowHeight) this._windowHeight = info.windowHeight;
    } catch (err) {}
    const seriesId = options && options.seriesId;
    if (seriesId) {
      const series = store.getSeries(seriesId);
      if (series) {
        this._seriesId = series.id;
        this._seriesName = series.name;
        this.setData({
          seriesMode: true,
          template: 'series',
          templateName: series.name
        });
        return;
      }
      wx.showToast({ title: '系列不存在', icon: 'none' });
    }
    const tab = options && options.tab;
    if (TEMPLATES[tab]) this.setData({ template: tab });
  },

  onShow: function () {
    this.refresh();
  },

  onPageScroll: function (e) {
    this._scrollTop = (e && e.scrollTop) || 0;
  },

  onUnload: function () {
    this.stopEdgeScroll();
    if (this._passTimer) clearTimeout(this._passTimer);
    if (this._typePassTimer) clearTimeout(this._typePassTimer);
  },

  signature: function () {
    return JSON.stringify({
      template: this.data.template,
      groupMode: this.data.groupMode,
      selectedSeries: this.data.selectedSeries,
      showPrice: this.data.showPrice && !this.data.pureMode,
      items: this.data.visibleRecords
        .filter(function (entry) {
          return entry.selected !== false;
        })
        .map(function (entry) {
          return entry.key + '|' + entry.priceValue;
        })
    });
  },

  // 本次导出页会话内的拖动顺序；新出现的条目排在末尾。
  orderRecords: function (list) {
    const order = this._orderKeys || [];
    if (!order.length) {
      this._orderKeys = list.map(function (entry) {
        return entry.key;
      });
      return list;
    }
    const ordered = dragSort.applyOrder(list, order, { fresh: 'last' });
    this._orderKeys = ordered.map(function (entry) {
      return entry.key;
    });
    return ordered;
  },

  // 分组标题顺序：按类型排版时使用本次导出会话内的类型拖动顺序。
  groupedRecords: function (records, mode, typeOrder) {
    return layout.groupRecords(records, mode || this.data.groupMode, {
      categoryOrder: typeOrder || this._typeOrder
    });
  },

  refresh: function () {
    const seriesMode = !!this.data.seriesMode;
    const template = seriesMode ? 'series' : this.data.template;
    const meta = seriesMode ? SERIES_TEMPLATE : TEMPLATES[template] || TEMPLATES.owned;
    const priceMode = !seriesMode && template === 'owned' ? this.data.priceMode : 'price';
    let priceLabel = '';
    let records;

    if (seriesMode) {
      priceLabel = '官方定价';
      records = store.getSeriesItems(this._seriesId).map(function (item) {
        const jpy = Number(item.priceJpy || 0);
        return {
          key: 'item-' + item.id,
          id: item.id,
          source: 'item',
          field: '',
          name: item.name || '未命名单品',
          image: item.image,
          character: item.character,
          series: item.series,
          seriesList: normalizeSeries(item),
          year: item.year,
          category: item.category,
          priceValue: jpy ? String(jpy) : '',
          priceText: jpy ? format.jpy(jpy) : '未填写'
        };
      });
    } else if (template === 'wish') {
      priceLabel = '意向预算价';
      records = store.getFavoriteEntries().map(function (item) {
        const value = Number(item.budget || 0);
        return {
          key: 'fav-' + item.id,
          id: item.id,
          source: 'favorite',
          field: 'budget',
          name: item.name,
          image: item.image,
          character: item.character,
          series: item.series,
          seriesList: normalizeSeries(item),
          year: item.year,
          category: item.category,
          priceValue: value ? String(value) : '',
          priceText: value ? format.cny(value) : '未设预算'
        };
      });
      records = records.concat(
        customExportRecords('wish', 'price', '未设预算')
      );
    } else {
      priceLabel = priceMode === 'askingPrice' ? '售卖价' : '入手价';
      records = store.getRecordsByStatus('owned').map(function (record) {
        const value = Number(record[priceMode] || 0);
        const item = record.item;
        return {
          key: record.id,
          id: record.id,
          source: 'record',
          field: priceMode,
          name: record.itemName,
          image: record.itemImage,
          character: record.itemCharacter,
          series: item ? item.series : '',
          seriesList: normalizeSeries(item),
          year: item ? item.year : '',
          category: item ? item.category : '',
          priceValue: value ? String(value) : '',
          priceText: value ? format.cny(value) : '未填'
        };
      });
      records = records.concat(
        customExportRecords('owned', 'price', '未填')
      );
    }

    let selectedYear = '';
    let selectedTheme = '';
    let selectedSeries = '';
    let yearOptions = [{ label: '全部年份', value: '' }];
    let themeOptions = [{ label: '全部主题', value: '' }];
    let seriesOptions = [{ label: '全部系列', value: '' }];
    let visibleRecords;

    if (seriesMode) {
      visibleRecords = records;
    } else {
      const tree = buildSeriesHierarchy(records);
      const years = sortHierarchyLabels(Object.keys(tree), true);
      selectedYear = this.data.selectedYear || '';
      if (selectedYear && years.indexOf(selectedYear) < 0) selectedYear = '';
      yearOptions = yearOptions.concat(
        years.map(function (year) {
          return { label: year, value: year };
        })
      );

      let themePool = [];
      if (selectedYear) {
        themePool = Object.keys(tree[selectedYear] || {});
      } else {
        Object.keys(tree).forEach(function (year) {
          Object.keys(tree[year]).forEach(function (theme) {
            if (themePool.indexOf(theme) < 0) themePool.push(theme);
          });
        });
      }
      const themes = sortHierarchyLabels(themePool, false);
      selectedTheme = this.data.selectedTheme || '';
      if (selectedTheme && themes.indexOf(selectedTheme) < 0) selectedTheme = '';
      themeOptions = themeOptions.concat(
        themes.map(function (theme) {
          return { label: theme, value: theme };
        })
      );

      const scopedSet = {};
      hierarchyScopedNames(tree, selectedYear, selectedTheme).forEach(function (name) {
        scopedSet[name] = true;
      });
      const scopedNames = layout.collectSeries(records).filter(function (name) {
        return !!scopedSet[name];
      });
      seriesOptions = seriesOptions.concat(
        scopedNames.map(function (name) {
          return { label: name, value: name };
        })
      );
      selectedSeries = this.data.selectedSeries || '';
      if (selectedSeries && scopedNames.indexOf(selectedSeries) < 0) selectedSeries = '';

      const filtering = !!(selectedYear || selectedTheme || selectedSeries);
      const allowedNames = !filtering
        ? null
        : selectedSeries
          ? [selectedSeries]
          : hierarchyScopedNames(tree, selectedYear, selectedTheme);
      visibleRecords = filterRecordsBySeriesNames(records, allowedNames);
    }

    visibleRecords = this.orderRecords(visibleRecords);
    const excluded = this._excluded || {};
    visibleRecords.forEach(function (entry) {
      entry.selected = !excluded[entry.key];
      entry.dragPassed = false;
    });
    const selectedCount = visibleRecords.filter(function (entry) {
      return entry.selected;
    }).length;
    const groupMode = meta.supportsGroup ? this.data.groupMode : 'none';
    const templateLabel = seriesMode
      ? this._seriesName || SERIES_TEMPLATE.name
      : meta.name;
    const groupLabel =
      (GROUP_MODES.filter(function (option) {
        return option.key === groupMode;
      })[0] || {}).label || '';
    const summaryParts = [templateLabel];
    if (!seriesMode && template === 'owned') summaryParts.push(priceLabel);
    if (!seriesMode) {
      summaryParts.push(
        [selectedYear, selectedTheme, selectedSeries].filter(Boolean).join(' / ') ||
          '全部系列'
      );
    }
    summaryParts.push(groupLabel);

    this._tempFile = '';
    this._signature = '';
    this.setData({
      records: records,
      visibleRecords: visibleRecords,
      groups: this.groupedRecords(visibleRecords, groupMode),
      typeOptions: buildTypeOptions(visibleRecords, this._typeOrder),
      selectedCount: selectedCount,
      seriesOptions: seriesOptions,
      selectedSeries: selectedSeries,
      selectedYear: selectedYear,
      selectedTheme: selectedTheme,
      yearOptions: yearOptions,
      themeOptions: themeOptions,
      yearIndex: optionIndexOf(yearOptions, selectedYear),
      themeIndex: optionIndexOf(themeOptions, selectedTheme),
      seriesIndex: optionIndexOf(seriesOptions, selectedSeries),
      settingsSummary: summaryParts.filter(Boolean).join(' · '),
      supportsGroup: meta.supportsGroup,
      pureMode: store.isPureMode(),
      templateName: templateLabel,
      priceLabel: priceLabel,
      priceMode: priceMode
    });
  },

  onToggleSettings: function () {
    this.setData({ settingsOpen: !this.data.settingsOpen });
  },

  onSelectTemplate: function (e) {
    this._excluded = {};
    this._orderKeys = [];
    this.setData({
      template: e.currentTarget.dataset.template,
      selectedYear: '',
      selectedTheme: '',
      selectedSeries: ''
    });
    this.refresh();
  },

  onYearChange: function (e) {
    const option = this.data.yearOptions[Number(e.detail.value) || 0] || { value: '' };
    this._excluded = {};
    this._orderKeys = [];
    this.setData({
      selectedYear: option.value || '',
      selectedTheme: '',
      selectedSeries: ''
    });
    this.refresh();
  },

  onThemeChange: function (e) {
    const option = this.data.themeOptions[Number(e.detail.value) || 0] || { value: '' };
    this._excluded = {};
    this._orderKeys = [];
    this.setData({
      selectedTheme: option.value || '',
      selectedSeries: ''
    });
    this.refresh();
  },

  onSeriesChange: function (e) {
    const option = this.data.seriesOptions[Number(e.detail.value) || 0] || { value: '' };
    this._excluded = {};
    this._orderKeys = [];
    this.setData({ selectedSeries: option.value || '' });
    this.refresh();
  },

  onSelectGroupMode: function (e) {
    this.setData({ groupMode: e.currentTarget.dataset.mode });
    this.refresh();
  },

  onSelectPriceMode: function (e) {
    this.setData({ priceMode: e.currentTarget.dataset.mode });
    this.refresh();
  },

  // 默认全部勾选；取消勾选的记录只留在预览里，不进入生成的长图。
  onToggleEntry: function (e) {
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    let next = null;
    this.data.visibleRecords.forEach(function (entry) {
      if (entry.key !== key) return;
      entry.selected = !entry.selected;
      next = entry.selected;
    });
    if (next === null) return;
    if (!this._excluded) this._excluded = {};
    if (next) delete this._excluded[key];
    else this._excluded[key] = true;
    this.syncSelection();
  },

  onSelectAll: function () {
    this._excluded = {};
    this.data.visibleRecords.forEach(function (entry) {
      entry.selected = true;
    });
    this.syncSelection();
  },

  // 点类型整类勾选 / 取消，已全选的类型再点一次即取消。
  onToggleType: function (e) {
    if (this._typeDrag) return;
    if (this._suppressTypeTapUntil && Date.now() < this._suppressTypeTapUntil) return;
    const label = e.currentTarget.dataset.label;
    if (!label) return;
    const entries = this.data.visibleRecords.filter(function (entry) {
      return entryCategory(entry) === label;
    });
    if (!entries.length) return;
    const allSelected = entries.every(function (entry) {
      return entry.selected !== false;
    });
    if (!this._excluded) this._excluded = {};
    const excluded = this._excluded;
    entries.forEach(function (entry) {
      entry.selected = !allSelected;
      if (allSelected) excluded[entry.key] = true;
      else delete excluded[entry.key];
    });
    this.syncSelection();
  },

  syncSelection: function (records) {
    const visible = records || this.data.visibleRecords;
    const selectedCount = visible.filter(function (entry) {
      return entry.selected;
    }).length;
    this._tempFile = '';
    this._signature = '';
    this.setData({
      visibleRecords: visible,
      groups: this.groupedRecords(visible, this.data.groupMode),
      selectedCount: selectedCount,
      typeOptions: buildTypeOptions(visible, this._typeOrder)
    });
  },

  touchPoint: function (e) {
    return (
      (e.touches && e.touches[0]) ||
      (e.changedTouches && e.changedTouches[0]) ||
      null
    );
  },

  setPageScrollLock: function (locked) {
    const next = locked ? 'overflow: hidden;' : '';
    if (this.data.pageStyle !== next) this.setData({ pageStyle: next });
  },

  measureScrollRange: function () {
    const that = this;
    if (typeof wx === 'undefined' || !wx.createSelectorQuery) return;
    wx.createSelectorQuery()
      .in(this)
      .select('.export-page')
      .boundingClientRect(function (rect) {
        const height = (rect && rect.height) || 0;
        that._maxScroll = Math.max(0, height - (that._windowHeight || 667));
      })
      .exec();
  },

  edgeScrollDir: function (clientY) {
    const height = this._windowHeight || 667;
    const edge = 72;
    if (clientY <= edge) return -1;
    if (clientY >= height - edge) return 1;
    return 0;
  },

  stopEdgeScroll: function () {
    if (this._edgeTimer) {
      clearInterval(this._edgeTimer);
      this._edgeTimer = null;
    }
    this._edgeDir = 0;
  },

  onPageTouchMove: function (e) {
    if (this._drag) this.onTileDragMove(e);
    else if (this._typeDrag) this.onTypeDragMove(e);
  },

  onPageTouchEnd: function (e) {
    if (this._drag) this.onTileDragEnd(e);
    else if (this._typeDrag) this.onTypeDragEnd(e);
  },

  onPageTouchCancel: function () {
    if (this._drag) this.onTileDragCancel();
    else if (this._typeDrag) this.onTypeDragCancel();
  },

  // 拖动到上下边缘才解除页面锁定并自动滚动，页面内部拖动时保持静止。
  startEdgeScroll: function (dir) {
    if (this._edgeDir === dir && this._edgeTimer) return;
    this.stopEdgeScroll();
    this._edgeDir = dir;
    this.setPageScrollLock(false);
    const that = this;
    this._edgeTimer = setInterval(function () {
      if (!that._drag) {
        that.stopEdgeScroll();
        return;
      }
      const max = that._maxScroll || 0;
      const next = Math.max(0, Math.min(max, (that._scrollTop || 0) + dir * 14));
      that._scrollTop = next;
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: next, duration: 0 });
      const drag = that._drag;
      if (!drag) return;
      const targetKey = that.dragTargetAt(
        drag.lastClientX || 0,
        (drag.lastClientY || 0) + next
      );
      if (targetKey && targetKey !== drag.key) that.previewTileMove(targetKey);
    }, 30);
  },

  // 分组排版时只允许命中同组卡片，避免拖动破坏分类结构。
  dragTargetAt: function (pageX, pageY) {
    if (!this._drag) return '';
    const drag = this._drag;
    const grouped = this.data.groupMode && this.data.groupMode !== 'none';
    const rect = dragSort.hitTest(
      this._dragRects || [],
      pageX,
      pageY,
      grouped
        ? function (item) {
            return item.groupKey === drag.groupKey;
          }
        : null
    );
    return rect ? rect.key : '';
  },

  // 拖动实时预览后，把固定几何格子重新映射到新的条目顺序，避免重复测量。
  remapDragRects: function (rects, records, groupKey) {
    const list = rects || [];
    const indexes = [];
    list.forEach(function (rect, index) {
      if (rect.groupKey === groupKey) indexes.push(index);
    });
    if (!indexes.length) return list;
    indexes.sort(function (a, b) {
      const ra = list[a];
      const rb = list[b];
      return ra.top - rb.top || ra.left - rb.left;
    });
    const member = {};
    indexes.forEach(function (index) {
      member[list[index].key] = true;
    });
    const orderedKeys = [];
    (records || []).forEach(function (entry) {
      if (member[entry.key]) orderedKeys.push(entry.key);
    });
    if (orderedKeys.length !== indexes.length) return list;
    const next = list.slice();
    indexes.forEach(function (index, slot) {
      next[index] = Object.assign({}, list[index], { key: orderedKeys[slot] });
    });
    return next;
  },

  remapTypeRects: function (rects, labels) {
    const list = rects || [];
    if (!list.length || list.length !== labels.length) return list;
    const indexes = [];
    for (let i = 0; i < list.length; i += 1) indexes.push(i);
    indexes.sort(function (a, b) {
      return list[a].top - list[b].top || list[a].left - list[b].left;
    });
    const next = list.slice();
    indexes.forEach(function (index, slot) {
      next[index] = Object.assign({}, list[index], { key: labels[slot] });
    });
    return next;
  },

  markPassedEntries: function (before, after, dragKey) {
    const beforeIndex = {};
    before.forEach(function (entry, index) {
      beforeIndex[entry.key] = index;
    });
    after.forEach(function (entry, index) {
      entry.dragPassed =
        entry.key !== dragKey &&
        beforeIndex[entry.key] !== undefined &&
        beforeIndex[entry.key] !== index;
    });
  },

  schedulePassedClear: function () {
    const that = this;
    if (this._passTimer) clearTimeout(this._passTimer);
    this._passTimer = setTimeout(function () {
      that._passTimer = null;
      const drag = that._drag;
      if (!drag) return;
      drag.preview.forEach(function (entry) {
        entry.dragPassed = false;
      });
      that.setData({
        visibleRecords: drag.preview,
        groups: that.groupedRecords(drag.preview, that.data.groupMode)
      });
    }, 260);
  },

  // 移动越过其他卡片时立即把预览顺序换成落点顺序；松手时直接提交当前预览。
  previewTileMove: function (targetKey) {
    const drag = this._drag;
    if (!drag || !targetKey || targetKey === drag.key) return;
    const before = drag.preview;
    const next = dragSort.moveByKey(before, drag.key, targetKey);
    if (sameOrder(before, next)) return;
    drag.preview = next;
    drag.lastTarget = targetKey;
    if (this._dragRects && this._dragRects.length) {
      this._dragRects = this.remapDragRects(this._dragRects, next, drag.groupKey);
    }
    this.markPassedEntries(before, next, drag.key);
    this.setData({
      visibleRecords: next,
      groups: this.groupedRecords(next, this.data.groupMode)
    });
    this.schedulePassedClear();
  },

  onTileLongPress: function (e) {
    if (this.data.generating) return;
    const key = e.currentTarget.dataset.key;
    if (!key) return;
    let entry = null;
    this.data.visibleRecords.forEach(function (item) {
      if (item.key === key) entry = item;
    });
    if (!entry) return;

    const touch = this.touchPoint(e);
    const x = touch ? touch.clientX : 0;
    const y = touch ? touch.clientY : 0;
    const base = this.data.visibleRecords.slice();
    base.forEach(function (item) {
      item.dragPassed = false;
    });
    this._drag = {
      key: key,
      groupKey: e.currentTarget.dataset.group || '',
      base: base,
      preview: base.slice(),
      lastTarget: key,
      lastMoveAt: 0,
      lastClientX: x,
      lastClientY: y
    };
    this._dragRects = [];
    this.setPageScrollLock(true);
    this.measureScrollRange();
    if (wx.vibrateShort) {
      wx.vibrateShort({ type: 'light', fail: function () {} });
    }
    this.setData({
      dragKey: key,
      dragOverKey: '',
      ghostX: x,
      ghostY: y,
      ghostImage: entry.image || '',
      ghostText: entry.character || '官图'
    });
    const that = this;
    dragSort.measureEntries(this, '.export-tile', function (rects) {
      if (!that._drag || that._drag.key !== key) return;
      that._dragRects = rects;
    });
  },

  onTileDragMove: function (e) {
    if (!this._drag) return;
    const touch = this.touchPoint(e);
    if (!touch) return;
    const drag = this._drag;
    drag.lastClientX = touch.clientX;
    drag.lastClientY = touch.clientY;
    const dir = this.edgeScrollDir(touch.clientY);
    if (dir) {
      this.startEdgeScroll(dir);
    } else {
      this.stopEdgeScroll();
      this.setPageScrollLock(true);
    }
    const target = this.dragTargetAt(touch.pageX, touch.pageY);
    if (target && target !== drag.key) this.previewTileMove(target);
    const now = Date.now();
    if (now - drag.lastMoveAt < 40) return;
    drag.lastMoveAt = now;
    this.setData({
      ghostX: touch.clientX,
      ghostY: touch.clientY
    });
  },

  onTileDragEnd: function (e) {
    if (!this._drag) return;
    const drag = this._drag;
    const touch = this.touchPoint(e);
    if (touch && !this._edgeDir) {
      const target = this.dragTargetAt(touch.pageX, touch.pageY);
      if (target && target !== drag.key) this.previewTileMove(target);
    }
    const preview = drag.preview.slice();
    this._drag = null;
    this._dragRects = [];
    if (this._passTimer) {
      clearTimeout(this._passTimer);
      this._passTimer = null;
    }
    this.stopEdgeScroll();
    this.setPageScrollLock(false);
    preview.forEach(function (entry) {
      entry.dragPassed = false;
    });
    this._orderKeys = preview.map(function (entry) {
      return entry.key;
    });
    this.setData({ dragKey: '', dragOverKey: '' });
    this.syncSelection(preview);
  },

  onTileDragCancel: function () {
    const drag = this._drag;
    const base = drag ? drag.base : this.data.visibleRecords;
    this._drag = null;
    this._dragRects = [];
    if (this._passTimer) {
      clearTimeout(this._passTimer);
      this._passTimer = null;
    }
    base.forEach(function (entry) {
      entry.dragPassed = false;
    });
    this.stopEdgeScroll();
    this.setPageScrollLock(false);
    this.setData({ dragKey: '', dragOverKey: '' });
    this.syncSelection(base);
  },

  onTypeLongPress: function (e) {
    if (this.data.generating) return;
    const label = e.currentTarget.dataset.label;
    if (!label) return;
    const touch = this.touchPoint(e);
    const x = touch ? touch.clientX : 0;
    const y = touch ? touch.clientY : 0;
    const baseOptions = this.data.typeOptions.map(function (option) {
      return Object.assign({}, option, { passed: false });
    });
    const baseRecords = this.data.visibleRecords.slice();
    baseRecords.forEach(function (entry) {
      entry.dragPassed = false;
    });
    this._typeDrag = {
      label: label,
      lastTarget: label,
      lastMoveAt: 0,
      rects: [],
      baseOptions: baseOptions,
      previewOptions: baseOptions.slice(),
      baseRecords: baseRecords
    };
    this.setPageScrollLock(true);
    this.measureScrollRange();
    if (wx.vibrateShort) {
      wx.vibrateShort({ type: 'light', fail: function () {} });
    }
    this.setData({
      typeDragKey: label,
      typeDragOverLabel: label,
      typeGhostX: x,
      typeGhostY: y
    });
    const that = this;
    dragSort.measureEntries(this, '.type-chip', function (rects) {
      if (!that._typeDrag || that._typeDrag.label !== label) return;
      that._typeDrag.rects = rects;
    });
  },

  scheduleTypePassedClear: function () {
    const that = this;
    if (this._typePassTimer) clearTimeout(this._typePassTimer);
    this._typePassTimer = setTimeout(function () {
      that._typePassTimer = null;
      const drag = that._typeDrag;
      if (!drag) return;
      drag.previewOptions = drag.previewOptions.map(function (option) {
        return Object.assign({}, option, { passed: false });
      });
      drag.baseRecords.forEach(function (entry) {
        entry.dragPassed = false;
      });
      that.setData({
        typeOptions: drag.previewOptions,
        visibleRecords: that.data.visibleRecords,
        groups: that.groupedRecords(
          that.data.visibleRecords,
          that.data.groupMode,
          drag.previewOptions.map(function (option) {
            return option.label;
          })
        )
      });
    }, 260);
  },

  // 类型拖动同样实时调整类型顺序和预览条目顺序。
  previewTypeMove: function (targetLabel) {
    const drag = this._typeDrag;
    if (!drag || !targetLabel || targetLabel === drag.label) return;
    const before = drag.previewOptions;
    const moved = dragSort.moveByKey(before, drag.label, targetLabel);
    if (sameOrder(before, moved)) return;
    const beforeIndex = {};
    before.forEach(function (option, index) {
      beforeIndex[option.label] = index;
    });
    const passed = {};
    const nextOptions = moved.map(function (option, index) {
      const isPassed =
        option.label !== drag.label &&
        beforeIndex[option.label] !== undefined &&
        beforeIndex[option.label] !== index;
      if (isPassed) passed[option.label] = true;
      return Object.assign({}, option, { passed: isPassed });
    });
    const labels = nextOptions.map(function (option) {
      return option.label;
    });
    drag.previewOptions = nextOptions;
    drag.lastTarget = targetLabel;
    if (drag.rects.length) {
      drag.rects = this.remapTypeRects(drag.rects, labels);
    }
    const nextVisible = this.sortByTypeOrder(drag.baseRecords, labels);
    nextVisible.forEach(function (entry) {
      entry.dragPassed = !!passed[entryCategory(entry)];
    });
    this.setData({
      typeOptions: nextOptions,
      visibleRecords: nextVisible,
      groups: this.groupedRecords(nextVisible, this.data.groupMode, labels)
    });
    this.scheduleTypePassedClear();
  },

  onTypeDragMove: function (e) {
    if (!this._typeDrag) return;
    const touch = this.touchPoint(e);
    if (!touch) return;
    const drag = this._typeDrag;
    const target = dragSort.hitTest(drag.rects, touch.pageX, touch.pageY, null);
    if (target && target.key !== drag.label) this.previewTypeMove(target.key);
    const now = Date.now();
    if (now - drag.lastMoveAt < 40) return;
    drag.lastMoveAt = now;
    this.setData({
      typeGhostX: touch.clientX,
      typeGhostY: touch.clientY
    });
  },

  onTypeDragEnd: function (e) {
    if (!this._typeDrag) return;
    const drag = this._typeDrag;
    const touch = this.touchPoint(e);
    if (touch && drag.rects.length) {
      const target = dragSort.hitTest(drag.rects, touch.pageX, touch.pageY, null);
      if (target && target.key !== drag.label) this.previewTypeMove(target.key);
    }
    const labels = drag.previewOptions.map(function (option) {
      return option.label;
    });
    const baseLabels = drag.baseOptions.map(function (option) {
      return option.label;
    });
    const changed = labels.join('\u0001') !== baseLabels.join('\u0001');
    const baseRecords = drag.baseRecords;
    this._typeDrag = null;
    if (this._typePassTimer) {
      clearTimeout(this._typePassTimer);
      this._typePassTimer = null;
    }
    this._suppressTypeTapUntil = Date.now() + 400;
    this.setPageScrollLock(false);
    baseRecords.forEach(function (entry) {
      entry.dragPassed = false;
    });
    if (changed) {
      this._typeOrder = labels;
      const nextVisible = this.sortByTypeOrder(baseRecords, labels);
      this._orderKeys = nextVisible.map(function (entry) {
        return entry.key;
      });
      this.setData({ typeDragKey: '', typeDragOverLabel: '' });
      this.syncSelection(nextVisible);
      return;
    }
    this.setData({ typeDragKey: '', typeDragOverLabel: '' });
    this.syncSelection(baseRecords);
  },

  onTypeDragCancel: function () {
    const drag = this._typeDrag;
    const baseRecords = drag ? drag.baseRecords : this.data.visibleRecords;
    this._typeDrag = null;
    if (this._typePassTimer) {
      clearTimeout(this._typePassTimer);
      this._typePassTimer = null;
    }
    baseRecords.forEach(function (entry) {
      entry.dragPassed = false;
    });
    this.setPageScrollLock(false);
    this.setData({ typeDragKey: '', typeDragOverLabel: '' });
    this.syncSelection(baseRecords);
  },

  sortByTypeOrder: function (records, order) {
    const rank = {};
    (order || []).forEach(function (label, index) {
      rank[label] = index;
    });
    const fallback = (order || []).length;
    return (records || [])
      .map(function (entry, index) {
        return { entry: entry, index: index };
      })
      .sort(function (a, b) {
        const labelA = entryCategory(a.entry);
        const labelB = entryCategory(b.entry);
        const rankA =
          rank[labelA] !== undefined ? rank[labelA] : fallback + categoryRank(labelA);
        const rankB =
          rank[labelB] !== undefined ? rank[labelB] : fallback + categoryRank(labelB);
        if (rankA !== rankB) return rankA - rankB;
        return a.index - b.index;
      })
      .map(function (item) {
        return item.entry;
      });
  },

  noop: function () {},

  // 价格输入框失焦或确认即保存，台账与预览同步刷新。
  onPriceCommit: function (e) {
    const id = e.currentTarget.dataset.id;
    const source = e.currentTarget.dataset.source;
    const field = e.currentTarget.dataset.field;
    const raw = String(e.detail.value || '').trim();
    let value = raw ? Number(raw) : 0;
    if (!isFinite(value) || value < 0) value = 0;
    value = Math.round(value * 100) / 100;

    if (source === 'item') return;
    if (source === 'favorite') {
      if (store.getFavoriteBudget(id) === value) return;
      store.setFavoriteBudget(id, value);
    } else if (source === 'custom') {
      const item = store.getCustomItem(id);
      if (!item || Number(item.price || 0) === value) return;
      store.updateCustomItem(id, { name: item.name, price: value });
    } else {
      const record = store.getRecord(id);
      if (!record || Number(record[field] || 0) === value) return;
      record[field] = value;
      store.saveRecord(record);
    }
    this.refresh();
  },

  onTogglePrice: function (e) {
    this.setData({ showPrice: e.detail.value });
    this._tempFile = '';
  },

  onToggleNickname: function (e) {
    this.setData({ showNickname: e.detail.value });
  },

  getCanvasNode: function (attempt) {
    const that = this;
    const tries = attempt || 0;
    return new Promise(function (resolve, reject) {
      wx.createSelectorQuery()
        .in(that)
        .select('#exportCanvas')
        .fields({ node: true, size: true })
        .exec(function (res) {
          const node = res && res[0] && res[0].node;
          if (node) {
            resolve(node);
            return;
          }
          if (tries < 3) {
            setTimeout(function () {
              that.getCanvasNode(tries + 1).then(resolve, reject);
            }, 100);
            return;
          }
          reject(new Error('画布初始化失败，请重新进入页面'));
        });
    });
  },

  canvasToFile: function (canvas) {
    const that = this;
    return new Promise(function (resolve, reject) {
      wx.canvasToTempFilePath(
        {
          canvas: canvas,
          x: 0,
          y: 0,
          width: canvas.width,
          height: canvas.height,
          destWidth: canvas.width,
          destHeight: canvas.height,
          fileType: 'png',
          quality: 1,
          success: function (res) {
            resolve(res.tempFilePath);
          },
          fail: reject
        },
        that
      );
    });
  },

  generate: function (action) {
    const that = this;
    if (this.data.generating) return;
    const all = this.data.visibleRecords;
    const records = all.filter(function (entry) {
      return entry.selected !== false;
    });
    if (!all.length) {
      wx.showToast({ title: '当前筛选没有记录', icon: 'none' });
      return;
    }
    if (!records.length) {
      wx.showToast({ title: '请至少勾选一条记录', icon: 'none' });
      return;
    }
    const signature = this.signature();
    if (this._tempFile && this._signature === signature) {
      this.finishGenerate(action, this._tempFile);
      return;
    }

    const showPrice = this.data.showPrice && !this.data.pureMode;
    const groups = this.groupedRecords(records, this.data.groupMode);
    const measured = layout.measureLayout(groups, { showPrice: showPrice });
    const metrics = measured.metrics;
    const scale = Math.min(
      2,
      MAX_CANVAS_SIDE / metrics.width,
      MAX_CANVAS_SIDE / measured.height
    );
    if (!isFinite(scale) || scale < MIN_SCALE) {
      wx.showModal({
        title: '记录太多',
        content: this.data.seriesMode
          ? '该系列单品太多，长图会超过画布上限，请按类型取消勾选后再导出。'
          : '长图会超过画布上限，请先选择一个系列再导出。',
        showCancel: false
      });
      return;
    }

    this._signature = signature;
    this._tempFile = '';
    this.setData({ generating: true });
    wx.showLoading({ title: '生成长图中', mask: true });

    this.getCanvasNode(0)
      .then(function (canvas) {
        canvas.width = Math.round(metrics.width * scale);
        canvas.height = Math.round(measured.height * scale);
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        return loadImages(canvas, records).then(function (images) {
          const withImage = records.filter(function (entry) {
            return !!entry.image;
          }).length;
          const missing = records.filter(function (entry) {
            return entry.image && !images[entry.image];
          }).length;
          // 全部商品图都加载失败时，继续生成的只是一张占位图，直接提示原因。
          if (withImage > 0 && missing === withImage) {
            throw new Error(
              '商品图全部加载失败。请把 COS 域名加入小程序后台的 downloadFile 合法域名；' +
                '开发者工具中请勾选「不校验合法域名、web-view、TLS 版本以及 HTTPS 证书」。'
            );
          }
          drawLongImage(ctx, measured, images, {
            templateName: that.data.templateName,
            priceLabel: that.data.priceLabel,
            count: records.length
          });
          // 部分机型刚画完立刻导出会拿到空白图，留一帧再生成。
          return new Promise(function (resolve) {
            setTimeout(resolve, 30);
          }).then(function () {
            return that.canvasToFile(canvas);
          });
        });
      })
      .then(function (tempFilePath) {
        that._tempFile = tempFilePath;
        that.setData({ generating: false });
        wx.hideLoading();
        that.finishGenerate(action, tempFilePath);
      })
      .catch(function (err) {
        that._signature = '';
        that.setData({ generating: false });
        wx.hideLoading();
        console.error('[export] 生成失败', err);
        wx.showModal({
          title: '生成失败',
          content:
            (err && (err.errMsg || err.message)) ||
            (that.data.seriesMode
              ? '请重试，或按类型取消部分单品后重新生成。'
              : '请重试，记录较多时请先选择一个系列。'),
          showCancel: false
        });
      });
  },

  finishGenerate: function (action, tempFilePath) {
    if (action === 'preview') {
      wx.previewImage({ urls: [tempFilePath], current: tempFilePath });
      return;
    }
    wx.saveImageToPhotosAlbum({
      filePath: tempFilePath,
      success: function () {
        wx.showToast({ title: '已保存到相册', icon: 'success' });
      },
      fail: function (err) {
        const message = (err && err.errMsg) || '';
        if (/auth|deny|permission|authorize/i.test(message)) {
          wx.showModal({
            title: '需要相册权限',
            content: '请在设置中允许保存到相册，或先用「预览长图」长按保存。',
            confirmText: '去设置',
            success: function (res) {
              if (res.confirm) wx.openSetting();
            }
          });
          return;
        }
        // 模拟器或接口受限时回退到预览，保证一定能看到生成结果。
        wx.previewImage({ urls: [tempFilePath], current: tempFilePath });
        wx.showToast({ title: '已生成，可长按保存', icon: 'none' });
      }
    });
  },

  onGenerate: function () {
    this.generate('save');
  },

  onPreview: function () {
    this.generate('preview');
  }
});
