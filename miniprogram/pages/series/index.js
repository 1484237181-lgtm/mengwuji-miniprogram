const store = require('../../services/store');
const format = require('../../utils/format');
const CATEGORY_ORDER = require('../../data/user-categories');

const CHARACTER_LABELS = {
  全部: '全部',
  熊哥: '熊哥',
  熊妹: '熊妹',
  茶小熊: '熊弟',
  鼻孔鸡: '鼻孔鸡'
};

const ACTIVITY_TYPE_LABELS = {
  event: '活动',
  limited: '快闪店',
  collab: '联名',
  prize: '景品',
  license: '授权',
  store: '门店限定'
};

function unique(list) {
  var out = [];
  list.forEach(function (value) {
    if (value && out.indexOf(value) < 0) out.push(value);
  });
  return out;
}

// 系列归属的全部主题：历年专题 + 自定义主题 + 各专区主题。
function allThemeLabels(series) {
  var labels = [series.topicName, series.customTheme];
  var map = series.themeByType || {};
  Object.keys(map).forEach(function (type) {
    labels.push(map[type]);
  });
  return unique(
    labels.map(function (label) {
      return String(label || '').trim();
    })
  );
}

function releaseKey(item) {
  return (
    item.year * 10000 + (item.releaseMonth || 0) * 100 + (item.releaseDay || 0)
  );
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

function gradeRank(label) {
  if (!label) return 3;
  return /最终赏|ラスト|last\s*one/i.test(label) ? 2 : 1;
}

function categoryRank(name) {
  if (name === '未分类') return CATEGORY_ORDER.length + 1;
  var index = CATEGORY_ORDER.indexOf(name);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

function groupByCategory(list) {
  var groups = [];
  var map = {};
  list.forEach(function (item) {
    var name = String(item.category || '').trim() || '未分类';
    if (!map[name]) {
      map[name] = {
        key: name,
        label: name,
        rank: categoryRank(name),
        items: []
      };
      groups.push(map[name]);
    }
    map[name].items.push(item);
  });
  groups.sort(function (a, b) {
    return a.rank - b.rank || naturalCompare(a.label, b.label);
  });
  groups.forEach(function (group, index) {
    group.anchor = 'category-' + index;
    group.metaText = group.items.length + ' 件';
  });
  return groups;
}

function groupByPrizeGrade(list) {
  var groups = [];
  var map = {};
  list.forEach(function (item) {
    var grade = String(item.prizeGrade || '').trim();
    var key = grade || '__none__';
    if (!map[key]) {
      map[key] = {
        key: key,
        label: grade || '其他赏级',
        rank: gradeRank(grade),
        items: []
      };
      groups.push(map[key]);
    }
    map[key].items.push(item);
  });
  groups.sort(function (a, b) {
    return a.rank - b.rank || naturalCompare(a.label, b.label);
  });
  groups.forEach(function (group, index) {
    var owned = 0;
    group.items.forEach(function (item) {
      if (item.isOwned) owned += 1;
    });
    var total = group.items.length;
    group.anchor = 'grade-' + index;
    group.ownedCount = owned;
    group.total = total;
    group.percent = total ? Math.round((owned / total) * 100) : 0;
    group.metaText = total + ' 件 · 已拥有 ' + owned + '/' + total;
  });
  return groups;
}

Page({
  data: {
    series: null,
    displayTitle: '',
    displaySub: '',
    banners: [],
    years: [],
    keyword: '',
    character: '全部',
    characterIndex: 0,
    characterOptions: ['全部'],
    category: '全部',
    categoryIndex: 0,
    categoryOptions: ['全部'],
    hasFilter: false,
    isLottery: false,
    isActivity: false,
    seriesInfo: null,
    filterSheet: '',
    filterSheetTitle: '',
    filterSheetOptions: [],
    filterSheetValue: '',
    seriesThemes: [],
    collectionProgress: { owned: 0, total: 0, percent: 0, text: '0/0' },
    groupModeText: '按类型分组',
    itemGroups: [],
    total: 0,
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onLoad: function (options) {
    if (options.topicId) {
      wx.redirectTo({
        url: '/pages/topic-series/index?topicId=' + options.topicId
      });
      return;
    }
    var series = store.getSeries(options.id);
    if (!series) {
      wx.showToast({ title: '系列不存在', icon: 'none' });
      return;
    }
    wx.setNavigationBarTitle({ title: series.name });
    var zones =
      series.productTypes && series.productTypes.length
        ? series.productTypes
        : [series.productType];
    var activityTypes = zones.filter(function (type) {
      return !!ACTIVITY_TYPE_LABELS[type];
    });
    this.seriesId = series.id;
    this.isLottery = zones.indexOf('lottery') >= 0;
    this.isActivity = activityTypes.length > 0;
    this.activityTypeText = activityTypes
      .map(function (type) {
        return ACTIVITY_TYPE_LABELS[type];
      })
      .join(' / ');
    this.allItems = store.getSeriesItems(series.id).map(function (item) {
      return store.decorateItem(item);
    });

    var years = unique(
      this.allItems.map(function (item) {
        return String(item.year);
      })
    ).sort(function (a, b) {
      return Number(b) - Number(a);
    });
    var characters = unique(
      this.allItems.map(function (item) {
        return item.character;
      })
    );
    var categories = unique(
      this.allItems.map(function (item) {
        return item.category;
      })
    ).sort(function (a, b) {
      return categoryRank(a) - categoryRank(b) || naturalCompare(a, b);
    });
    var characterOptions = ['全部'].concat(characters);
    this.characterValues = characterOptions;
    // 系列顶部只轮播海报：第一张是系列海报，之后是后台手动上传的附加海报。
    var banners = [];
    if (series.image) {
      banners.push({
        id: '',
        image: series.image,
        title: series.name,
        subtitle: series.year + ' · 系列海报'
      });
    }
    (series.posters || []).forEach(function (url) {
      if (!url || url === series.image) return;
      banners.push({
        id: '',
        image: url,
        title: series.name,
        subtitle: '系列海报'
      });
    });

    var seriesThemes = allThemeLabels(series);
    var seriesTypeText = '普通商品';
    if (this.isLottery) {
      var lotteryLine = String(series.lotteryLine || '').trim();
      seriesTypeText = lotteryLine ? '抽赏 · ' + lotteryLine : '抽赏';
    } else if (this.isActivity) {
      seriesTypeText = this.activityTypeText || '活动';
    }
    var seriesPartText = String(
      (this.isLottery ? series.lotteryPart || series.seriesPart : series.seriesPart) || ''
    ).trim();
    this.setData({
      series: series,
      displayTitle: series.name,
      displaySub: series.nameJa || '',
      banners: banners,
      years: years,
      characterOptions: characterOptions.map(function (name) {
        return CHARACTER_LABELS[name] || name;
      }),
      characterValues: characterOptions,
      categoryOptions: ['全部'].concat(categories),
      isLottery: this.isLottery,
      isActivity: this.isActivity,
      seriesInfo: {
        type: seriesTypeText,
        year: series.year ? String(series.year) : '',
        part: seriesPartText
      },
      seriesThemes: seriesThemes,
      groupModeText: this.isLottery ? '按赏级分组' : '按类型分组',
      collectionProgress: store.getSeriesProgress(series.id)
    });
    this.refresh();
  },

  onShow: function () {
    if (!this.seriesId) return;
    this.allItems = store.getSeriesItems(this.seriesId).map(function (item) {
      return store.decorateItem(item);
    });
    this.refresh();
  },

  refresh: function () {
    var d = this.data;
    var kw = (d.keyword || '').trim().toLowerCase();
    var list = this.allItems.slice();

    if (kw) {
      list = list.filter(function (item) {
        var haystack = [
          item.name,
          item.nameJa,
          item.itemNo,
          item.series,
          (item.seriesNames || []).join(' '),
          item.character,
          item.category,
          (item.tags || []).join(' ')
        ]
          .join(' ')
          .toLowerCase();
        return haystack.indexOf(kw) >= 0;
      });
    }
    if (d.character !== '全部') {
      list = list.filter(function (item) {
        return item.character === d.character;
      });
    }
    if (d.category !== '全部') {
      list = list.filter(function (item) {
        return item.category === d.category;
      });
    }

    list.sort(function (a, b) {
      return releaseKey(b) - releaseKey(a);
    });

    var entries = list.map(function (item) {
      return Object.assign({}, item, {
        priceText: format.jpy(item.priceJpy)
      });
    });
    var itemGroups = this.isLottery
      ? groupByPrizeGrade(entries)
      : groupByCategory(entries);

    this.setData({
      itemGroups: itemGroups,
      collectionProgress: store.getSeriesProgress(this.seriesId),
      total: entries.length,
      hasFilter: !!(
        d.keyword ||
        d.character !== '全部' ||
        d.category !== '全部'
      )
    });
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value });
    this.refresh();
  },

  onClearSearch: function () {
    this.setData({ keyword: '' });
    this.refresh();
  },

  onFilterChange: function (e) {
    var field = e.currentTarget.dataset.field;
    var index = Number(e.detail.value);
    var patch = {};

    if (field === 'character') {
      patch.characterIndex = index;
      var label = this.data.characterOptions[index];
      var name = '全部';
      Object.keys(CHARACTER_LABELS).forEach(function (key) {
        if (CHARACTER_LABELS[key] === label) name = key;
      });
      patch.character = name;
    } else if (field === 'category') {
      patch.categoryIndex = index;
      patch.category = this.data.categoryOptions[index];
    }

    this.setData(patch);
    this.refresh();
  },

  onResetFilters: function () {
    this.setData({
      keyword: '',
      character: '全部',
      characterIndex: 0,
      category: '全部',
      categoryIndex: 0
    });
    this.refresh();
  },

  openFilterSheet: function (e) {
    var field = e.currentTarget.dataset.field;
    if (field !== 'character' && field !== 'category') return;
    var options;
    var value;
    if (field === 'character') {
      options = (this.data.characterValues || ['全部']).map(function (name) {
        return { value: name, label: CHARACTER_LABELS[name] || name };
      });
      value = this.data.character;
    } else {
      options = this.data.categoryOptions.map(function (name) {
        return { value: name, label: name };
      });
      value = this.data.category;
    }
    this.setData({
      filterSheet: field,
      filterSheetTitle: field === 'character' ? '选择角色' : '选择类型',
      filterSheetOptions: options,
      filterSheetValue: value
    });
  },

  closeFilterSheet: function () {
    this.setData({ filterSheet: '' });
  },

  onPickFilterOption: function (e) {
    var value = e.currentTarget.dataset.value;
    var field = this.data.filterSheet;
    if (field === 'character') {
      this.setData({
        character: value,
        characterIndex: Math.max(
          0,
          (this.data.characterValues || ['全部']).indexOf(value)
        ),
        filterSheet: ''
      });
    } else if (field === 'category') {
      this.setData({
        category: value,
        categoryIndex: Math.max(0, this.data.categoryOptions.indexOf(value)),
        filterSheet: ''
      });
    } else {
      return;
    }
    this.refresh();
  },

  noop: function () {},

  onToggleFavorite: function (e) {
    var id = e.currentTarget.dataset.id;
    var added = store.toggleFavorite(id);
    this.allItems = this.allItems.map(function (item) {
      if (item.id !== id) return item;
      return Object.assign({}, item, { isFavorite: added });
    });
    this.refresh();
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  goDetail: function (e) {
    wx.navigateTo({
      url: '/pages/item-detail/index?id=' + e.currentTarget.dataset.id
    });
  },

  onBannerTap: function (e) {
    var id = e.currentTarget.dataset.id;
    if (id) this.goDetail({ currentTarget: { dataset: { id: id } } });
  },

  goTheme: function (e) {
    var theme = e.currentTarget.dataset.theme;
    if (!theme) return;
    var topic = store.getTopicByTheme(theme);
    if (topic) {
      wx.navigateTo({
        url: '/pages/topic-series/index?topicId=' + topic.id
      });
      return;
    }
    wx.navigateTo({
      url: '/pages/topic-series/index?theme=' + encodeURIComponent(theme)
    });
  },

  // 整条系列导出：不依赖个人台账，导出该系列全部单品。
  onExportSeries: function () {
    if (!this.seriesId) return;
    wx.navigateTo({
      url: '/pages/export/index?seriesId=' + encodeURIComponent(this.seriesId)
    });
  }
});
