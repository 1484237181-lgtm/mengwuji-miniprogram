const store = require('../../services/store');

function unique(list) {
  var out = [];
  list.forEach(function (value) {
    if (out.indexOf(value) < 0) out.push(value);
  });
  return out;
}

function groupByYear(list) {
  var groups = [];
  var index = {};
  list.forEach(function (item) {
    var year = String(item.year);
    if (!index[year]) {
      index[year] = { year: year, items: [] };
      groups.push(index[year]);
    }
    index[year].items.push(item);
  });
  groups.sort(function (a, b) {
    return Number(b.year) - Number(a.year);
  });
  return groups;
}

Page({
  data: {
    keyword: '',
    yearOptions: [],
    topicGroups: [],
    totalTopics: 0,
    goodsCount: 0,
    lotteryCount: 0,
    activityCount: 0,
    searching: false,
    showBackTop: false
  },

  onShow: function () {
    if (typeof this.getTabBar === 'function' && this.getTabBar()) {
      this.getTabBar().setData({ selected: 1 });
    }
    this.refresh();
  },

  onPageScroll: function (e) {
    var show = e.scrollTop > 320;
    if (show !== this.data.showBackTop) this.setData({ showBackTop: show });
  },

  refresh: function () {
    var keyword = String(this.data.keyword || '').trim().toLowerCase();
    var allTopics = store.getHistoryTopics();
    var counts = store.getTopicSeriesCounts();
    var topics = allTopics
      .filter(function (topic) {
        if (!keyword) return true;
        var text = [
          topic.titleZh,
          topic.titleJa,
          topic.year,
          topic.month,
          topic.year + '年',
          topic.month + '月'
        ]
          .join(' ')
          .toLowerCase();
        return text.indexOf(keyword) >= 0;
      })
      .map(function (topic) {
        var key = String(topic.id);
        return Object.assign({}, topic, {
          seriesCount: counts.byTopic[key] || 0,
          progress: (counts.progressByTopic && counts.progressByTopic[key]) || {
            owned: 0,
            total: 0,
            percent: 0,
            text: '0/0'
          }
        });
      });

    this.setData({
      yearOptions: unique(
        allTopics.map(function (topic) {
          return topic.year;
        })
      ),
      topicGroups: groupByYear(topics),
      totalTopics: topics.length,
      goodsCount: store.getGoodsSeries().length,
      lotteryCount: store.getLotterySeries().length,
      activityCount: store.getActivitySeries().length,
      searching: !!keyword
    });
  },

  onSearch: function (e) {
    this.setData({ keyword: e.detail.value });
    this.refresh();
  },

  onClearSearch: function () {
    this.setData({ keyword: '' });
    this.refresh();
  },

  onYearTap: function (e) {
    var year = e.currentTarget.dataset.year;
    setTimeout(function () {
      wx.pageScrollTo({
        selector: '#topic-year-' + year,
        offsetTop: -12,
        duration: 300
      });
    }, 60);
  },

  onTopicTap: function (e) {
    wx.navigateTo({
      url: '/pages/topic-series/index?topicId=' + e.currentTarget.dataset.id
    });
  },

  goGoodsZone: function () {
    wx.navigateTo({ url: '/pages/goods-zone/index' });
  },

  goLotteryZone: function () {
    wx.navigateTo({ url: '/pages/lottery-zone/index' });
  },

  goActivityZone: function () {
    wx.navigateTo({ url: '/pages/activity-zone/index' });
  }
});
