const constants = require('../../utils/constants');

Page({
  data: {
    title: '',
    content: ''
  },

  onLoad: function (options) {
    var type = options.type || 'about';
    var doc = constants.LEGAL[type] || constants.LEGAL.about;
    wx.setNavigationBarTitle({ title: doc.title });
    this.setData({ title: doc.title, content: doc.content });
  }
});
