# Clash Party（clash-cat / smart_core）技术架构

> 文档性质：Architect 产出，基于已确认的需求基线 [requirements.md](./requirements.md)（v2.0.6，分支 `smart_core`）。
> 范围：说明现有架构，并针对代码审查发现的缺口（缺陷 / 性能 / 兼容性）给出可实施的整改架构与边界设计；不改变已确认的产品需求与优先级。
> 重要前提：需求基线是「现状基线（as-is）」，其第 11 节仍有 5 个问题尚未得到用户确认。本文按「保留全部现有功能、三端同等优先、不引入新的运行时依赖」的假设给出方案，并在第 10 节列出待确认项；若用户答复不同，受影响的只是兼容性任务的范围，不影响其余设计。

---

## 0. 结论摘要

1. **不重写、不换栈、不加运行时依赖**。继续使用 Electron 43 + electron-vite 4 + React 19 + TypeScript 5.9 的四层结构（shared / main / preload / renderer）；Node 与 Electron 既有能力足以支撑全部整改。
2. 需求基线的 P0/P1 能力在仓库中均已有实现。审查发现的问题属于「增量缺陷」，集中在健壮性、安全性、性能、兼容性，对应需求条目 R-01、R-02、R-03、R-05、C-02、O-01、O-03、S-02、S-03、I-06、A-05、X-01、X-05、P-05、D-03、T-02、§5.3、§7。
3. 整改集中在 5 个**边界层**，而不是散点修补：
   - IPC 注册与调用边界（`src/main/utils/ipc.ts`、`src/renderer/src/utils/ipc.ts`）；
   - HTTP 会话边界（`src/main/utils/chromeRequest.ts`）；
   - 子进程边界（`trafficMonitor`、`github.installMihomoCore`、`autoUpdater`/`lifecycle` 的系统命令）；
   - 渲染端异步动作边界（`useAppConfig().patchAppConfig` 与页面调用点）；
   - 配置生成边界（`smartOverride`、`factory` 的覆写执行、`override` 的远程导入）。
4. 测试基线必须先去除非确定性：当前 3 个失败均为环境原因（Windows 符号链接 `EPERM` ×2；缺少 Electron 二进制时全量并发隐式下载超时 ×1）。不解决它，验收标准 §9.8「`pnpm test` 通过」无法稳定达成。
5. 共 25 个任务，分 5 个阶段；其余已确认高质量模块（插件子系统、`safeFile`、MCP 安全层、`controledMihomo`、`preload` 监听器取消闭包等）明确列为**不得回退区域**。

---

## 1. 现有项目分析

### 1.1 技术栈与构建

| 维度       | 现状                                                                                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 运行时     | Electron `^43.10.1`（`devDependencies`），主进程 ESM（`package.json` `"type": "module"`）                                                                                                                         |
| 构建       | `electron-vite 4.0.1`，`electron-builder 26.15.7`；产物在 `out/`，安装包脚本 `build:win/mac/linux`                                                                                                                |
| 语言       | TypeScript `5.9`，三套 tsconfig：`tsconfig.node.json` / `tsconfig.web.json` / `tsconfig.tests.json`                                                                                                               |
| 主进程依赖 | `axios`、`ws`、`yaml`、`jsonc-parser`、`toml-eslint-parser`、`chokidar`、`croner`、`age-encryption`、`adm-zip`、`tar`、`plist`、`iconv-lite`、`zod`、`undici`、`@modelcontextprotocol/sdk`、`sysproxy-rs`(native) |
| 渲染进程   | React `19.3`、Vite `7.3`、HeroUI `2.8`、Tailwind `4`、SWR `2.5`、react-router `7`、i18next `26`、dnd-kit、react-virtuoso、monaco、chart.js / d3、driver.js                                                        |
| 测试       | Vitest `4.1.10`，`environment: 'node'`，包含 `src/**/*.test.{ts,tsx}` 与 `scripts/**/*.test.ts`，共 89 个测试文件                                                                                                 |
| 门禁       | `pnpm run review` = `format:check` + `lint:check` + `typecheck`；pre-commit hook 强制；`pnpm test` 单独执行                                                                                                       |
| 代码生成物 | `extra/sidecar/`、`node_modules/.temp/` 由 `scripts/prepare.mjs` 生成，禁止手改；`pnpm-lock.yaml` 只能经 pnpm 变更                                                                                                |

### 1.2 进程与目录结构

```mermaid
flowchart TB
  subgraph Main["主进程 src/main"]
    IDX["index.ts 启动编排"]
    CFG["config/ 配置读写与生成输入"]
    CORE["core/ 内核生命周期与配置生成"]
    LOCAL["local/ 本地配置模型与编译"]
    RES["resolve/ 托盘·快捷键·更新·插件·监控"]
    SYS["sys/ 系统代理·SSID·自启·休眠"]
    MCP["mcp/ 本机 MCP 服务"]
    TRF["traffic/ 流量统计 Worker"]
    UTL["utils/ ipc·safeFile·dirs·github·chromeRequest"]
  end
  PRE["preload/index.ts 白名单桥接"]
  REN["渲染进程 src/renderer（React + SWR）"]
  SH["shared/ 共享类型与纯逻辑"]
  CORE --> CFG
  CORE --> UTL
  RES --> CFG
  LOCAL --> CFG
  SYS --> CFG
  MCP --> LOCAL
  MCP --> CFG
  TRF --> UTL
  IDX --> CFG
  IDX --> CORE
  IDX --> RES
  IDX --> MCP
  Main <--> PRE
  PRE <--> REN
  Main --> SH
  REN --> SH
```

| 目录                   | 职责                                                                                                                                                                                                                                                                                                                 |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/index.ts`    | 启动编排：单实例锁 → `initBasic` → 首窗 → 首屏就绪（10s 兜底）→ 后置 `init()`、内核启动、监控、托盘、快捷键                                                                                                                                                                                                          |
| `src/main/config/`     | `app`（appConfig + 订阅通知）、`controledMihomo`（受控配置，`WriteQueue` 串行）、`profile`、`override`、`plugin`、`smartOverride`、`runtimeConfigQueue`                                                                                                                                                              |
| `src/main/core/`       | `manager`（启停、重启排队、自动拉起、权限与管理员重启）、`factory`（配置生成管线 + JS 覆写 vm 执行）、`launcher`/`process`/`admin`/`permissions`/`helperClient`/`linuxElevation`、`mihomoApi`（REST + WS 流）、`profileUpdater`、`providerWatcher`、`smartModel`、`dns`、`dnsOverrideGuard`、`coreLog`、`controller` |
| `src/main/local/`      | `store`（profile 作用域 + 写锁 + `commitLocalState` 校验提交）、`compiler`、`service`（节点/组/规则/来源编辑 API）、`nodes`/`groups`/`rules`/`providers`/`subscriptions`/`references`/`rename`/`clone`/`migration`                                                                                                   |
| `src/main/resolve/`    | `plugin/*`（`.cpx` 子系统：op 模型、OAuth2/PKCE、设备密钥、网关发现签名、SSRF 防护、vault）、`tray`、`shortcut`、`autoUpdater`、`backup`、`floatingWindow`、`theme`、`server`、`trafficMonitor`、`gistApi`、`menuBarAppearance`                                                                                      |
| `src/main/sys/`        | `sysproxy`、`ssid`、`autoRun`、`resume`、`interface`、`misc`                                                                                                                                                                                                                                                         |
| `src/main/mcp/`        | `index`（loopback HTTP 服务，Bearer + Host/Origin 校验，每请求新 server）、`security`、`tools`、`editing`（revision 乐观锁）、`agent-config`（jsonc/TOML 保格式编辑）、`agents`、`errors`、`web-apis`                                                                                                                |
| `src/main/traffic/`    | `recorder`（内核连接流 → 批量）→ `database`（Worker 客户端）→ `database-worker`（`worker_threads` + `node:sqlite`）                                                                                                                                                                                                  |
| `src/main/utils/`      | `ipc`（通道注册）、`safeFile`（`atomicWriteFile` / `WriteQueue` / `KeyedWriteQueue`）、`dirs`（便携模式路径）、`github`、`chromeRequest`、`logger`/`logFile`、`init`、`uiPrompt` 等                                                                                                                                  |
| `src/preload/index.ts` | `contextBridge` 白名单 invoke/on/send；`on()` 返回取消闭包，解决 contextBridge 代理不可按引用移除问题                                                                                                                                                                                                                |
| `src/renderer/src/`    | `pages/*`（16 条路由）、`components/*`（base / sider / settings / profiles / proxies / connections / override / local / traffic / network / plugins / resources / rules / updater）、`hooks/*`（配置上下文 + IPC 事件订阅）、`utils/*`                                                                               |
| `src/shared/`          | `appConfig` 默认值与归一化、`types.d.ts`、`local-config`、`local-node/*`（多协议节点表单定义）、`local-rules`、`smartDistribution`、`trafficUsage`、`mcp-agents`                                                                                                                                                     |

### 1.3 核心数据流

1. **启动**：`index.ts` 并行做 PowerShell 版本检查、管理员检查、appConfig 读取；首窗渲染完成（或 10s 兜底）后启动 `init()`、内核、流量监控、托盘、快捷键。
2. **配置生成**：`factory.generateProfile` 读取订阅内容 → 全局覆写 → 配置覆写（去重合并）→ 规则覆写（prepend/append/delete）→ Smart 覆写 → `controledMihomo` 受控合并 → 写运行时配置（`runtimeConfigWriteQueue`）→ `mihomo -t` 校验 → 启动/热重载内核。
3. **状态同步**：主进程读/写 `config/*` 后 `webContents.send('*Updated')`；渲染进程各配置上下文用 SWR key + IPC 事件 `mutate`。
4. **本地配置编辑**：`local/service` 修改草稿 → `store.commitLocalState` 写入并编译 → `local/compiler` 校验引用 → 预览/导出；MCP 编辑工具走同一 store 并带 `revision` 乐观锁。
5. **插件**：`.cpx` 描述 → 预览 → 设备密钥（Ed25519，私钥经 `safeStorage` 存 vault）→ OAuth2 + PKCE 回环回调 → `/enroll` → 网关发现（签名 + seq/digest 防回滚）→ 拉取订阅 → 生成 profile → 定时更新与退避。
6. **MCP**：`mcp/index` 起 loopback HTTP（`127.0.0.1:28765/mcp`）→ 校验 Host/Origin/Bearer（`timingSafeEqual`）→ 每请求新建 `McpServer` → 工具集只读/操作/编辑；写操作按设置要求本机确认。
7. **流量**：`recorder` 汇总 `mihomoConnections` 流 → 批量写 Worker → SQLite 三档聚合（5 分钟 / 1 小时 / 1 天）。

### 1.4 现有质量基线（2026-12-31 实测）

| 检查                    | 结果                                 | 说明                                    |
| ----------------------- | ------------------------------------ | --------------------------------------- |
| `pnpm run typecheck`    | 通过                                 | node / web / test 三段                  |
| `pnpm run lint:check`   | 通过                                 | —                                       |
| `pnpm run format:check` | 通过                                 | 格式化 `.agent-work/requirements.md` 后 |
| `pnpm exec vitest run`  | 89 文件：1168 通过 / 3 失败 / 1 跳过 | 3 个失败均为环境原因，见下              |

3 个失败：

- `src/main/utils/app-info/linux.test.ts`、`src/main/mcp/agents.test.ts`：`fs.symlinkSync` 在未开开发者模式的 Windows 上抛 `EPERM`。
- `src/main/utils/init.local-migration.test.ts`：全量并发时 15s 超时；单文件运行 10/10 通过（1.8s）。根因是 `import 'electron'` 触发 `node_modules/electron/index.js` 在二进制缺失时 `spawnSync` 下载 Electron。

> 依赖以 `CI=true pnpm install --frozen-lockfile --ignore-scripts` 安装；正常开发环境通过 `pnpm run ensure:electron` / `postinstall` 获取二进制。

### 1.5 与需求基线的差距（审查发现 → 需求条目）

| 编号 | 位置                                                                                                                                                           | 问题摘要                                                                                                                                                                                                                                                                                           | 对应需求               | 严重度 |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------ |
| A-01 | `src/main/utils/chromeRequest.ts` L28-45、L79、L88                                                                                                             | 单一 proxy session：`currentProxyUrl` 在 `setProxy` 完成前改写、`proxySetupPromise` 被覆盖；`setProxy` 失败后缓存保持 rejected，同 URL 请求永久失败；响应体全量缓存无上限；`cleanup()` 为空；重定向/超时后不释放；`useSessionCookies: true` 会把默认会话 Cookie 发给任意 URL                       | R-02、R-05、§7         | P1     |
| A-02 | `src/main/resolve/trafficMonitor.ts` L63-73                                                                                                                    | `spawn(TrafficMonitor.exe)` 未注册 `error`/`exit` 监听；exe 缺失或被杀软拦截时未处理错误事件可致主进程异常                                                                                                                                                                                         | §7 稳定性              | P1     |
| A-03 | `src/main/resolve/shortcut.ts` L23-33、L45-50、L112-144                                                                                                        | `triggerSysProxyShortcut` 的 `await getAppConfig()` 在 try 外；模式切换回调无 try/catch；只通知 `mainWindow` 不通知 `floatingWindow`；`registerShortcut` 先注销旧键再注册新键，新键失败旧键丢失，调用方忽略返回值                                                                                  | I-06、§5.3             | P1     |
| A-04 | `src/renderer/src/components/settings/general-config.tsx`、`pages/mihomo.tsx`、`pages/tun.tsx`、`pages/dns.tsx`                                                | 大量 `patchAppConfig` / `patchControledMihomoConfig` 不 await、不感知失败；`patchGithubProxy = debounce(...)` 定义在组件函数体内每次渲染重建、卸载不 `cancel()`；`resolveThemes().then()` 无 catch                                                                                                 | §5.3                   | P1     |
| A-05 | `src/main/config/smartOverride.ts` L77-93、L30/86-87/198-199/218-219                                                                                           | 模板删除条件用 `group.expected_status`（实际键为 `expected-status`），删除永不执行；`url-test`/`load-balance` 转 smart 未删除 `strategy`；组名 `+ '(Smart Group)'` 未查重；`useLightGBM/collectData/collectorSize` 直接插值进生成的 JS 源码；大量 `console.log` 经 overrideLogger 写盘             | S-02、S-03、R-02、R-05 | P1     |
| A-06 | `src/main/resolve/autoUpdater.ts`、`src/main/lifecycle.ts`                                                                                                     | portable `.cmd` 与 macOS `osascript` 拼串未转义；`execSync('sw_vers')`；`sh -c` 拼接命令                                                                                                                                                                                                           | A-05、R-05、§7 兼容性  | P1     |
| A-07 | `src/main/utils/ipc.ts` L179-186                                                                                                                               | `registerHandlers` 不校验 `event.senderFrame`；`fetchIPInfo`/`measureLatency` 接受任意 URL；`readTextFile`/`setFileStr`/`getFileStr`/`setRuleStr` 缺统一参数约束；`importThemes` 无大小/类型限制；`openDevTools`、`createHeapSnapshot`（同步长阻塞）无生产环境约束；`wrapAsync` 丢失错误类型与堆栈 | R-01、R-02、R-05       | P1     |
| A-08 | `src/renderer/src/pages/profiles.tsx` L258、`pages/traffic.tsx` L98、`pages/mihomo.tsx` L265-277/L839/L853、`pages/tun.tsx` L332、`pages/dns.tsx` L244         | 全部更新缺 try/finally（按钮卡在更新中）；自动刷新缺 catch；端口无法清空；mixed 确认后 `triggerSysProxy(true)` 未 await/catch；`onChangeNeedRestart` 吞错；TUN/DNS patch 无失败提示                                                                                                                | P-05、T-02、D-03、§5.3 | P1     |
| A-09 | `src/renderer/src/pages/proxies.tsx` L297-299、L580-622                                                                                                        | 每 30s SWR 刷新会折叠正在编辑的分组；渲染期调用 `getImageDataURL` 并把 icon base64 写入 localStorage                                                                                                                                                                                               | X-01、§7 性能          | P1     |
| A-10 | `src/renderer/src/pages/connections.tsx` L360                                                                                                                  | 「关闭全部」逐条串行、不 await、无失败汇总                                                                                                                                                                                                                                                         | X-05、§7 性能          | P1     |
| A-11 | `src/main/window.ts` L384-386                                                                                                                                  | `did-fail-load` 无条件 `reload()`，开发服务器未就绪或连续失败时形成重载风暴                                                                                                                                                                                                                        | §7 稳定性              | P1     |
| A-12 | `src/main/core/manager.ts` L1506 附近                                                                                                                          | 内核意外退出自动重启无退避，崩溃循环时持续拉高 CPU/日志                                                                                                                                                                                                                                            | C-02、§7 稳定性        | P1     |
| A-13 | `src/main/core/factory.ts` L513-517                                                                                                                            | `vm.runInContext(code, ctx)` 无 `timeout`，死循环覆写会卡住主进程                                                                                                                                                                                                                                  | O-01、§7 安全/稳定性   | P1     |
| A-14 | `src/main/config/override.ts` L142-167、`src/renderer/src/pages/override.tsx` L46-66                                                                           | 远程覆写 URL 未校验协议（可导入 `file:`/自定义 scheme），渲染端同理                                                                                                                                                                                                                                | O-03、R-05             | P1     |
| A-15 | `connection-table.tsx` L262-288、`connections.tsx` L121-153/L242-250、`logs.tsx` L38-51、`App.tsx` L187-199、`profiles.tsx` L223、`use-connection-apps.ts` L93 | 拖拽仅 mouseup 清理且 mousemove 全表重渲染；连接列表非虚拟化、隐藏时丢快照、每连接 `JSON.stringify`；日志每条 `toLocaleString`；侧栏拖拽每像素重渲染全树；资料页 30s 整页重渲染；2s 轮询不随页面可见性暂停                                                                                         | §7 性能                | P2     |
| A-16 | `src/main/mcp/tools.ts`                                                                                                                                        | `result()` 三次 `JSON.stringify`；`set_rule_enabled` 重复拉取规则                                                                                                                                                                                                                                  | M-04、M-05             | P2     |
| A-17 | `src/main/utils/github.ts`                                                                                                                                     | 自定义 `githubProxy` 直接拼接未校验；`installMihomoCore` 共用 `temp-core.*` 无互斥；平台资产映射仅 7 个 key（缺 `linux-ia32` 等）                                                                                                                                                                  | C-03、§7 兼容性        | P2     |
| A-18 | `src/main/utils/init.ts` L164-170                                                                                                                              | 清理逻辑漏掉 `mihomo-specific.exe`                                                                                                                                                                                                                                                                 | C-01                   | P2     |
| A-19 | `src/main/core/providerWatcher.ts`                                                                                                                             | 等待 chokidar `ready`/`error` 在异常情况下可悬挂                                                                                                                                                                                                                                                   | X-06、§7 稳定性        | P2     |
| A-20 | `src/main/mcp/web-apis.ts`                                                                                                                                     | 为 Electron 22 写的 undici Fetch fallback 在 Electron 43 下冗余                                                                                                                                                                                                                                    | §7 可维护性            | P2     |
| A-21 | `src/renderer/src/pages/mihomo.tsx`                                                                                                                            | 用 `Math.random()` 生成默认端口与 secret                                                                                                                                                                                                                                                           | D-03、R-02             | P2     |
| A-22 | `src/renderer/src/utils/validate.ts`                                                                                                                           | `isNamedIdentifier` 仅允许字母数字与 `-_`，含 `.` 的 geosite 名称会被拒（待确认是否预期）                                                                                                                                                                                                          | L-04                   | P2     |

**不得回退的高质量实现**：`resolve/plugin/*`（统一 op 模型、budget/signal/route/commit、`KeyedWriteQueue`、tombstone、enroll 补偿 revoke、`EDITABLE_PLUGIN_FIELDS` 白名单、Ed25519 验签与防回滚）、`utils/safeFile.ts`、`core/coreLog.ts`、`core/dns.ts`、`sys/ssid.ts`、`sys/sysproxy.ts`、`config/controledMihomo.ts`、MCP 服务端与 `mcp/{security,errors,agent-config}.ts`、`utils/logFile.ts`、`utils/validate.ts`、`hooks/use-relative-time.ts`、`hooks/use-dns-override-notice.tsx`、`preload/index.ts` 的取消闭包。

---

## 2. 总体技术方案

### 2.0 设计原则

1. **最小侵入**：在现有模块内修复，不新建服务、不引入消息总线、不改 IPC 通道名（渲染端与单测大量依赖现有通道与 `{ invokeError }` 信封）。
2. **边界统一**：同类问题在边界层一次性解决，避免逐页面打补丁（例如异步失败提示统一走 `useAppConfig().patchAppConfig` 契约，而不是在每个 `Switch` 里各写 try/catch）。
3. **可单测**：修复逻辑尽量抽成不依赖 Electron 的纯函数或通过 mock 注入，保证 `pnpm test` 在没有 Electron 二进制的环境也能通过。
4. **不破坏既有并发语义**：`WriteQueue`/`KeyedWriteQueue`、`pendingRestart` 单飞、`runtimeConfigWriteQueue` 等已有串行化机制保持；新增逻辑只在其外层补充。
5. **兼容性用能力探测**：平台差异用 `process.platform` 分支与 `try/catch` 能力探测，不引入 polyfill。

### 2.1 统一 IPC 边界（A-07）

现状：`registerHandlers(handlers, async)` 直接 `ipcMain.handle`；`wrapAsync` 只把异常转成 `{ invokeError: string }`。

目标结构（不改变对外信封）：

```ts
// src/main/utils/ipc.ts（保持导出名 registerIpcMainHandlers）
type IpcHandlerOpts = {
  validate?: (args: unknown[]) => void // 抛错则拒绝，使用 zod 或手写校验
  trust?: 'windows' // 不再接受任意 webContents
}
function assertTrustedSender(e: Electron.IpcMainInvokeEvent): void
```

- `assertTrustedSender`：允许的 `webContents.id` 集合由 `window.ts` 注册（主窗、悬浮窗）；开发模式下额外允许 `process.env['ELECTRON_RENDERER_URL']` 的 origin；`event.senderFrame` 必须为主帧（`frame.parent === null`）。
- 高风险通道逐个加 `validate`：
  - `fetchIPInfo`、`measureLatency`：仅 `http:`/`https:`，拒绝 loopback/私网/链路本地/link-local/组播（复用 `resolve/plugin/net-guard.ts` 的判定函数，抽到 `utils/url.ts` 共享）；`measureLatency` 仅允许设置中保存的测试地址。
  - `readTextFile` / `setFileStr` / `getFileStr` / `setRuleStr`：路径必须位于 `dataDir()` 内（`path.relative` 校验），大小上限（读取 32 MiB、写入 16 MiB），扩展名白名单按调用点区分。
  - `importThemes`：仅 `.css`，单文件 ≤ 1 MiB，总文件数上限。
  - `openDevTools`、`createHeapSnapshot`：生产包默认拒绝（由 `app.isPackaged` 或显式设置控制）；`createHeapSnapshot` 改为异步 `webContents.debugger`/`takeHeapSnapshot` 流式并写临时文件，不再同步阻塞主进程。
- `wrapAsync` 的返回对象增加可选字段 `invokeErrorCode?: string`、`invokeErrorName?: string`；`invokeError` 仍为字符串消息，渲染端 `error-display.ts` 可优先展示 `invokeError`，不破坏现有解构。

### 2.2 HTTP 会话边界（A-01）

`chromeRequest.ts` 的全局单 session 改成**按代理 URL 键控的会话状态机**：

```ts
// 逻辑示意
type ProxySlot = { session: Electron.Session; ready: Promise<void>; proxyUrl: string }
const proxySlots = new Map<string, ProxySlot>() // key: 归一化 proxyUrl；上限 8，超出按 LRU 复用/重建
```

规则：

1. 归一化 proxyUrl（`protocol://host:port`，小写主机），键控缓存 `session.fromPartition('proxy-requests-' + hash(proxyUrl), { cache: false })`。
2. 每个 slot 的 `setProxy` 只在首次创建时执行一次；`ready` 失败时**移除该 slot 并清空缓存**，下一次请求重建，彻底解决「同 URL 永久失败」。
3. 同一 slot 内并发请求共用 `ready`；不同代理 URL 互不干扰，解决串用。
4. `proxy === false`（或未指定）继续使用 `session.defaultSession`。
5. 请求级：`useSessionCookies: false`；复制传入 `headers` 再改写；响应体累计超过 32 MiB 立即 `abort` 并以明确错误码拒绝；`cleanup()` 负责 `clearTimeout`、移除 `req` 监听器、中止未完成请求，确保 `resolve/reject` 只调用一次。
6. 重定向沿用 `net.request` 的 `follow`，但 `maxRedirects` 超限时显式 reject；`followRedirect: false` 时返回 3xx 响应而不抛出。

### 2.3 子进程与系统命令边界（A-02、A-06、A-17）

- `trafficMonitor.ts`：`spawn` 后立即注册 `child.on('error')` 与 `child.on('exit')`；error 时记录日志、清空 `child`、删除 `monitor.pid`（若为 detached）；`unref()` 只放在 `spawn` 事件后；`spawn` 外层 try/catch。`startMonitor` 对外仍返回 `Promise<void>`，错误在 `enqueue` 链内消化后 reject（由调用方 `index.ts` 既有 catch 处理）。
- `github.ts`：`githubProxy` 仅允许 `https://` 绝对 URL（归一化后校验），拼接前用 `new URL` 构造而非字符串相加。
- `installMihomoCore`：临时目录改为 `mihomoCoreDir/.tmp-<target>-<pid>-<nanoid>`，安装结束 `finally` 清理；同一目标用 `KeyedWriteQueue` 串行，避免并发安装互相删除 `temp-core.*`。
- 平台映射补齐：与 mihomo / mihomo-smart 发布资产对齐的 key（`linux-386`、`linux-armv6`、`linux-armv7`、`linux-arm64`、`linux-amd64`、`win-386`、`win-amd64`、`win-arm64`、`darwin-amd64`、`darwin-arm64`）；未知平台给出明确错误而不是 `undefined`。
- `autoUpdater.ts` / `lifecycle.ts`：凡是能不用 shell 的改用 `execFile`/`spawn` + 参数数组；必须用 shell 的（如 Windows `.cmd`）对参数做平台化引用（`cmd.exe` 用双引号 + 转义 `"`/`%`/`^`；`osascript` 用 `on run argv` + `--` 传参；`sh -c` 用单引号包裹并转义 `'`）。
- `init.ts`：清理旧内核时包含 `mihomo-specific.exe` / `mihomo-specific`。

### 2.4 内核意外退出重启退避（A-12）

在 `core/manager.ts` 现有 `restartCoreAfterUnexpectedExit` 外层增加退避状态，不改变 `restartCore` 排队语义：

```ts
type RestartBackoff = { attempt: number; timer?: NodeJS.Timeout; stableTimer?: NodeJS.Timeout }
```

- 初始延迟 1s，指数 ×2，上限 60s；每次成功启动后启动 60s 稳定计时，稳定运行后 `attempt = 0`。
- 单飞：退避等待期间再次收到失败事件只更新状态不重复排队。
- 连续失败达到上限（例如 8 次或 5 分钟窗口内）后停止自动重试，向主窗发送错误并提示用户手动重启；用户手动 `restartCore()` 时重置 `attempt`。
- 与 `keepCoreAlive` 轮询互斥：`keepCoreAlive` 检测到已处于退避等待时直接返回，不再抢跑。

### 2.5 窗口加载失败重载抑制（A-11）

`window.ts` 的 `did-fail-load` 改为：

- 忽略 `errorCode === -3`（`ERR_ABORTED`）；
- 仅对主帧（`isMainFrame`）生效；
- 记录连续失败次数与时间戳，指数退避（1s/2s/4s，上限 30s），连续 5 次后停止并显示错误页/提示；`did-finish-load` 时重置计数。

### 2.6 快捷键边界（A-03）

- `registerShortcut`：先尝试 `globalShortcut.register(newShortcut, handler)`，成功后再 `unregister(oldShortcut)`；新键注册失败时恢复旧键（`globalShortcut.register(oldShortcut, oldHandler)`），返回 `false` 并附带原因。为了能恢复，需要把每个 action 的回调构造函数化（`buildHandler(action)`），而不是匿名内联。
- 所有回调统一包一层 `safeShortcutHandler`：`try/catch` 内 `logger.error`，失败时用 `showError`/`Notification` 提示；`getAppConfig()` 放进 try 内。
- 状态变更后同时向 `mainWindow` 与 `floatingWindow` 发送 `appConfigUpdated`/`controledMihomoConfigUpdated`（沿用 tray 的做法）。
- `initShortcut` 检查返回值，失败的快捷键记录并在设置页提示（不阻塞启动）。

### 2.7 渲染端异步动作边界（A-04、A-08）

- `hooks/use-app-config.tsx` 的 `patchAppConfig` 已统一 `try/catch/showError/finally mutate`，保持不变；需要在页面对「调用失败」做出反应时（如开关要回退、按钮要解除 loading），调用方必须 `await`。
- 约定：**所有事件处理器里的 IPC 写调用必须 `await` 或显式 `.catch(showError)`**；只做「发后不管」的仅限幂等、无 UI 状态依赖的设置项，并加 `void` 前缀以通过 lint。
- `useControledMihomoConfig` 同样补充返回值/错误透传（若当前只返回 `void`，调整为与 `patchAppConfig` 一致的契约）。
- 页面级逐项修复清单见实施计划 T-30、T-32。
- `debounce` 保持现有 `cancel`，不改为返回 Promise（避免改变调用语义）；在 `general-config.tsx` 中把 `patchGithubProxy` 用 `useMemo`/`useRef` 创建，并在 `useEffect` 清理函数里 `cancel()`；`resolveThemes().then()` 补 `.catch(showError)`。

### 2.8 刷新与编辑互斥、图标缓存（A-09）

- `pages/proxies.tsx`：SWR 的 `refreshInterval` 改为条件值（`editingGroup ? 0 : 30000`），编辑关闭后手动 `mutate()`；同时用 `useRef` 记录最新数据，编辑期间不清空本地编辑态。
- `getImageDataURL` 调用移出渲染期：按「代理图标 URL → dataURL」做模块级 `Map` 缓存（上限例如 256 项，LRU 淘汰），在 `useEffect` 中异步填充并 `setState`；localStorage 只保存 URL 与少量设置，不保存 base64。
- `pages/profiles.tsx` 的 30s 刷新同理，仅在非编辑/非弹窗状态刷新。

### 2.9 渲染性能（A-10、A-15）

| 热点             | 方案                                                                                                                                                                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 连接表列宽拖拽   | `pointerdown` 后把监听挂在 `window`，用 `requestAnimationFrame` 合并 `pointermove`；`pointerup`/`pointercancel`/`blur`/组件卸载均清理；拖拽中仅更新表头/表格容器宽度，不重算每行 |
| 连接列表         | 超过阈值（如 200 行）时用 `react-virtuoso` 虚拟化；行组件 `React.memo`，行数据用稳定 key；隐藏（非当前页）时保留最后一次快照而不是丢弃，恢复时合并最新                           |
| 连接快照字符串化 | `use-connection-apps.ts` 只在 `metadata.processPath`/`host` 变化时更新，避免每连接 `JSON.stringify`；轮询在 `document.hidden` 时暂停                                             |
| 日志列表         | 时间戳按批次格式化一次（`useMemo`/预格式化字段），列表虚拟化                                                                                                                     |
| 侧栏拖拽         | 拖拽期间用 CSS 变量/`transform` 更新，`pointerup` 再提交状态，避免每像素重渲染整棵树                                                                                             |
| 关闭全部连接     | 小并发（8）批量 `Promise.allSettled`，汇总成功/失败数量并提示                                                                                                                    |
| 轮询             | `use-connection-apps` 由 2s 调整为 5s 且随 `document.visibilityState` 启停                                                                                                       |

### 2.10 配置生成与安全边界（A-05、A-13、A-14、A-21）

- `smartOverride.ts`：模板字符串改为「受控参数 JSON 注入」——`useLightGBM`/`collectData` 用 `Boolean()` 归一化后以 `JSON.stringify` 注入；`collectorSize` 用 `Number.isInteger` 校验并 clamp（例如 1–10000），非法值回退默认 100；模板修复：
  - 删除条件改为 `'expected-status' in group`（或 `delete group['expected-status']` 无条件安全删除）；
  - 转换 url-test/load-balance 为 smart 时删除 `strategy`、`url`、`interval`、`tolerance`、`lazy` 等仅对应原类型的内核字段（以 mihomo smart 组要求为准，保留 `proxies`）；
  - 组名后缀前检查 `config['proxy-groups']` 中是否已有同名，若冲突则使用唯一名并同步 `nameMapping`；
  - 模板内 `console.log` 改为仅在 `console.debug` 级别输出或由外层 `overrideLogger` 控制，减少写盘噪音；保留错误日志。
- `factory.ts` 的覆写执行：`vm.createContext(sandbox, { microtaskMode: 'afterEvaluate' })`，脚本用 `new vm.Script(wrapped)` 后 `script.runInContext(ctx, { timeout: 5000 })`。超时抛出明确错误并记录到覆盖日志，不阻塞内核启动。**明确边界**：`node:vm` 不是安全沙箱，只用于可靠性与防死循环；覆写脚本来源仍是本机用户，不引入远程脚本执行。
- `override.ts` 与 `override.tsx`：远程覆写导入仅允许 `https://`（用户显式输入的 `http://` 是否允许见第 10 节待确认；默认拒绝 `http:` 与 `file:`/`data:`/自定义 scheme），先用 `new URL()` 解析并校验后再请求；限制响应大小（例如 5 MiB）。
- `mihomo.tsx`：默认端口与 secret 改用 `crypto.getRandomValues`（渲染进程 WebCrypto），secret 使用 32 字节随机数的 hex/base64url；端口范围 1024–65535。
- `providerWatcher.ts`：等待 `ready`/`error` 增加超时（例如 10s），超时后 `close()` 并允许重建。
- MCP `result()` 与 `set_rule_enabled` 重复请求：先序列化一次得到字符串，按字符数截断/校验；`set_rule_enabled` 复用已取到的规则列表（纯性能优化，行为不变）。
- `mcp/web-apis.ts`：删除 Electron 22 的 undici fallback 分支（应用最低 Electron 43），保留测试覆盖的纯函数与错误分类。

### 2.11 测试环境确定性（前置任务）

- `vitest.config.ts` 增加 `resolve.alias`：`electron` → `src/test/electron-stub.ts`（仅实现测试实际用到的 `app.getPath`、`ipcMain`、`BrowserWindow` 等最小 mock，或直接导出可被 `vi.mock` 覆盖的空对象）；测试中已有的 `vi.mock('electron')` 不受影响。
- 符号链接测试（`linux.test.ts`、`agents.test.ts`）：在 `beforeAll` 探测一次「能否在临时目录创建符号链接」，不能则 `describe.skipIf` 跳过并输出说明，而不是失败。
- 结果：`pnpm test` 不依赖 Electron 二进制与管理员权限，可在 CI 稳定通过。

---

## 3. 架构和模块划分

### 3.1 目标模块关系

```mermaid
flowchart LR
  subgraph Renderer
    PAGES[pages/*] --> HOOKS[hooks/* 配置上下文]
    PAGES --> RUTIL[utils/* + debounce + error-display]
    HOOKS --> RIPCI[utils/ipc.ts 类型化 invoke 封装]
  end
  subgraph Preload
    BRIDGE[白名单 invoke/on/send + 取消闭包]
  end
  subgraph Main
    IPCL[utils/ipc.ts<br/>registerHandlers + sender 校验 + validate]
    DOM[config/* 状态与持久化]
    GEN[core/factory + smartOverride]
    SVC[local/service + store]
    AUX[resolve/*, sys/*, traffic/*]
    EXT[utils/chromeRequest + github]
    SAFE[utils/safeFile 写队列]
    MCP[mcp/*]
  end
  RIPCI --> BRIDGE --> IPCL
  IPCL --> DOM & GEN & SVC & AUX & EXT & MCP
  DOM --> SAFE
  SVC --> SAFE
  GEN --> DOM
  GEN --> IE[utils/ipc 安全校验函数]
  EXT --> SAFE
```

### 3.2 模块职责与改动归属

| 模块                                                                                                                              | 职责                           | 本次是否改动     | 改动点                                                      |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | ---------------- | ----------------------------------------------------------- |
| `main/utils/ipc.ts`                                                                                                               | IPC 通道注册、异常信封         | 是               | sender 校验、参数校验、错误码、危险通道收敛                 |
| `main/utils/chromeRequest.ts`                                                                                                     | 主进程 HTTP（Chromium 网络栈） | 是               | 代理会话状态机、大小/超时/清理、Cookie 隔离                 |
| `main/resolve/trafficMonitor.ts`                                                                                                  | Windows 流量监控子进程         | 是               | error/exit 监听、pid 清理                                   |
| `main/resolve/shortcut.ts`                                                                                                        | 全局快捷键                     | 是               | 原子注册、回调错误处理、双窗通知                            |
| `main/window.ts`                                                                                                                  | 主窗/悬浮窗创建与加载          | 是               | 加载失败退避重载                                            |
| `main/core/manager.ts`                                                                                                            | 内核生命周期                   | 是               | 意外退出退避、单飞、稳定重置                                |
| `main/core/factory.ts`                                                                                                            | 配置生成与覆写执行             | 是               | vm 超时、微任务模式                                         |
| `main/config/smartOverride.ts`                                                                                                    | Smart 覆写生成                 | 是               | 模板缺陷修复、参数校验注入、重名处理                        |
| `main/config/override.ts`                                                                                                         | 覆写配置与远程导入             | 是               | URL 协议与大小校验                                          |
| `main/utils/github.ts`                                                                                                            | 内核下载与 GitHub 代理         | 是               | 代理校验、临时目录互斥、平台映射                            |
| `main/utils/init.ts`                                                                                                              | 启动初始化与旧文件清理         | 是               | 清理漏项                                                    |
| `main/core/providerWatcher.ts`                                                                                                    | 资源文件监听                   | 是               | ready/error 超时                                            |
| `main/resolve/autoUpdater.ts`、`main/lifecycle.ts`                                                                                | 自更新、平台差异               | 是               | 命令参数化与转义                                            |
| `main/utils/url.ts`                                                                                                               | URL 工具                       | 是               | 抽公共的「安全远程 URL」与「私网地址」判定                  |
| `main/resolve/plugin/net-guard.ts`                                                                                                | 插件 SSRF 防护                 | 否（仅导出复用） | 抽函数到 `utils/url.ts` 或从 `net-guard` 导出，保持行为不变 |
| `main/mcp/tools.ts`、`main/mcp/web-apis.ts`                                                                                       | MCP 工具与网络兼容             | 是（轻量）       | 减少重复序列化、移除冗余 fallback                           |
| `renderer/src/hooks/use-app-config.tsx`、`use-controled-mihomo-config.tsx`                                                        | 配置上下文                     | 是               | 统一错误/返回值契约                                         |
| `renderer/src/components/settings/general-config.tsx`、`pages/{mihomo,tun,dns,profiles,traffic,connections,proxies,override}.tsx` | 页面与设置                     | 是               | await/catch、刷新与编辑互斥、批量并发、性能                 |
| `renderer/src/components/connections/connection-table.tsx`、`pages/logs.tsx`、`App.tsx`、`hooks/use-connection-apps.ts`           | 渲染热点                       | 是               | 拖拽、虚拟化、轮询可见性                                    |
| `renderer/src/utils/validate.ts`                                                                                                  | 标识符校验                     | 待确认后改       | `isNamedIdentifier` 是否允许 `.`                            |
| `vitest.config.ts`、`src/test/`                                                                                                   | 测试环境                       | 是               | electron stub、符号链接能力探测                             |
| 插件子系统、`safeFile`、MCP 安全层、`controledMihomo`、`preload`                                                                  | 已确认高价值                   | 否               | 不得回退                                                    |

### 3.3 新增/调整文件清单

| 文件                                    | 类型         | 说明                                                                                                   |
| --------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------ |
| `src/test/electron-stub.ts`             | 新增         | Vitest 用 Electron 最小桩                                                                              |
| `src/main/utils/url.ts`                 | 调整         | 增加 `parseRemoteUrl()`（协议/私网/长度/大小限制）与 `isPrivateAddress()`                              |
| `src/renderer/src/utils/image-cache.ts` | 新增         | 代理图标 dataURL 缓存（LRU）                                                                           |
| `src/renderer/src/utils/concurrency.ts` | 新增         | 渲染端小并发 `mapWithConcurrency`（与 `main/utils/concurrency.ts` 行为一致的独立实现，避免跨进程导入） |
| 其余                                    | 修改现有文件 | 见实施计划                                                                                             |

---

## 4. 核心数据结构与接口

### 4.1 持久化数据（保持现状，不在本次变更 schema）

| 文件/目录                                                          | 内容                                                    | 访问入口                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------- | --------------------------------------------- |
| `dataDir()/appConfig.yaml`                                         | 应用设置（含语言、主题、侧栏、托盘、MCP、Smart 开关等） | `config/app.ts`                               |
| `dataDir()/controled-mihomo.yaml`                                  | 受控内核配置（端口、DNS、TUN、Smart 分发等）            | `config/controledMihomo.ts`                   |
| `dataDir()/profile.yaml` + `profiles/`                             | 订阅/配置记录与内容（`profiles/<id>.yaml`）             | `config/profile.ts`                           |
| `dataDir()/override.yaml` + `override/`                            | 覆写记录与 `js`/`yaml`/`log` 文件                       | `config/override.ts`                          |
| `dataDir()/plugin.yaml` + `plugin-vault/`                          | 插件记录与加密设备密钥                                  | `config/plugin.ts`、`resolve/plugin/vault.ts` |
| `dataDir()/rules/`、`themes/`                                      | 规则文件、主题                                          | `config/profile.ts`、`resolve/theme.ts`       |
| `dataDir()/traffic-usage.db`                                       | 流量统计 SQLite                                         | `traffic/database.ts`                         |
| `mihomoWorkDir()` / `mihomoProfileWorkDir(id)` / `mihomoTestDir()` | 运行时配置、每配置工作目录、`-t` 测试目录               | `core/factory.ts`、`core/manager.ts`          |

写入规则（R-03）：所有 YAML/文本写经 `utils/safeFile.ts` 的 `atomicWriteFile` + `WriteQueue`/`KeyedWriteQueue`；运行时配置经 `config/runtimeConfigQueue.ts` 串行。

### 4.2 IPC 契约

- 通道名不变；`preload/index.ts` 的三个白名单不变。
- 返回值：成功为业务值；失败为 `{ invokeError: string, invokeErrorCode?: string }`（`ipcRenderer.invoke` 不 reject）。
- 新增的安全约束在 main 侧实现，渲染端无需改动即可获益；渲染端仅对新增的 `invokeErrorCode` 做可选展示。
- 事件通道（`validListenChannels`）不变；本次整改对 `appConfigUpdated` / `controledMihomoConfigUpdated` 的发送对象补齐悬浮窗。

### 4.3 新增/调整接口

```ts
// src/main/utils/url.ts（新增，供 ipc/chromeRequest/override/github 共用）
export function parseRemoteUrl(input: string, opts?: { allowHttp?: boolean }): URL
// 校验绝对地址、协议白名单、无凭据；拒绝私网/loopback/link-local/组播地址
export function assertPublicRemoteUrl(url: URL): void

// src/main/utils/ipc.ts（内部）
type HandlerSpec = {
  run: (...args: unknown[]) => Promise<unknown> | unknown
  validate?: (args: unknown[]) => void
}
function registerHandlers(
  handlers: Record<string, HandlerSpec | AsyncFn | SyncFn>,
  async?: boolean
): void
```

```ts
// src/renderer/src/utils/image-cache.ts（新增）
export function getCachedImageDataURL(url: string): string | undefined
export function ensureImageDataURL(url: string): Promise<string | undefined>
export function clearImageCache(): void
```

```ts
// src/main/utils/chromeRequest.ts（内部状态）
type ProxySlot = {
  key: string
  session: Electron.Session
  ready: Promise<void>
}
const MAX_PROXY_SLOTS = 8
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024
```

```ts
// src/main/core/manager.ts（内部状态）
type RestartBackoff = {
  attempt: number
  delayMs: number
  stableTimer?: NodeJS.Timeout
  exhausted: boolean
}
```

### 4.4 配置生成管线契约（保持顺序，不改变需求 O-05）

```text
profile 内容
  → 全局覆写 (override.js / override.yaml)
  → 配置覆写（去重）
  → 规则覆写（prepend / append / delete）
  → Smart 覆写（enableSmartOverride 时，id = smart-core-override）
  → controledMihomo 受控合并
  → runtimeConfigWriteQueue 写入工作目录
  → mihomo -t 校验（失败不发布，保留旧配置）
  → 启动 / 热重载（失败回退重启）
```

Smart 覆写模板修复后的生成约束：

- 参数注入：`uselightgbm: true|false`、`collectdata: true|false`、`smart-collector-size: <整数>`（顶层 `profile`）。
- 组转换：`type` 改为 `smart`，删除 `expected-status`、`strategy` 及仅对 url-test/load-balance 有效的 `url`/`interval`/`tolerance`/`lazy`（保持 `proxies`）。
- 重命名：`name + '(Smart Group)'` 仅在无冲突时使用；冲突时生成唯一名并同步所有引用（`proxies`、`proxy-groups`、`rules`、顶层字段）。
- 无可用组时：创建/复用唯一的 `Smart Group`，可按现有逻辑把 `MATCH` 指向它。

### 4.5 MCP 与插件契约（保持现状）

- MCP：`revision = sha256(...)`（64 位 hex），冲突返回 `CONFLICT`；错误码与 1 MiB 结果上限不变；本次仅减少重复 `JSON.stringify` 与重复规则拉取。
- 插件：统一 op 模型、`budget`/`signal`、`KeyedWriteQueue`、发现签名与防回滚、SSRF 防护不变；不在本次整改范围。

### 4.6 流量存储（保持现状）

`database-worker.ts` 使用 `worker_threads` + `node:sqlite`（`DatabaseSync`），`database.ts` 作为 Worker 客户端按请求 id 关联 Promise 并带超时。三档聚合（5 分钟保留 25 小时、1 小时保留 8 天、1 天保留 31 天）与查询上限（500 条结果 / 10000 聚合）不变。

---

## 5. 关键技术选型及原因

| 决策点           | 选择                                                                                 | 原因                                                    | 未采用方案及原因                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| IPC 参数校验     | 复用已有 `zod`（main 已依赖）+ 手写轻量校验                                          | 不新增依赖；`mcp/editing.ts` 已用 zod                   | 引入 `electron-trpc` 等：改动面过大，破坏现有通道与测试                                                                               |
| 错误信封         | 保留 `{ invokeError }`，追加 `invokeErrorCode`                                       | 渲染端与测试大量解构 `invokeError`；追加字段兼容        | 改为 throw：渲染端所有 `invoke` 调用点都要改                                                                                          |
| 代理会话         | `session.fromPartition('proxy-requests-' + hash(proxyUrl), { cache: false })` 键控池 | 每代理 URL 独立 Chromium 会话，天然消除串用；失败可重建 | 继续单 session + 互斥队列：会把不同代理请求串行化，且失败仍污染状态                                                                   |
| 响应大小限制     | 在 `net.request` 的 `response` 数据事件中累计字节数，超限 `abort`                    | 与 `chromeRequest` 现有事件模型一致                     | 依赖 `Content-Length`：下载/流式响应常缺失或不可信                                                                                    |
| 覆写执行保护     | `node:vm` `Script.runInContext(ctx, { timeout })` + `microtaskMode: 'afterEvaluate'` | 零依赖、改动最小；能防死循环                            | `worker_threads` 隔离：覆写是同步函数且需访问 `config` 对象，迁到 Worker 需重构序列化，收益低；`isolated-vm` 需原生编译，跨平台成本高 |
| 重启退避         | 在现有自动重启分支外层加计数器与 `setTimeout`                                        | 不触碰 `pendingRestart` 单飞与 `restartCoreOnce`        | 引入重试库：无必要                                                                                                                    |
| 命令执行         | `execFile`/`spawn` 参数数组优先，shell 仅保留必要场景并转义                          | 消除注入面；Node 原生支持                               | 引入 `execa`/`shell-quote`：可手写少量转义，避免新增依赖                                                                              |
| 虚拟化           | 复用已依赖的 `react-virtuoso`                                                        | 日志/连接列表已在依赖中，无新增                         | 自写虚拟列表：维护成本高                                                                                                              |
| 小并发控制       | 本地 `mapWithConcurrency`（main 已有 `utils/concurrency.ts`，renderer 加独立小实现） | 行为可控、可单测                                        | `p-limit`：新依赖，收益相同                                                                                                           |
| 测试 Electron 桩 | `vitest.config.ts` alias `electron` → `src/test/electron-stub.ts`                    | 消除二进制依赖与并发隐式下载；单测质量不受影响          | 要求 CI 安装 Electron 二进制：体积大、离线环境不可用                                                                                  |
| 图标缓存         | 模块级 `Map` + LRU（不持久化 base64）                                                | 避免渲染期同步 IPC 与 localStorage 膨胀                 | 全部放 SWR：仍需在渲染期取图，未解决热点                                                                                              |
| 主题/浏览器兼容  | 继续 Vite + Electron 43 目标，不用 polyfill                                          | 只面向 Electron 43 内置 Chromium                        | 降低目标版本以兼容 Win7：与 Electron 43 不兼容，需先确认需求 §11.5                                                                    |

---

## 6. 主要技术风险

| 风险                                                                     | 可能性/影响 | 缓解                                                                                                                                                                 |
| ------------------------------------------------------------------------ | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node:vm` 超时不覆盖异步挂起（`Promise` 微任务）                         | 中/中       | 上下文启用 `microtaskMode: 'afterEvaluate'`；文档明确 vm 非安全边界；覆写脚本执行结果在提交前做结构化校验                                                            |
| sender 校验误伤开发模式/插件预览窗                                       | 中/中       | 允许集合按创建顺序注册；开发环境允许 `ELECTRON_RENDERER_URL` origin；先加日志观测再强制拒绝                                                                          |
| 代理会话池改变下载/测速行为                                              | 中/高       | 单测覆盖「同 URL 失败后重建成功」「并发不同代理不串用」「超过容量淘汰」；保留 `proxy === false` 走默认会话的既有分支；`useSessionCookies: false` 在测速/下载路径回归 |
| 快捷键注册改为「先注册新键后注销旧键」可能导致同一键位冲突时旧键短暂失效 | 低/低       | 同键位（`old === new`）直接跳过重注册；冲突时回滚旧键并返回失败原因                                                                                                  |
| 重启退避与 `keepCoreAlive` 轮询互相抢先                                  | 中/中       | 退避状态由单一模块持有；`keepCoreAlive` 查询状态后直接返回；单测用 fake timers 验证                                                                                  |
| SWR 暂停刷新导致编辑结束后数据陈旧                                       | 低/低       | 编辑结束立即 `mutate()`；非编辑状态恢复 30s 轮询                                                                                                                     |
| 虚拟化改变连接表测试/交互（列宽、滚动）                                  | 中/低       | 仅在超过阈值时启用；保留小列表原渲染路径；列宽拖拽与虚拟列表解耦                                                                                                     |
| 移除 `web-apis.ts` fallback 影响旧 Electron                              | 低/低       | 应用最低 Electron 43；先确认没有测试或运行路径依赖 fallback                                                                                                          |
| 平台相关修复无法在 CI 中真实验证                                         | 高/中       | 单测覆盖纯函数与参数构造；Windows/macOS/Linux 人工验收清单由 Tester 执行                                                                                             |
| 需求 §11 待确认项改变范围（Win7、平台优先级、是否允许 http 远程覆写）    | 中/中       | 方案按默认假设实施；对受影响项（A-06 兼容目标、A-14 `http:` 许可、A-22）单独标注，可在确认后调整而不影响其他任务                                                     |

---

## 7. 性能、安全和兼容性考虑

### 7.1 性能

- **冷启动**：不增加首窗路径上的同步工作；`src/main/index.ts` 的「首屏就绪后再初始化重任务」顺序不变。IPC sender 校验只是内存集合查询，开销可忽略。
- **主进程**：`chromeRequest` 响应大小上限防止主进程内存被大响应拖垮；`createHeapSnapshot` 改异步；流量 Worker 机制不变。
- **渲染进程**：
  - 目标：1000 节点/连接的列表滚动与筛选交互不出现持续 >50ms 的长任务；拖拽列宽时每帧只更新必要节点。
  - 测量方式：React DevTools Profiler / Performance 面板记录修复前后的提交次数；不引入新性能库。
  - 连接轮询 2s→5s 且页面隐藏时暂停，降低空闲 CPU；`document.hidden` 恢复时立即刷新一次。
- **磁盘与日志**：Smart 覆写模板去除常规 `console.log`，减少 `override/<id>.log` 写盘与体积；日志页仍能展示错误与关键信息。

### 7.2 安全

| 面               | 措施                                                                                               |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| IPC（R-01）      | sender 主帧校验、通道白名单（已有）、危险通道参数校验、生产环境禁用开发工具/堆快照                 |
| 凭据（R-02）     | Cookie 隔离、日志脱敏（已有）、MCP 不回显（已有）、随机 secret 用 WebCrypto                        |
| 注入（R-05）     | Smart 覆写参数用 `JSON.stringify` 注入并校验数值范围；系统命令参数化/转义；远程 URL 协议与私网判定 |
| 资源耗尽         | 响应大小上限、覆写执行超时、Provider 监听超时、重启退避                                            |
| 文件路径（R-05） | 文件类 IPC 限定 `dataDir()` 内；复用 `assertPathInside` 思路                                       |

### 7.3 兼容性

| 平台              | 关注点                                                                             | 方案                                                                                           |
| ----------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Windows 10/11     | PowerShell 5.1 检查（已有）、`.cmd` 更新脚本、 TrafficMonitor 子进程、符号链接测试 | 命令参数化；子进程 error 监听；测试跳过不可用符号链接                                          |
| Windows 7         | 需求 §11.5 未确认；Electron 43 本身不支持 Win7                                     | 不主动新增 Win7 代码路径；若确认仍需支持，需先评估 Electron 版本回退，属重大决策，不在本计划内 |
| macOS Intel/ARM   | `osascript` 提权、`.pkg` 更新、菜单栏外观                                          | `osascript` 通过 argv 传参；保持现有 helper 流程                                               |
| Linux X11/Wayland | deb/rpm/pacman、systemd helper、Wayland 检测                                       | 不改动提权链路；平台资产映射补齐；`sh -c` 转义                                                 |
| Electron 版本     | 43 单目标                                                                          | 删除 Electron 22 的 undici fallback；不引入旧版本条件分支                                      |
| DPI/缩放          | 已有自适应布局                                                                     | 本次性能修复不改变布局自适应逻辑                                                               |

---

## 8. 测试策略

### 8.1 分层

| 层                 | 工具                                   | 范围                                                                                                                                                                                                    |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 单元测试（主进程） | Vitest（node 环境），mock `electron`   | IPC 校验函数、URL/私网判定、代理会话状态机（mock `session`/`net`）、退避计时（fake timers）、快捷键注册顺序（mock `globalShortcut`）、Smart 覆写输出（执行生成的脚本并断言结果）、vm 超时、命令参数构造 |
| 单元测试（渲染）   | Vitest（node 环境 + 现有组件测试方式） | `debounce` 取消、图标缓存 LRU、`mapWithConcurrency`、刷新与编辑互斥的状态逻辑、配置上下文错误契约                                                                                                       |
| 回归               | 现有 89 个测试文件                     | 全量通过，作为门禁                                                                                                                                                                                      |
| 集成/手工          | 真实桌面环境                           | 三平台系统代理、TUN、托盘、快捷键、自更新、插件登录、MCP 客户端、内核崩溃恢复                                                                                                                           |

### 8.2 定向测试用例（新增）

- `chromeRequest`：同代理 URL `setProxy` 失败后下一次重建成功；两个不同代理并发请求各自使用自己的 session；响应超过上限时 reject 且请求被 abort；超时后清理计时器与监听器；`headers` 入参未被修改。
- `ipc`：非白名单 sender 调用被拒绝；`fetchIPInfo('file:///...')`、`fetchIPInfo('http://127.0.0.1')` 被拒绝；`readTextFile` 越界路径被拒绝；`createHeapSnapshot` 在生产模式被拒绝。
- `trafficMonitor`：mock `spawn` 触发 `error` 不抛未捕获异常且清理 `monitor.pid`。
- `shortcut`：新键注册失败时旧键恢复且返回 `false`；回调内异常被捕获。
- `manager`：连续崩溃时延迟按 1s→2s→4s 增长并在成功启动后重置；退避期间 `keepCoreAlive` 不抢跑。
- `smartOverride`：`expected-status`/`strategy` 被删除；同名组不冲突；`collectorSize` 非法值被拒绝/回退；生成的脚本对 `useLightGBM` 为布尔值。
- `factory`：覆写脚本 `while(true){}` 在超时内抛出并记录，不卡住事件循环。
- `override`：`file:`/`data:`/自定义 scheme 远程导入被拒绝；`https:` 正常。
- `window`：连续 `did-fail-load` 触发退避且 `-3` 被忽略。
- `renderer`：`debounce` 调用 `cancel()` 后不执行；图标缓存命中与淘汰；连接表拖拽在 `pointercancel`/卸载后不再更新。

### 8.3 门禁

- 提交前：`pnpm run format:check && pnpm run lint:check && pnpm run typecheck`（AGENTS.md 要求，不得绕过 hook）。
- 测试：`pnpm test` 全量通过（不再有环境性失败）。
- 禁止修改 `pnpm-lock.yaml` 手写内容、`extra/sidecar/`、`node_modules/.temp/`。

### 8.4 人工验收清单（Tester 执行）

1. Windows：启动/托盘/快捷键/系统代理/TUN/自更新/流量监控子进程缺失时不崩溃。
2. macOS：`osascript` 提权路径、菜单栏图标、`.pkg` 更新。
3. Linux：deb/rpm/pacman 安装、systemd helper、Wayland 检测。
4. 安全：非白名单 IPC、任意 URL 测速/IP 查询、越界文件读取被拒绝；MCP 只读/需确认/免确认流程不变。
5. 配置：Smart 覆写生成结果与内核启动；非法覆写不发布；覆写死循环超时。

---

## 9. 关键技术决策

| 编号  | 决策                                                                | 理由                                               | 影响                                                | 替代                           |
| ----- | ------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------- | ------------------------------ |
| AD-01 | 不重写、不新增运行时依赖                                            | 现有栈覆盖全部整改                                 | 无构建/打包变更                                     | 引入新框架/重写                |
| AD-02 | IPC 保持通道名与 `{ invokeError }` 信封                             | 渲染端与测试依赖                                   | 仅 main 侧加校验                                    | 改 throw 模型                  |
| AD-03 | 高风险通道逐个加白名单校验，而非一次性全局 schema                   | 有些通道参数不固定（如 `setProfileStr` 内容大）    | 校验清单需随通道审查维护                            | 全量 zod schema                |
| AD-04 | 代理会话按 URL 池化（上限 8）                                       | 直接消除竞态与永久失败                             | `chromeRequest` 内部重构                            | 单 session + 互斥队列          |
| AD-05 | Cookie 默认不随请求发送                                             | 防止默认会话 Cookie 泄露到任意目标                 | 依赖 Cookie 的下载路径需显式开启                    | 保持 `useSessionCookies: true` |
| AD-06 | 覆写执行使用 `node:vm` 超时，不迁移 Worker                          | 保持覆写同步契约                                   | 仅防死循环，不构成安全沙箱                          | Worker + 序列化                |
| AD-07 | 内核自动重启采用指数退避 + 稳定重置 + 失败上限                      | 防止崩溃循环                                       | 用户手动重启可重置                                  | 固定 3s 延迟                   |
| AD-08 | 渲染端保留 `debounce` 的现有 API（含 `cancel`），只修调用点生命周期 | 避免改变所有调用方语义                             | `general-config` 等调用点改为 `useMemo`/`useEffect` | 让 `debounce` 返回 Promise     |
| AD-09 | 列表虚拟化复用 `react-virtuoso`，仅在超过阈值启用                   | 无新依赖、降低回归面                               | 连接表/日志表两处                                   | 全量虚拟化                     |
| AD-10 | 测试中 alias `electron` 到桩模块                                    | 消除二进制依赖，保证 CI 可重复                     | 测试不得依赖真实 Electron 行为                      | CI 预装二进制                  |
| AD-11 | 远程覆写默认只允许 `https:`（`http:` 待确认）                       | 防止把覆写脚本走明文传输；`file:`/`data:` 一律拒绝 | 现有使用 `http:` 订阅的用户需改 `https:`            | 允许 `http:`                   |
| AD-12 | 平台资产映射补齐，未知平台显式报错                                  | 兼容性可预期                                       | 需要与发布资产列表核对                              | 保持 7 个 key                  |

---

## 10. 尚待确认的问题

### 10.1 来自需求基线 §11（仍是假设，未由用户确认）

1. 是否认可 `requirements.md` 作为当前产品需求基线。
2. 分支后续是否继续作为「Smart 内核增强版 Clash Party」维护。
3. 是否继续保留 Gist 备份、悬浮窗、高级设置等上游功能（默认全部保留）。
4. 三端平台优先级是否同等（默认同等）。
5. 是否继续维护 Windows 7 / 更旧运行环境兼容性（默认不新增 Win7 路径；若确需 Win7，需评估 Electron 版本，属重大变更）。

### 10.2 本次架构新增的待确认项

1. `override` 远程导入是否允许 `http:`（默认只允许 `https:`，见 AD-11）。
2. `isNamedIdentifier` 是否应允许 `.`（影响 L-04 / A-22；默认先不改，待确认）。
3. 是否接受在生产包中禁用 `openDevTools` 与 `createHeapSnapshot`（默认禁用，仅开发或显式设置开启）。
4. 是否接受把连接详情轮询从 2s 调整为 5s（默认接受，页面隐藏时暂停）。
5. MCP 写操作是否需要持久化审计记录（当前仅日志；需求未要求，默认不新增）。

---

## 11. 需求覆盖检查

| 需求分组                                                 | 现有实现位置                                                                     | 覆盖     | 本方案是否涉及                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------- |
| C-01 ~ C-05、C-08（内核与生命周期，P0/P1）               | `core/manager`、`launcher`、`factory`、`github`、`profileUpdater`                | 是       | C-02 重启退避（A-12）、C-01 清理漏项（A-18）、C-03 下载互斥与代理校验（A-17）      |
| C-06、C-07                                               | `core/manager`（热重载回退）、`appConfig`                                        | 是       | 否                                                                                 |
| P-01 ~ P-13（订阅管理，P0/P1）                           | `config/profile`、`core/profileUpdater`、`pages/profiles`                        | 是       | P-05 全部更新 try/finally（A-08）、P-11 刷新覆盖由服务端逻辑保证（现有实现已确认） |
| O-01 ~ O-05（覆写，P0/P1）                               | `config/override`、`core/factory`、`pages/override`                              | 是       | O-01 沙箱超时（A-13）、O-03 远程 URL 校验（A-14）                                  |
| S-01 ~ S-10（Smart，P0/P1）                              | `config/smartOverride`、`core/smartModel`、`pages/mihomo`、`pages/resources`     | 是       | S-02/S-03 模板修复（A-05）、S-03 参数校验、S-06 模型流程不变                       |
| X-01 ~ X-09（代理/规则/连接/资源/日志/覆写/网络，P0/P1） | `pages/*`、`core/mihomoApi`                                                      | 是       | X-01 刷新与图标（A-09）、X-05 关闭全部并发（A-10）、X-09 请求安全（A-01/A-07）     |
| L-01 ~ L-08（本地配置，P0/P1）                           | `local/*`、`components/local/*`                                                  | 是       | L-04 标识符校验（A-22，待确认）                                                    |
| G-01 ~ G-08（插件，P1）                                  | `resolve/plugin/*`                                                               | 是       | 否（不得回退）                                                                     |
| M-01 ~ M-08（MCP，P1）                                   | `mcp/*`                                                                          | 是       | M-04/M-05 性能优化（A-16）、M-01/M-02 安全不变                                     |
| I-01 ~ I-11（系统集成，P0/P1）                           | `sys/*`、`resolve/tray`、`resolve/shortcut`、`deeplink`、`core/dnsOverrideGuard` | 是       | I-06 快捷键（A-03）、I-04 托盘不变、I-11 DNS 覆写保护不变                          |
| D-01 ~ D-03（DNS/Sniffer/内核设置，P0/P1）               | `pages/dns`、`pages/sniffer`、`pages/mihomo`、`config/controledMihomo`           | 是       | D-03 端口清空/确认流程（A-08）、随机 secret（A-21）                                |
| T-01 ~ T-04（流量统计，P1/P2）                           | `traffic/*`、`pages/traffic`                                                     | 是       | T-02 自动刷新 catch（A-08）                                                        |
| A-01 ~ A-08（设置/外观/托盘等，P1/P2）                   | `components/settings/*`、`resolve/theme`、`resolve/backup`                       | 是       | A-01/A-04 异步动作（A-04）、A-05 更新命令转义（A-06）                              |
| R-01 ~ R-07（安全与可靠性，P0/P1）                       | `preload`、`utils/ipc`、`utils/safeFile`、`config/*`、`mcp/security`             | 是       | R-01/R-02/R-05（A-01/A-07/A-14/A-05）、R-07 测试确定性（§2.11）                    |
| §5.3 状态反馈、§7 性能/稳定性/兼容性                     | 全应用                                                                           | 部分缺口 | 本方案主线                                                                         |

**结论**：所有 P0 需求均有实现方案且本方案不削弱其能力；P1 需求的缺口已在实施计划中逐项对应；未发现架构无法支撑的需求。P2 项中 A-15 ~ A-22 作为后续增强，不阻塞 P0/P1 验收。
