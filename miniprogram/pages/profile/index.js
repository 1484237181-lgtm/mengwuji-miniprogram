const store = require('../../services/store');
const constants = require('../../utils/constants');
const config = require('../../config');

Page({
  data: {
    version: config.VERSION,
    total: 0,
    ownedCostText: '¥0',
    wishBudgetText: '¥0',
    statusBars: [],
    barTotal: 0,
    characters: [],
    pureMode: false
  },

  onLoad: function () {
    this.refresh();
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 3 });
    }
    this.refresh();
  },

  refresh: function () {
    var stats = store.getStats();
    var statusBars = constants.STATUS_ORDER.map(function (key) {
      var meta = constants.STATUS[key];
      return {
        key: key,
        label: meta.label,
        color: meta.color,
        count: stats.counts[key] || 0
      };
    });
    var barTotal = statusBars.reduce(function (sum, entry) {
      return sum + entry.count;
    }, 0);
    statusBars.forEach(function (entry) {
      entry.percent = barTotal
        ? Math.round((entry.count / barTotal) * 100)
        : 0;
    });

    this.setData({
      total: stats.total,
      ownedCostText: stats.ownedCostText,
      wishBudgetText: stats.wishBudgetText,
      statusBars: statusBars,
      barTotal: barTotal,
      characters: stats.characters.slice(0, 5),
      pureMode: store.isPureMode()
    });
  },

  goExport: function () {
    wx.navigateTo({ url: '/pages/export/index' });
  },

  goSettings: function () {
    wx.navigateTo({ url: '/pages/settings/index' });
  }
});
