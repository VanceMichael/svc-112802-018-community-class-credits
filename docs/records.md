# 来源资料

每个资料类型对应 `fixtures/` 下同名的 UTF-8 JSON 文件。顶层是记录数组，`id` 是这份来源资料内的行号。
文件中的时间字符串如果含 `Z` 则使用 UTC，其他完整时刻含本地偏移。资料保留各来源分别报告的事实，某个来源版本可能先于另一个来源取得。
不同来源的业务字段按下表对应。空值表示该记录未提供该字段。

| 文件 | 字段说明 |
| --- | --- |
| `lesson.json` | track 是课程序列，required 是本节开始前需要已经完成的节次，mode 为常规、补课或体验 |
| `volunteer.json` | classes 是可带课程，promisedIntervals 是志愿者确认有空的区间 |
| `entry.json` | person 是跨社区稳定代号，role 为在班、补课或旁听 |
| `proof.json` | actors 给出已分别确认的签到人和授课人，substitution 绑定获准更换的老师或教学内容。recordedAt 表示收到签认或更正的时刻。 |
| `assignment.json` | lesson 与 teacher 分别引用节次和讲师，fromAt、toAt 为社区确认的实际授课区间。 |
| `credit.json` | assignment 是抵课申请所用的带课凭据，lesson 是申请抵到的节次。 |
