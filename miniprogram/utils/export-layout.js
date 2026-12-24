// 导出长图的纯布局计算：不依赖 wx / store，可在 Node 里直接测试。
// 逻辑宽度固定 750，四列网格；页面只按 tiles 坐标绘制。

const CATEGORY_ORDER = require('../data/user-categories');

const LAYOUT = {
  width: 750,
  padding: 36,
  cols: 4,
  gap: 14,
  headerH: 170,
  footerH: 120,
  groupTitleH: 52,
  groupGap: 24,
  rowGap: 20,
  cardPad: 8,
  imageGap: 6,
  nameH: 30,
  priceH: 36
};

function naturalCompare(a, b) {
  const left = String(a == null ? '' : a);
  const right = String(b == null ? '' : b);
  const re = /(\d+|\D+)/g;
  const la = left.match(re) || [];
  const lb = right.match(re) || [];
  const len = Math.min(la.length, lb.length);
  for (let i = 0; i < len; i += 1) {
    const x = la[i];
    const y = lb[i];
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) {
      const diff = Number(x) - Number(y);
      if (diff) return diff;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  if (la.length !== lb.length) return la.length - lb.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

function bucketOf(value, fallback) {
  const text = String(value == null ? '' : value).trim();
  return text || fallback;
}

function isMissingTitle(title) {
  return !title || title.indexOf('未') === 0;
}

// 按类型分组时与后台「类型管理」顺序一致，未分类最后。
function categoryRank(title) {
  if (title === '未分类') return CATEGORY_ORDER.length + 1;
  const index = CATEGORY_ORDER.indexOf(title);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

function sortTitles(titles, mode, options) {
  const order =
    options && Array.isArray(options.categoryOrder) && options.categoryOrder.length
      ? options.categoryOrder
      : null;
  function titleRank(title) {
    if (order) {
      const index = order.indexOf(title);
      if (index >= 0) return index;
      return order.length + categoryRank(title);
    }
    return categoryRank(title);
  }
  return titles.slice().sort(function (a, b) {
    if (mode === 'category') {
      const rank = titleRank(a) - titleRank(b);
      if (rank) return rank;
      return naturalCompare(a, b);
    }
    if (mode === 'year') {
      const na = Number(a);
      const nb = Number(b);
      const aNum = isFinite(na) && a !== '未标年份';
      const bNum = isFinite(nb) && b !== '未标年份';
      if (aNum && bNum && na !== nb) return nb - na;
      if (aNum !== bNum) return aNum ? -1 : 1;
    }
    const missA = isMissingTitle(a);
    const missB = isMissingTitle(b);
    if (missA !== missB) return missA ? 1 : -1;
    return naturalCompare(a, b);
  });
}

// 同一系列同一类型排在一起；空值各归各的兜底分组。
function groupRecords(records, mode, options) {
  const list = (records || []).slice();
  if (mode === 'none' || !mode) {
    return [{ key: 'all', title: '', items: list }];
  }

  const groups = {};
  list.forEach(function (entry) {
    let title;
    if (mode === 'seriesType') {
      title =
        bucketOf(entry.series, '未归系列') +
        ' · ' +
        bucketOf(entry.category, '未分类');
    } else if (mode === 'category') {
      title = bucketOf(entry.category, '未分类');
    } else if (mode === 'character') {
      title = bucketOf(entry.character, '未标角色');
    } else if (mode === 'year') {
      title = entry.year ? String(entry.year) : '未标年份';
    } else {
      title = bucketOf(entry.series, '未归系列');
    }
    if (!groups[title]) groups[title] = [];
    groups[title].push(entry);
  });

  return sortTitles(Object.keys(groups), mode, options).map(function (title) {
    return {
      key: mode + '-' + title,
      title: title,
      items: groups[title]
    };
  });
}

// 一个单品可能绑定多个系列；导出筛选时按全部绑定系列判断。
function seriesOf(entry) {
  const names = entry && entry.seriesList;
  const list = Array.isArray(names) ? names.filter(Boolean) : [];
  if (list.length) return list;
  const single = entry && entry.series ? String(entry.series) : '';
  return single ? [single] : [];
}

function collectSeries(records) {
  const seen = {};
  (records || []).forEach(function (entry) {
    seriesOf(entry).forEach(function (name) {
      if (!seen[name]) seen[name] = true;
    });
  });
  return Object.keys(seen).sort(naturalCompare);
}

function filterBySeries(records, series) {
  if (!series) return (records || []).slice();
  return (records || []).filter(function (entry) {
    return seriesOf(entry).indexOf(series) >= 0;
  });
}

function metricsFor(options) {
  const showPrice = !!(options && options.showPrice);
  const tileW =
    (LAYOUT.width - LAYOUT.padding * 2 - LAYOUT.gap * (LAYOUT.cols - 1)) /
    LAYOUT.cols;
  const imageSize = tileW - LAYOUT.cardPad * 2;
  const cardH =
    LAYOUT.cardPad * 2 +
    imageSize +
    LAYOUT.imageGap +
    LAYOUT.nameH +
    (showPrice ? LAYOUT.priceH : 0);
  return {
    width: LAYOUT.width,
    padding: LAYOUT.padding,
    cols: LAYOUT.cols,
    gap: LAYOUT.gap,
    headerH: LAYOUT.headerH,
    footerH: LAYOUT.footerH,
    groupTitleH: LAYOUT.groupTitleH,
    groupGap: LAYOUT.groupGap,
    rowGap: LAYOUT.rowGap,
    cardPad: LAYOUT.cardPad,
    imageGap: LAYOUT.imageGap,
    nameH: LAYOUT.nameH,
    priceH: showPrice ? LAYOUT.priceH : 0,
    showPrice: showPrice,
    tileW: tileW,
    imageSize: imageSize,
    cardH: cardH
  };
}

// 返回可直接绘制的坐标：每组标题、网格起点、每张卡片的 x/y/w/h。
function measureLayout(groups, options) {
  const m = metricsFor(options);
  let y = m.headerH;
  const laidOut = (groups || []).map(function (group) {
    const titleH = group.title ? m.groupTitleH : 0;
    const rows = Math.max(1, Math.ceil(group.items.length / m.cols));
    const startY = y;
    const gridY = y + titleH;
    const tiles = group.items.map(function (entry, index) {
      const row = Math.floor(index / m.cols);
      const col = index % m.cols;
      return {
        entry: entry,
        x: m.padding + col * (m.tileW + m.gap),
        y: gridY + row * (m.cardH + m.rowGap),
        w: m.tileW,
        h: m.cardH
      };
    });
    const height = titleH + rows * m.cardH + (rows - 1) * m.rowGap;
    y = startY + height + m.groupGap;
    return {
      key: group.key,
      title: group.title,
      titleY: startY + 34,
      titleH: titleH,
      gridY: gridY,
      rows: rows,
      height: height,
      tiles: tiles
    };
  });

  const contentBottom = laidOut.length
    ? laidOut[laidOut.length - 1].gridY +
      (laidOut[laidOut.length - 1].rows - 1) * (m.cardH + m.rowGap) +
      m.cardH
    : m.headerH;
  const footerY = contentBottom + 40;
  return {
    width: m.width,
    height: footerY + m.footerH,
    footerY: footerY,
    metrics: m,
    groups: laidOut
  };
}

module.exports = {
  LAYOUT: LAYOUT,
  naturalCompare: naturalCompare,
  groupRecords: groupRecords,
  collectSeries: collectSeries,
  filterBySeries: filterBySeries,
  metricsFor: metricsFor,
  measureLayout: measureLayout
};
