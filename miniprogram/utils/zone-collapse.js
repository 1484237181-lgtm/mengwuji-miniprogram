// 专区分组树折叠：把折叠状态合入分组和子分组，WXML 直接用 collapsed 控制显示。
function decorateTree(tree, collapsedGroups, collapsedSubs) {
  return (tree || []).map(function (group) {
    return Object.assign({}, group, {
      collapsed: !!(collapsedGroups && collapsedGroups[group.key]),
      children: (group.children || []).map(function (sub) {
        return Object.assign({}, sub, {
          collapsed: !!(collapsedSubs && collapsedSubs[group.key + '|' + sub.key])
        });
      })
    });
  });
}

function toggleKey(map, key) {
  var next = Object.assign({}, map || {});
  next[key] = !next[key];
  return next;
}

module.exports = {
  decorateTree: decorateTree,
  toggleKey: toggleKey
};
