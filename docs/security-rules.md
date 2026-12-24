# 数据库安全规则建议

微信云开发的数据库安全规则在控制台按集合配置，语法以控制台当前版本为准。原则：

1. **公共图鉴只读**：`items`、`item_images`、`ips`、`characters`、`series` 允许所有人读，客户端不可写。
2. **个人数据只归本人**：`user_records` 仅按 openid 读写；`users` 的 `_id` 即 openid。
3. **敏感集合全部走云函数**：`record_status_logs`、`admin_logs`、`feedback` 客户端不直接读写。
4. **管理员身份不写进客户端**：管理员 openid 存在云函数环境变量或 `admins` 集合，由云函数校验。
5. 安全规则只是第一层；云函数内仍需校验参数、归属与状态流转合法性。

## 推荐配置

### 公共只读集合

`ips`、`characters`、`series`、`history_topics`、`items`、`item_images`、`item_relations`、`item_topics`：

```json
{
  "read": true,
  "write": false
}
```

### `users`

```json
{
  "read": "doc._id == auth.openid",
  "write": "doc._id == auth.openid"
}
```

若用户资料全部由登录云函数写入，可进一步收紧为：

```json
{
  "read": "doc._id == auth.openid",
  "write": false
}
```

### `user_records`

P0 建议全部通过云函数读写，规则设为：

```json
{
  "read": false,
  "write": false
}
```

如果希望客户端直接读自己的记录以减少云函数调用：

```json
{
  "read": "doc.openid == auth.openid",
  "write": "doc.openid == auth.openid"
}
```

注意：直接写会绕过状态机校验，因此**不建议开放 write**。状态变更、成本计算、日志写入必须由云函数完成。

### `record_status_logs`

```json
{
  "read": "doc.openid == auth.openid",
  "write": false
}
```

### `feedback`

```json
{
  "read": "doc.openid == auth.openid",
  "write": "doc.openid == auth.openid && doc.status == 'open'"
}
```

更稳妥的做法是提交也走云函数，规则设为全 false。

### `admin_logs`

```json
{
  "read": false,
  "write": false
}
```

## 云函数侧校验清单

以「更新记录状态」为例：

1. `const { OPENID } = cloud.getWXContext()`，拒绝空 openid。
2. 读取 `user_records` 目标记录，校验 `record.openid === OPENID`。
3. 校验流转合法：
   - `wish → pending | owned`
   - `pending → owned`
   - `owned → sold`
   - 其余拒绝。
4. 校验字段：数量 1–99；金额 0–1,000,000；日期格式 `YYYY-MM-DD`；评分 0–5 整数。
5. 更新记录，写 `record_status_logs`。
6. 返回更新后的记录；失败返回明确错误码，不返回堆栈。

管理员操作额外校验：

```js
const ADMIN_OPENIDS = ['oXXXX...']; // 环境变量注入
if (ADMIN_OPENIDS.indexOf(OPENID) < 0) {
  throw new Error('FORBIDDEN');
}
```

## 云存储规则

- 商品图目录：公开读，仅管理员通过云函数上传。
- 用户导出的图片不落云存储，直接保存到相册。
- 用户反馈截图如后续支持，放独立目录，仅本人与管理员可读。

## 合规注意

- 「无盈利」不是版权授权。官方商品图仅用于商品识别与介绍，保留来源与水印，不用于图标、开屏、分享底图。
- 建立投诉下架流程：`feedback.type = copyright` → 管理员核实 → 将 `items.status` 改为 `hidden`、`item_images.rightsStatus` 改为 `已下架`，保留操作日志。
- 隐私政策需与实际收集字段一致；删除账号时级联删除 `users`、`user_records`、`record_status_logs` 中的个人数据。
- 个人主体不得加入公开评分、公开评论、用户投稿、交易与支付能力；如后续变更主体，再评估开放。
