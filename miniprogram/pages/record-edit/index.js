const store = require('../../services/store');
const constants = require('../../utils/constants');
const format = require('../../utils/format');
const pending = require('../../utils/pending');

const CHANNELS = ['官店', '中古', '拼团', '抽赏', '朋友', '其他'];

const NUMBER_FIELDS = [
  'qty',
  'budget',
  'paid',
  'total',
  'shipping',
  'price',
  'askingPrice',
  'cost'
];

function summarizeText(text) {
  var value = String(text || '');
  if (!value) return '未填写';
  var compact = value.replace(/\s+/g, ' ');
  return compact.length > 8 ? compact.slice(0, 8) + '…' : compact;
}

function summarizeRating(value) {
  var rating = Number(value || 0);
  if (!rating) return '未评';
  var out = '';
  for (var i = 1; i <= 5; i += 1) {
    out += i <= rating ? '★' : '☆';
  }
  return out;
}

function buildAttachSummary(form) {
  return {
    ratingText: summarizeRating(form.privateRating),
    privateNoteText: summarizeText(form.privateNote),
    noteText: summarizeText(form.note)
  };
}

Page({
  data: {
    isExisting: false,
    item: null,
    status: 'wish',
    statusLabel: '心愿',
    statusClass: 'status-wish',
    form: {},
    priorityOptions: constants.PRIORITIES,
    conditionOptions: constants.CONDITIONS,
    tagOptions: constants.TAG_STATUS,
    channelOptions: ['未选择'].concat(CHANNELS),
    priorityIndex: 0,
    stars: [1, 2, 3, 4, 5],
    ratingText: '未评',
    privateNoteText: '未填写',
    noteText: '未填写',
    keyboardOpen: false,
    sheetType: '',
    sheetTitle: '',
    sheetRating: 0,
    sheetValue: '',
    sheetMax: 300,
    sheetPlaceholder: '',
    pendingCalc: {
      state: 'unset',
      priceText: format.cny(0),
      breakdownText: '',
      balanceText: format.cny(0)
    }
  },

  onLoad: function (options) {
    var record = null;
    var item = null;
    var status = options.status || 'wish';
    this.returnToBrowse = !!(options && options.returnTo === 'browse');

    if (options.id) {
      record = store.getRecord(options.id);
      if (!record) {
        wx.showToast({ title: '记录不存在', icon: 'none' });
        return;
      }
      item = store.getItem(record.itemId);
      status = record.status;
    } else if (options.itemId) {
      item = store.getItem(options.itemId);
    }

    if (!item) {
      wx.showToast({ title: '条目不存在', icon: 'none' });
      return;
    }

    var form = this.buildForm(record, status);
    var meta = constants.STATUS[status] || constants.STATUS.wish;
    wx.setNavigationBarTitle({ title: record ? '编辑记录' : '添加记录' });

    var channelOptions = ['未选择'].concat(CHANNELS);
    if (form.channel && channelOptions.indexOf(form.channel) < 0) {
      channelOptions.push(form.channel);
    }
    var conditionOptions = constants.CONDITIONS.slice();
    if (form.condition && conditionOptions.indexOf(form.condition) < 0) {
      conditionOptions.push(form.condition);
    }
    var tagOptions = constants.TAG_STATUS.slice();
    if (form.tagStatus && tagOptions.indexOf(form.tagStatus) < 0) {
      tagOptions.push(form.tagStatus);
    }
    var priorityOptions = constants.PRIORITIES.slice();
    if (form.priority && priorityOptions.indexOf(form.priority) < 0) {
      priorityOptions.push(form.priority);
    }
    var priorityIndex = priorityOptions.indexOf(form.priority);
    var summary = buildAttachSummary(form);

    this.setData({
      isExisting: !!record,
      recordId: record ? record.id : '',
      item: item,
      status: status,
      statusLabel: meta.label,
      statusClass: meta.className,
      form: form,
      channelOptions: channelOptions,
      conditionOptions: conditionOptions,
      tagOptions: tagOptions,
      priorityOptions: priorityOptions,
      priorityIndex: priorityIndex >= 0 ? priorityIndex : 0,
      ratingText: summary.ratingText,
      privateNoteText: summary.privateNoteText,
      noteText: summary.noteText,
      pendingCalc: this.buildPendingCalc(form)
    });
  },

  buildPendingCalc: function (form) {
    var info = pending.summarizePending(form);
    var calc = {
      state: info.state,
      priceText: format.cny(info.price),
      breakdownText:
        info.total > 0
          ? info.shipping > 0
            ? '预计总价 ' + format.cny(info.total) + ' + 运费 ' + format.cny(info.shipping)
            : '预计总价 ' + format.cny(info.total)
          : '未填预计总价，暂按已付商品款 + 运费显示',
      balanceText: format.cny(info.balance)
    };
    return calc;
  },

  buildForm: function (record, status) {
    var base = {
      qty: 1,
      note: '',
      privateRating: 0,
      privateNote: ''
    };
    if (!record) {
      if (status === 'owned') base.acquiredDate = format.today();
      if (status === 'sold') base.soldDate = format.today();
      base.priority = '普通';
      base.condition = '未知';
      base.tagStatus = '未知';
      return base;
    }
    var form = Object.assign({}, base, record);
    NUMBER_FIELDS.forEach(function (field) {
      form[field] = form[field] === undefined || form[field] === null ? '' : String(form[field]);
    });
    return form;
  },

  onSelectStatus: function (e) {
    var status = e.currentTarget.dataset.status;
    var meta = constants.STATUS[status];
    var patch = {
      status: status,
      statusLabel: meta.label,
      statusClass: meta.className
    };
    if (status === 'owned' && !this.data.form.acquiredDate) {
      patch['form.acquiredDate'] = format.today();
    }
    if (status === 'pending') {
      patch.pendingCalc = this.buildPendingCalc(this.data.form);
    }
    this.setData(patch);
  },

  onFieldInput: function (e) {
    var field = e.currentTarget.dataset.field;
    var value = e.detail.value;
    var patch = {};
    patch['form.' + field] = value;
    if (
      this.data.status === 'pending' &&
      (field === 'total' || field === 'paid' || field === 'shipping')
    ) {
      var form = Object.assign({}, this.data.form);
      form[field] = value;
      patch.pendingCalc = this.buildPendingCalc(form);
    }
    this.setData(patch);
  },

  onPickOption: function (e) {
    var index = Number(e.detail.value);
    this.setData({
      'form.priority': this.data.priorityOptions[index],
      priorityIndex: index
    });
  },

  onSelectOption: function (e) {
    var field = e.currentTarget.dataset.field;
    var value = e.currentTarget.dataset.value;
    var patch = {};
    if (field === 'channel') {
      patch['form.channel'] = value === '未选择' ? '' : value;
    } else if (field === 'condition') {
      patch['form.condition'] = value;
    } else if (field === 'tagStatus') {
      patch['form.tagStatus'] = value;
    } else {
      return;
    }
    this.setData(patch);
  },

  onDateChange: function (e) {
    var patch = {};
    patch['form.' + e.currentTarget.dataset.field] = e.detail.value;
    this.setData(patch);
  },

  onInputFocus: function () {
    if (!this.data.keyboardOpen) this.setData({ keyboardOpen: true });
  },

  onInputBlur: function () {
    if (this.data.keyboardOpen) this.setData({ keyboardOpen: false });
  },

  onOpenSheet: function (e) {
    var type = e.currentTarget.dataset.type;
    var form = this.data.form;
    var patch = {
      sheetType: type,
      sheetValue: '',
      sheetRating: 0
    };
    if (type === 'rating') {
      patch.sheetTitle = '私人评分';
      patch.sheetRating = Number(form.privateRating || 0);
      patch.sheetMax = 5;
      patch.sheetPlaceholder = '';
    } else if (type === 'privateNote') {
      patch.sheetTitle = '私人笔记';
      patch.sheetValue = form.privateNote || '';
      patch.sheetMax = 300;
      patch.sheetPlaceholder = '手感、瑕疵、收藏理由……';
    } else if (type === 'note') {
      patch.sheetTitle = '备注';
      patch.sheetValue = form.note || '';
      patch.sheetMax = 200;
      patch.sheetPlaceholder = '补充说明（选填）';
    } else {
      return;
    }
    this.setData(patch);
  },

  onSheetRating: function (e) {
    this.setData({ sheetRating: Number(e.currentTarget.dataset.value || 0) });
  },

  onSheetInput: function (e) {
    this.setData({ sheetValue: e.detail.value });
  },

  onSheetClear: function () {
    if (this.data.sheetType === 'rating') {
      this.setData({ sheetRating: 0 });
    } else {
      this.setData({ sheetValue: '' });
    }
  },

  onCloseSheet: function () {
    this.setData({
      sheetType: '',
      sheetValue: '',
      sheetRating: 0,
      keyboardOpen: false
    });
  },

  onSheetSave: function () {
    var type = this.data.sheetType;
    if (!type) return;
    var form = Object.assign({}, this.data.form);
    var patch = {};
    if (type === 'rating') {
      form.privateRating = Number(this.data.sheetRating || 0);
      patch['form.privateRating'] = form.privateRating;
    } else if (type === 'privateNote') {
      form.privateNote = this.data.sheetValue;
      patch['form.privateNote'] = form.privateNote;
    } else if (type === 'note') {
      form.note = this.data.sheetValue;
      patch['form.note'] = form.note;
    }
    Object.assign(patch, buildAttachSummary(form), {
      sheetType: '',
      sheetValue: '',
      sheetRating: 0,
      keyboardOpen: false
    });
    this.setData(patch);
  },

  onPendingRule: function () {
    wx.showModal({
      title: '待到货价格规则',
      content:
        '商品总价 = 预计总价 + 运费；尾款 = 预计总价 − 已付商品款。只填预计总价、不填已付时按全款已付清处理；已付低于预计总价时差额记为待付尾款。运费计入商品总价和到货后的入手成本，不计入尾款。',
      showCancel: false,
      confirmText: '知道了'
    });
  },

  collectRecord: function () {
    var form = this.data.form;
    var record;
    if (this.data.isExisting) {
      record = store.getRecord(this.data.recordId);
    } else {
      record = store.newRecord(this.data.item.id, this.data.status);
    }
    if (!record) return null;

    Object.keys(form).forEach(function (key) {
      record[key] = form[key];
    });
    NUMBER_FIELDS.forEach(function (field) {
      record[field] = Number(record[field] || 0);
    });
    record.privateRating = Number(record.privateRating || 0);
    record.status = this.data.status;
    if (record.status === 'owned' && !record.price) {
      var pendingInfo = pending.summarizePending(form);
      if (pendingInfo.total > 0) record.price = pendingInfo.total;
      else if (record.paid) record.price = Number(record.paid);
    }
    return record;
  },

  onSave: function () {
    if (this._submitting) return;
    if (
      this.data.status === 'sold' &&
      (this.data.form.price === '' || this.data.form.price === undefined)
    ) {
      wx.showToast({ title: '请填写售出价', icon: 'none' });
      return;
    }
    var record = this.collectRecord();
    if (!record) return;
    var self = this;
    this._submitting = true;
    store.saveRecord(record);
    wx.showToast({ title: '已保存', icon: 'success' });
    setTimeout(function () {
      self._submitting = false;
      var pages = typeof getCurrentPages === 'function' ? getCurrentPages() : [];
      var delta = self.returnToBrowse && pages.length >= 3 ? 2 : 1;
      wx.navigateBack({ delta: delta });
    }, 500);
  },

  onAdvance: function (e) {
    this.requestAdvance(e.currentTarget.dataset.to);
  },

  onAdvanceMenu: function () {
    var self = this;
    var options = [];
    var targets = [];
    if (this.data.status === 'wish') {
      options = ['转为待到货', '标记已拥有'];
      targets = ['pending', 'owned'];
    } else if (this.data.status === 'pending') {
      options = ['确认到货 · 已拥有'];
      targets = ['owned'];
    } else if (this.data.status === 'owned') {
      options = ['标记已卖出'];
      targets = ['sold'];
    }
    if (!options.length) return;
    wx.showActionSheet({
      itemList: options,
      success: function (res) {
        var to = targets[res.tapIndex];
        if (to) self.requestAdvance(to);
      }
    });
  },

  requestAdvance: function (to) {
    if (!to || !constants.STATUS[to]) return;
    var label = constants.STATUS[to].label;
    var record = this.collectRecord();
    if (!record) return;
    var self = this;
    wx.showModal({
      title: '更新状态',
      content: '保存当前内容并标记为「' + label + '」？',
      success: function (res) {
        if (!res.confirm) return;
        store.saveRecord(record);
        var updated = store.changeStatus(record.id, to);
        var meta = constants.STATUS[to];
        var patch = {
          status: to,
          statusLabel: meta.label,
          statusClass: meta.className
        };
        if (to === 'owned') {
          patch['form.acquiredDate'] = format.today();
          var pendingInfo = pending.summarizePending(self.data.form);
          if (self.data.status === 'pending') {
            if (pendingInfo.total > 0) {
              patch['form.price'] = String(pendingInfo.total);
              patch['form.cost'] = String(pendingInfo.price);
            } else {
              var formPrice = Number(self.data.form.price || 0);
              var fallbackPrice = formPrice > 0 ? formPrice : Number(self.data.form.paid || 0);
              patch['form.price'] = String(fallbackPrice);
              patch['form.cost'] = String(
                fallbackPrice + Number(self.data.form.shipping || 0)
              );
            }
          } else if (!self.data.form.price && self.data.form.paid) {
            patch['form.price'] = String(self.data.form.paid);
          }
        }
        if (to === 'sold') {
          patch['form.soldDate'] =
            (updated && updated.soldDate) || format.today();
          patch['form.cost'] = String(
            updated && updated.cost !== undefined
              ? updated.cost
              : Number(self.data.form.price || 0) +
                Number(self.data.form.shipping || 0)
          );
          patch['form.price'] =
            updated && Number(updated.price || 0) > 0
              ? String(updated.price)
              : '';
        }
        self.setData(patch);
        wx.showToast({ title: '已更新为' + label, icon: 'none' });
      }
    });
  },

  onDelete: function () {
    if (this._submitting) return;
    var self = this;
    wx.showModal({
      title: '删除记录',
      content: '删除后无法恢复，确定删除这条个人记录？',
      confirmColor: '#B5654A',
      success: function (res) {
        if (!res.confirm) return;
        self._submitting = true;
        store.removeRecord(self.data.recordId);
        wx.showToast({ title: '已删除', icon: 'none' });
        setTimeout(function () {
          self._submitting = false;
          wx.navigateBack();
        }, 400);
      }
    });
  },

  noop: function () {}
});
