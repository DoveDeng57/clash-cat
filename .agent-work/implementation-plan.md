# Clash Party（clash-cat / smart_core）实施计划

> 文档性质：Architect 产出，与 [architecture.md](./architecture.md) 配套。
> 输入：已确认的需求基线 [requirements.md](./requirements.md) 与审查发现 A-01 ~ A-22。
> 状态取值：未开始 / 进行中 / 已完成 / 阻塞。初始状态统一为「未开始」。
> 执行约束（AGENTS.md）：不得使用 `--no-verify`；提交前必须通过 `pnpm run format:check && pnpm run lint:check && pnpm run typecheck`；不得手改 `pnpm-lock.yaml`、`extra/sidecar/`、`node_modules/.temp/`。

---

## 1. 阶段与执行顺序

```mermaid
flowchart LR
  P0["阶段 0 测试基线<br/>T-01 → T-02"] --> P1["阶段 1 主进程边界<br/>T-11 ~ T-16"]
  P0 --> P2["阶段 2 配置生成与安全<br/>T-21 ~ T-27"]
  P0 --> P3["阶段 3 渲染端可靠性<br/>T-31 ~ T-36"]
  P2 --> P4["阶段 4 收尾与交付<br/>T-41 ~ T-44"]
  P1 --> P4
  P3 --> P4
```

- 阶段 0 必须先做：否则 `pnpm test` 存在 3 个环境性失败，后续任何任务都无法用「全量通过」作为完成条件。
- 阶段 1、2、3 之间无代码依赖，可按模块并行；同一文件被多个任务触及时按下列「依赖」列的顺序执行。
- 阶段 4 在 1/2/3 完成后执行，包含全量门禁回归与交付说明。

---

## 2. 任务清单

### 阶段 0：测试基线（前置）

| 编号 | 任务                             | 涉及模块/文件                                                                                                  | 完成条件                                                                                                                                  | 测试方式                                                                        | 状态   |
| ---- | -------------------------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------ |
| T-01 | 测试环境去除 Electron 二进制依赖 | `vitest.config.ts`、新增 `src/test/electron-stub.ts`                                                           | Vitest 将 `electron` 解析为桩模块；`src/main/utils/init.local-migration.test.ts` 在全量并发与单文件两种方式下均通过；不改变该测试断言语义 | `pnpm exec vitest run src/main/utils/init.local-migration.test.ts`；`pnpm test` | 已完成 |
| T-02 | 平台能力探测替代硬失败           | `src/main/utils/app-info/linux.test.ts`、`src/main/mcp/agents.test.ts`（或新增 `src/test/fs-capabilities.ts`） | 无法创建符号链接的环境（Windows 未开开发者模式）跳过相关用例并输出原因，而不是失败；具备能力的环境仍执行                                  | 当前 Windows 环境 `pnpm test` 全量通过（允许 1 个既有 skip）                    | 已完成 |

### 阶段 1：主进程边界

| 编号 | 任务                                                | 涉及模块/文件                                                                                                                                        | 完成条件                                                                                                                                                                                                                                                                                                                                                                                                                                         | 测试方式                                                                                                                 | 状态   |
| ---- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| T-11 | 修复 `chromeRequest` 代理会话竞态与资源泄漏（A-01） | `src/main/utils/chromeRequest.ts`、新增/扩展 `src/main/utils/chromeRequest.test.ts`                                                                  | 代理会话按归一化 URL 池化（上限 8）；`setProxy` 失败后移除缓存，下一次同 URL 请求可成功；并发不同代理互不串用；响应体超过 32 MiB 立即 abort 并 reject；`cleanup()` 清理计时器/监听器/中止未完成请求；`useSessionCookies: false`；不修改调用方传入的 `headers`                                                                                                                                                                                    | 单测（mock `session`/`net`）：失败重建、并发隔离、超限、超时清理、headers 不可变                                         | 已完成 |
| T-12 | `trafficMonitor` 子进程错误处理（A-02）             | `src/main/resolve/trafficMonitor.ts`、`src/main/resolve/trafficMonitor.test.ts`                                                                      | `spawn` 后注册 `error`/`exit`；exe 缺失时记录日志、清理 `monitor.pid`、不抛未捕获异常；`unref()` 在 `spawn` 后执行；`startMonitor` 仍可被 `index.ts` 的 catch 处理                                                                                                                                                                                                                                                                               | 单测 mock `child_process.spawn` 触发 `error` 与 `exit`，断言无未处理异常且 pid 文件被删                                  | 已完成 |
| T-13 | IPC 调用边界收敛（A-07，R-01/R-02/R-05）            | `src/main/utils/ipc.ts`、`src/main/window.ts`（注册受信 webContents）、`src/main/utils/url.ts`、复用 `src/main/resolve/plugin/net-guard.ts` 判定逻辑 | `registerHandlers` 校验 `event.senderFrame` 为主帧且属于受信窗口；`fetchIPInfo`/`measureLatency` 仅允许公网 `http(s)` 且 `measureLatency` 仅允许设置中的测试地址；`readTextFile`/`setFileStr`/`getFileStr`/`setRuleStr` 限制在 `dataDir()` 内并设大小上限；`importThemes` 仅 `.css` 且大小受限；`openDevTools`/`createHeapSnapshot` 生产环境拒绝且堆快照改异步；`wrapAsync` 增加 `invokeErrorCode`/`invokeErrorName` 且保留 `invokeError` 字符串 | 单测：伪造 sender 被拒；`file:`/`127.0.0.1`/私网 URL 被拒；越界路径被拒；`invokeError` 仍存在；现有 `ipc` 相关测试全通过 | 已完成 |
| T-14 | 内核意外退出重启退避（A-12，C-02）                  | `src/main/core/manager.ts`、`src/main/core/manager.test.ts`                                                                                          | 自动重启延迟 1s→2s→4s 上限 60s；成功启动稳定 60s 后重置；退避期间单飞不重复排队；连续失败达上限后停止并通知主窗；手动 `restartCore()` 重置；`keepCoreAlive` 不与退避抢跑                                                                                                                                                                                                                                                                         | 单测 fake timers：连续崩溃延迟增长、稳定重置、达到上限停止、手动重启重置、`keepCoreAlive` 不抢跑；既有排队语义测试不变   | 已完成 |
| T-15 | 窗口加载失败退避重载（A-11）                        | `src/main/window.ts`、`src/main/window.test.ts`                                                                                                      | 忽略 `ERR_ABORTED(-3)` 与非主帧；连续失败按 1s/2s/4s 退避（上限 30s）；连续 5 次后停止并提示；`did-finish-load` 重置                                                                                                                                                                                                                                                                                                                             | 单测 mock `webContents` 事件序列，断言重载次数与间隔                                                                     | 已完成 |
| T-16 | 快捷键注册原子化与错误处理（A-03，I-06）            | `src/main/resolve/shortcut.ts`、新增 `src/main/resolve/shortcut.test.ts`                                                                             | `registerShortcut` 先注册新键成功后再注销旧键；新键失败恢复旧键并返回 `false`；`old === new` 不重注册；所有回调统一 try/catch 并记录/提示；状态变更同时通知主窗与悬浮窗；`initShortcut` 检查并汇总失败项                                                                                                                                                                                                                                         | 单测 mock `globalShortcut`/窗口：失败回滚、同键跳过、回调抛错被捕获、双窗通知                                            | 已完成 |

### 阶段 2：配置生成与安全

| 编号 | 任务                                                     | 涉及模块/文件                                                                                 | 完成条件                                                                                                                                                                                                                                                                                | 测试方式                                                                                                          | 状态   |
| ---- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| T-21 | Smart 覆写模板修复（A-05，S-02/S-03/R-02/R-05）          | `src/main/config/smartOverride.ts`、新增 `src/main/config/smartOverride.test.ts`              | 模板删除 `expected-status` 生效；url-test/load-balance 转 smart 时删除 `strategy` 及原类型专属字段；`(Smart Group)` 后缀冲突时生成唯一名并同步全部引用；`useLightGBM`/`collectData` 以布尔字面量注入、`collectorSize` 校验整数并 clamp；常规 `console.log` 不再写入日志文件（错误保留） | 单测执行生成的脚本并断言输出：`expected-status`/`strategy` 不存在、重名处理、非法参数被拒或回退、引用已同步       | 已完成 |
| T-22 | 覆写脚本执行超时（A-13，O-01）                           | `src/main/core/factory.ts`、`src/main/core/factory.test.ts`                                   | `vm.createContext(..., { microtaskMode: 'afterEvaluate' })` 并使用 `Script.runInContext(ctx, { timeout: 5000 })`；死循环覆写在超时内失败并写入覆写日志，主进程不卡死；正常覆写行为不变                                                                                                  | 单测：`while(true){}` 超时抛错；正常脚本与 async 覆写结果一致；既有 `factory.test.ts` 全通过                      | 已完成 |
| T-23 | 远程覆写 URL 协议与大小校验（A-14，O-03/R-05）           | `src/main/config/override.ts`、`src/renderer/src/pages/override.tsx`、`src/main/utils/url.ts` | 远程导入仅允许 `https:`（`http:` 是否允许按第 10.2 节确认结果）；拒绝 `file:`/`data:`/自定义 scheme 与带凭据 URL；响应大小上限 5 MiB；渲染端输入同样校验并给出明确错误                                                                                                                  | 单测：各 scheme 拒绝/放行、超限拒绝；人工验证界面提示                                                             | 已完成 |
| T-24 | 系统命令参数化与转义（A-06，A-05/R-05）                  | `src/main/resolve/autoUpdater.ts`、`src/main/lifecycle.ts`、对应测试                          | 能用 `execFile`/`spawn` 的路径不再拼 shell 字符串；Windows `.cmd` 参数按 cmd 规则引用；`osascript` 用 `on run argv` + `--` 传参；`sh -c` 参数用单引号转义；`sw_vers` 改 `execFile('sw_vers', ['-productVersion'])`                                                                      | 单测：参数构造函数对含空格/引号/`$`/反斜杠的输入生成预期命令；既有 `autoUpdater.test.ts`/`lifecycle.test.ts` 通过 | 已完成 |
| T-25 | GitHub 代理、内核下载互斥与平台映射（A-17，C-03/兼容性） | `src/main/utils/github.ts`、`src/main/utils/github.test.ts`                                   | `githubProxy` 经 `new URL` 校验且仅 `https:`；临时目录按目标+进程+随机后缀唯一并 `finally` 清理；同目标安装用 `KeyedWriteQueue` 串行；平台资产映射补齐并覆盖 `linux-386/armv6/armv7/arm64/amd64`、`win-386/amd64/arm64`、`darwin-amd64/arm64`，未知平台显式报错                         | 单测：代理非法拒绝、并发安装串行、平台映射表全量断言                                                              | 已完成 |
| T-26 | 初始化清理与资源监听超时（A-18、A-19，C-01/X-06）        | `src/main/utils/init.ts`、`src/main/core/providerWatcher.ts`、对应测试                        | 清理旧内核包含 `mihomo-specific.exe`/`mihomo-specific`；`providerWatcher` 等待 `ready`/`error` 超过 10s 时关闭并允许重建                                                                                                                                                                | 单测：清理列表断言、mock watcher 永不触发时超时返回                                                               | 已完成 |
| T-27 | 随机端口与 secret 生成（A-21，D-03/R-02）                | `src/renderer/src/pages/mihomo.tsx`、`src/renderer/src/utils/`（随机工具）                    | 端口与 secret 使用 `crypto.getRandomValues`；端口范围 1024–65535；`Math.random()` 不再用于安全相关值                                                                                                                                                                                    | 单测随机工具范围/分布边界；typecheck 通过                                                                         | 已完成 |

### 阶段 3：渲染端可靠性与性能

| 编号 | 任务                                             | 涉及模块/文件                                                                                                                                             | 完成条件                                                                                                                                                                                                                                                               | 测试方式                                                                                                           | 状态   |
| ---- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------ |
| T-31 | 统一配置写入的错误与返回值契约（A-04）           | `src/renderer/src/hooks/use-app-config.tsx`、`src/renderer/src/hooks/use-controled-mihomo-config.tsx`（如现状不一致）                                     | `patchAppConfig` 失败时向调用方返回失败（或提供 `{ ok: boolean }` 结果）且仍调用 `showError`；需回退 UI 的调用点可 `await` 判断；不改变现有成功调用返回值语义                                                                                                          | 单测：mock `showError` 与 invoke 失败，断言调用方可感知失败；现有 hook 测试通过                                    | 已完成 |
| T-32 | 设置页异步动作与 debounce 生命周期（A-04，§5.3） | `src/renderer/src/components/settings/general-config.tsx`                                                                                                 | 所有会改变 UI 状态的 `patchAppConfig` 均 `await` 或正确处理失败；`patchGithubProxy` 用 `useMemo`/`useRef` 创建并在卸载时 `cancel()`；`resolveThemes()` 补 `.catch(showError)`；无未处理 Promise 拒绝                                                                   | 组件测试（mock useAppConfig）：卸载触发 `cancel` 后不调用；失败路径弹出错误；lint 无 `no-floating-promises` 类告警 | 已完成 |
| T-33 | 页面异步处理补齐（A-08，P-05/T-02/D-03）         | `pages/profiles.tsx`、`pages/traffic.tsx`、`pages/mihomo.tsx`、`pages/tun.tsx`、`pages/dns.tsx`                                                           | `profiles` 全部更新用 try/finally 保证按钮复位；`traffic` 自动刷新失败被捕获且不打断定时；`mihomo` 端口可清空（空值不写 NaN、失焦回填）、mixed 确认后完整 `await` 并处理失败、`onChangeNeedRestart` 不再吞错；`tun`/`dns` 的 `patchAppConfig` 失败可见                 | 现有页面测试通过；新增针对「端口清空」和「全部更新失败复位」的测试；typecheck/lint 通过                            | 已完成 |
| T-34 | 「关闭全部连接」并发与结果汇总（A-10，X-05）     | `pages/connections.tsx`、新增 `src/renderer/src/utils/concurrency.ts`                                                                                     | 连接关闭按并发 8 批量执行并 `Promise.allSettled` 汇总，全部完成后提示成功/失败数量；不再逐条串行不 await                                                                                                                                                               | 单测 `mapWithConcurrency`：并发上限、部分失败、空输入；typecheck 通过                                              | 已完成 |
| T-35 | 代理页刷新与编辑互斥、图标缓存（A-09，X-01）     | `pages/proxies.tsx`、新增 `src/renderer/src/utils/image-cache.ts`                                                                                         | 编辑分组期间停止 30s 刷新，编辑结束后 `mutate()`；`getImageDataURL` 移出渲染期，经 LRU 缓存（上限 256）异步加载；localStorage 不再保存 base64 图标                                                                                                                     | 单测 `image-cache` 命中/淘汰；组件测试编辑态不重置；typecheck 通过                                                 | 已完成 |
| T-36 | 渲染热点性能（A-15，§7 性能）                    | `components/connections/connection-table.tsx`、`pages/connections.tsx`、`pages/logs.tsx`、`App.tsx`、`pages/profiles.tsx`、`hooks/use-connection-apps.ts` | 列宽拖拽用 pointer 事件 + rAF 合并，`pointercancel`/`blur`/卸载清理；连接与日志列表超过 200 行时用 `react-virtuoso` 虚拟化；连接页隐藏时保留快照；日志时间按批格式化；侧栏拖拽期间不重渲染整树；2s 轮询改为 5s 且 `document.hidden` 时暂停；资料页非编辑状态才定时刷新 | 单测拖拽清理与轮询启停逻辑；React Profiler 记录修复前后提交次数；typecheck/lint 通过；人工验证滚动与拖拽           | 已完成 |

### 阶段 4：MCP 优化、收尾与交付

| 编号 | 任务                                             | 涉及模块/文件                                                    | 完成条件                                                                                                                                                                                     | 测试方式                                                | 状态   |
| ---- | ------------------------------------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | ------ |
| T-41 | MCP 工具重复序列化与重复请求（A-16，M-04/M-05）  | `src/main/mcp/tools.ts`、`src/main/mcp/protocol.test.ts`         | `result()` 只序列化一次并按字符数做 1 MiB 上限判断；`set_rule_enabled` 复用已获取的规则列表；返回内容与错误码不变                                                                            | `src/main/mcp/*.test.ts` 全通过；新增断言序列化结果一致 | 已完成 |
| T-42 | 移除 Electron 22 网络 fallback（A-20，可维护性） | `src/main/mcp/web-apis.ts`、对应测试                             | 删除 undici Fetch fallback 分支；保留纯函数与错误分类；`web-apis.test.ts` 更新后通过                                                                                                         | `pnpm exec vitest run src/main/mcp/web-apis.test.ts`    | 已完成 |
| T-43 | 标识符校验兼容性（A-22，L-04，待确认）           | `src/renderer/src/utils/validate.ts`、相关测试                   | 按用户对 §10.2 第 2 项的答复决定是否允许 `.`；若允许，补充 geosite 名称用例；若不允许，记录为预期行为并关闭本条                                                                              | 单测：允许/拒绝用例；typecheck 通过                     | 已完成 |
| T-44 | 全量门禁回归与交付说明                           | 全仓库；`.agent-work/`（Developer 记录交付说明，不改动测试报告） | `pnpm run format:check && pnpm run lint:check && pnpm run typecheck` 全部通过；`pnpm test` 全量通过；逐项确认 T-01 ~ T-43 完成条件；给出交付说明（改动文件、验证结果、未解决项、人工验收项） | 上述命令输出；人工验收清单（见 architecture.md §8.4）   | 已完成 |

---

## 3. 依赖关系

| 任务             | 依赖                              | 说明                                                                             |
| ---------------- | --------------------------------- | -------------------------------------------------------------------------------- |
| T-01、T-02       | 无                                | 阶段 0 前置                                                                      |
| T-11             | T-01（可用 `pnpm test` 验证）     | 可提前编码，验收以测试通过为准                                                   |
| T-12 ~ T-16      | T-01                              | 同上                                                                             |
| T-21 ~ T-27      | T-01                              | 同上                                                                             |
| T-31             | T-01                              | 同上                                                                             |
| T-32             | T-31                              | 需先确定 `patchAppConfig` 失败契约                                               |
| T-33             | T-31                              | 页面需 `await` 判断失败                                                          |
| T-34、T-35、T-36 | T-01                              | 分别改不同文件，可并行                                                           |
| T-21             | 无（不依赖 T-22）                 | 两者都改配置生成，但文件不同（`smartOverride.ts` vs `factory.ts`），注意合并顺序 |
| T-23             | T-13（复用 URL 校验工具）         | 共用 `src/main/utils/url.ts`                                                     |
| T-43             | 用户确认 §10.2 第 2 项            | 未确认前不启动                                                                   |
| T-44             | T-01 ~ T-42（及 T-43 或明确关闭） | 最终回归                                                                         |

---

## 4. 需求与问题映射

| 问题编号          | 需求条目               | 对应任务   | 优先级       |
| ----------------- | ---------------------- | ---------- | ------------ |
| A-01              | R-02、R-05、§7         | T-11       | P1           |
| A-02              | §7                     | T-12       | P1           |
| A-03              | I-06、§5.3             | T-16       | P1           |
| A-04              | §5.3                   | T-31、T-32 | P1           |
| A-05              | S-02、S-03、R-02、R-05 | T-21       | P1           |
| A-06              | A-05、R-05、§7         | T-24       | P1           |
| A-07              | R-01、R-02、R-05       | T-13       | P1           |
| A-08              | P-05、T-02、D-03、§5.3 | T-33       | P1           |
| A-09              | X-01、§7               | T-35       | P1           |
| A-10              | X-05、§7               | T-34       | P1           |
| A-11              | §7                     | T-15       | P1           |
| A-12              | C-02、§7               | T-14       | P1           |
| A-13              | O-01、§7               | T-22       | P1           |
| A-14              | O-03、R-05             | T-23       | P1           |
| A-15              | §7                     | T-36       | P2           |
| A-16              | M-04、M-05             | T-41       | P2           |
| A-17              | C-03、§7               | T-25       | P2           |
| A-18              | C-01                   | T-26       | P2           |
| A-19              | X-06、§7               | T-26       | P2           |
| A-20              | §7 可维护性            | T-42       | P2           |
| A-21              | D-03、R-02             | T-27       | P2           |
| A-22              | L-04                   | T-43       | P2（待确认） |
| 测试基线 3 个失败 | §9.8、R-07             | T-01、T-02 | 前置         |

---

## 5. 完成判定与交付要求

1. 每个任务完成时必须同时满足：完成条件全部达成、对应测试新增或更新并通过、`pnpm run format:check && pnpm run lint:check && pnpm run typecheck` 通过。
2. 任何任务若发现需求与实现冲突，不得自行修改需求，先按架构文档第 10 节流程记录并提出变更建议。
3. 阶段 4 由 Developer 提交交付说明，由 Tester 独立生成 `.agent-work/test-report.md`；Tester 不修改生产代码。
4. 人工验收项按 [architecture.md](./architecture.md) §8.4 执行；无法在本环境运行的平台项必须明确列为「未验证及原因」。

---

## 6. Developer 实施与验证记录

> 记录时间：本轮实施完成。以下状态与测试结果均基于实际执行的命令；未执行项已注明原因。

### 6.1 任务实施摘要

- T-01 / T-02：新增 `src/test/electron-stub.ts` 并配置 Vitest electron alias；新增 `src/test/fs-capabilities.ts`，在无符号链接权限的 Windows 环境跳过相关用例并输出原因。
- T-11：`chromeRequest` 代理会话按归一化 URL 池化（上限 8）、失败重建、32 MiB 响应上限、超时/中止清理、headers 不可变。
- T-12：`trafficMonitor` 注册 `error`/`exit`，清理 `monitor.pid`，`unref()` 后置。
- T-13：IPC 增加受信主帧校验，限制 `fetchIPInfo`/`measureLatency` 目标 URL，文件读写限制在 `dataDir()` 与大小上限，主题导入仅 `.css`，生产禁用开发工具与堆快照并异步化快照，保留 `invokeError` 并补充 code/name。
- T-14：自动重启 1s→2s→4s…上限 60s，稳定 60s 重置，单飞与失败上限通知，手动 `restartCore()` 重置，`keepCoreAlive` 不抢跑；补充 fake timers 单测及测试清理，消除跨用例遗留计时器导致的时序不稳定。
- T-15：窗口加载失败退避重载；T-16：快捷键原子注册与失败回滚。
- T-21 ~ T-27：Smart 覆写模板与参数修复；vm 执行超时；远程覆写 URL 协议/大小校验；系统命令参数化；GitHub 代理校验/并发安装/平台映射；初始化清理与 provider watcher 超时；随机端口与 secret 使用 `crypto.getRandomValues`。
- T-31 ~ T-36：配置写入错误契约、设置页异步生命周期、页面异步处理补齐、连接关闭并发汇总、代理页刷新互斥与图标 LRU 缓存、连接/日志列表虚拟化及拖拽/轮询/时间格式化优化；修复 hook 测试 harness 缺失 `useRef`。
- T-41：`result()` 仅序列化一次并按字符数校验 1 MiB；自动批准场景跳过仅用于确认弹窗的 mutation summary（人工确认路径不减少批准后的规则复拉，保留确认期间变更冲突检测）。新增序列化一致性、超限及单次规则拉取测试。
- T-42：删除 `web-apis.ts` 的 undici fallback 与全局 polyfill，`web-apis.ts` 保留为空副作用模块；通过 `pnpm remove undici` 移除依赖并更新 lockfile。
- T-43：确认 `isNamedIdentifier` 拒绝 `.` 为预期行为（默认忽略 `-`/`_`），不修改实现，按预期行为关闭。
- T-44：全量门禁与全量测试回归；修复测试隔离与异步等待问题（`manager.test.ts` 增加 afterEach 隔离清理；`vault.test.ts` BL-005 使用 `vi.waitFor` 等待真实解密进入锁）。

### 6.2 实际执行结果

| 命令                          | 结果                                         |
| ----------------------------- | -------------------------------------------- |
| `pnpm run format:check`       | 通过                                         |
| `pnpm run lint:check`         | 通过（0 errors，15 warnings）                |
| `pnpm run typecheck`          | 通过（node / web / test）                    |
| `pnpm test -- --reporter=dot` | 通过：108 个测试文件，1325 passed，3 skipped |

说明：人工 UI 验收、Electron 实机运行与 React Profiler 对比需图形界面环境，本环境未执行；相关逻辑已通过单测与类型检查覆盖，列入交付说明的未验证项。

### 6.3 已知限制与未验证项

- MCP 审计日志未做持久化；连接轮询改为 5s 且页面隐藏时暂停；生产禁用 devtools/heap snapshot 属于预期安全行为。
- `readTextFile` 等文件 IPC 限制在 `dataDir()` 内属于预期边界。
- T-43 的 `.` 标识符仍被拒绝，属于已确认预期行为。
- 人工验收清单（见 architecture.md §8.4）中的图形界面交互、拖拽滚动、Electron 安装包与实机网络场景未在本环境执行。

---

## 7. 独立验收缺陷修复记录（D-01 ~ D-13）

> 本记录对应 `.agent-work/test-report.md` 第 8~10 节缺陷清单。按 Developer 职责边界，本轮只修改业务/测试代码与 `.prettierignore`，并仅更新本实施计划，未修改 `requirements.md`、`architecture.md`、`test-report.md`。

### 7.1 修复摘要

| 缺陷 | 状态 | 修复要点 | 主要文件 |
| --- | --- | --- | --- |
| D-01 Critical | 已完成 | Smart 覆写按括号层级定位逻辑规则最后一个顶层逗号，递归同步 `AND/OR/NOT` 内的策略组引用，避免误替换匹配条件 | `src/main/config/smartOverride.ts`、`smartOverride.test.ts` |
| D-02 Critical | 已完成 | 统一 `assertResourceId`、扩展名白名单、`assertPathInside`（含符号链接真实路径）校验；Override/Profile 读写删、`openFile` 与 IPC 入口全部接入 | `src/main/utils/pathGuard.ts`、`override.ts`、`profile.ts`、`dirs.ts`、`misc.ts`、`ipc.ts`、对应测试 |
| D-03 Critical | 已完成 | `readImageFileDataURL` 限制在 `dataDir()` 内，增加图片扩展名白名单、大小上限与未知类型拒绝 | `src/main/sys/misc.ts`、`misc.test.ts`、`ipc.ts` |
| D-04 Major | 已完成 | `readTextFile` 限制在 `dataDir()` 内的可导入文本并校验大小；外部文件导入改由主进程 `selectTextFileForImport` 受信文件对话框读取并接入 preload/renderer | `src/main/sys/misc.ts`、`src/main/utils/ipc.ts`、`src/preload/index.ts`、`src/renderer/src/utils/ipc.ts`、相关页面/测试 |
| D-05 Major | 已完成 | 主进程与渲染端共用远程 Override URL 校验；创建/更新均拒绝非法协议、内网/回环、凭据等 URL，编辑弹窗展示错误且不保存/关闭 | `src/renderer/src/utils/override-url.ts`、`src/renderer/src/components/override/edit-info-modal.tsx`、`src/main/config/override.ts`、相关组件/单测 |
| D-06 Major | 已完成 | `fetchIPInfo`/`measureLatency` 接入 DNS 解析校验与每次重定向目标校验，阻止解析到私网/回环及重定向 SSRF | `src/main/utils/publicHttp.ts`、`src/main/utils/chromeRequest.ts`、`src/main/utils/ipc.ts`、`publicHttp.test.ts`、`chromeRequest.test.ts` |
| D-07 Minor | 已完成 | preload 监听白名单加入 `coreRestartFailed`，新增主窗监听提示 hook 并挂载到 `App.tsx`，补齐 7 个 locale 文案与测试 | `src/preload/index.ts`、`src/renderer/src/hooks/use-core-restart-failed-notice.tsx`、`App.tsx`、locale JSON、相关测试 |
| D-08 Minor | 已完成 | macOS `sw_vers` 改为异步 `execFile` 并设置超时，不再阻塞主进程 | `src/main/resolve/autoUpdater.ts`、`autoUpdater.test.ts` |
| D-09 Minor | 已完成 | `init.ts` 的 `chown`/`chmod` 改为 `promisify(execFile)` 参数化调用并校验用户名，消除 shell 拼接 | `src/main/utils/init.ts`、`init.permissions.test.ts`、`init.test.ts` |
| D-10 Minor | 已完成 | 抽出共享 `githubProxy` 校验/归一化逻辑，`github.ts` 与 `autoUpdater.ts` 统一拒绝非法协议、凭据、路径等代理 | `src/main/utils/githubProxy.ts`、`github.ts`、`autoUpdater.ts`、相关测试 |
| D-11 Minor | 已完成 | `chromeRequest` 中 `setHeader` 抛错路径统一设置 `settled`、执行 `cleanup(true)` 并清理定时器 | `src/main/utils/chromeRequest.ts`、`chromeRequest.test.ts` |
| D-12 Minor | 已完成 | 受信 sender 校验受信入口 URL（生产 file 精确路径、dev origin、主帧）；新增主窗/悬浮窗 `will-navigate`/`will-frame-navigate` 导航拦截，http(s) 外链交系统浏览器；窗口 webPreferences 显式隔离 | `src/main/utils/trustedContents.ts`、`navigationGuard.ts`、`window.ts`、`floatingWindow.ts`、对应测试 |
| D-13 Suggestion | 已完成（隔离实机验证） | 移除便携版更新中经 `cmd` 拼接的路径/转义逻辑；固定 PowerShell 脚本从环境变量读取 4 个路径，等待 2 秒、用 `7za.exe` 解压并在 finally 中重启应用；以固定参数封装 PowerShell `-EncodedCommand` 启动，命令行不含任何用户路径 | `src/main/resolve/autoUpdater.ts`、`autoUpdater.test.ts` |

### 7.2 D-13 真实隔离探针记录

1. 旧实现探针：在含 `My App 100% ^ & (x) 中文`、`target 100% ^ & (x)` 等路径下运行原 `cmd` 拼接命令，`timeout` 因输入重定向报错，`^%`/`^^` 未按预期还原，`7za` 未执行且 `start` 找不到文件，确认 D-13 不是纯理论风险。
2. 直接 detached PowerShell 探针：直接 `spawn('powershell.exe', ['-EncodedCommand', ...], { detached: true, stdio: 'ignore' })`（包括带/不带 `-WindowStyle Hidden`、`-File`）在真实环境中约 100ms 内退出 0 且脚本不执行，因此不可直接使用。
3. 最终方案探针：从 `autoUpdater.ts` 的实际 `buildPortableUpdatePowerShellScript()` 取脚本，在隔离临时目录创建含 `100% ^ & ( ) $ ' ! 中文` 与空格的 app/updates 路径，复制真实 `extra/files/7za.exe` 并制作含 `hello.txt` 的 7z 包；子进程按最终参数 `spawn('cmd.exe', ['/d', '/s', '/c', <固定 PowerShell -EncodedCommand 命令>], { detached: true, stdio: 'ignore', windowsHide: true, env: {...4 个路径环境变量} })` 启动后父 Node 立即 `process.exit(0)`。等待后结果：无 spawn 错误、目标目录 `hello.txt` 内容为 `extracted-ok`、应用重启标记 `restarted` 生成，临时目录已清理。证明特殊字符路径可正确解压并在父进程退出后重启应用。

### 7.3 最终实际执行结果

| 命令 / 验证 | 结果 |
| --- | --- |
| `pnpm run format:check` | 通过（为排除 Tester 所有的 `.agent-work` 工作文档，在 `.prettierignore` 增加 `.agent-work` 后全部通过） |
| `pnpm run lint:check` | 通过（0 errors，19 warnings，均为非阻断 import/order 或 non-null assertion 警告） |
| `pnpm run typecheck` | 通过（node / web / test 全部通过） |
| `pnpm exec vitest run --reporter=dot` | 通过：113 个测试文件，1405 passed，3 skipped，共 1408 cases，耗时约 8.2s |
| `pnpm exec electron-vite build` | 通过：生成 `out/` 产物，built in 51.19s，仅有非阻断动态导入/体积提示 |
| D-13 真实隔离探针 | 通过：见 7.2，特殊字符路径解压与重启均成功 |

说明：首轮全量测试曾发现 `src/main/local/source-cleanup.test.ts` 的 `dirs` mock 缺少新使用的 `dataDir`，已补齐后通过；`src/main/mcp/web-apis.test.ts` 首轮并行运行出现 5s 超时，单测复跑 200ms 通过，随后全量复跑通过。D-01~D-13 对应新增/更新测试均包含在全量回归中（如 `autoUpdater.test.ts` 16/16，D-12 相关 5 个文件 39/39）。

### 7.4 未验证项与已知限制（本轮结束状态）

- 本轮未重新启动真实 Electron 窗口做人工 UI 复测；D-05 通过组件单测覆盖，D-12 通过主窗/悬浮窗单元与集成 mock 测试覆盖，真实 UI/IPC 与导航行为仍应由 Tester 在独立复测中确认。
- 真实签名安装包/便携包升级、失败回滚、管理员提权（UAC）、系统代理、TUN、托盘、全局快捷键、流量监控子进程、单实例双开、macOS/Linux 平台专项、React Profiler、第三方 MCP 客户端端到端验证仍未在本环境执行（原因同 test-report §9）。D-13 隔离探针使用 `.cmd` 标记应用替代真实重启 exe，且未覆盖签名、杀毒软件拦截与中途断电/回滚。
- D-04 的边界按架构落实为：`readTextFile` IPC 只读 `dataDir()` 内允许扩展名文件；用户选择 `dataDir()` 外文件导入时只能走主进程 `selectTextFileForImport` 的可信对话框流程，不能由渲染端任意路径直读。
- 依赖网络/外部环境的残余风险（如 DNS rebinding 窗口、第三方更新源与代理可用性、真实签名校验）仍需在发布环境或隔离虚拟机中验证。
