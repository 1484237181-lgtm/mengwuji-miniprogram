# 索引与查询

在云开发控制台「数据库 → 集合 → 索引管理」创建。索引名可自定义，方向按下列顺序。

## `items`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `uniq_item_no` | `itemNo` ASC | 是 | 业务编号去重、导入校验 |
| `by_character` | `character` ASC, `status` ASC | 否 | 角色筛选 |
| `by_series` | `seriesIds` ASC | 否 | 系列聚合（多对多） |
| `by_year` | `releaseYear` DESC | 否 | 年份筛选 |

搜索说明：P0 条目量 100–300，客户端拉取 `status = published` 后在本地做关键词过滤即可，不建全文索引。数据量上千后再评估搜索方案。

## `item_images`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_item` | `itemId` ASC, `sort` ASC | 否 | 详情图集 |

## `item_relations`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_from` | `fromItemId` ASC | 否 | 关联条目 |
| `by_to` | `toItemId` ASC | 否 | 反向关联 |

## `user_records`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_user_status` | `openid` ASC, `status` ASC, `updatedAt` DESC | 否 | 收藏页分段列表 |
| `by_user_item` | `openid` ASC, `itemId` ASC | 否 | 详情页查我的记录、防重复提示 |
| `by_user_updated` | `openid` ASC, `updatedAt` DESC | 否 | 最近更新 |

## `record_status_logs`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_record` | `recordId` ASC, `at` ASC | 否 | 单条记录状态时间线 |
| `by_user` | `openid` ASC, `at` DESC | 否 | 用户操作审计 |

## `history_topics`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_year` | `year` DESC, `month` DESC | 否 | 系列专区按年份分组 |

## `item_topics`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `uniq_item_topic` | `itemId` ASC, `topicId` ASC | 是 | 防止重复绑定 |
| `by_topic` | `topicId` ASC | 否 | 专题详情取单品 |

## `feedback`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_status_time` | `status` ASC, `createdAt` DESC | 否 | 管理员待处理列表 |
| `by_user` | `openid` ASC, `createdAt` DESC | 否 | 用户反馈记录 |

## `admin_logs`

| 索引 | 字段 | 唯一 | 用途 |
| --- | --- | --- | --- |
| `by_time` | `at` DESC | 否 | 最近操作 |
| `by_target` | `collection` ASC, `targetId` ASC, `at` DESC | 否 | 单条变更历史 |

## 查询注意事项

- 云数据库不支持 join。收藏列表先查 `user_records`，再用 `_.in(itemIds)` 批量取 `items`；单次 `in` 建议不超过 20 个 id，超出分批。
- 分页统一用 `skip + limit`，P0 每页 20；数据量大后改为游标（`updatedAt < lastUpdatedAt`）。
- 系列按 `seriesIds` 包含查询；单品可同时属于多个系列，图鉴汇总时按 `itemId` 去重。
- 历年专题先按 `year` 分页/分组，再用 `item_topics` 的 `topicId` 批量取单品；没有显式绑定时回退到同年同月匹配。
- 所有复合索引的字段顺序要与查询条件一致（等值字段在前，排序字段在后）。
