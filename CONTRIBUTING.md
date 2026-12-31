# 贡献指南

## 开发

```bash
npm install
npm run typecheck && npm run build && npm test
npm run test:e2e:simulator   # 需本机 Chrome，会启动真实无头模拟器
```

## 约定

- MCP 工具保持「少而聚合」；新能力优先考虑加到现有工具的 `action`，并同步更新 `skills/dingtalk-miniprogram-dev/SKILL.md`。
- 外部 SDK（`minidev` 等）只能在 `src/workers/` 的子进程中加载，禁止向 stdout 写非 JSON-RPC 内容。
- 返回与日志中的 token / secret 必须经过 `src/utils/redact.ts` 脱敏。
- 新行为请附 Vitest 用例；提交前确保 typecheck、build、test 全部通过。
- 不要提交真实凭据、`ding.config.json` 或业务项目代码。

## 提交 Issue

请附：Node 版本、操作系统、`ding_env_check` 输出（已脱敏）、复现步骤。
