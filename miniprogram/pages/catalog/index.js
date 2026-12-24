const store = require('../../services/store');
const format = require('../../utils/format');
const CATEGORY_ORDER = require('../../data/user-categories');

const SORT_VALUES = ['latest', 'oldest', 'name'];
const SORT_LABELS = ['最新发售', '最旧发售', '名称排序'];
// 图鉴单品一次只渲染一页，滑到底再追加，避免整库 setData 超过 1MB 限制。
const PAGE_SIZE = 40;

// 角色图标取自 San-X 官方角色页与 stay with me 专题壁纸，仅用于角色快捷筛选；
// 已放进代码包，不再依赖远程域名/网络，离线也能显示；
// 加载失败时仍回退到 CSS 头像。
// 按角色管理里的固定 id 对应头像，改名后头像和名称仍能对上。
const AVATAR_KEYS = {
  1: 'rink',
  2: 'kori',
  3: 'chairoi',
  4: 'chick'
};

// 兼容没有 characters 字段的旧缓存快照，按角色名匹配默认头像。
const AVATAR_NAME_KEYS = {
  轻松熊: 'rink',
  熊哥: 'rink',
  小白熊: 'kori',
  熊妹: 'kori',
  茶小熊: 'chairoi',
  鼻孔鸡: 'chick'
};

function avatarUrl(key) {
  return key ? '/assets/avatars/' + key + '.png' : '';
}

function avatarKey(entry) {
  return AVATAR_KEYS[entry.id] || AVATAR_NAME_KEYS[entry.name] || '';
}

function characterCounts(items) {
  var counts = {};
  items.forEach(function (item) {
    [item.character].concat(item.characters || []).forEach(function (value) {
      String(value || '')
        .split(/[,，、]/)
        .forEach(function (name) {
          name = name.trim();
          if (name) counts[name] = (counts[name] || 0) + 1;
        });
    });
  });
  return counts;
}

// 角色筛选项以后台「角色管理」的当前名称为准，并只保留图鉴里实际有单品的角色，
// 避免改名后残留旧名称或选到空结果。
function buildCharacterData(items) {
  var counts = characterCounts(items);
  var configured = store
    .getCharacters()
    .filter(function (entry) {
      return entry && entry.name && counts[entry.name];
    });
  var activeNames = [];
  configured.forEach(function (entry) {
    if (activeNames.indexOf(entry.name) < 0) activeNames.push(entry.name);
  });
  Object.keys(counts).forEach(function (name) {
    if (activeNames.indexOf(name) < 0) activeNames.push(name);
  });

  var quick = [];
  configured.forEach(function (entry) {
    var key = avatarKey(entry);
    if (quick.length >= 4 || !key) return;
    if (
      quick.some(function (item) {
        return item.name === entry.name;
      })
    ) {
      return;
    }
    quick.push({ name: entry.name, key: key });
  });
  activeNames.forEach(function (name) {
    if (quick.length >= 4) return;
    if (
      quick.some(function (item) {
        return item.name === name;
      })
    ) {
      return;
    }
    quick.push({ name: name, key: AVATAR_NAME_KEYS[name] || '' });
  });

  var characters = [
    { name: '全部', label: '全部', key: 'all', avatar: avatarUrl('all') }
  ].concat(
    quick.map(function (entry) {
      return {
        name: entry.name,
        label: entry.name,
        key: entry.key,
        avatar: avatarUrl(entry.key)
      };
    })
  );
  var characterOptions = ['全部'].concat(activeNames);
  return {
    characters: characters,
    characterOptions: characterOptions,
    characterLabels: characterOptions.slice()
  };
}

function unique(list) {
  var out = [];
  list.forEach(function (value) {
    if (value && out.indexOf(value) < 0) out.push(value);
  });
  return out;
}

// 与系列详情页一致：按后台「类型管理」顺序，未知类型排在后面。
function categoryRank(name) {
  if (name === '未分类') return CATEGORY_ORDER.length + 1;
  var index = CATEGORY_ORDER.indexOf(name);
  return index >= 0 ? index : CATEGORY_ORDER.length;
}

function decorate(item) {
  return Object.assign({}, store.decorateItem(item), {
    priceText: format.jpy(item.priceJpy)
  });
}

// 只把卡片模板用到的字段放进 data，减少逻辑层到渲染层的数据量。
function toCard(item) {
  return {
    id: item.id,
    name: item.name,
    series: item.series,
    year: item.year,
    priceText: item.priceText,
    image: item.image,
    isFavorite: !!item.isFavorite,
    isOwned: !!item.isOwned,
    isPending: !!item.isPending,
    isPlaceholder: !!item.isPlaceholder,
    isDemo: !!item.isDemo
  };
}

Page({
  data: {
    keyword: '',
    character: '全部',
    characterIndex: 0,
    characterOptions: ['全部'],
    characterLabels: ['全部'],
    characters: [
      { name: '全部', label: '全部', key: 'all', avatar: avatarUrl('all') }
    ],
    series: '全部',
    category: '全部',
    categoryIndex: 0,
    categoryOptions: ['全部'],
    year: '全部',
    yearIndex: 0,
    yearOptions: ['全部'],
    sortBy: 'latest',
    sortIndex: 0,
    sortOptions: SORT_LABELS,
    ownership: 'all',
    ownershipOptions: [
      { key: 'all', label: '全部' },
      { key: 'owned', label: '已拥有' },
      { key: 'unowned', label: '未拥有' }
    ],
    hasFilter: false,
    filterSheet: '',
    filterSheetTitle: '',
    filterSheetOptions: [],
    filterSheetValue: '',
    filterSheetHeight: 30,
    slides: [],
    items: [],
    total: 0,
    hasMore: false,
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onLoad: function () {
    var all = store.getItems('', '全部', 'latest');
    var categoryOptions = ['全部'].concat(
      unique(
        all.map(function (item) {
          return item.category;
        })
      ).sort(function (a, b) {
        return categoryRank(a) - categoryRank(b) ||
          String(a).localeCompare(String(b), 'zh');
      })
    );
    var yearOptions = ['全部'].concat(
      unique(
        all.map(function (item) {
          return String(item.year);
        })
      ).sort(function (a, b) {
        return Number(b) - Number(a);
      })
    );

    var characterData = buildCharacterData(all);
    var slides = store.getLatestSeries(4).map(function (series) {
      return {
        kind: 'series',
        id: series.id,
        image: series.image,
        title: series.name,
        subtitle: series.nameJa || series.topicName || series.year + ' 年',
        tag: '系列上新'
      };
    });

    this.setData({
      categoryOptions: categoryOptions,
      yearOptions: yearOptions,
      characters: characterData.characters,
      characterOptions: characterData.characterOptions,
      characterLabels: characterData.characterLabels,
      slides: slides
    });
    this.refresh();
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 0 });
    }
    this.applyPendingFilter();
  },

  // 详情页标签 → switchTab 无法带参数，用 globalData 传筛选条件。
  applyPendingFilter: function () {
    var app = getApp();
    var pending = app.globalData && app.globalData.catalogFilter;
    if (!pending) {
      // 从详情返回时保留已加载页数，避免列表缩回首屏导致滚动位置丢失。
      this.refresh(true);
      return;
    }
    app.globalData.catalogFilter = null;

    var series = pending.series || '全部';
    if (pending.seriesId) {
      var seriesEntry = store.getSeries(pending.seriesId);
      if (seriesEntry) series = seriesEntry.name;
    }
    var category = pending.category || '全部';
    var year = pending.year ? String(pending.year) : '全部';
    var character = pending.character || '全部';
    var d = this.data;

    this.setData({
      keyword: pending.keyword || '',
      character: character,
      characterIndex: Math.max(0, d.characterOptions.indexOf(character)),
      series: series,
      category: category,
      categoryIndex: Math.max(0, d.categoryOptions.indexOf(category)),
      year: year,
      yearIndex: Math.max(0, d.yearOptions.indexOf(year))
    });
    this.refresh();
  },

  refresh: function (keepShown) {
    var d = this.data;
    var items = store
      .getItems(d.keyword, d.character, d.sortBy, {
        series: d.series,
        category: d.category,
        year: d.year
      })
      .map(decorate);

    if (d.ownership === 'owned') {
      items = items.filter(function (item) {
        return item.isOwned;
      });
    } else if (d.ownership === 'unowned') {
      items = items.filter(function (item) {
        return !item.isOwned;
      });
    }

    var hasFilter = !!(
      d.keyword ||
      d.character !== '全部' ||
      d.series !== '全部' ||
      d.category !== '全部' ||
      d.year !== '全部' ||
      d.sortBy !== 'latest' ||
      d.ownership !== 'all'
    );

    var shown = keepShown
      ? Math.min(this._shown || PAGE_SIZE, items.length)
      : Math.min(PAGE_SIZE, items.length);
    this._allItems = items;
    this._shown = shown;

    var cards = items.slice(0, shown).map(toCard);
    var prevCards = this.data.items || [];
    var sameIds = cards.length === prevCards.length;
    if (sameIds && cards.length) {
      for (var i = 0; i < cards.length; i += 1) {
        if (cards[i].id !== prevCards[i].id) {
          sameIds = false;
          break;
        }
      }
    }

    // 返回页面时只更新变化字段，不重发整个列表，既避免 1MB 限制也不打断滚动位置。
    if (keepShown && sameIds && prevCards.length) {
      var patch = {};
      var fields = [
        'name',
        'series',
        'year',
        'priceText',
        'image',
        'isFavorite',
        'isOwned',
        'isPending',
        'isPlaceholder',
        'isDemo'
      ];
      cards.forEach(function (card, index) {
        var old = prevCards[index];
        fields.forEach(function (field) {
          if (old[field] !== card[field]) {
            patch['items[' + index + '].' + field] = card[field];
          }
        });
      });
      if (this.data.total !== items.length) patch.total = items.length;
      var hasMore = shown < items.length;
      if (this.data.hasMore !== hasMore) patch.hasMore = hasMore;
      if (this.data.hasFilter !== hasFilter) patch.hasFilter = hasFilter;
      if (Object.keys(patch).length) this.setData(patch);
      return;
    }

    this.setData({
      items: cards,
      total: items.length,
      hasMore: shown < items.length,
      hasFilter: hasFilter
    });
  },

  // 触底追加下一页，只通过路径 setData 新增的条目，不重发已渲染数据。
  onReachBottom: function () {
    var all = this._allItems || [];
    var start = this._shown || 0;
    if (start >= all.length) return;
    var end = Math.min(start + PAGE_SIZE, all.length);
    var patch = {};
    for (var i = start; i < end; i += 1) {
      patch['items[' + i + ']'] = toCard(all[i]);
    }
    this._shown = end;
    patch.hasMore = end < all.length;
    this.setData(patch);
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value });
    this.refresh();
  },

  onSearchConfirm: function () {
    wx.pageScrollTo({ selector: '#all-items', offsetTop: -12, duration: 250 });
  },

  onClearSearch: function () {
    this.setData({ keyword: '' });
    this.refresh();
  },

  onSelectCharacter: function (e) {
    var name = e.currentTarget.dataset.name;
    this.setData({
      character: name,
      characterIndex: Math.max(0, this.data.characterOptions.indexOf(name))
    });
    this.refresh();
  },

  // 官方图标加载失败时回退到 CSS 头像，保留可降级、可下架的入口。
  onAvatarError: function (e) {
    var key = e.currentTarget.dataset.key;
    if (!key) return;
    var list = this.data.characters || [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i].key === key && list[i].avatar) {
        var patch = {};
        patch['characters[' + i + '].avatar'] = '';
        this.setData(patch);
        return;
      }
    }
  },

  onSelectOwnership: function (e) {
    this.setData({ ownership: e.currentTarget.dataset.key });
    this.refresh();
  },

  onFilterChange: function (e) {
    var field = e.currentTarget.dataset.field;
    var index = Number(e.detail.value);
    var patch = {};

    if (field === 'category') {
      patch.categoryIndex = index;
      patch.category = this.data.categoryOptions[index];
    } else if (field === 'year') {
      patch.yearIndex = index;
      patch.year = this.data.yearOptions[index];
    } else if (field === 'character') {
      patch.characterIndex = index;
      patch.character = this.data.characterOptions[index];
    } else if (field === 'sort') {
      patch.sortIndex = index;
      patch.sortBy = SORT_VALUES[index];
    }

    this.setData(patch);
    this.refresh();
  },

  onClearSeriesFilter: function () {
    this.setData({ series: '全部' });
    this.refresh();
  },

  onResetFilters: function () {
    this.setData({
      keyword: '',
      character: '全部',
      characterIndex: 0,
      series: '全部',
      category: '全部',
      categoryIndex: 0,
      year: '全部',
      yearIndex: 0,
      sortBy: 'latest',
      sortIndex: 0,
      ownership: 'all'
    });
    this.refresh();
  },

  openFilterSheet: function (e) {
    var field = e.currentTarget.dataset.field;
    if (field !== 'character' && field !== 'category') return;
    var options =
      field === 'character'
        ? this.data.characterOptions.map(function (name) {
            return { value: name, label: name };
          })
        : this.data.categoryOptions.map(function (name) {
            return { value: name, label: name };
          });
    var rows = Math.ceil(options.length / 3);
    // scroll-view 竖向滚动需要明确高度，按三列行数估算并限制在 60vh 内。
    var sheetHeight = Math.min(60, Math.max(24, rows * 12));
    this.setData({
      filterSheet: field,
      filterSheetTitle: field === 'character' ? '选择角色' : '选择类型',
      filterSheetOptions: options,
      filterSheetValue:
        field === 'character' ? this.data.character : this.data.category,
      filterSheetHeight: sheetHeight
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
        characterIndex: Math.max(0, this.data.characterOptions.indexOf(value)),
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

  findOwnedRecord: function (itemId) {
    var records = store.getRecordsWithItems();
    for (var i = 0; i < records.length; i += 1) {
      if (records[i].itemId === itemId && records[i].status === 'owned') {
        return records[i];
      }
    }
    return null;
  },

  onQuickOwn: function (e) {
    var id = e.currentTarget.dataset.id;
    if (!store.getItem(id)) {
      wx.showToast({ title: '条目已下架', icon: 'none' });
      return;
    }
    var records = store.getRecordsWithItems().filter(function (record) {
      return record.itemId === id;
    });
    if (
      records.some(function (record) {
        return record.status === 'owned';
      })
    ) {
      wx.showToast({ title: '已拥有', icon: 'none' });
      return;
    }
    var pending = records.filter(function (record) {
      return record.status === 'pending';
    })[0];
    var wish = records.filter(function (record) {
      return record.status === 'wish';
    })[0];
    if (pending) {
      store.changeStatus(pending.id, 'owned');
    } else if (wish) {
      store.changeStatus(wish.id, 'owned');
    } else {
      var record = store.newRecord(id, 'owned');
      record.acquiredDate = format.today();
      store.saveRecord(record);
    }
    this.refresh(true);
    wx.showToast({ title: '已标记拥有', icon: 'none' });
  },

  onQuickSell: function (e) {
    var id = e.currentTarget.dataset.id;
    var owned = this.findOwnedRecord(id);
    if (!owned) {
      wx.showToast({ title: '请先标记拥有', icon: 'none' });
      return;
    }
    var self = this;
    var asking = Number(owned.askingPrice || 0);
    if (asking > 0) {
      wx.showModal({
        title: '标记已卖出',
        content:
          '售出价按想售价 ' +
          format.cny(asking) +
          ' 计算？成本价自动记为入手价 + 运费，可在收藏中修改。',
        success: function (res) {
          if (!res.confirm) return;
          store.changeStatus(owned.id, 'sold');
          self.refresh(true);
          wx.showToast({ title: '已标记卖出', icon: 'none' });
        }
      });
      return;
    }
    wx.showModal({
      title: '标记已卖出',
      editable: true,
      placeholderText: '请输入售出价（元）',
      success: function (res) {
        if (!res.confirm) return;
        var raw = String(res.content || '').trim();
        var price = Number(raw);
        if (!raw || !isFinite(price) || price < 0) {
          wx.showToast({ title: '请输入有效售出价', icon: 'none' });
          return;
        }
        var updated = store.changeStatus(owned.id, 'sold');
        if (updated) {
          updated.price = price;
          store.saveRecord(updated);
        }
        self.refresh(true);
        wx.showToast({ title: '已标记卖出', icon: 'none' });
      }
    });
  },

  onToggleFavorite: function (e) {
    var id = e.currentTarget.dataset.id;
    var added = store.toggleFavorite(id);
    this.refresh(true);
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  goDetail: function (e) {
    wx.navigateTo({
      url: '/pages/item-detail/index?id=' + e.currentTarget.dataset.id
    });
  },

  onSlideTap: function (e) {
    var id = e.currentTarget.dataset.id;
    if (e.currentTarget.dataset.kind === 'series') {
      wx.navigateTo({ url: '/pages/series/index?id=' + id });
      return;
    }
    wx.navigateTo({ url: '/pages/item-detail/index?id=' + id });
  }
});
