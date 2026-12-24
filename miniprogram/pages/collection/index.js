const store = require('../../services/store');
const constants = require('../../utils/constants');
const format = require('../../utils/format');
const dragSort = require('../../utils/drag-sort');

const COLLECTION_ORDER = ['owned', 'pending', 'wish', 'sold'];
const SORT_VALUES = ['latest', 'name', 'custom'];
const SORT_LABELS = ['最新发售', '名称排序', '自定义排序'];
const CHARACTER_LABELS = {
  全部: '全部',
  熊哥: '熊哥',
  熊妹: '熊妹',
  茶小熊: '熊弟',
  鼻孔鸡: '鼻孔鸡'
};

function unique(list) {
  var out = [];
  list.forEach(function (value) {
    if (value && out.indexOf(value) < 0) out.push(value);
  });
  return out;
}

function releaseKey(item) {
  return (
    item.year * 10000 + (item.releaseMonth || 0) * 100 + (item.releaseDay || 0)
  );
}

Page({
  data: {
    active: 'owned',
    segments: [],
    entries: [],
    customItems: [],
    displayEntries: [],
    customTotal: 0,
    keyword: '',
    searching: false,
    pureMode: false,
    ownedText: '¥0',
    incomeText: '¥0',
    netText: '¥0',
    pendingText: '¥0',
    pendingHasBalance: false,
    batchMode: false,
    selectedKeys: [],
    selectedCount: 0,
    allSelected: false,
    favoriteActionLabel: '加入收藏',
    sortOptions: SORT_LABELS,
    sortIndex: 0,
    sortBy: 'latest',
    year: '全部',
    yearOptions: ['全部'],
    yearIndex: 0,
    series: '全部',
    seriesOptions: ['全部'],
    seriesIndex: 0,
    character: '全部',
    characterOptions: ['全部'],
    characterIndex: 0,
    category: '全部',
    categoryOptions: ['全部'],
    categoryIndex: 0,
    characterValues: ['全部'],
    filterSheet: '',
    filterSheetTitle: '',
    filterSheetOptions: [],
    filterSheetValue: '',
    payFilter: 'all',
    payOptions: [],
    showPayFilter: false,
    facetsActive: false,
    hasFilter: false,
    dragKey: '',
    dragOverKey: '',
    ghostX: 0,
    ghostY: 0,
    ghostImage: '',
    ghostText: '',
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onLoad: function () {
    var sortBy = store.getCollectionSort();
    var sortIndex = SORT_VALUES.indexOf(sortBy);
    if (sortIndex < 0) {
      sortBy = 'latest';
      sortIndex = 0;
    }
    this.setData({ sortBy: sortBy, sortIndex: sortIndex });
    this.refresh();
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 2 });
    }
    this.refresh();
  },

  refresh: function () {
    var all = store.getRecordsWithItems();
    var favorites = store.getFavoriteEntries();
    var customAll = store.getCustomItems();
    var active = this.data.active;
    var pureMode = store.isPureMode();
    var stats = store.getStats();
    var keyword = String(this.data.keyword || '').trim();
    var keywordLower = keyword.toLowerCase();

    var counts = {
      owned: 0,
      pending: 0,
      wish: favorites.length,
      sold: 0
    };
    all.forEach(function (record) {
      if (counts[record.status] !== undefined && record.status !== 'wish') {
        counts[record.status] += 1;
      }
    });
    customAll.forEach(function (item) {
      if (counts[item.status] !== undefined) counts[item.status] += 1;
    });

    var segments = COLLECTION_ORDER.map(function (key) {
      return {
        key: key,
        label: key === 'wish' ? '心愿单' : constants.STATUS[key].label,
        count: counts[key] || 0
      };
    });

    var base;
    if (active === 'wish') {
      base = favorites.map(function (item) {
        return {
          key: 'fav-' + item.id,
          itemId: item.id,
          kind: 'favorite',
          name: item.name,
          image: item.image,
          character: item.character,
          series: item.series,
          year: item.year,
          category: item.category,
          priceText: format.jpy(item.priceJpy),
          budgetText: item.budgetText,
          isFavorite: true,
          isOwned: item.isOwned,
          isPending: item.isPending,
          searchText: [
            item.name,
            item.nameJa,
            item.series,
            item.character,
            item.category,
            item.year
          ]
            .join(' ')
            .toLowerCase(),
          item: item
        };
      });
    } else {
      base = all
        .filter(function (record) {
          return record.status === active;
        })
        .map(function (record) {
          var item = record.item || {};
          return Object.assign({}, record, {
            key: 'rec-' + record.id,
            kind: 'record',
            name: record.itemName,
            image: record.itemImage,
            character: record.itemCharacter,
            series: item.series || '',
            year: item.year || '',
            category: item.category || '',
            isPending: record.status === 'pending',
            priceText: record.amountText,
            searchText: [
              record.itemName,
              record.note,
              item.series,
              record.itemCharacter,
              item.category,
              item.year
            ]
              .join(' ')
              .toLowerCase()
          });
        });
    }

    var yearOptions = ['全部'].concat(
      unique(
        base.map(function (entry) {
          return entry.year ? String(entry.year) : '';
        })
      ).sort(function (a, b) {
        return Number(b) - Number(a);
      })
    );
    var seriesOptions = ['全部'].concat(
      unique(
        base.map(function (entry) {
          return entry.series;
        })
      )
    );
    var characterOptions = ['全部'].concat(
      unique(
        base.map(function (entry) {
          return entry.character;
        })
      )
    );
    var categoryOptions = ['全部'].concat(
      unique(
        base.map(function (entry) {
          return entry.category;
        })
      )
    );

    // 切换标签后，重置当前标签里已不存在的筛选项。
    var d = this.data;
    var year = yearOptions.indexOf(d.year) >= 0 ? d.year : '全部';
    var series = seriesOptions.indexOf(d.series) >= 0 ? d.series : '全部';
    var character =
      characterOptions.indexOf(d.character) >= 0 ? d.character : '全部';
    var category =
      categoryOptions.indexOf(d.category) >= 0 ? d.category : '全部';
    var payFilter =
      active === 'pending' &&
      (d.payFilter === 'settled' || d.payFilter === 'partial')
        ? d.payFilter
        : 'all';

    var facetsActive = !!(
      year !== '全部' ||
      series !== '全部' ||
      character !== '全部' ||
      category !== '全部' ||
      payFilter !== 'all'
    );

    var facetFiltered = base.filter(function (entry) {
      if (year !== '全部' && String(entry.year) !== String(year)) return false;
      if (series !== '全部' && entry.series !== series) return false;
      if (character !== '全部' && entry.character !== character) return false;
      if (category !== '全部' && entry.category !== category) return false;
      if (keywordLower && entry.searchText.indexOf(keywordLower) < 0) return false;
      return true;
    });

    // 自定义物品按标注模块显示在当前页签；批量模式和官方筛选下隐藏。
    var customStatus = constants.STATUS[active];
    var customItems =
      d.batchMode || facetsActive
        ? []
        : customAll
            .filter(function (item) {
              if (item.status !== active) return false;
              if (!keywordLower) return true;
              return (
                (item.name + ' ' + item.note)
                  .toLowerCase()
                  .indexOf(keywordLower) >= 0
              );
            })
            .map(function (item) {
              return Object.assign({}, item, {
                key: 'ci-' + item.id,
                kind: 'custom',
                character: '自定义物品',
                priceText: item.price > 0 ? format.cny(item.price) : '—',
                statusLabel:
                  active === 'wish' || !customStatus ? '' : customStatus.label,
                statusClass: customStatus ? customStatus.className : ''
              });
            });

    var payOptions = [];
    if (active === 'pending') {
      var settledCount = 0;
      var partialCount = 0;
      facetFiltered.forEach(function (entry) {
        if (entry.pendingState === 'settled') settledCount += 1;
        if (entry.pendingState === 'partial') partialCount += 1;
      });
      payOptions = [
        { key: 'all', label: '全部', count: facetFiltered.length },
        { key: 'settled', label: '已付清未到货', count: settledCount },
        { key: 'partial', label: '尾款未付', count: partialCount }
      ];
    }

    var filtered = facetFiltered.filter(function (entry) {
      if (
        active === 'pending' &&
        payFilter !== 'all' &&
        entry.pendingState !== payFilter
      ) {
        return false;
      }
      return true;
    });

    var savedOrder = d.sortBy === 'custom' ? store.getCollectionOrder(active) : [];
    if (d.sortBy === 'name') {
      filtered.sort(function (a, b) {
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      });
    } else if (!savedOrder.length) {
      filtered.sort(function (a, b) {
        return releaseKey(b.item || {}) - releaseKey(a.item || {});
      });
    }

    // 自定义物品与官方条目在同一列表里拖动排序，自定义排序按页签统一保存。
    var combined = customItems.concat(filtered);
    if (savedOrder.length) {
      combined = dragSort.applyOrder(combined, savedOrder, { fresh: 'first' });
    }

    // 批量模式只保留当前筛选结果里仍然存在的选中项（自定义物品不参与批量）。
    var selectedKeys = d.batchMode ? d.selectedKeys.slice() : [];
    if (selectedKeys.length) {
      var visibleKeyMap = {};
      combined.forEach(function (entry) {
        visibleKeyMap[entry.key] = true;
      });
      selectedKeys = selectedKeys.filter(function (key) {
        return !!visibleKeyMap[key];
      });
    }
    var selectedMap = {};
    selectedKeys.forEach(function (key) {
      selectedMap[key] = true;
    });
    var decoratedAll = combined.map(function (entry) {
      return Object.assign({}, entry, { selected: !!selectedMap[entry.key] });
    });
    var decoratedEntries = decoratedAll.filter(function (entry) {
      return entry.kind !== 'custom';
    });
    var selectedEntries = decoratedEntries.filter(function (entry) {
      return entry.selected;
    });
    var allSelected =
      decoratedEntries.length > 0 &&
      selectedEntries.length === decoratedEntries.length;
    var allFavorite =
      selectedEntries.length > 0 &&
      selectedEntries.every(function (entry) {
        return !!entry.isFavorite;
      });

    this.setData({
      segments: segments,
      entries: decoratedEntries,
      customItems: customItems,
      displayEntries: decoratedAll,
      customTotal: customAll.length,
      searching: !!keyword,
      pureMode: pureMode,
      ownedText: pureMode ? '已隐藏' : stats.ownedCostText,
      incomeText: pureMode ? '已隐藏' : stats.soldIncomeText,
      netText: pureMode ? '已隐藏' : stats.netSpendText,
      pendingText: pureMode ? '已隐藏' : stats.pendingBalanceText,
      pendingHasBalance: stats.pendingBalance > 0,
      selectedKeys: selectedKeys,
      selectedCount: selectedEntries.length,
      allSelected: allSelected,
      favoriteActionLabel: allFavorite ? '取消收藏' : '加入收藏',
      year: year,
      yearOptions: yearOptions,
      yearIndex: yearOptions.indexOf(year),
      series: series,
      seriesOptions: seriesOptions,
      seriesIndex: seriesOptions.indexOf(series),
      character: character,
      characterOptions: characterOptions.map(function (name) {
        return CHARACTER_LABELS[name] || name;
      }),
      characterValues: characterOptions,
      characterIndex: characterOptions.indexOf(character),
      category: category,
      categoryOptions: categoryOptions,
      categoryIndex: categoryOptions.indexOf(category),
      payFilter: payFilter,
      payOptions: payOptions,
      showPayFilter: active === 'pending' && base.length > 0,
      facetsActive: facetsActive,
      hasFilter: !!(
        facetsActive ||
        d.sortBy !== 'latest' ||
        !!keyword
      )
    });
  },

  onSearch: function (e) {
    var patch = { keyword: e.detail.value };
    if (this.data.batchMode) patch.selectedKeys = [];
    this.setData(patch);
    this.refresh();
  },

  onClearSearch: function () {
    var patch = { keyword: '' };
    if (this.data.batchMode) patch.selectedKeys = [];
    this.setData(patch);
    this.refresh();
  },

  onSelectStatus: function (e) {
    this._drag = null;
    this._dragRects = [];
    this.setData({
      active: e.currentTarget.dataset.key,
      batchMode: false,
      selectedKeys: [],
      dragKey: '',
      dragOverKey: '',
      ghostImage: '',
      ghostText: '',
      keyword: '',
      year: '全部',
      series: '全部',
      character: '全部',
      category: '全部',
      payFilter: 'all'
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
    var patch = {};
    if (field === 'character') {
      patch.character = value;
      patch.characterIndex = Math.max(
        0,
        (this.data.characterValues || ['全部']).indexOf(value)
      );
    } else if (field === 'category') {
      patch.category = value;
      patch.categoryIndex = Math.max(0, this.data.categoryOptions.indexOf(value));
    } else {
      return;
    }
    patch.filterSheet = '';
    if (this.data.batchMode) patch.selectedKeys = [];
    this.setData(patch);
    this.refresh();
  },

  onFilterChange: function (e) {
    var field = e.currentTarget.dataset.field;
    var index = Number(e.detail.value);
    var patch = {};

    if (field === 'sort') {
      patch.sortIndex = index;
      patch.sortBy = SORT_VALUES[index];
      store.saveCollectionSort(patch.sortBy);
    } else if (field === 'year') {
      patch.yearIndex = index;
      patch.year = this.data.yearOptions[index];
    } else if (field === 'series') {
      patch.seriesIndex = index;
      patch.series = this.data.seriesOptions[index];
    } else if (field === 'character') {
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

    if (this.data.batchMode) patch.selectedKeys = [];
    this.setData(patch);
    this.refresh();
  },

  onPayFilterChange: function (e) {
    var key = e.currentTarget.dataset.key;
    if (!key || key === this.data.payFilter) return;
    var patch = { payFilter: key };
    if (this.data.batchMode) patch.selectedKeys = [];
    this.setData(patch);
    this.refresh();
  },

  onResetFilters: function () {
    store.saveCollectionSort('latest');
    this.setData({
      sortIndex: 0,
      sortBy: 'latest',
      keyword: '',
      year: '全部',
      yearIndex: 0,
      series: '全部',
      seriesIndex: 0,
      character: '全部',
      characterIndex: 0,
      category: '全部',
      categoryIndex: 0,
      payFilter: 'all',
      selectedKeys: []
    });
    this.refresh();
  },

  guardTap: function () {
    var that = this;
    this._ignoreTap = true;
    if (this._ignoreTimer) clearTimeout(this._ignoreTimer);
    this._ignoreTimer = setTimeout(function () {
      that._ignoreTap = false;
    }, 300);
  },

  touchPoint: function (e) {
    return (
      (e.touches && e.touches[0]) ||
      (e.changedTouches && e.changedTouches[0]) ||
      null
    );
  },

  // 有筛选时只显示部分卡片，直接排序会打乱隐藏条目的位置，因此先要求清除筛选。
  hasFacetFilter: function () {
    var d = this.data;
    return (
      d.year !== '全部' ||
      d.series !== '全部' ||
      d.character !== '全部' ||
      d.category !== '全部' ||
      d.payFilter !== 'all' ||
      String(d.keyword || '').trim() !== ''
    );
  },

  onCardLongPress: function (e) {
    if (this.data.batchMode) return;
    var key = e.currentTarget.dataset.key;
    if (!key) return;
    if (this.hasFacetFilter()) {
      wx.showToast({ title: '先清除筛选再拖动排序', icon: 'none' });
      return;
    }
    var list = this.data.displayEntries || [];
    if (list.length < 2) return;
    var entry = null;
    list.forEach(function (item) {
      if (item.key === key) entry = item;
    });
    if (!entry) return;

    var touch = this.touchPoint(e);
    var x = touch ? touch.clientX : 0;
    var y = touch ? touch.clientY : 0;
    this._drag = { key: key, lastTarget: key, lastMoveAt: 0 };
    this._dragRects = [];
    if (wx.vibrateShort) {
      wx.vibrateShort({ type: 'light', fail: function () {} });
    }
    this.setData({
      dragKey: key,
      dragOverKey: key,
      ghostX: x,
      ghostY: y,
      ghostImage: entry.image || '',
      ghostText:
        entry.kind === 'custom' ? entry.name || '自定义' : entry.character || '记录'
    });
    var that = this;
    dragSort.measureEntries(this, '.drag-entry', function (rects) {
      if (!that._drag || that._drag.key !== key) return;
      that._dragRects = rects;
    });
  },

  dragTargetAt: function (pageX, pageY) {
    var rect = dragSort.hitTest(this._dragRects || [], pageX, pageY, null);
    return rect ? rect.key : '';
  },

  onCardDragMove: function (e) {
    if (!this._drag) return;
    var touch = this.touchPoint(e);
    if (!touch) return;
    var drag = this._drag;
    var target = this.dragTargetAt(touch.pageX, touch.pageY);
    if (target) drag.lastTarget = target;
    var now = Date.now();
    if (now - drag.lastMoveAt < 40) return;
    drag.lastMoveAt = now;
    this.setData({
      ghostX: touch.clientX,
      ghostY: touch.clientY,
      dragOverKey: drag.lastTarget
    });
  },

  onCardDragEnd: function (e) {
    if (!this._drag) return;
    var drag = this._drag;
    var touch = this.touchPoint(e);
    if (touch) {
      var target = this.dragTargetAt(touch.pageX, touch.pageY);
      if (target) drag.lastTarget = target;
    }
    var fromKey = drag.key;
    var toKey = drag.lastTarget || fromKey;
    this._drag = null;
    this._dragRects = [];
    this.guardTap();
    if (fromKey !== toKey) {
      var next = dragSort.moveByKey(this.data.displayEntries, fromKey, toKey);
      store.saveCollectionOrder(
        this.data.active,
        next.map(function (entry) {
          return entry.key;
        })
      );
      store.saveCollectionSort('custom');
      this.setData({
        sortBy: 'custom',
        sortIndex: SORT_VALUES.indexOf('custom'),
        dragKey: '',
        dragOverKey: ''
      });
      this.refresh();
      return;
    }
    this.setData({ dragKey: '', dragOverKey: '' });
  },

  onCardDragCancel: function () {
    this._drag = null;
    this._dragRects = [];
    this.guardTap();
    this.setData({ dragKey: '', dragOverKey: '' });
  },

  noop: function () {},

  onToggleFavorite: function (e) {
    if (this._ignoreTap || this.data.batchMode) return;
    var id = e.currentTarget.dataset.id;
    var added = store.toggleFavorite(id);
    this.refresh();
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
  },

  syncBatchSelection: function (keys) {
    var next = keys || [];
    var map = {};
    next.forEach(function (key) {
      map[key] = true;
    });
    var entries = this.data.entries.map(function (entry) {
      return Object.assign({}, entry, { selected: !!map[entry.key] });
    });
    var selectedEntries = entries.filter(function (entry) {
      return entry.selected;
    });
    var allFavorite =
      selectedEntries.length > 0 &&
      selectedEntries.every(function (entry) {
        return !!entry.isFavorite;
      });
    this.setData({
      entries: entries,
      selectedKeys: next,
      selectedCount: selectedEntries.length,
      allSelected:
        entries.length > 0 && selectedEntries.length === entries.length,
      favoriteActionLabel: allFavorite ? '取消收藏' : '加入收藏'
    });
  },

  enterBatchMode: function () {
    if (!this.data.entries.length) return;
    this._drag = null;
    this._dragRects = [];
    this.setData({
      batchMode: true,
      selectedKeys: [],
      dragKey: '',
      dragOverKey: '',
      ghostImage: '',
      ghostText: ''
    });
    this.refresh();
  },

  exitBatchMode: function () {
    this.setData({ batchMode: false, selectedKeys: [] });
    this.refresh();
  },

  onToggleBatchMode: function () {
    if (this.data.batchMode) this.exitBatchMode();
    else this.enterBatchMode();
  },

  onBatchSelectAll: function () {
    if (!this.data.batchMode) return;
    if (this.data.allSelected) {
      this.syncBatchSelection([]);
      return;
    }
    this.syncBatchSelection(
      this.data.entries.map(function (entry) {
        return entry.key;
      })
    );
  },

  toggleEntrySelection: function (key) {
    if (!key) return;
    var keys = this.data.selectedKeys.slice();
    var index = keys.indexOf(key);
    if (index >= 0) keys.splice(index, 1);
    else keys.push(key);
    this.syncBatchSelection(keys);
  },

  requireSelection: function () {
    if (this.data.selectedCount > 0) return true;
    wx.showToast({ title: '请先选择条目', icon: 'none' });
    return false;
  },

  getSelectedEntries: function () {
    return this.data.entries.filter(function (entry) {
      return entry.selected;
    });
  },

  finishBatchAction: function () {
    this.setData({ selectedKeys: [] });
    this.refresh();
  },

  onBatchArrive: function () {
    if (!this.requireSelection()) return;
    var selected = this.getSelectedEntries();
    var ids = selected.map(function (entry) {
      return entry.id;
    });
    var self = this;
    wx.showModal({
      title: '批量到货',
      content:
        '将选中的 ' + selected.length +
        ' 条待到货记录标记为「已拥有」？成本按现有规则记为预计总价 + 运费。',
      success: function (res) {
        if (!res.confirm) return;
        var result = store.batchChangeStatus(ids, 'owned');
        self.finishBatchAction();
        var title = '已到货 ' + result.changed + ' 条';
        if (result.skipped) title += '，跳过 ' + result.skipped + ' 条';
        wx.showToast({ title: title, icon: 'none' });
      }
    });
  },

  onBatchSettle: function () {
    if (!this.requireSelection()) return;
    var selected = this.getSelectedEntries();
    var eligible = selected.filter(function (entry) {
      return entry.kind === 'record' && entry.pendingState === 'partial';
    });
    if (!eligible.length) {
      wx.showModal({
        title: '没有可付清的尾款',
        content:
          '只有填写了预计总价、且已付商品款大于 0 并低于预计总价的待到货记录才能付清尾款。',
        showCancel: false,
        confirmText: '知道了'
      });
      return;
    }
    var ids = selected.map(function (entry) {
      return entry.id;
    });
    var self = this;
    wx.showModal({
      title: '批量付清尾款',
      content:
        '将为 ' + eligible.length +
        ' 条记录付清尾款（以今天为付款日）。已填预计到货日的会转为已拥有，预计到货日晚于今天的会标记「未到货」；未填日期的保持待到货并显示「已付清」。',
      success: function (res) {
        if (!res.confirm) return;
        var result = store.batchSettlePending(ids);
        self.finishBatchAction();
        var lines = ['已付清 ' + result.settled + ' 条'];
        if (result.converted) lines.push('转为已拥有 ' + result.converted + ' 条');
        if (result.inTransit) lines.push('其中未到货 ' + result.inTransit + ' 条');
        var stayPending = result.settled - result.converted;
        if (stayPending > 0) {
          lines.push('保持待到货已付清 ' + stayPending + ' 条');
        }
        if (result.skipped) {
          lines.push('跳过 ' + result.skipped + ' 条（无预计总价或已结清）');
        }
        wx.showModal({
          title: '已处理',
          content: lines.join('\n'),
          showCancel: false,
          confirmText: '知道了'
        });
      }
    });
  },

  onBatchFavorite: function () {
    if (!this.requireSelection()) return;
    var selected = this.getSelectedEntries();
    var itemIds = selected.map(function (entry) {
      return entry.itemId;
    });
    if (this.data.favoriteActionLabel === '取消收藏') {
      var removed = store.removeFavorites(itemIds);
      this.finishBatchAction();
      wx.showToast({ title: '已取消收藏 ' + removed + ' 个', icon: 'none' });
      return;
    }
    var added = store.addFavorites(itemIds);
    this.finishBatchAction();
    var title = '已加入收藏 ' + added + ' 个';
    if (added < itemIds.length) {
      title += '，原本已收藏 ' + (itemIds.length - added) + ' 个';
    }
    wx.showToast({ title: title, icon: 'none' });
  },

  onBatchMarkOwned: function () {
    if (!this.requireSelection()) return;
    var selected = this.getSelectedEntries();
    var itemIds = selected.map(function (entry) {
      return entry.itemId;
    });
    var self = this;
    wx.showModal({
      title: '批量标记已拥有',
      content:
        '将选中的 ' + selected.length +
        ' 个心愿标记为已拥有？已下架或已有已拥有记录的会跳过，价格可稍后在记录里补充。',
      success: function (res) {
        if (!res.confirm) return;
        var result = store.batchCreateOwned(itemIds);
        self.finishBatchAction();
        var lines = ['新建已拥有记录 ' + result.created + ' 条'];
        if (result.skipped) {
          lines.push('跳过 ' + result.skipped + ' 条（已拥有或已下架）');
        }
        wx.showModal({
          title: '已处理',
          content: lines.join('\n'),
          showCancel: false,
          confirmText: '知道了'
        });
      }
    });
  },

  onBatchDelete: function () {
    if (this.data.active === 'wish') return;
    if (!this.requireSelection()) return;
    var selected = this.getSelectedEntries();
    var ids = selected.map(function (entry) {
      return entry.id;
    });
    var self = this;
    wx.showModal({
      title: '批量删除记录',
      content:
        '删除后无法恢复，确定删除选中的 ' + selected.length + ' 条个人记录？',
      confirmColor: '#B5654A',
      success: function (res) {
        if (!res.confirm) return;
        var removed = store.removeRecords(ids);
        self.finishBatchAction();
        wx.showToast({ title: '已删除 ' + removed + ' 条', icon: 'none' });
      }
    });
  },

  onPendingInfo: function () {
    wx.showModal({
      title: '尾款待补',
      content:
        '待到货记录尚未结清的尾款合计。已填预计总价、且已付商品款大于 0 并低于预计总价时，尾款 = 预计总价 − 已付商品款；只填预计总价、不填已付的按全款付清处理，不计入尾款。运费只计入商品价格和到货后的入手成本，不计入尾款待补。',
      showCancel: false,
      confirmText: '知道了'
    });
  },

  onEditBudget: function (e) {
    var id = e.currentTarget.dataset.id;
    var current = store.getFavoriteBudget(id);
    var self = this;
    wx.showModal({
      title: '设置心愿预算',
      editable: true,
      content: current ? String(current) : '',
      placeholderText: '输入预算金额（元），留空清除',
      success: function (res) {
        if (!res.confirm) return;
        store.setFavoriteBudget(id, Number(res.content || 0));
        self.refresh();
        wx.showToast({ title: '预算已更新', icon: 'none' });
      }
    });
  },

  goCatalog: function () {
    wx.switchTab({ url: '/pages/catalog/index' });
  },

  goMyItems: function () {
    wx.navigateTo({ url: '/pages/my-items/index' });
  },

  goAddMyItem: function () {
    wx.navigateTo({ url: '/pages/my-item-edit/index' });
  },

  goEditCustom: function (e) {
    if (this._ignoreTap) return;
    wx.navigateTo({
      url: '/pages/my-item-edit/index?id=' + e.currentTarget.dataset.id
    });
  },

  onCardTap: function (e) {
    if (this._ignoreTap) return;
    var dataset = e.currentTarget.dataset || {};
    if (dataset.kind === 'custom') {
      this.goEditCustom(e);
      return;
    }
    if (this.data.active === 'wish') this.goDetail(e);
    else this.goEdit(e);
  },

  goExport: function () {
    wx.navigateTo({ url: '/pages/export/index?tab=' + this.data.active });
  },

  goEdit: function (e) {
    if (this._ignoreTap) return;
    if (this.data.batchMode) {
      this.toggleEntrySelection(e.currentTarget.dataset.key);
      return;
    }
    wx.navigateTo({
      url: '/pages/record-edit/index?id=' + e.currentTarget.dataset.id
    });
  },

  goDetail: function (e) {
    if (this._ignoreTap) return;
    if (this.data.batchMode) {
      this.toggleEntrySelection(e.currentTarget.dataset.key);
      return;
    }
    var itemId = e.currentTarget.dataset.item;
    if (!store.getItem(itemId)) {
      if (this.data.active === 'wish') {
        store.pruneInactiveFavorites();
        this.refresh();
      }
      wx.showToast({ title: '该条目已下架', icon: 'none' });
      return;
    }
    wx.navigateTo({
      url: '/pages/item-detail/index?id=' + itemId
    });
  },

  advance: function (e) {
    var id = e.currentTarget.dataset.id;
    var to = e.currentTarget.dataset.to;
    var label = constants.STATUS[to].label;
    var self = this;

    wx.showModal({
      title: '更新状态',
      content: '将这条记录标记为「' + label + '」？',
      success: function (res) {
        if (!res.confirm) return;
        store.changeStatus(id, to);
        self.refresh();
        wx.showToast({ title: '已更新为' + label, icon: 'none' });
      }
    });
  }
});
