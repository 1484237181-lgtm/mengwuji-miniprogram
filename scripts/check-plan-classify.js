// 本地分类器回归检查：只验证建议结果，不写数据库。
// 用法：node scripts/check-plan-classify.js
const assert = require('assert');
const { classifyPlan } = require('../admin/classify-plan');

function run(input) {
  return classifyPlan(input);
}

function hasKind(list, kind) {
  return (list || []).some(function (item) {
    return item.kind === kind;
  });
}

// 1. 官方 Thema → 官方主题；コリラックマ 不应再命中 リラックマ。
const theme = run({ title: 'コリラックマクローゼット', topicCategory: 'Thema' });
assert.strictEqual(theme.kind, 'official_theme');
assert.strictEqual(theme.character, 'コリラックマ');
assert.strictEqual(theme.sourceSection, 'official_theme');
assert.strictEqual(theme.parentSuggestion, null);

// 2. 只有 Goods Info → 独立商品线。
const goods = run({ title: 'コリラックマクローゼット', topicCategory: 'GoodsInformation' });
assert.strictEqual(goods.kind, 'product_line');
assert.strictEqual(goods.parentSuggestion, null);

// 3. 续篇只给父级建议，不自动设父级。
const sequel = run({
  title: 'ネオ・リラッくじ Part14',
  topicCategory: 'GoodsInformation',
  plans: []
});
assert.strictEqual(sequel.kind, 'sequel');
assert.strictEqual(sequel.parentSuggestion, null);
const sequelWithParent = run({
  title: 'ネオ・リラッくじ Part14',
  topicCategory: 'GoodsInformation',
  plans: [{ id: 'plan-old', name: 'ネオ・リラッくじ', nameJa: 'ネオ・リラッくじ' }]
});
assert.strictEqual(sequelWithParent.kind, 'sequel');
assert.ok(sequelWithParent.parentSuggestion);
assert.strictEqual(sequelWithParent.parentSuggestion.planId, 'plan-old');

// 4. 明确外部 IP 联动。
const collab = run({
  title: '鬼滅の刃 × リラックマ',
  topicCategory: 'SpecialSite,Collaboration',
  url: 'https://www.san-x.co.jp/ja/special/demo/'
});
assert.strictEqual(collab.kind, 'collab');
assert.ok(collab.collabTags.indexOf('external_ip') >= 0);
assert.ok(collab.collabParties.indexOf('鬼滅の刃') >= 0);
assert.strictEqual(collab.sourceSection, 'collaboration');
assert.strictEqual(collab.parentSuggestion, null);

// 5. BASIC 常驻商品线。
const basic = run({ title: 'BASIC RILAKKUMA KNIT SELECTION', topicCategory: 'GoodsInformation' });
assert.strictEqual(basic.kind, 'basic');

// 6. 外部餐饮联动 + 自家跨角色合集。
const sushi = run({
  title: 'くら寿司 × San-X Universe',
  topicCategory: 'SpecialSite,Collaboration'
});
assert.strictEqual(sushi.kind, 'collab');
assert.ok(sushi.collabParties.indexOf('くら寿司') >= 0);
assert.ok(sushi.collabTags.indexOf('brand') >= 0);
assert.ok(sushi.collabTags.indexOf('food_channel') >= 0);
assert.ok(sushi.collabTags.indexOf('self_cross_character') >= 0);

// 7. 露营只是题材词，不是联动。
const camping = run({ title: 'リラックマ キャンプテーマ', topicCategory: 'Thema' });
assert.strictEqual(camping.kind, 'official_theme');
assert.ok(!hasKind(camping.alternatives, 'collab'));

// 8. 未知 × 对方 → 待判定，不写正式合作方。
const unknown = run({ title: '謎ブランド × リラックマ' });
assert.strictEqual(unknown.kind, 'undecided');
assert.ok(hasKind(unknown.alternatives, 'collab'));
assert.deepStrictEqual(unknown.collabParties, []);
assert.ok(unknown.signals.unverifiedParties.indexOf('謎ブランド') >= 0);

// 9. 正文里的 W×H 不应触发联动。
const size = run({
  title: 'リラックマ グッズ',
  text: 'サイズ W×H 200mm',
  topicCategory: 'GoodsInformation'
});
assert.strictEqual(size.kind, 'product_line');
assert.ok(!hasKind(size.alternatives, 'collab'));

console.log('[check-plan-classify] 9 组样例通过');
