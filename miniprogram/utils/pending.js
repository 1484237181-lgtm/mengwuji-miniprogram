// 待到货价格口径：商品显示价 = 预计总价 + 运费；尾款 = 预计总价 - 已付商品款。
// 只填预计总价、不填已付按全款已付清处理；运费不计入尾款。

function toAmount(value) {
  var n = Number(value);
  return isFinite(n) && n > 0 ? n : 0;
}

function summarizePending(input) {
  var record = input || {};
  var total = toAmount(record.total);
  var paid = toAmount(record.paid);
  var shipping = toAmount(record.shipping);

  if (!total) {
    return {
      total: 0,
      paid: paid,
      shipping: shipping,
      price: paid + shipping,
      balance: 0,
      state: 'unset',
      settled: false
    };
  }

  var balance = 0;
  var state = 'settled';
  if (paid > 0 && paid < total) {
    balance = total - paid;
    state = 'partial';
  }

  return {
    total: total,
    paid: paid,
    shipping: shipping,
    price: total + shipping,
    balance: balance,
    state: state,
    settled: state === 'settled'
  };
}

module.exports = {
  summarizePending: summarizePending
};
