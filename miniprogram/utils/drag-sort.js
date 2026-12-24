// 拖动排序共用逻辑：列表重排、已保存顺序应用、页面坐标测量与命中判断。

function findIndexByKey(list, key) {
  for (var i = 0; i < (list || []).length; i += 1) {
    if (list[i] && list[i].key === key) return i;
  }
  return -1;
}

// 让 fromKey 占据 toKey 原来的位置，中间条目顺移，返回新数组。
// 向后拖时插到目标之后，避免拖到相邻下一格时原地不动。
function moveByKey(list, fromKey, toKey) {
  var items = (list || []).slice();
  var from = findIndexByKey(items, fromKey);
  if (from < 0) return items;
  var to = findIndexByKey(items, toKey);
  if (to < 0 || to === from) return items;
  var moved = items.splice(from, 1)[0];
  var targetIndex = findIndexByKey(items, toKey);
  if (targetIndex < 0) return (list || []).slice();
  if (from < to) targetIndex += 1;
  items.splice(targetIndex, 0, moved);
  return items;
}

// orderKeys 里没有的新条目默认排最前；fresh: 'last' 时排最后。
function applyOrder(list, orderKeys, options) {
  var items = (list || []).slice();
  var rank = {};
  (orderKeys || []).forEach(function (key, index) {
    if (key && rank[key] === undefined) rank[key] = index;
  });
  var freshFirst = !options || options.fresh !== 'last';
  var known = [];
  var fresh = [];
  items.forEach(function (entry) {
    var key = entry && entry.key;
    if (key !== undefined && rank[key] !== undefined) known.push(entry);
    else fresh.push(entry);
  });
  known.sort(function (a, b) {
    return rank[a.key] - rank[b.key];
  });
  return freshFirst ? fresh.concat(known) : known.concat(fresh);
}

// 读取条目相对页面顶部的坐标，拖动过程中页面滚动也不会让缓存失效。
function measureEntries(page, selector, callback) {
  if (typeof wx === 'undefined' || !wx.createSelectorQuery) {
    callback([]);
    return;
  }
  var query = wx.createSelectorQuery().in(page);
  // 小程序 fields 里 rect 只含 left/right/top/bottom，尺寸要单独开启 size 才返回 width/height。
  query.selectAll(selector).fields({ rect: true, size: true, dataset: true });
  query.selectViewport().scrollOffset();
  query.exec(function (res) {
    var nodes = (res && res[0]) || [];
    var scrollTop = (res && res[1] && res[1].scrollTop) || 0;
    var rects = [];
    nodes.forEach(function (node) {
      if (!node) return;
      var dataset = node.dataset || {};
      if (!dataset.key) return;
      var left = node.left || 0;
      var top = node.top || 0;
      var width = node.width;
      var height = node.height;
      if (width == null && node.right != null) width = node.right - left;
      if (height == null && node.bottom != null) height = node.bottom - top;
      width = width || 0;
      height = height || 0;
      if (!width || !height) return;
      rects.push({
        key: dataset.key,
        groupKey: dataset.group || '',
        top: top + scrollTop,
        bottom: (node.bottom != null ? node.bottom : top + height) + scrollTop,
        left: left,
        right: node.right != null ? node.right : left + width
      });
    });
    callback(rects);
  });
}

function hitTest(rects, pageX, pageY, accept) {
  var list = rects || [];
  for (var i = 0; i < list.length; i += 1) {
    var rect = list[i];
    if (accept && !accept(rect)) continue;
    if (
      pageX >= rect.left &&
      pageX <= rect.right &&
      pageY >= rect.top &&
      pageY <= rect.bottom
    ) {
      return rect;
    }
  }
  return null;
}

module.exports = {
  moveByKey: moveByKey,
  applyOrder: applyOrder,
  measureEntries: measureEntries,
  hitTest: hitTest
};
