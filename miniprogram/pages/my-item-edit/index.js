const store = require('../../services/store');
const localImage = require('../../utils/local-image');

const STATUS_OPTIONS = [
  { key: 'owned', label: '我拥有' },
  { key: 'pending', label: '待到货' },
  { key: 'wish', label: '心愿单' },
  { key: 'sold', label: '已卖出' }
];

Page({
  data: {
    isEdit: false,
    name: '',
    note: '',
    price: '',
    status: '',
    statusOptions: STATUS_OPTIONS,
    image: '',
    previewImage: '',
    saving: false
  },

  onLoad: function (options) {
    if (!options || !options.id) {
      wx.setNavigationBarTitle({ title: '添加物品' });
      return;
    }
    var item = store.getCustomItem(options.id);
    if (!item) {
      wx.showToast({ title: '物品不存在', icon: 'none' });
      setTimeout(function () {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.redirectTo({ url: '/pages/my-items/index' });
      }, 500);
      return;
    }
    this.itemId = item.id;
    this.originalImage = item.image;
    wx.setNavigationBarTitle({ title: '编辑物品' });
    this.setData({
      isEdit: true,
      name: item.name,
      note: item.note,
      price: item.price ? String(item.price) : '',
      status: item.status,
      image: item.image,
      previewImage: item.image
    });
  },

  onSelectStatus: function (e) {
    this.setData({ status: e.currentTarget.dataset.key });
  },

  onChooseImage: function () {
    var self = this;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sourceType: ['album', 'camera'],
      sizeType: ['compressed'],
      success: function (res) {
        var files = res.tempFiles || [];
        var path = files[0] && files[0].tempFilePath;
        if (!path) return;
        self.tempImage = path;
        self.setData({ previewImage: path });
      }
    });
  },

  onNameInput: function (e) {
    this.setData({ name: e.detail.value });
  },

  onNoteInput: function (e) {
    this.setData({ note: e.detail.value });
  },

  onPriceInput: function (e) {
    this.setData({ price: e.detail.value });
  },

  onSave: function () {
    if (this.data.saving || this.leaving) return;
    var name = String(this.data.name || '').trim();
    if (!this.data.previewImage && !this.data.image) {
      wx.showToast({ title: '请先选择物品图片', icon: 'none' });
      return;
    }
    if (!name) {
      wx.showToast({ title: '请填写物品名称', icon: 'none' });
      return;
    }
    var status = this.data.status;
    if (!status) {
      wx.showToast({ title: '请选择收入哪个收藏模块', icon: 'none' });
      return;
    }
    var self = this;
    this.setData({ saving: true });

    var persist = function (image) {
      var note = String(self.data.note || '').trim();
      var price = String(self.data.price || '').trim();
      var saved;
      if (self.data.isEdit) {
        saved = store.updateCustomItem(self.itemId, {
          name: name,
          note: note,
          price: price,
          status: status,
          image: image
        });
        if (saved && self.originalImage && self.originalImage !== image) {
          localImage.removeLocalImage(self.originalImage);
        }
      } else {
        saved = store.createCustomItem({
          name: name,
          note: note,
          price: price,
          status: status,
          image: image
        });
      }
      if (!saved) {
        self.setData({ saving: false });
        wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        return;
      }
      self.leaving = true;
      wx.showToast({ title: '已保存', icon: 'success' });
      setTimeout(function () {
        if (getCurrentPages().length > 1) wx.navigateBack();
        else wx.switchTab({ url: '/pages/collection/index' });
      }, 300);
    };

    if (this.tempImage) {
      localImage.saveLocalImage(this.tempImage).then(persist).catch(function () {
        self.setData({ saving: false });
        wx.showToast({ title: '图片保存失败，请重试', icon: 'none' });
      });
    } else {
      persist(this.data.image);
    }
  },

  onDelete: function () {
    if (this.leaving || !this.itemId) return;
    var self = this;
    wx.showModal({
      title: '删除物品',
      content: '删除后无法恢复，同时会从收藏页对应模块中移除。',
      confirmText: '删除',
      confirmColor: '#B5654A',
      success: function (res) {
        if (!res.confirm) return;
        var removed = store.deleteCustomItem(self.itemId);
        if (removed && removed.image) {
          localImage.removeLocalImage(removed.image);
        }
        self.leaving = true;
        wx.showToast({ title: '已删除', icon: 'none' });
        setTimeout(function () {
          if (getCurrentPages().length > 1) wx.navigateBack();
          else wx.redirectTo({ url: '/pages/my-items/index' });
        }, 350);
      }
    });
  }
});
