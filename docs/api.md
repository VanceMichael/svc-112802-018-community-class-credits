# 领域规则与 HTTP 接口

后端只使用 Node.js 22 标准库。来源资料经 `Store.fromFixtures()` 原样载入内存，
后端产生的决定（体验段调整 `adjustment`、结业结论 `completion`）单独留痕，不覆盖来源事实。

## 分层

| 文件 | 职责 |
| --- | --- |
| `lib/domain/time.mjs` | 时间解析、区间相交、区间合并、分钟数 |
| `lib/domain/errors.mjs` | `DomainError`：业务码 + HTTP 状态映射 |
| `lib/domain/store.mjs` | 八类资料的内存仓储，来源事实与决定分表 |
| `lib/domain/schedule.mjs` | 计划班/体验/补课提交、唯一占位、补课优先、轮候与有条件位置 |
| `lib/domain/staffing.mjs` | 接班、临时离开、授课确认、转体验段、重排顺位保护 |
| `lib/domain/completion.mjs` | 签认、更正、结业评估、服务时长、抵课申请 |
| `lib/domain/views.mjs` | 学员、志愿者、社区三类查询视图 |
| `lib/server/*` | 原生 `node:http` 路由与服务门面 |

## 关键规则落点

- 同一时段唯一占位：`schedule.mjs` 的 `hasTimeConflict`，只针对在班/补课/候补；
  旁听、体验、实际到课不参与冲突，也不占正式名额。
- 补课优先：`submitEntry` 对补课角色调用 `missingMakeupTargets`，
  学员必须已在同序列在册（相应进度）且 `canReplace` 中存在未完成节次。
- 有条件位置：先修未完成但开课前存在可补节次时 `seatState=conditional`，不计占座；
  `resolveAtStart` 在开课时刻先处理有条件位置，再按 `joinedAt` 轮候次序补位，
  缺有效补课证明的位置被释放，不能挤掉已能参加的轮候者。
- 体验与旁听：即使同教室、同姓名签到，结业状态只可能是“体验”，不计正式完成。
- 带课确认：讲师须可带该课程、报出时段覆盖节次、同一时段未被另一节次占用；
  共同开课（同一 lesson 的多个 source）允许，服务时长合并后只算一次。
- 临时占用：只允许改“接班”且节次未开课的承诺；授课确认是已授事实，拒绝重改。
- 转体验段：无进阶资格的代课人可先确认授课（`qualified=false`），
  运营员登记调整后须学员本人确认，在册角色才改为体验；其余部分按合规性单独判定。
- 结业三要素：学员签到（生效签认或“实际到课”在册）、确认教学内容、实际授课人签认。
  `proof.revises` 使旧签认失效；迟到更正保留实际到课并标记 `needsPractice`。
- 服务抵课：凭据只能申请其后的培训；同时段授课不能抵自己在另一节次的到课；
  凭据不可重复使用。

## HTTP 接口

成功响应统一为 `{ "data": ... }`，POST 返回 201，其余成功返回 200；
错误为 `{ "error": { "code", "message", "details? } }`。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/lessons` | 提交计划班、当日体验或合规补课 |
| PATCH | `/api/lessons/:id` | 重排老师/内容（未开课才改承诺） |
| POST | `/api/lessons/:id/resolve` | 开课处理：有条件位置与轮候补位 |
| GET | `/api/lessons/:id/roster` | 节次名册（座位/候补/有条件/旁听/签到） |
| POST | `/api/entries` | 学员在册：在班/补课/候补/体验/旁听/实际到课 |
| POST | `/api/assignments` | 志愿者确认接班 |
| POST | `/api/assignments/:id/leave` | 临时离开（仅未开课承诺） |
| POST | `/api/teaching-confirmations` | 实际授课确认（含 fromAt/toAt/source） |
| POST | `/api/adjustments` | 把一段代课改成体验，待本人确认 |
| POST | `/api/adjustments/:id/confirm` | 学员确认体验段调整 |
| POST | `/api/proofs` | 签到与授课人签认，可带 `revises` 更正 |
| POST | `/api/completions/evaluate` | 评估某学员某节次的结业结论 |
| POST | `/api/credits` | 服务凭据抵课申请 |
| POST | `/api/credits/:id/confirm` | 确认抵课申请 |
| GET | `/api/students/:person` | 学员学习历史、可继续进度、候补原因 |
| GET | `/api/volunteers/:id` | 承诺、已授、服务时长、可用凭据 |
| GET | `/api/community/lessons/:id` | 开课阻碍：讲师/资格/未确认记录 |
| GET | `/health` | 健康检查 |

## 运行

```shell
npm test
npm start            # 默认 0.0.0.0:3000，可用 PORT 覆盖
PORT=3217 npm start
```
