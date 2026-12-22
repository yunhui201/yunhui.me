# 云汇 AI 0.6.12 · Sub2API v0.2.26

云汇桌面版由 0.6.11 升至 **0.6.12**；可选的自建服务端固定为 **Sub2API v0.2.26**。两者独立运行：更新桌面端不会重启网站、迁移数据库或更改已有客户端配置。

- **自建网关**：供应商预设支持填入自己的 Sub2API 地址。用分组 API Key 同步模型、通过 `/v1/usage` 查询该 Key 的余额或额度；不预填上游模型、价格、密钥或公网地址。
- **工具调用**：Chat 流中没有 `index` 的并行调用按 ID 区分，名称分片和参数归回各自调用；Responses 历史里的工具调用、随后的助手文本与工具结果保持关联。
- **截断与用量**：Chat 的 `length` 以 `response.incomplete` 收尾，反向转换保留截断标记和终帧用量。Anthropic 首帧的输出 Token、Gemini 已上报的用量不会因为后续分片缺少字段而清零。
- **Kimi 分组**：会员可添加已授权的 Kimi 分组；后台可把这个分组返回的 K3.1 等模型加入 Chat 精选目录。不会自动添加猜测的模型或把未定价模型视为免费。

服务端完整管理功能由[上游发行版](https://github.com/Wei-Shaw/sub2api/releases/tag/v0.2.26)提供，不是桌面功能。首次安装、现有站点升级、备份与回退见[部署说明](../deploy/sub2api/README.md)。桌面公开包以[发布页](https://github.com/yunhui201/yunhui.me/releases)为准；未发布时，在本版源码目录执行 `npm install --include=dev`、`npm start`（Node.js 22.13+）。上一版：[0.6.11](RELEASE-0.6.11.md)。
