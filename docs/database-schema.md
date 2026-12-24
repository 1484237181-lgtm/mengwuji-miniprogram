# 云数据库集合设计（P0）

约定：

- 所有时间字段为云数据库 `Date` 或 `YYYY-MM-DD` 字符串，同一字段保持一致。
- 金额单位为人民币元；日本官方定价单独存 `priceJpy`。
- 多值字段用数组；CSV 导入时以 `|` 分隔后转数组。
- 管理端写入只通过云函数，客户端不直接写公共集合。
- `openid` 由云函数从 `getWXContext()` 获取，不信任客户端传值。

## 1. `ips`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `code` | string | 如 `rlk` |
| `name` | string | 轻松熊 |
| `nameJa` | string | リラックマ |
| `copyright` | string | San-X |
| `status` | string | `active` / `archived` |
| `sort` | number | 排序 |

## 2. `characters`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `ipCode` | string | `rlk` |
| `name` | string | 熊哥 |
| `nameJa` | string | リラックマ |
| `color` | string | 前端占位色 |
| `avatarFileId` | string | 可选 |
| `sort` | number | 排序 |

## 3. `series`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `ipCode` | string | `rlk` |
| `name` | string | 草莓圣诞限定 |
| `year` | number | 发售年 |
| `theme` | string | 圣诞 |
| `productType` | string | 主商品大类：`goods` / `lottery` / `event` / `collab` / `limited`（快闪店）/ `prize`（景品）/ `license`（授权）/ `store`（门店限定），后台人工填写 |
| `extraProductTypes` | string[] | 附加专区，可多选；与 `productType` 一起决定系列出现在哪些专区，主类会自动排除，重复项忽略 |
| `themeByType` | object | 按商品大类指定的展示主题，如 `{ goods: "San-X Universe", limited: "eeo Store 池袋店" }`；该专区没有填写时按 `productType` 回退到历年专题 / 自定义主题 |
| `lotteryLine` | string | 抽赏线，仅抽赏系列使用，如 `ネオ・リラッくじ` |
| `lotteryPart` | string | 弹数，仅抽赏系列使用，如 `Part 12` |
| `customTheme` | string | 默认自定义主题，所有商品大类可用；该专区未在 `themeByType` 指定时使用。普通商品专区以历年专题优先，活动专区优先自定义主题 |
| `seriesPart` | string | 弹数（第几弹），普通商品 / 活动 / 快闪店 / 联名 / 景品 / 授权 / 门店限定使用，如 `第2弹`；抽赏请用 `lotteryPart` |
| `note` | string | 备注 |

## 4. `items`（核心）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `itemNo` | string | 业务编号，唯一，如 `RLK-0001` |
| `ipCode` | string | `rlk` |
| `name` | string | 中文名 |
| `nameJa` | string | 日文名 |
| `nameEn` | string | 英文名 |
| `aliases` | string[] | 别名 |
| `character` | string | 主角色 |
| `characters` | string[] | 兼容字段，与主角色 `character` 保持一致 |
| `series` | string | 系列名 |
| `seriesId` | string | 所属系列 ID，系列页与标签回筛用 |
| `theme` | string | 主题 |
| `releaseYear` | number | 发售年 |
| `releaseMonth` | number | 发售月，可空 |
| `releaseDay` | number | 发售日，可空 |
| `category` | string | 毛绒 / 挂件 / 手玉 / SET / 文具… |
| `prizeGrade` | string | 抽赏赏级，如 `A赏` / `B赏` / `最终赏`；后台人工填写 |
| `modelNo` | string | 型番 |
| `jan` | string | JAN 条码 |
| `priceJpy` | number | 官方定价（日元） |
| `taxIncluded` | boolean | 是否含税 |
| `size` | string | 尺寸 |
| `material` | string | 材质（P0 详情页不展示，仅保留数据） |
| `licensor` | string | 版权方 |
| `limitedType` | string | 限定类型 |
| `channels` | string[] | 常见渠道 |
| `tags` | string[] | 标签 |
| `verifyStatus` | string | `已核验` / `待补` / `存疑` |
| `rightsStatus` | string | `已确认` / `待确认` / `仅占位` / `已下架` |
| `sourceUrl` | string | 资料来源 |
| `sourceArchivedAt` | string | 来源归档日期 |
| `note` | string | 备注 |
| `relationIds` | string[] | 关联条目 |
| `imageFolder` | string | 图片文件夹名 |
| `imageStatus` | string | `official_item` / `ecommerce` / `real_photo` / `group_poster` / `placeholder` |
| `imageType` | string | 与 `imageStatus` 对应的图片来源类型 |
| `cropNeeded` | boolean | 是否需要裁剪 |
| `subjectPosition` | string | 合集图中目标位置，如「左二·熊妹」 |
| `suggestedName` | string | 建议的单品命名（系列 + 商品名） |
| `imageNote` | string | 图片说明；占位时为「待补单品图」 |
| `groupImage` | string | 合集图 URL，仅详情页定位参考，不作封面 |
| `imageSearchHint` | string | 人工搜图提示（系列名 + 日文商品名） |
| `seriesIds` | string[] | 归属系列，多对多；第一个为主系列 |
| `status` | string | `published` / `hidden` |
| `isDemo` | boolean | 示例数据标记 |
| `createdAt` | Date | |
| `updatedAt` | Date | |

索引：`itemNo` 唯一；`status + character`；`seriesIds`；`releaseYear`。

## 5. `item_images`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `itemId` | string | 关联 `items._id` |
| `fileId` | string | 云存储 fileID |
| `type` | string | `official` / `user` / `placeholder` |
| `imageStatus` | string | `official_item` / `ecommerce` / `real_photo` / `group_poster` / `placeholder` |
| `cropNote` | string | 裁剪说明；合集图写目标角色位置，如「左二·熊妹」 |
| `sourceUrl` | string | 原始来源 |
| `rightsStatus` | string | 同 items |
| `keepWatermark` | boolean | 是否保留水印 |
| `sort` | number | 排序 |
| `createdBy` | string | 管理员 openid |
| `createdAt` | Date | |

## 6. `item_relations`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `fromItemId` | string | |
| `toItemId` | string | |
| `relationType` | string | `same_series` / `same_character` / `variation` / `set_part` |
| `note` | string | |

## 7. `users`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 即 openid |
| `openid` | string | 冗余，便于规则匹配 |
| `nickName` | string | 用户授权后写入 |
| `avatarFileId` | string | 可选 |
| `settings` | object | `{ pureMode: boolean }` |
| `status` | string | `active` / `deleted` |
| `createdAt` | Date | |
| `lastLoginAt` | Date | |

## 8. `user_records`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `openid` | string | 归属用户 |
| `itemId` | string | 关联条目 |
| `status` | string | `wish` / `pending` / `owned` / `sold` |
| `qty` | number | 数量 |
| `budget` | number | 心愿预算 |
| `priority` | string | 普通 / 高 / 低 |
| `expectedShipDate` | string | 待到货 |
| `expectedArrivalDate` | string | 待到货；转已拥有后保留，用于计算「未到货」标记 |
| `inTransit` | boolean | 可选，仅批量付清尾款且已转「已拥有」、预计到货日晚于付款日时为 `true`；日期到达后界面自动不再显示「未到货」，编辑保存时清理过期或非已拥有记录上的该字段 |
| `seller` | string | 卖家 / 渠道描述 |
| `paid` | number | 待到货已付 |
| `total` | number | 待到货预计总价（含尾款），只用于「尾款待补」单独统计，不计入拥有总花费 |
| `shipping` | number | 运费 |
| `price` | number | 入手价 / 售出价；导出已拥有图鉴时显示为「入手价」 |
| `askingPrice` | number | 个人想售价，仅本地记录；已拥有导出不再使用该字段 |
| `cost` | number | 转卖成本价 |
| `channel` | string | 官店 / 中古 / 拼团… |
| `acquiredDate` | string | 入手日期 |
| `condition` | string | 品相 |
| `tagStatus` | string | 吊牌状态 |
| `privateRating` | number | 1–5，仅本人可见 |
| `privateNote` | string | 仅本人可见 |
| `note` | string | 备注 |
| `soldDate` | string | 售出日期 |
| `platform` | string | 转卖平台 |
| `createdAt` | Date | |
| `updatedAt` | Date | |

索引：`openid + status + updatedAt`；`openid + itemId`。

P0 不设唯一约束：同一用户可能拥有同一商品多件，用 `qty` 表达；如后续需要「一条商品一条记录」，再加 `openid + itemId` 唯一索引并迁移。

## 9. `record_status_logs`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `recordId` | string | |
| `openid` | string | |
| `from` | string | 空串表示创建 |
| `to` | string | |
| `at` | Date | |
| `source` | string | `client` / `cloud` |

客户端不直接写，由云函数在状态变更时写入。

## 10. `feedback`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `openid` | string | |
| `type` | string | `error` / `copyright` / `suggestion` / `other` |
| `content` | string | |
| `itemId` | string | 可选 |
| `contact` | string | 可选 |
| `status` | string | `open` / `done` |
| `createdAt` | Date | |

## 11. `admin_logs`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | string | 自动 |
| `openid` | string | 管理员 |
| `action` | string | `create` / `update` / `delete` / `import` |
| `collection` | string | 目标集合 |
| `targetId` | string | |
| `detail` | object | 变更摘要 |
| `at` | Date | |

## 12. `history_topics`（历年专题）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `_id` | number | 专题 ID，沿用 San-X History 编号 |
| `year` | number | 专题年份，外层分组标题 |
| `month` | number | 发售月份，卡片小字使用 |
| `titleJa` | string | 日文原名 |
| `titleZh` | string | 中文主标题（编辑译名，非官方） |
| `image` | string | 专题图远程 URL（云存储/CDN） |
| `sourceUrl` | string | San-X 来源 |
| `description` | string | 说明 |
| `publishedAt` | number | 发布时间戳 |
| `sortOrder` | number | 排序 |

索引：`year`。图鉴页不重复展示专题；同一条数据用于系列专区 Tab、专题详情和普通商品专区的专题分组。

## 13. `item_topics`（专题 × 单品多对多）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `itemId` | string | 关联 `items._id` |
| `topicId` | number | 关联 `history_topics._id` |

主键：`itemId + topicId`；索引：`topicId`。没有显式绑定时，前端回退为「同年 + 同发售月」匹配。

本地后台使用 SQLite 表 `history_topics` / `item_topics`，字段为下划线命名（`title_ja`、`title_zh`、`sort_order` 等），导出时转换为上面的 camelCase 数据。抽赏字段在本地库中同样是下划线命名：`series.product_type / lottery_line / lottery_part`；主题字段为 `series.custom_theme / series_part`，`items.prize_grade`。附加系列海报存为 `series.posters`（JSON 文本数组），导出时变成 `series.posters` 字符串数组，第一张始终是 `series.image`（系列海报）。附加专区存为 `series.extra_product_types`（JSON 文本数组），导出时与 `product_type` 合并成 `series.productTypes`。按专区指定的主题存为 `series.theme_by_type`（JSON 对象），导出为 `series.themeByType`。

小程序专区口径：一个系列的专区集合是 `productType` 与 `extraProductTypes` 的并集（导出为 `productTypes`），各专区按「集合中包含该类型」判断，不要求它是主类。抽赏专区读取包含 `lottery` 的系列，按抽赏线 / 年份浏览；活动专区读取包含 `event / limited / collab / prize / license / store` 中任一类型的系列，普通商品专区读取包含 `goods` 的系列，两者都按「主题」分组。主题先看 `themeByType` 中该专区填写的值；没有填写时，主题由 `history_topics` 归属（`topicId`）或人工填写的 `customTheme` 组成：普通商品专区以历年专题优先，活动专区优先 `customTheme`；都没有时归入「未设置主题」。因此一个系列可以通过 `themeByType` 归属多个主题，每个专区显示各自的主题。同一系列勾选多个专区时，数据仍只有一份，各专区只是按并集展示。普通商品的同一主题下第1弹、第2弹各建一个系列即可归组。主题不是后台 `plans` 企划分类，也不导出 `plans` 或 `classification_json`。

本地专属表 `character_types`（`name / sort_order`）保存后台自定义角色，只用于后台编辑和筛选；角色名仍然存进单品的 `character / characters`，导出时不单独导出角色表。小程序图鉴从已上架单品推导角色筛选选项，首页快捷头像固定五个。

### 大场景 / 套装详情子商品 `item_detail_items`

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | TEXT | 主键，`detail-` 前缀 |
| `parent_item_id` | TEXT | 所属大场景或套装单品 `items.id`，外键 `ON DELETE CASCADE` |
| `name` | TEXT | 子商品中文名（必填） |
| `name_ja` | TEXT | 日文名 |
| `image` / `image_status` / `image_note` / `source_url` | TEXT | 子商品自己的图片及来源信息 |
| `is_placeholder` | INTEGER | 占位标记（无图时为 1） |
| `sort_order` | INTEGER | 排序，按后台数组顺序写入 |
| `created_at` / `updated_at` | TEXT | 时间戳 |

子表只存子商品自己的名称和图片字段，不存价格、系列、类型、角色、年份、标签等属性：父单品类型为「大场景」或「套装」时，导出到小程序会实时从父单品继承全部属性，`priceJpy` 固定为 `null` 并带 `hidePrice: true`、`isDetailItem: true`、`parentItemId`，以嵌套 `detailItems` 挂在父单品下，不进入系列 `seriesItems`。删除父单品会级联删除子商品；父单品改成其他类型时旧子商品会被清理。

## 与前端的关系

原型阶段 `services/store.js` 直接读 mock 与本机 Storage，接口已按上表字段命名。接入云开发时保持页面调用不变，只替换 store 内部实现：

- 图鉴：`items` + `item_images`，按 `status = published` 查询。
- 系列：`series` + `items.seriesIds`（一个单品可属于多个系列）。
- 历年专题：`history_topics` + `item_topics`；系列专区只读专题，专题详情按 `topicId` 复用系列详情页。
- 收藏：`user_records` 按当前 openid 查询；心形收藏单独保存，与记录状态互相独立。
- 状态流转：云函数内做校验、更新记录、写 `record_status_logs`。

图片文件放云存储，数据库只存 URL；后台替换图片后前端刷新即可获取新图，不需要改代码或重新发版。
