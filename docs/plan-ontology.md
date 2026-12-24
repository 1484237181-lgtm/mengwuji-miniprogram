# 企划分类与系列专题归属：San-X 官网格与分类规则

本文约定后台工作台与系列专区共用的企划（plan）分类语义，以及小程序「专题 → 系列 → 商品」的归属规则。核心原则：

- **不做父子层级。** 企划分类只描述这条记录属于哪类 San-X 内容，不再表达「谁是谁的父级」。
- **专题是固定顶层。** 系列专区的一级是固定的历年专题（`history_topics`）；专题下面是系列，系列下面是商品。
- **系列可以不归属专题。** `series.history_topic_id` 可空；没有专题的系列不会被隐藏，也不为了填满层级而硬挂。普通商品专区和活动专区会按年份或自定义主题展示。
- **分类只是草稿。** `admin/classify-plan.js` 只产生候选、证据、置信度；不写库、不自动确认。
- **以官网证据为准。** 只有官网明确标注「○○テーマ」的才是官方主题；只有 Goods Info 列表的是独立商品企划。

## 1. 官网分区

专题队列与专题包把官网的原始分类（如 `Thema,GoodsInformation`）传给分类器，分类器再归一成主分区。原始分类全部保留在 `classification_json.rawSections`。

| 原始分区 | 归一值 | 说明 |
| --- | --- | --- |
| `Thema` | `official_theme` | 官方主题页；只有这类明确主题才给 `official_theme` 88 |
| `Goods` / `GoodsInformation` | `goods_info` | 独立商品列表，没有主题页证据时只给 `product_line` |
| `Event` / `SpecialTravelingEvent` | `event` | 活动、巡回活动 |
| `SpecialSite` 或 URL 含 `/ja/special/` | `special_page` | 特设页；可能联动，也可能只是普通专题页 |
| `Collaboration` | `collaboration` | 官网联动分区 |
| `RirakkumaStore` 或 URL 含 `/ja/store-blogs/` | `store` | 店铺限定 / 店铺博客 |
| `AdvanceInfo` | `advance_info` | 先行情报 |
| `SecretStory` 或 URL 含 `/ja/blog/` | `blog` | 新闻 / 博客 |
| 其他 / 缺失 | `unknown` | 保留原值，不猜 |

主分区按优先级取一个：`collaboration > official_theme > special_page > event > store > goods_info > advance_info > blog > unknown`。原始分类、URL 形态、候选和证据都写入 `classification_json`，前台不导出。

## 2. 企划类型（单一选择）

`plans.kind` 九选一，界面与小程序标签一致：

| kind | 中文 | 判定信号 | 基础置信度 |
| --- | --- | --- | --- |
| `official_theme` | 官方主题 | 官网 `Thema` 分区或标题明确「テーマ」 | 88 |
| `product_line` | 商品企划 | 官方 Goods Info 有独立商品列表；仅解析到商品条目时 55 | 72 / 55 |
| `sequel` | 续篇 | `第N弾` / `Part N` / `続編` / `新シリーズ` | 86 |
| `collab` | 联动 | 见第 4 节判断树 | 58–92 |
| `campaign` | 活动企划 | Event 分区或 `キャンペーン / フェア / プレゼント / 抽選` | 85 |
| `store_limited` | 店铺限定 | 店铺分区或 `店舗限定 / 限定販売 / 店頭限定` | 86 |
| `cross_character` | 跨角色合集 | 两个以上自家 IP 同框（如 リラックマ × すみっコぐらし） | 90 |
| `basic` | 基础常驻 | `BASIC / ベーシック / 定番` | 86 |
| `undecided` | 待判定 | 无信号或歧义门禁拦截 | 0–60 |

歧义门禁：最高候选置信度 < 70，或最高与第二差 < 10 且最高 < 85，一律落为 `undecided`。明确强信号（88 / 86）不会被 85 附近的次候选推翻。

## 3. 角色 / IP

- 自家角色词表：リラックマ、コリラックマ、キイロイトリ、チャイロイコグマ、すみっコぐらし、San-X Universe / サンエックスユニバース。
- 采用**最长匹配优先 + 占用区间**，因此「コリラックマ」不会同时命中「リラックマ」被误判成跨角色。
- `plans.character` 存逗号分隔的角色名；旧镜像企划先为空，界面显示「角色待补」，不自动回填。
- 角色不决定专题归属，也不决定是否联动。

## 4. 联动判断树

从硬到软，任一步命中即停止向下（`collab` 候选仍会与其他类型比较）：

1. 已知外部合作方 + `コラボ / コラボレーション / タイアップ` 或标题 `×` → `collab` **92**，写 `collab_parties` 与子标签。
2. 明确出现联动词 → `collab` **90**；合作方未识别时 `collab_parties` 留空，写「合作方待确认」问题。
3. 官网 `Collaboration` 分区 → `collab` 80；有已知合作方时 92。
4. 特设页 + 已知外部合作方 → `collab` 78。
5. 两个以上自家 IP 同框、且无外部合作方 → `cross_character` **90**，标签 `self_cross_character`。
6. 标题只有 `×`、合作方未知 → 仅 `collab` 候选 **58**，通常被歧义门禁拦成 `undecided`；未知对方只进 `signals.unverifiedParties`，不写正式字段。
7. 特设页但没有联动词或合作方 → `collab` 60；若同时有活动词还可能并列 `campaign` 候选，通常进入待判定。
8. 仅有露营 / 甜点 / 户外 / 野餐等题材词 → **不产生 collab 候选**，证据中记「仅为题材词，未识别到外部品牌」。

`×` 只在标题中识别（`× ✕ ✖ ｘ` 以及独立的 `x`），不扫描正文，避免尺寸 `W×H` 误判。

### 4.1 联动子标签（不是层级）

`plans.collab_tags` 为 CSV，可多选，只用于筛选与展示：

| 标签 | 说明 |
| --- | --- |
| `external_ip` | 外部 IP / 作品（如 鬼滅の刃） |
| `brand` | 外部品牌 |
| `food_channel` | 餐饮 / 渠道（如 くら寿司、Tabelog） |
| `self_cross_character` | 自家多个角色 / 合集（如 San-X Universe） |

### 4.2 合作方字段

- `plans.collab_parties` 存可核实的外部主体名称，逗号分隔；界面可手工修改。
- 已知合作方词表只放可核实的小集合（鬼滅の刃、くら寿司 / 無添くら寿司、Coleman / コールマン、Maison de FLEUR、SPINNS、Tabelog）；词表只用于建议。
- **不为外部合作方创建企划条目。** 合作方只存字段/标签，联动企划本身仍是一条独立 plan。

## 5. 专题归属（小程序层级）

小程序的系列专区固定为三层：

```
历年专题（history_topics，固定）
  └─ 系列（series.history_topic_id，可空）
       └─ 商品（items / item_series）
```

- 专题来自官网 Rilakkuma History，导入后固定，不由分类器创建。
- 每个系列有可空的 `history_topic_id`；后台「系列」表单里的「所属历年专题」下拉即可设置，留空表示不设置专题。
- 系列还可以手填 `custom_theme`（自定义主题），所有商品大类都可用；它只用于普通商品专区和活动专区的主题分组。每个商品大类还可以在后台「主题展示」里单独指定主题（`series.theme_by_type`），因此一个系列可以归属多个主题：普通商品专区优先历年专题、活动专区优先自定义主题；某专区单独指定了主题时直接使用该主题，两者都没有时归入「未设置主题」。
- 一个系列最多归属一个专题；一个专题可以包含任意多个系列，普通商品的第1弹、第2弹也各是一个系列。
- 没有专题的系列不会被隐藏：普通商品专区仍会按年份展示；有自定义主题时按自定义主题分组，没有时归入「未设置主题」。
- 专题归属是人工数据，不由 `classify-plan.js`、专题包或工作台自动写入。
- 从工作台确认款式时，如果企划来自某个专题包，会尝试用 `sanx_topic_queue.topic_id` 给新建系列带上专题；仍可在后台修改。

旧的 `plans.parent_id` / `plan_relations` 字段仅为兼容旧数据保留，后台界面不再提供父子或关系编辑，小程序也不再展示。

## 6. 未归属 / 待判定

- `kind='undecided'` 的企划合法存在，进入后台「待判定」视图；界面同时展示 2–3 个候选、证据、置信度和理由。
- 系列没有专题（`history_topic_id IS NULL`）同样是合法状态；若也没有 `custom_theme`，小程序归入「未设置主题」分组。
- 人工只能做三件事：编辑并选定类型、应用某个建议分类、保持待判定。应用建议时也只写入建议值，之后仍需「确认企划」。
- 确认门禁：`POST /api/plans/:id/confirm` 必须带 `confirm:true`；`kind='undecided'` 返回 400 `PLAN_UNDECIDED`，提示先选类型或继续待判定。确认不要求角色或专题。

## 7. 字段与状态摘要

| 字段 | 说明 |
| --- | --- |
| `plans.name / name_ja / name_gloss` | 中文名、官方日文名、直译参考 |
| `plans.kind` | 九选一，见第 2 节 |
| `plans.character` | 角色/IP，CSV |
| `plans.source_section` | 官网主分区，见第 1 节 |
| `plans.source_url` | 官网来源链接 |
| `plans.collab_tags / collab_parties` | 联动子标签 / 外部合作方 |
| `plans.classification_json` | 结构化分类草稿：原始分区、候选、证据、signals |
| `plans.status` | `draft / confirmed / archived` |
| `series.history_topic_id` | 可空的历年专题归属；索引 `idx_series_history_topic` |

自动生成的企划一律 `draft`。只有人工「确认企划」才变成 `confirmed`；编辑并保存不会把已确认企划降级。

## 8. 导出到小程序

`scripts/build-user-items.js` 只生成 `miniprogram/data/user-items.js`：

- 系列字段增加可空的 `topicId / topicName / topicNameJa / topicYear / topicMonth`，以及人工填写的 `customTheme / seriesPart`。
- 不再生成 `user-plans.js`，不再导出企划、`parent`、`relations` 或 `planId`。
- **不导出** `classification_json`、置信度、候选、证据、内部路径。
- 只包含正式系列/单品图片；不引用 `admin/packs/`、`admin/pending/`、证据图或横幅。

## 9. 后台与小程序的呈现

- 后台：企划分类在「待判定」视图和专题包里维护类型、角色、联动标签/合作方；不再显示父级树或关系编辑器。
- 后台「系列」表单：可选择「所属历年专题」作为主题，也可手填「自定义主题」，留空表示不设置专题；普通商品 / 活动 / 快闪店 / 联名 / 景品 / 授权 / 门店限定另有人工填写的「弹数」（第几弹）。有历年专题时以专题作为主题。
- 小程序：`pages/series-zone/index` 按年份展示历年专题，卡片显示该专题的系列数，顶部提供「普通商品专区」入口。
- `pages/goods-zone/index`：列出全部普通商品系列，可按年份或专题分组；`pages/topic-series/index` 显示一个专题下的系列列表，点系列进入 `pages/series/index` 单品墙。
- `pages/activity-zone/index`：列出活动 / 快闪店 / 联名 / 景品 / 授权 / 门店限定系列，按年份或主题分组（主题为历年专题或自定义主题）。
- 小程序不展示置信度、分类证据或后台私有路径。

## 10. 已知限制

- 分类基于标题、正文和官网分区关键词，官网改版或分类缺失时会退化为待判定，这是预期行为。
- 合作方词表很小，未知合作方只进疑似联动，需要人工补录。
- 专题归属依赖人工在系列表单里选择；自动建系列只在专题包确认时尝试带一次，之后不自动改。
- 旧镜像企划的角色、官网分区为空时只显示待补，不自动推断。
