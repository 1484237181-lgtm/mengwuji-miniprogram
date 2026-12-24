# San-X 待审核池

后台「待审核」标签页用于承接 San-X 低频巡检的自动产出。核心规则只有一条：

> **识别、抠图、表单全部是预生成草稿；只有人工点「审核通过」才会写入正式 `items`，不存在任何自动入库路径。**

## 1. 流程

```
San-X 列表/详情
  → 本地规则识别（角色/类型/系列精确匹配）
  → 下载官网原图到 admin/pending/
  → 本地 cutout.js 抠图
  → 写入 pending_candidates + sanx_ledger
  → 后台人工编辑/替换图/重抠/占位
  → 审核通过：事务写 items + ledger approved + 删除 pending + 导出
  → 驳回：ledger rejected + 删除 pending + 清理私有图片
```

巡检不会创建系列、类型或正式单品；识别不到就留空，由人工补。

## 2. 数据表

### `pending_candidates`（草稿）

关键字段：

- `id`：草稿 id，格式 `pending-<时间戳>-<hex>`。
- `source_key`：候选去重键，唯一。
- `name` / `name_ja` / `item_no` / `character` / `characters` / `category` / `series_id`。
- `year` / `release_month` / `release_day` / `price_jpy`。
- `original_url` / `original_local` / `original_sha1` / `original_kind`：官网原图及来源。
- `cutout_local` / `cutout_warning` / `upload_local` / `cover_local` / `cover_source`：预览与候选封面。
- `recognition`：识别日志 JSON（`version`、`fields`、`alternatives`、`warnings`）。
- `confidence`：总体置信度平均值，供 UI 标黄。

`original_kind`：

- `single_item`：图片 alt 只对应一个商品名，自动抠图经人工确认后可作封面。
- `group_poster`：alt 对应多个商品名，或退回系列海报；自动抠图只作预览，审核时必须上传替换图、重抠或使用占位卡。

### `sanx_ledger`（去重账本）

- 系列键：`sanx:series:<slug>`，`kind='series'`，记录 `payload_hash` 和 `last_seen_at`；列表内容未变且 14 天内检查过则跳过详情页。
- 候选键：`sanx:cand:<slug>:<sha1(imageUrl + '|' + 规范化日文名)[0:16]>`，`kind='candidate'`。
- 状态：`pending` / `approved` / `rejected`；通过时写 `item_id`。
- 通过或驳回只删除 `pending_candidates` 行，保留 ledger 行，所以同一候选不会在下次巡检中复活。

## 3. API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/pending` | 草稿列表（低置信度优先）、数量、巡检状态 |
| GET | `/api/pending/asset?id=&kind=original\|cutout\|upload\|cover` | 读取私有图片，`no-store` |
| POST | `/api/pending/sync` | 启动后台巡检；已在跑返回 202 |
| GET | `/api/pending/sync` | 巡检进度 |
| POST | `/api/pending/save` | 只保存草稿字段，不导出 |
| POST | `/api/pending/upload?id=&name=` | 上传替换图（raw body），校验格式与 SHA-1 |
| POST | `/api/pending/cutout` | `{id, source:'original'\|'upload'}`，本地重新抠图 |
| POST | `/api/pending/placeholder` | 改为占位卡，保留抠图预览 |
| POST | `/api/pending/approve` | 校验 → 发布封面 → 事务入库 → 导出 |
| POST | `/api/pending/reject` | 驳回并清理草稿 |

审批错误码：`PENDING_NOT_FOUND`(404)、`ASSET_INVALID`(403)、`GROUP_POSTER_COVER`/`TRANSPARENT_INPUT`(422)、`SAME_AS_ORIGINAL`/`SYNC_LOCKED`(409)。

## 4. 审批事务

`db.approvePendingCandidate` 在 `BEGIN IMMEDIATE` 内：

1. 校验名称、系列存在、角色非空。
2. 类型取草稿 / 请求 / 系列类型；必须已存在于 `categories`，不会自动建类型。
3. `group_poster + auto_cutout` 直接拒绝。
4. 非占位必须有封面图。
5. `saveItem` 写入正式 `items`，`group_image` 强制为空，避免官网合集图从导出链路泄露；`source_url` 保留官方商品页链接作为溯源，不包含官方图片。小程序前端只使用审核后发布到 `/uploads/cutout/` 的封面。
6. ledger 标记 `approved` 并写 `item_id`，删除 pending 行，提交。

服务端在事务前把最终封面重编码为 PNG 写入 `admin/uploads/cutout/`；事务失败会删除刚发布的文件。提交后清理私有资产，再执行 `optimizeAll()` + 导出；导出失败只返回 warning，不回滚已通过的单品。

## 5. 图片资产生命周期

```
admin/pending/<slug>/
  original-<sha1[0:10]>.<ext>
  <id>-cutout-<stamp>.png
  <id>-manual-<stamp>.<ext>
```

- 不在 `/uploads` 下，小程序包和导出数据都不会引用。
- 同一 slug 下还有其他 pending 时保留共享原图；`countPendingBySlug(slug) === 0` 才删除整个目录。
- 审批通过后，正式封面在 `admin/uploads/cutout/<id>-approved-<stamp>.png`，再走现有优化/导出管线。
- 上传图与缓存原图 SHA-1 相同会返回 `SAME_AS_ORIGINAL`。

## 6. 运行方式

```bash
node scripts/sanx-monitor.js --dry-run   # 只抓取/识别/打印
node scripts/sanx-monitor.js             # 实跑
```

Windows：双击 `scripts/sanx-monitor.bat`，或在任务计划程序里每天低频运行一次。建议避开整点。

默认限制：`maxSeries=6`、`maxCandidates=12`、`maxCutouts=8`、请求间隔 1.8–4.5 秒，串行执行。达到候选上限时当前系列不标记 seen，下次继续补；全部处理完才标记，避免漏抓。

可选环境变量 `SERVERCHAN_KEY`：有新增草稿时调用 Server 酱；未设置或请求失败只记日志，不影响巡检。

巡检使用 `admin/pending/.sync.lock` 防止后台按钮与 CLI 同时跑；锁 30 分钟过期。

## 7. 人工重审已处理候选

正常情况下已通过/已驳回的候选不会再次出现。若确实需要重新抓取某条：

1. 在 SQLite 中删除对应 `sanx_ledger` 行：

```sql
DELETE FROM sanx_ledger WHERE source_key = 'sanx:cand:<slug>:<hash>';
```

2. 如需重查整个系列，同时删除：

```sql
DELETE FROM sanx_ledger WHERE source_key = 'sanx:series:<slug>';
```

3. 再运行一次巡检。注意：已通过并进入 `items` 的单品不会因为删除 ledger 而删除；如需避免重复，请先手动处理正式单品。

## 8. 手动检查清单

- 待审核列表顶部必须有「所有 AI 识别、自动抠图和预填表单都只是草稿；只有你点审核通过才会写入正式单品库」的提示。
- 低置信度（`confidence < 70`）、缺角色/类型/系列、合集图卡片应黄色高亮。
- 每张卡片同时展示：官网原图（仅后台）、AI 抠图草稿、当前封面。
- 合集图点「审核通过」应被前端和后端同时拦截。
- 上传替换图后，封面来源应变为「手动替换图」；对替换图重抠后为「替换图抠图」。
- 占位卡审批后，正式单品 `image=''`、`is_placeholder=1`。
- 审批/驳回后 `/api/pending/asset` 对旧 id 返回 404，`admin/pending/<slug>/` 在无其他草稿时被清理。

## 9. 历史专题逐个导入

用于消化 `https://www.san-x.co.jp/ja/topics/?ip=2` 的存量专题，和新商品巡检（`source_type='sanx'`）完全独立，各有自己的去重键和运行状态，可以同时存在。

### `sanx_topic_queue`（专题队列）

- `slug` 主键；`topic_id` / `title` / `url` / `published_at` / `category` 来自专题列表。
- `status`：`queued`（待发放）→ `active`（已发放，草稿未清完）→ `cleared`（草稿清零），或 `skipped`（手动跳过）。
- `candidate_count` / `note` / `released_at` / `cleared_at` 记录发放结果。
- 扫描只做 `INSERT OR IGNORE` 和元数据更新，不会把已 `cleared`/`skipped` 的专题改回 `queued`。

### 发放规则

1. 扫描列表（78 页 × 12 条）只收队列，不生成草稿。
2. 「发放下一个专题」取 `published_at DESC, topic_id DESC` 的第一个 `queued` 专题，抓取详情页、识别、抠图并写入 `pending_candidates`（`source_type='sanx_topic'`，`series_slug='topic-<slug>'`）。
3. 若当前 `active` 专题仍有 pending 草稿（按 `series_slug` 计数），发放和跳过都会返回 `TOPIC_NOT_CLEARED`。
4. 新专题生成 0 条草稿（候选都已处理过）时直接标记 `cleared`，不出现在待审核列表。
5. 专题详情页抓取失败时保持 `queued` 并在 `note` 记录原因；若失败前已生成草稿，则标记 `active`，避免草稿失去清理门禁。

### API

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/pending/backlog` | 队列统计、当前专题及剩余草稿数、下一个专题、扫描/发放进度 |
| POST | `/api/pending/backlog/scan` | 异步扫描专题列表；已在跑返回 202 |
| POST | `/api/pending/backlog/next` | 发放下一个专题（同步执行抓取/抠图） |
| POST | `/api/pending/backlog/skip` | `{slug}`，跳过当前或下一个专题 |

错误码：`BACKLOG_RUNNING` / `TOPIC_NOT_CLEARED`(409)、`TOPIC_QUEUE_EMPTY` / `TOPIC_NOT_FOUND`(404)。

专题草稿的审核、驳回、替换图、重新抠图和导出链路与巡检草稿完全一致；`/api/pending` 返回的每条草稿额外带 `topicSlug` / `topicTitle`，前端可筛选「当前专题 / 新商品巡检」。

> 工作台上线后，新专题默认走 `/api/packs/release-next` 的「专题包」流程（证据图 → 矩形 → 模板/款式草稿），不再直接生成 `pending_candidates`。上面的旧队列接口和旧草稿审核保留兼容；两套流程共享 `sanx_topic_queue`，用 `release_mode` 区分。详见 [workbench.md](workbench.md)。
