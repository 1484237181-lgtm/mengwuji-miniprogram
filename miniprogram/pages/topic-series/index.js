const store = require('../../services/store');

function safeDecode(value) {
  var text = String(value == null ? '' : value);
  try {
    return decodeURIComponent(text);
  } catch (err) {
    return text;
  }
}

function decorateSeries(series) {
  return {
    id: series.id,
    name: series.name,
    nameJa: series.nameJa || '',
    year: series.year || '',
    category: series.category || '',
    image: series.image || '',
    itemCount: series.itemCount || (series.seriesItems || []).length,
    topicName: series.topicName || ''
  };
}

Page({
  data: {
    topic: null,
    isTheme: false,
    title: '',
    subtitle: '',
    banner: '',
    keyword: '',
    yearGroups: [],
    total: 0,
    collapsedYears: {},
    showBackTop: false
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  onLoad: function (options) {
    var theme = options && options.theme ? safeDecode(options.theme).trim() : '';
    if (!options.topicId && theme) {
      var matchedTopic = store.getTopicByTheme(theme);
      if (matchedTopic) {
        wx.redirectTo({
          url: '/pages/topic-series/index?topicId=' + matchedTopic.id
        });
        return;
      }
      this.allSeries = store.getSeriesByTheme(theme).map(decorateSeries);
      wx.setNavigationBarTitle({ title: theme });
      this.setData({
        topic: null,
        isTheme: true,
        title: theme,
        subtitle: '主题 · ' + this.allSeries.length + ' 个系列',
        banner: ''
      });
      this.refresh();
      return;
    }
    var topic = store.getHistoryTopic(options.topicId);
    if (!topic) {
      wx.showToast({ title: '专题不存在', icon: 'none' });
      return;
    }
    this.allSeries = store.getTopicSeries(topic.id).map(decorateSeries);
    wx.setNavigationBarTitle({ title: topic.titleZh });
    this.setData({
      topic: topic,
      isTheme: false,
      title: topic.titleZh,
      subtitle: topic.titleJa + ' · ' + topic.month + '月',
      banner: topic.image || ''
    });
    this.refresh();
  },

  refresh: function () {
    var keyword = String(this.data.keyword || '').trim().toLowerCase();
    var list = (this.allSeries || []).slice();
    if (keyword) {
      list = list.filter(function (series) {
        return [
          series.name,
          series.nameJa,
          series.year,
          series.category,
          series.topicName
        ]
          .join(' ')
          .toLowerCase()
          .indexOf(keyword) >= 0;
      });
    }
    list.sort(function (a, b) {
      var ya = Number(a.year) || 0;
      var yb = Number(b.year) || 0;
      if (ya !== yb) return yb - ya;
      return String(a.name || a.nameJa || '').localeCompare(String(b.name || b.nameJa || ''));
    });

    var grouped = {};
    list.forEach(function (series) {
      var year = series.year ? String(series.year) : '其他';
      if (!grouped[year]) grouped[year] = [];
      grouped[year].push(series);
    });
    var years = Object.keys(grouped).filter(function (year) {
      return year !== '其他';
    }).sort(function (a, b) {
      return Number(b) - Number(a);
    });
    if (grouped['其他']) years.push('其他');

    this.setData({
      yearGroups: years.map(function (year) {
        return {
          year: year,
          items: grouped[year],
          collapsed: !!this.data.collapsedYears[year]
        };
      }, this),
      total: list.length
    });
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value, collapsedYears: {} });
    this.refresh();
  },

  onClearSearch: function () {
    this.setData({ keyword: '', collapsedYears: {} });
    this.refresh();
  },

  onToggleYear: function (e) {
    var year = e.currentTarget.dataset.year;
    var next = Object.assign({}, this.data.collapsedYears);
    next[year] = !next[year];
    this.setData({ collapsedYears: next });
    this.refresh();
  },

  goSeries: function (e) {
    wx.navigateTo({
      url: '/pages/series/index?id=' + e.currentTarget.dataset.id
    });
  }
});
