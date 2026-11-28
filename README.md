# 公益国画课的轮候、代课与志愿抵课

社区学堂演练样本全部采用合成人员。常规课、开放体验和代课需要不同凭据，不包含真实学员身份。

## 本地运行

运行环境使用 Node.js 22.23.4。程序只使用 Node.js 标准库。

```shell
npm ci --offline --ignore-scripts --no-audit --no-fund
npm test
npm run records -- proof PF-1
```

检索命令读取对应来源的合成资料，返回原始 JSON 记录。省略最后一个参数可查看该资料类型的全部记录。

[来源资料字段](docs/records.md)
[领域规则与 HTTP 接口](docs/api.md)

## 排班后端

`lib/index.mjs` 提供基于标准库的 Node.js 后端：内存仓储加载六类来源资料，
按规则处理占位与轮候、讲师代课与体验段调整、课后三重签认、服务时长与抵课申请。

```shell
npm test          # 28 个规则与 HTTP 测试
npm start         # 启动 HTTP 服务，默认端口 3000（PORT 可覆盖）
```

启动后可通过 `/api/students/:person`、`/api/volunteers/:id`、
`/api/community/lessons/:id` 分别查询学员进度与候补原因、志愿者承诺与可用凭据、
社区开课阻碍；写操作与规则码见 [API 文档](docs/api.md)。
