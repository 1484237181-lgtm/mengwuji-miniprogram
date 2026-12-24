const store = require('../../services/store');
const zoneCollapse = require('../../utils/zone-collapse');

Page({
  data: {
    keyword: '',
    mode: 'year',
    type: 'all',
    typeFilters: [],
    tree: [],
    childUnit: '主题',
    seriesCount: 0,
    itemCount: 0,
    ownedCount: 0,
    typeCounts: { all: 0, event: 0, limited: 0, collab: 0, prize: 0, license: 0, store: 0 },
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
    var groups = store.getActivityGroups(
      this.data.keyword,
      this.data.mode,
      this.data.type
    );
    var counts = groups.typeCounts;
    this.setData({
      tree: zoneCollapse.decorateTree(
        groups.tree,
        this.data.collapsedGroups,
        this.data.collapsedSubs
      ),
      childUnit: groups.childUnit,
      typeFilters: [
        { key: 'all', label: '全部', count: counts.all },
        { key: 'event', label: '活动', count: counts.event },
        { key: 'limited', label: '快闪店', count: counts.limited },
        { key: 'collab', label: '联名', count: counts.collab },
        { key: 'prize', label: '景品', count: counts.prize },
        { key: 'license', label: '授权', count: counts.license },
        { key: 'store', label: '门店限定', count: counts.store }
      ],
      seriesCount: groups.seriesCount,
      itemCount: groups.itemCount,
      ownedCount: groups.ownedCount,
      typeCounts: counts,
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

  onTypeTap: function (e) {
    var type = e.currentTarget.dataset.type;
    if (type === this.data.type) return;
    this.setData({ type: type, collapsedGroups: {}, collapsedSubs: {} });
    this.refresh();
  },

  onModeTap: function (e) {
    var mode = e.currentTarget.dataset.mode === 'theme' ? 'theme' : 'year';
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
