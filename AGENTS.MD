
# AGENTS.md — PSC 练习平台多 Agent 协作规范

## 1. 总控原则

- **主会话职责**：只负责需求澄清、阶段调度、查看交接摘要与拍板，不在主会话直接大段写业务代码。
- **阶段门控（Phase Gate）**：
  - **Phase 0（串行）**：Architect 初始化项目并锁定 `src/types/psc.ts`（数据结构）与 `src/types/contracts.ts`（Audio/DB/Service 方法签名）。未产出契约前，禁止派发 Phase 1。
  - **Phase 1（并行）**：同时派发 `Audio-DB`、`UI-Builder`、`Data-Docs` 三个 Subagent，各自严格面向 `src/types/*` 契约开发。
  - **Phase 2（串行验收）**：由 `Reviewer` 完成 `App.tsx` 联调、构建测试与代码审查。

## 2. 写入隔离与防冲突规则

- 每个 Subagent 只能修改分配给自己的目录，**严禁私自修改 `src/types/*`**。
- 若实现中发现契约缺失字段，必须停止修改并写入 `.agent-logs/<role>.md` 的 `Blockers` 段落，由主会话交回 Architect 统一升级契约。
- 未经授权不得修改 `package.json` 新增重型依赖；录音、VAD、Diff 对比优先用浏览器原生 API 或轻量纯 TS 实现。

## 3. 上下文卫生与交接日志

- 每个 Subagent 完工后，必须将结果写入 `.agent-logs/<role>.md`，**主会话返回内容限制在 15 行以内**（只汇报状态、变更文件清单、遗留风险）。
- 日志固定包含四项：`已完成功能` / `导出的关键函数或组件` / `自测结果` / `Blockers`。

## 4. 审查与熔断机制（Circuit Breaker）

- Reviewer 验收必须覆盖：
  1. `npx tsc --noEmit` 与 `npm run build` 零报错；
  2. 浏览器兼容：检查 `MediaRecorder` 的 `mimeType` 降级（兼容 Chrome `audio/webm` 与 Safari `audio/mp4`）；
  3. 资源释放：切题或退出页面时，必须关闭 `MediaStream` 麦克风轨道并 `revokeObjectURL`，避免内存泄漏与麦克风常亮；
  4. 无 Key 降级：未配置任何 AI API Key 时，全流程（模拟/录音/VAD/错题本/题库导入）100% 可用。
- **返工上限**：Review → Fix 循环最多执行 **3 轮**。超过 3 轮仍未收敛的问题，停止自动循环，整理最小复现原因交给用户决策。
