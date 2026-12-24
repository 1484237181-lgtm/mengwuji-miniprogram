Component({
  data: {
    selected: 0,
    list: [
      { key: 'catalog', text: '图鉴', pagePath: 'pages/catalog/index' },
      { key: 'zone', text: '系列专区', pagePath: 'pages/series-zone/index' },
      { key: 'collection', text: '收藏', pagePath: 'pages/collection/index' },
      { key: 'profile', text: '我的', pagePath: 'pages/profile/index' }
    ]
  },

  methods: {
    switchTab: function (e) {
      var index = Number(e.currentTarget.dataset.index);
      var path = e.currentTarget.dataset.path;
      this.setData({ selected: index });
      wx.switchTab({ url: '/' + path });
    }
  }
});
