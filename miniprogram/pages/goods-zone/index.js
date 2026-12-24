const store = require('../../services/store');
const zoneCollapse = require('../../utils/zone-collapse');

Page({
  data: {
    keyword: '',
    mode: 'year',
    tree: [],
    childUnit: '主题',
    seriesCount: 0,
    itemCount: 0,
    ownedCount: 0,
    searching: false,
    collapsedGroups: {},
    collapsedSubs: {},
    showBackTop: false
  },

  onShow: function () {
    this.refresh();
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  refresh: function () {
    var groups = store.getGoodsGroups(this.data.keyword, this.data.mode);
    this.setData({
      tree: zoneCollapse.decorateTree(
        groups.tree,
        this.data.collapsedGroups,
        this.data.collapsedSubs
      ),
      childUnit: groups.childUnit,
      seriesCount: groups.seriesCount,
      itemCount: groups.itemCount,
      ownedCount: groups.ownedCount,
      searching: groups.searching
    });
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value, collapsedGroups: {}, collapsedSubs: {} });
    this.refresh();
  },

  onClearSearch: function () {
    this.setData({ keyword: '', collapsedGroups: {}, collapsedSubs: {} });
    this.refresh();
  },

  onModeTap: function (e) {
    var mode = e.currentTarget.dataset.mode === 'topic' ? 'topic' : 'year';
    if (mode === this.data.mode) return;
    this.setData({ mode: mode, collapsedGroups: {}, collapsedSubs: {} });
    this.refresh();
  },

  onToggleGroup: function (e) {
    this.setData({
      collapsedGroups: zoneCollapse.toggleKey(
        this.data.collapsedGroups,
        e.currentTarget.dataset.key
      )
    });
    this.refresh();
  },

  onToggleSub: function (e) {
    var key = e.currentTarget.dataset.group + '|' + e.currentTarget.dataset.key;
    this.setData({
      collapsedSubs: zoneCollapse.toggleKey(this.data.collapsedSubs, key)
    });
    this.refresh();
  },

  goSeries: function (e) {
    wx.navigateTo({
      url: '/pages/series/index?id=' + e.currentTarget.dataset.id
    });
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
  }
});
