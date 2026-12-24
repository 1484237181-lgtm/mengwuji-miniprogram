const store = require('../../services/store');
const config = require('../../config');

Page({
  data: {
    pureMode: false,
    version: config.VERSION,
    useMock: config.USE_MOCK,
    recordCount: 0,
    isOfficial: false,
    catalogSource: '本地示例数据'
  },

  onShow: function () {
    this.refresh();
  },

  refresh: function () {
    var isOfficial = store.isOfficialCatalog();
    this.setData({
      pureMode: store.isPureMode(),
      recordCount: store.getRecordsWithItems().length,
      isOfficial: isOfficial,
      catalogSource: isOfficial ? '公开图鉴（COS 同步 / 本地缓存）' : '本地示例数据'
    });
  },

  onTogglePureMode: function (e) {
    var on = e.detail.value;
    store.setPureMode(on);
    this.setData({ pureMode: on });
    wx.showToast({
      title: on ? '已开启纯净模式' : '已关闭纯净模式',
      icon: 'none'
    });
  },

  goLegal: function (e) {
    wx.navigateTo({
      url: '/pages/legal/index?type=' + e.currentTarget.dataset.type
    });
  },

  goAdmin: function () {
    wx.navigateTo({ url: '/pages/admin/index' });
  },

  onResetDemo: function () {
    var self = this;
    wx.showModal({
      title: '恢复示例数据',
      content: '会用 4 条示例记录覆盖当前全部记录，确定继续？',
      success: function (res) {
        if (!res.confirm) return;
        store.resetDemoData();
        self.refresh();
        wx.showToast({ title: '已恢复示例数据', icon: 'none' });
      }
    });
  },

  onClearRecords: function () {
    var self = this;
    wx.showModal({
      title: '清空全部记录',
      content: '将删除本机所有收藏记录，且无法恢复。确定继续？',
      confirmColor: '#B5654A',
      success: function (res) {
        if (!res.confirm) return;
        store.clearAllRecords();
        self.refresh();
        wx.showToast({ title: '已清空', icon: 'none' });
      }
    });
  }
});
