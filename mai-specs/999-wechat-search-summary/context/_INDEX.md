# 999 微信搜索证据索引

[返回功能简述](../BRIEF.md)

| 依据 | 能确认的内容 | 适用边界 |
|---|---|---|
| [需求与验收](../spec/PRD.md) | 用户需要跨日接送统计和仅在图片中出现的车次 | 完成状态和执行人需要独立证据 |
| [桌面入口](../../../apps/desktop/src/wechat-dialog.ts)与[结果呈现](../../../apps/desktop/src/preload-wechat-dialog.ts) | 独立输入、授权、进度、错误和结果 | 以实际插件窗口验收 |
| [读取器](../../../packages/experimental/wechat-search/src/wechat-reader.ts)与[查询编排](../../../packages/experimental/wechat-search/src/query-run.ts) | 会话匹配、时间线、微信原图导出和本机模型调用 | 日期跨度不能证明每条消息都已读取 |
| [测试记录](../test/TEST_PLAN.md) | 2026-12-24 开发环境图文实测与自动化覆盖 | 只保留必要的验收事实，不收录订单原图、乘客身份、聊天全文或密钥 |
| [早期评审](../review/design_review.md) | 合成截图探测、隐私风险和复评条件 | 对照当时方案阅读，原图导出需独立验收 |
