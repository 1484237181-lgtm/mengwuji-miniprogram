Component({
  properties: {
    visible: {
      type: Boolean,
      value: false
    },
    bottom: {
      type: Number,
      value: 48
    }
  },
  methods: {
    onTap: function () {
      wx.pageScrollTo({ scrollTop: 0, duration: 300 });
    }
  }
});
