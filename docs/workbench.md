# 工作台：企划—商品模板—款式—图片候选

后台「待审核」标签页在旧草稿之外新增了工作台视图。它把一次官网专题拆成「专题包 → 图片候选 → 商品模板 → 款式」，但仍然遵守同一句硬规则：

> **识别、矩形检测、抠图、模板和款式全部只是草稿；只有人工点「确认入库」才会写入正式 `items`，不存在任何自动入库路径。**

旧草稿、新建系列/单品、类型管理、导出、SQLite 存储都保留；工作台是附加模块。

## 1. 视图

「待审核」顶部新增视图切换：

| 视图 | 内容 |
| --- | --- |
| 旧草稿 | 原有 `pending_candidates` 卡片和全部按钮，默认视图 |
| 专题包 | 当前专题详情：信息卡、进度、证据图、编号矩形、模板/款式草稿、问题清单 |
| 商品模板 | 按企划分组，模板公共字段 + 其下款式；可复制模板/款式、从模板建款式 |
| 图片拆框 | 证据图 + 只读编号框 + 局部裁剪缩略图；确认矩形、重新裁剪、生成抠图草稿 |
| 待判定 | `kind='undecided'` 企划、无模板的候选绑定 |
| 疑难图 | `difficulty='C'`、挂起资产、阻塞问题 |

首页统计和待审核角标同时统计旧草稿、工作台草稿和阻塞问题。

## 2. 数据模型（增量）

迁移全部是 `CREATE TABLE IF NOT EXISTS` 和 guarded `ALTER TABLE ADD COLUMN`，旧表不删不改语义：

- `character_types`：后台「角色管理」的自定义角色，字段为 `name / sort_order`。启动时补齐数据里已出现的角色名；重命名会同步更新单品和待审核草稿中的主角色与角色列表，使用中的角色不能删除。
- `plans` / `plan_relations`：企划分类记录（保留历史表结构，后台界面不再提供父子/关系编辑）。
- `plans` 增量列：`character`、`source_section`、`collab_tags`、`collab_parties`、`classification_json`；索引 `idx_plans_character`、`idx_plans_source_section`。语义见 [plan-ontology.md](plan-ontology.md)。
- `product_templates`：商品公共字段。
- `styles`：款式差异字段；`style_code` 为 A/B/C。
- `image_assets`：`evidence_full / display_full / banner / rect_crop / cutout_draft / product_image`。
- `image_regions`：候选矩形，`detected / confirmed / rejected / hung`。
- `candidate_bindings`：图片候选 → 模板/款式；`template_id=''` 表示待定位。
- `topic_packs` / `topic_pack_issues`：一次一个专题包及其问题清单。
- 旧表只加列：`series.plan_id/origin/history_topic_id/product_type/extra_product_types/theme_by_type/lottery_line/lottery_part/posters`、`items.template_id/style_id/origin/prize_grade`、`sanx_topic_queue.pack_id/release_mode`。`series.history_topic_id` 是可空的历年专题归属，索引 `idx_series_history_topic`；系列专区按「专题 → 系列 → 商品」展示，系列可以留空。`series.product_type`（`goods / lottery / event / collab / limited / prize / license / store`）、`extra_product_types`（附加专区 JSON 数组）、`theme_by_type`（按商品大类指定展示主题的 JSON 对象）、`lottery_line / lottery_part`、`custom_theme / series_part` 和 `items.prize_grade` 全部由后台人工填写，不自动推断。一个系列的专区集合是主类与附加专区的并集：抽赏专区读取包含 `lottery` 的系列；活动专区读取包含 `event / limited / collab / prize / license / store` 中任一类型的系列；普通商品专区读取包含 `goods` 的系列。普通商品专区和活动专区都按「主题」分组：先取 `theme_by_type` 中该专区填写的主题；没有时再取 `history_topic_id` 或人工填写的 `custom_theme`，普通商品专区以历年专题优先，活动专区优先自定义主题，都没有时进入「未设置主题」。一个系列因此可以在普通商品专区显示一个主题、在活动专区显示另一个主题。普通商品的多弹拆成多个系列并归入同一主题，再在 `series_part` 里填第几弹即可按弹数排序。主题不是后台 `plans` 分类。`series.posters` 存附加系列海报的 JSON 数组，后台可多张上传；系列详情页按「系列海报 → 附加海报」轮播，不上架、未导出的图片不会进入小程序。

旧数据通过 `syncLegacyMirror` 镜像成 confirmed 的 plans/templates/styles（`schema_migrations` 版本 1 只执行一次）。镜像行状态为 `confirmed` 只是因为它们本来就是旧正式库数据，不代表新草稿被自动确认。

迁移支持环境变量 `MWJ_DB_PATH`，可在数据库副本上验证。

## 3. 状态约定

- `plans.status`：`draft / confirmed / archived`；`kind='undecided'` 的企划不能确认（400 `PLAN_UNDECIDED`）。父子字段保留在旧表，但后台不再编辑。
- `product_templates.status` / `styles.status`：`draft / confirmed / hung`。
- `image_assets`：`draft / detected / cropped / confirmed / hung / rejected`。
- `image_regions`：`detected / confirmed / rejected / hung`；是否已裁剪看 `crop_asset_id`。
- `candidate_bindings`：`suggested / accepted / rejected / split / unlocated`。
- `topic_packs`：`draft / processing / in_review / cleared / legacy_active / failed`。

所有自动生成记录默认是 draft / suggested / detected。

## 4. 专题包流程

1. `POST /api/packs/release-next` 取队列里一条 `queued` 专题。
2. 下载官网证据图到私有目录 `admin/packs/<packId>/evidence/`，按 SHA-1 去重；合集海报标 `banner`，`is_exportable=0`。
3. 对多商品长图做本地矩形检测（`admin/regions.js`，纯 sharp + 连通域），写编号矩形并生成 `rect_crop` 草稿；此时**不抠图**。
4. 解析商品条目，按规范化商品名 + 价格分组生成模板草稿；每个条目生成款式的 A/B/C 草稿；匹配不到商品名的区域只生成无模板绑定，进入待定位。
5. 用官网分区、标题、详情正文和商品解析结果生成一条企划分类草稿：写入 `character / source_section / collab_tags / collab_parties / classification_json`，`kind` 可为 `undecided`；候选、证据只存草稿，不自动确认、不自动建关系。
6. 低置信度、译名不确定、缺类型/价格/型番、矩形不确定、透明/复杂背景，以及企划低置信、信号歧义、合作方未知等写入问题清单。
7. pack 进入 `in_review`，专题队列标 `active` + `pack_id` + `release_mode='pack'`。

门禁：释放下一个专题前，当前 active 旧草稿、当前 pack 的草稿模板/款式、`suggested` 无模板绑定和 `block` 问题必须都为 0。人工标为 `unlocated` 的候选、C 级挂起图和 `warn/info` 问题不阻塞。

如果当前专题没有任何可用候选，pack 直接 `cleared`，队列同步 `cleared`。

## 5. 矩形与抠图

- 矩形检测把最长边缩到 1400，取四边中位色做背景，颜色距离 + alpha 生成前景 mask，4 邻接 BFS 连通域，过滤过小/贴边/过大区域，按阅读顺序编号。
- 检测不到时返回整图单框（置信度 40）并记 `region_uncertain`，不会静默丢图。
- 裁剪只从证据图裁出 `rect_crop`；`rect_crop` 默认也不可导出。
- 生成抠图草稿前必须人工确认矩形（`image_regions.status='confirmed'`），且只能从 `rect_crop` 生成；证据图/横幅调用抠图返回 422。
- 抠图复用现有 `admin/cutout.js` 洪泛算法，结果写 `cutout_draft`，永远 `is_exportable=0`。
- 抠图失败或背景不均匀时挂起源资产并写问题；人工可以改用自己重新抠的图。

本轮的矩形框是只读编号框，拖拽/缩放调整和点选局部重抠留到下一轮。

## 6. 模板与款式继承

- 模板存公共字段：企划、类型、角色、发售日期、价格、规格、尺寸、材质、来源。
- 款式只存差异：名称、图案名、型番、图片、拥有状态、价格/规格/尺寸/材质 override。
- `NULL` override 表示继承模板；`resolveStyleFields` 先解析模板链（深度上限 8，防循环），再叠加款式 override。
- 「从模板新建款式」自动分配下一个 A/B/C；「从区域批量建 A/B/C」把多个矩形生成同模板下多条款式草稿。
- 公共字段更新支持 `scope=current`（只写当前款 override）和 `scope=all`（更新模板，继承款随之变化）；款式名、图案名、图片、拥有状态永不被覆盖。

## 7. 人工确认（款式入库与企划确认）

`POST /api/styles/:id/confirm`，必须显式带 `confirm:true`：

1. 校验名称、角色、类型（必须已存在于 `categories`）、归属系列。
2. 系列优先用显式 `seriesId`，其次 `plans.legacy_series_id`；都没有时按企划名创建 `series-plan-<planId>`。
3. 封面只接受已确认的 `cutout_draft` 或 `product_image`；证据图/横幅/未确认矩形返回 422。
4. 用 sharp 重编码 PNG 发布到 `admin/uploads/cutout/<styleId>-approved-<stamp>.png`。
5. 调用现有 `db.saveItem` 写入 `items`，强制 `groupImage=''`，回填 `items.template_id/style_id`，款式/模板标 confirmed。
6. 执行 `optimizeAll()` + `build()` 更新导出文件。

已有 `legacy_item_id` 时幂等返回，除非显式 `update:true`。这是唯一会写 `items` 的工作台路径；pack 发放、矩形检测、抠图、模板保存都不会调用它。

企划确认是另一条独立入口：`POST /api/plans/:id/confirm` 要求 `{confirm:true}`，`kind='undecided'` 返回 400；确认后非致命地调用 `autoBuild()` 重新导出，导出失败只返回 `buildError`，不回滚确认。编辑、应用建议分类不会自动确认。企划分类信息只保留在后台，不再导出到小程序；小程序的专题归属由系列上的 `history_topic_id` 决定。语义见 [plan-ontology.md](plan-ontology.md)。

## 8. API 摘要

工作台路由在 `admin/workbench-api.js`，挂在旧路由之前。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/workbench/summary` | 首页统计、当前 pack、队列计数 |
| GET | `/api/workbench/pending-groups` | 旧草稿 + 新模型聚合分组 |
| GET | `/api/workbench/asset?id=` | 私有 pack 资产，`Cache-Control: no-store` |
| GET/POST/DELETE | `/api/characters` | 自定义角色增删改；POST 保存并同步引用，DELETE 仅允许未被使用的角色 |
| GET/POST/DELETE | `/api/plans` | 企划分类增删改查；GET 支持 `character / sourceSection / status` 过滤 |
| GET | `/api/plans/:id` | 企划详情：模板与旧系列（关系字段仅为兼容保留） |
| POST | `/api/plans/classify` | 本地分类建议，不写库 |
| POST | `/api/plans/:id/classify` | 仅 `apply:true` 时写回分类字段 |
| POST | `/api/plans/:id/confirm` | **唯一人工确认企划入口**，要求 `confirm:true` |
| GET/POST/DELETE | `/api/plans/relations` | 兼容旧数据；后台界面不再提供关系编辑 |
| GET/POST | `/api/templates` | 模板列表/保存 |
| POST | `/api/templates/:id/duplicate` | 复制模板 |
| POST | `/api/templates/:id/styles` | 从模板新建款式 |
| POST | `/api/templates/:id/styles/batch` | 从矩形批量建 A/B/C |
| POST | `/api/templates/:id/apply-fields` | `scope=current/all` 更新公共字段 |
| GET/POST | `/api/styles` | 款式列表/保存 |
| POST | `/api/styles/:id/duplicate` | 复制款式 |
| POST | `/api/styles/:id/confirm` | **唯一人工确认入库入口** |
| GET/POST/DELETE | `/api/assets` | 图片资产 |
| GET | `/api/regions?assetId=` | 矩形列表 |
| POST | `/api/regions/:id/crop` | 局部裁剪 |
| POST | `/api/regions/:id/confirm` | 人工确认矩形 |
| POST | `/api/regions/:id/cutout` | 生成抠图草稿（要求已确认） |
| POST | `/api/regions/:id/bind` | 人工指定模板/款式 |
| GET | `/api/bindings` | 候选绑定 |
| POST | `/api/bindings/:id/accept\|reject\|unlocate` | 绑定状态 |
| GET | `/api/packs`、`/api/packs/:id` | 专题包 |
| POST | `/api/packs/release-next` | 发放下一个专题 |
| POST | `/api/packs/:id/detect-regions` | 重新检测矩形 |
| POST | `/api/packs/:id/clear` | 清空（要求无开放工作） |
| GET | `/api/issues?packId=` | 问题清单 |
| POST | `/api/issues/:id/resolve` | 关闭问题 |
| POST | `/api/naming/suggest` | 本地译名建议，不写库 |

错误码：`PLAN/TEMPLATE/STYLE/PACK_NOT_FOUND`(404)、`PACK_NOT_CLEARED`/`PACK_RUNNING`/`DUPLICATE_STYLE_CODE`/`PLAN_HAS_CHILDREN`(409)、`CONFIRM_REQUIRED`/`REGION_INVALID`/`REGION_NOT_CONFIRMED`/`PLAN_UNDECIDED`/`PLAN_INVALID`(400)、`COVER_SOURCE_INVALID`/`TRANSPARENT_INPUT`(422)、`ASSET_FORBIDDEN`(403)。

## 9. 译名与分类

- `admin/naming.js` 纯本地词表规则：覆盖率 ≥ 0.85 允许中文名；0.60–0.85 且无残留假名才允许；更低或仍有假名时中文名留空，保留日文原名并给出直译参考、理由和置信度。
- `admin/classify-plan.js` 只返回建议，不写库。先把 `topic.category` 与 URL 归一成官网主分区；再按信号产生候选：官网明确 `テーマ` → official_theme 88；只有官方 Goods 列表 → product_line 72；`第N弾/Part N/続編` → sequel 86；明确联动词/已知合作方/`×` → collab 58–92；多自家 IP 同框 → cross_character 90；活动 → campaign 85；店头限定 → store_limited 86；`BASIC` → basic 86。
- 露营/甜点/户外等题材词本身不产生 collab 候选；未知 `×` 对方只进 `signals.unverifiedParties`。最高分 < 70，或前二差距 < 10 且最高 < 85，落为 `undecided`。
- 始终返回 2–3 个候选及证据；`sequel` 基础名唯一匹配旧企划时仍可能返回 `parentSuggestion`，但后台不再展示或写入父级。完整规则见 [plan-ontology.md](plan-ontology.md)。

## 10. 隐私与导出边界

- `admin/packs/` 是私有工作目录，只通过 `/api/workbench/asset` 读取，带 `Cache-Control: no-store`，不进入 `admin/uploads/`。
- `evidence_full`、`banner`、`rect_crop`、`cutout_draft` 全部 `is_exportable=0`，不会被导出。
- 只有人工确认时，封面才重编码复制到 `admin/uploads/cutout/`，再由现有导出管线引用。
- 合集海报/横幅不能当单品封面。
- `optimizeAll()` 仍只扫描 `admin/uploads/`；导出继续读旧 `series`/`items`。
- `scripts/build-user-items.js` 生成 `miniprogram/data/user-items.js` 和 `miniprogram/data/user-categories.js`（后者是「类型管理」的名称顺序，图鉴首页与系列详情页按它排列类型筛选，系列详情页的类型分组也使用同一顺序）：系列额外携带可空 `topicId / topicName / topicNameJa / topicYear / topicMonth`，用于「专题 → 系列 → 商品」和各专区的主题分组；抽赏字段导出 `productType / lotteryLine / lotteryPart`；主题和弹数字段导出 `customTheme / seriesPart`；每个系列导出 `productTypes`（主类 + 附加专区的并集）和 `themeByType`（按商品大类指定的展示主题），活动专区使用其中属于 `event / limited / collab / prize / license / store` 的类型；单品导出 `prizeGrade`。只有已上架单品会被导出，因此详情页收集进度只统计已上架单品。不再生成 `user-plans.js`，也不再导出企划或 `planId`。不导出 `classification_json`、置信度、候选、证据或私有路径。
- 微信基础库 3.8.7 起开发版/体验版不再加载 HTTP 图片。`scripts/publish-cloud.js` 只把 `user-items.js`、`history-topics.js` 实际引用的展示图上传到腾讯云 COS，成功后写入 `admin/data/cloud-config.json`；`build-user-items.js` 与 `import-history.js` 会据此自动使用 HTTPS 基址。原图、待审核草稿、证据图不会被上传。
- 后台已接自动同步：上传图片、保存系列/单品、批量修改、审核通过等会走 `autoBuild()` 的动作，以及抠图/上传后，都会通过 `admin/cloud-sync.js` 防抖 1.2 秒、单飞地启动子进程 `node scripts/publish-cloud.js --skip-optimize --no-build`。`--no-build` 只跳过最终 `user-items.js` 重写（仍会更新历史专题图片与 cloud-config），由后台主进程在同步成功后 `build()` 一次，避免两个进程同时写导出文件。密钥只由子进程读取 `admin/.env`，主进程只检查配置是否存在。顶栏轮询 `GET /api/publish/status`，`POST /api/publish` 手动触发；同步失败不回滚保存，可重复点击重试。手动跑 CLI 仅作首次配置、换桶或全量重传的兜底，不要与后台自动同步同时运行。
- 角色类型不单独导出：小程序图鉴从已上架单品的 `character / characters` 推导角色筛选选项，首页快捷头像固定五个。后台新增角色只有在分配给单品后才会出现在小程序筛选里。
- `admin/packs/` 和 `admin/data/backup/` 已被 `.gitignore` 忽略。

## 11. 验证清单

```bash
# 旧数据未变
node -e "const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('admin/data/mengwuji.db');console.log(d.prepare('select count(*) c from items').get(),d.prepare('select count(*) c from series').get());"

# 重新导出（工作台确认后也会自动执行）
node scripts/optimize-images.js
node scripts/build-user-items.js

# 导出文件中不得出现私有路径
grep -nE "/packs/|/pending/|evidence" miniprogram/data/user-items.js
```

- 确认款式不带 `confirm:true` → 400。
- 证据图/横幅直接确认封面 → 422。
- 未确认矩形抠图 → 400；确认后才能生成 `cutout_draft`。
- pack 有 suggested 无模板绑定或草稿 → 清空返回 409。
- 确认一款后 `items` 才 +1，且导出文件同步更新。
