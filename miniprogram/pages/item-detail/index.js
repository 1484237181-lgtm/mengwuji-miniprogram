const store = require('../../services/store');
const format = require('../../utils/format');

Page({
  data: {
    item: null,
    seriesEntry: null,
    seriesTags: [],
    otherTags: [],
    records: [],
    activeRecord: null,
    hasAnyRecord: false,
    isFavorite: false,
    isOwned: false,
    isPending: false,
    hidePrice: false,
    parentItem: null,
    detailItems: [],
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onLoad: function (options) {
    this.itemId = options.id;
    var item = store.getItem(this.itemId);
    if (!item) {
      wx.showToast({ title: '条目不存在', icon: 'none' });
      setTimeout(function () {
        if (getCurrentPages().length > 1) {
          wx.navigateBack();
        } else {
          wx.switchTab({ url: '/pages/catalog/index' });
        }
      }, 600);
      return;
    }
    wx.setNavigationBarTitle({ title: item.name });
    var seriesEntry = store.getSeriesForItem(item.id);
    if (!seriesEntry && item.seriesId) seriesEntry = store.getSeries(item.seriesId);
    // 拆分单品前的旧记录关联的是系列，不能把系列海报当单品封面。
    if (item.isSeries) {
      item = Object.assign({}, item, {
        image: '',
        isPlaceholder: true,
        imageNote: '该记录关联的是系列，请从系列专题查看单品'
      });
    }
    var seriesNames = item.seriesNames || (item.series ? [item.series] : []);
    var seriesIds = item.seriesIds || (item.seriesId ? [item.seriesId] : []);
    var seriesTags = seriesIds
      .map(function (id, index) {
        var entry = store.getSeries(id);
        return {
          id: id,
          name: entry ? entry.name : seriesNames[index] || item.series
        };
      })
      .filter(function (entry) {
        return !!entry.name;
      });
    var reserved = [item.character, item.series, item.category, '待补单品图'];
    var hidePrice = !!(item.hidePrice || item.isDetailItem);
    var parentItem = item.isDetailItem ? store.getParentItem(item.id) : null;
    var detailItems = item.isDetailItem || item.isSeries
      ? []
      : store.getDetailItems(item.id).map(function (child) {
          return {
            id: child.id,
            name: child.name,
            nameJa: child.nameJa || '',
            image: child.image || ''
          };
        });
    this.setData({
      item: Object.assign({}, item, {
        priceText: hidePrice ? '' : format.jpy(item.priceJpy),
        seriesText: seriesNames.join(' / ')
      }),
      seriesEntry: seriesEntry,
      seriesTags: seriesTags,
      hidePrice: hidePrice,
      parentItem: parentItem
        ? { id: parentItem.id, name: parentItem.name, category: parentItem.category || '' }
        : null,
      detailItems: detailItems,
      isFavorite: store.isFavorite(item.id),
      otherTags: (item.tags || []).filter(function (tag) {
        return reserved.indexOf(tag) < 0;
      })
    });
    this.refreshRecords();
  },

  onShow: function () {
    if (this.itemId) this.refreshRecords();
  },

  refreshRecords: function () {
    var records = store.getRecordsWithItems().filter(function (record) {
      return record.itemId === this.itemId;
    }, this);
    var active = null;
    for (var i = 0; i < records.length; i++) {
      if (records[i].status !== 'sold') {
        active = records[i];
        break;
      }
    }
    this.setData({
      records: records,
      activeRecord: active,
      hasAnyRecord: records.length > 0,
      isOwned: records.some(function (record) {
        return record.status === 'owned';
      }),
      isPending: records.some(function (record) {
        return record.status === 'pending';
      }),
      isFavorite: store.isFavorite(this.itemId)
    });
  },

  toggleFavorite: function () {
    if (this._leaving) return;
    var added = store.toggleFavorite(this.itemId);
    this.setData({ isFavorite: added });
    wx.showToast({ title: added ? '已收藏' : '已取消收藏', icon: 'none' });
    this.leaveDetail();
  },

  leaveDetail: function () {
    if (this._leaving) return;
    this._leaving = true;
    var that = this;
    setTimeout(function () {
      that._leaving = false;
      var pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      if (pages.length > 1) {
        wx.navigateBack();
      } else {
        wx.switchTab({ url: '/pages/catalog/index' });
      }
    }, 220);
  },

  startPending: function () {
    this.startRecord('pending');
  },

  startOwned: function () {
    this.startRecord('owned');
  },

  startRecord: function (status) {
    wx.navigateTo({
      url:
        '/pages/record-edit/index?itemId=' +
        this.itemId +
        '&status=' +
        status +
        '&returnTo=browse'
    });
  },

  goEditRecord: function (e) {
    wx.navigateTo({
      url: '/pages/record-edit/index?id=' + e.currentTarget.dataset.id
    });
  },

  goEditActive: function () {
    if (this.data.activeRecord) {
      this.goEditRecord({ currentTarget: { dataset: { id: this.data.activeRecord.id } } });
    }
  },

  goCollection: function () {
    wx.switchTab({ url: '/pages/collection/index' });
  },

  // 标签不是再做一次文字搜索，而是把筛选参数带回图鉴列表页。
  goTag: function (e) {
    var type = e.currentTarget.dataset.type;
    var item = this.data.item;
    var filter = {};
    if (type === 'character') {
      filter.character = item.character;
    } else if (type === 'category') {
      filter.category = item.category;
    } else if (type === 'series') {
      var seriesId = e.currentTarget.dataset.seriesId || item.seriesId;
      if (seriesId) filter.seriesId = seriesId;
      else filter.series = item.series;
    } else if (type === 'year') {
      filter.year = item.year;
    }
    getApp().globalData.catalogFilter = filter;
    wx.switchTab({ url: '/pages/catalog/index' });
  },

  goDetailItem: function (e) {
    wx.navigateTo({
      url: '/pages/item-detail/index?id=' + e.currentTarget.dataset.id
    });
  },

  goParent: function () {
    if (!this.data.parentItem) return;
    wx.navigateTo({
      url: '/pages/item-detail/index?id=' + this.data.parentItem.id
    });
  },

  goSeries: function () {
    if (!this.data.seriesEntry) return;
    wx.navigateTo({
      url: '/pages/series/index?id=' + this.data.seriesEntry.id
    });
  }
});
