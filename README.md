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
