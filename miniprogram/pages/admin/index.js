const store = require('../../services/store');

Page({
  data: {
    itemCount: 0,
    demoCount: 0,
    rightsPending: 0
  },

  onShow: function () {
    var items = store.getItems('', '全部');
    var demoCount = items.filter(function (item) {
      return item.isDemo;
    }).length;
    var rightsPending = items.filter(function (item) {
      return item.rightsStatus !== '已确认' && item.rightsStatus !== '可用';
    }).length;
    this.setData({
      itemCount: items.length,
      demoCount: demoCount,
      rightsPending: rightsPending
    });
  },

  notReady: function (e) {
    wx.showToast({
      title: e.currentTarget.dataset.name + '将在 M2 接入',
      icon: 'none'
    });
  }
});
