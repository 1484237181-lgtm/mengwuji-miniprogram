const store = require('../../services/store');

const STATUS_LABELS = {
  owned: '我拥有',
  pending: '待到货',
  wish: '心愿单',
  sold: '已卖出'
};

Page({
  data: {
    items: [],
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onShow: function () {
    var items = store.getCustomItems().map(function (item) {
      return Object.assign({}, item, {
        statusLabel: STATUS_LABELS[item.status] || ''
      });
    });
    this.setData({ items: items });
  },

  goAdd: function () {
    wx.navigateTo({ url: '/pages/my-item-edit/index' });
  },

  goEdit: function (e) {
    wx.navigateTo({
      url: '/pages/my-item-edit/index?id=' + e.currentTarget.dataset.id
    });
  }
});
