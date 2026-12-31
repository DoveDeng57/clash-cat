# Clash Party（clash-cat / smart_core）验收测试报告

- 测试角色：Tester（独立验收，不修改生产业务代码）
- 测试时间：2026-12-31（本机系统时间）
- 被测对象：`D:\works\clash-cat` 当前工作区代码（Developer 改动未提交）
- 依据文档：[requirements.md](./requirements.md)、[architecture.md](./architecture.md)、[implementation-plan.md](./implementation-plan.md)
- 最终结论（首次）：不通过，不建议交付。
- 复测结论（2027-01-01）：**有条件通过，建议交付需完成真实 UI/IPC 补充验收**。首轮 D-01~D-13 对应修复的定向用例、全量门禁与构建均通过；未发现新的 Blocker/Critical；真实 Electron 窗口与平台实机项仍受环境限制，未以自动化结果替代人工验收。

## 1. 验收摘要

### 1.1 已通过 / 满足的部分

- 工程门禁全部通过：`format:check`、`lint:check`（0 error / 15 warning）、`typecheck`。
- 全量自动化测试通过：108 个测试文件、1325 passed / 3 skipped（共 1328 条），无失败用例。
- 独立生产构建通过：`pnpm exec electron-vite build` 退出码 0，生成 `out/main`、`out/preload`、`out/renderer`。
- 真实 Electron 43.10.1 应用成功启动，主页面正常渲染；内核 `v1.19.29` 启动成功（`Core ready after 1 attempts (100ms)`），页面渲染过程无捕获到的 console/runtime 异常。
- 代码核对与既有单测显示，多数任务项实现到位：内核重启退避（1/2/4…60s、8 次上限、稳定 60s 重置、手动重置）、快捷键原子切换、窗口加载失败退避、`chromeRequest` 响应大小上限与重定向/超时清理、Smart 覆写参数注入与 `expected-status`/`strategy` 清理、`vm` 超时、MCP 结果大小限制、流量监控子进程错误处理、GitHub 内核安装并发互斥与平台映射、连接并发限制、轮询降频与隐藏暂停、列表虚拟化、图片缓存 LRU、日志分批格式化、`devTools`/堆快照生产禁用、原子写入等。
- 代码核对还确认 `fetchIPInfo`/`measureLatency` 会拒绝字面私网/回环地址（如 `http://127.0.0.1:18080/` 被拒绝）；`readTextFile` 具备扩展名与 32 MiB 大小限制；主题导入限制 `.css` 数量与单文件大小；`getFileStr`/`setFileStr`/`getRuleStr`/`setRuleStr` 使用 `assertPathInside`/ID 校验。

### 1.2 阻断交付的问题（详见第 6 节缺陷清单）

| 严重度 | 数量 | 代表问题 |
| --- | --- | --- |
| Critical | 3 | Smart 覆写嵌套逻辑规则引用未同步；Override/Profile IPC 路径穿越；`readImageFileDataURL` 任意文件读取 |
| Major | 3 | `readTextFile` 可读取 dataDir 外任意 `.yaml/.yml/.js`；远程覆写更新绕过 URL 校验；`fetchIPInfo`/`measureLatency` DNS/重定向 SSRF 绕过 |
| Minor | 6 | `coreRestartFailed` 无消费者；macOS `sw_vers` 同步执行；`init.ts` shell 拼接；自动更新 `githubProxy` 未校验；`chromeRequest` 异常清理缺口；主窗导航/受信 sender 加固缺口 |
| Suggestion | 1 | Windows `.cmd` 参数转义存在潜在风险（未实测） |

其中 D-01（S-02 P0）、D-02/D-03/D-04/D-06（R-05 P0 及相关）、D-05（O-03/T-23 P1）为验收失败项；D-01、D-02、D-03 已在真实运行或独立测试中实际复现，不是仅凭代码推测。

## 2. 测试范围与方法

### 2.1 范围

- 需求基线与架构/实施计划：R-01~R-07、S-02、O-03、§9 验收标准、`architecture.md` §2.1/§2.4/§2.5/§2.10/§7/§8.4、`implementation-plan.md` T-01~T-44。
- 主进程：IPC 边界、文件操作与路径校验、配置/覆写/Smart 覆写生成、自动重启退避、自动更新命令、系统命令、`chromeRequest`、窗口事件与受信内容。
- 渲染进程：关键页面启动、覆写编辑弹窗、override 列表菜单、渲染端 URL 校验与错误提示、性能相关实现（只做代码/单测核对，未做 Profiler 对比）。
- 自动化：格式、Lint、类型检查、全量 Vitest、独立 Electron 构建。
- 真实运行：Electron 43 启动、CDP 页面渲染、IPC 实机调用、真实 UI 覆写编辑表单提交。

### 2.2 方法

- 逐项阅读并交叉核对需求、架构、实施计划与源码，不以 Developer 的实施记录作为完成依据。
- 独立执行门禁、全量测试和构建。
- 针对可疑路径编写临时复现测试（测试完成后已删除，未修改生产代码）。
- 在真实 Electron 进程中通过 CDP（`http://127.0.0.1:9333`）执行 `Runtime.evaluate` 调用预加载暴露的 `window.electron.ipcRenderer.invoke`，并模拟真实鼠标/输入操作验证 UI。
- 对安全类问题使用隔离测试数据和本机测试 HTTP 服务，不连接外部敏感目标，不回显真实凭据。

## 3. 测试环境与数据说明

| 项目 | 值 |
| --- | --- |
| 工作目录 | `D:\works\clash-cat` |
| 操作系统 | Windows（本机 PowerShell 5.1/7 兼容语法） |
| Node / pnpm | Node v26.6.0；pnpm 11.8.0 |
| Electron | v43.10.1（`node_modules\electron\dist\electron.exe`） |
| 测试框架 | Vitest v4.1.10；构建 Vite v7.3.8 |
| 运行方式 | `electron.exe --remote-debugging-port=9333 .`，使用构建产物 `out/` |
| 隔离说明 | 曾计划以 `%TEMP%\clash-cat-e2e\appdata` 作为 APPDATA 隔离；但 Electron 实际读取系统 Known Folder 而非该环境变量，实际 userData 为 `C:\Users\shw_d\AppData\Roaming\mihomo-party-dev`。已核查该目录创建时间为本次启动时刻（2026-12-31 23:30:03），为本次运行初始化产生；测试结束后停止进程并整体清理该目录，恢复测试前状态。 |

说明：

- 实机运行中配置内的 `mcpToken` 为应用本次初始化生成的随机值，报告不记录任何敏感值。
- 测试过程中创建的临时文件（`%TEMP%\clash-cat-e2e`、截图、PID 记录）与 3 个临时复现测试文件均已删除；未提交、未改写 Developer 的生产代码改动。
- 运行后的 Electron 主进程及子进程（含 `mihomo.exe`）已停止并确认无残留。

## 4. 自动化门禁与构建结果（清理临时文件后独立执行）

| 命令 | 退出码 | 实际结果 |
| --- | --- | --- |
| `pnpm run format:check` | 0 | 通过 |
| `pnpm run lint:check` | 0 | 0 errors，15 warnings（import/order、非空断言、prefer-const 等），不阻断门禁 |
| `pnpm run typecheck` | 0 | `typecheck:node` / `typecheck:web` / `typecheck:test` 全部通过 |
| `pnpm test -- --reporter=dot` | 0 | **108 test files passed；1325 passed / 3 skipped（1328）**；耗时 8.08s |
| `pnpm exec electron-vite build` | 0 | 构建通过，built in 20.41s；存在 Vite 非阻断警告（如 `logger.ts` 动态/静态混合导入提示） |

测试输出观察：

- 出现 `TimeoutNegativeWarning: -1000 is a negative number.`，来自 `src/main/resolve/plugin/http-client.test.ts:543` 刻意使用负超时验证计时器清理的用例，不是失败。
- 3 条 skipped 与当前 Windows 环境符号链接能力相关（`src/test/fs-capabilities` 跳过），未计为失败。
- 全量单测通过不代表验收通过：本次发现的 D-01、D-02、D-03、D-05 等问题未被现有测试覆盖或现有测试断言不足。

## 5. 真实界面 / 运行 / 实机 IPC 验证结果

### 5.1 启动与页面渲染

- 通过真实 `electron.exe --remote-debugging-port=9333 .` 启动构建产物，窗口标题为 `Clash Party`，页面地址为 `file:///D:/works/clash-cat/out/renderer/index.html#/profiles`。
- 已查看 profiles 页面截图：侧栏、顶部栏、订阅卡片/输入区域均正常渲染，无布局崩溃或空白页；CDP 期间未捕获 console error / page error。
- 核心日志显示 `Core ready after 1 attempts (100ms)`，版本 `v1.19.29`；进程以非管理员权限运行（`fltmc`/`net session` 检查失败）。
- 说明：由于无管理员权限且避免改动宿主机网络，本次未实际开启 TUN/系统代理。

### 5.2 Override 页面与编辑弹窗（真实 UI 操作）

- 通过 live IPC 向 override 配置注入远程项：`{id:'r1', name:'Remote', type:'remote', ext:'js', url:'https://example.com/override.js', global:false, updated:1}`，reload 后进入 `#/override`。
- 页面显示 `Remote` 卡片，菜单中可见「编辑信息」「编辑文件」「打开文件」「执行日志」「删除」；通过 CDP 真实鼠标事件打开「编辑信息」弹窗（因菜单会在失焦/超时后关闭，需在同一 CDP 连接内完成菜单点击与弹窗操作）。
- 将地址输入框由 `https://example.com/override.js` 改为 `file:///etc/passwd`，点击「保存」。
- 实际结果：弹窗直接关闭，无校验错误或错误提示；随后 live 调用 `getOverrideConfig` 返回该 item 的 `url: "file:///etc/passwd"`，非法 URL 已持久化。**复现 D-05（Major）**。

### 5.3 实机 IPC 安全复现（CDP 页面上下文）

以下均通过真实 Electron 页面中的预加载 API 执行：

1. **Override 路径穿越读写（D-02）**
   - `invoke('setOverride', '../ipc-probe', 'yaml', 'tester: true\n')` 成功。
   - `invoke('getOverride', '../ipc-probe', 'yaml')` 读回 `tester: true\n`。
   - `invoke('getOverride', '../config', 'yaml')` 与 `invoke('getProfileStr', '../config')` 均成功读取 `dataDir/config.yaml`（约 1964 字节；为防泄露不在此复述内容，其中包含本次随机生成的 `mcpToken`）。
2. **任意文件读取（D-03）**
   - 在 dataDir 外创建 `probe.txt`，内容为 `TOP_SECRET_OUTSIDE_DATA_DIR`。
   - `invoke('readImageFileDataURL', probePath)` 返回 `data:image/png;base64,...`，Base64 解码结果即上述明文内容，文件长度 58 字节；接口未校验扩展名或路径范围。
3. **SSRF DNS 绕过（D-06）**
   - 启动仅监听 `127.0.0.1:18080` 的本机测试 HTTP 服务，返回 `{secret:'LOCAL_ONLY_RESPONSE', path:'/'}`。
   - `invoke('fetchIPInfo', 'http://127.0.0.1:18080/')` 被拒绝，错误：`URL must not target a private or local host`（字面私网防护有效）。
   - `invoke('fetchIPInfo', 'http://localtest.me:18080/')` 成功返回本机测试服务 JSON（该公共域名解析到 127.0.0.1），证明仅检查字面 host 可被 DNS 解析结果绕过。测试服务随后关闭。

### 5.4 临时复现测试（执行后已删除）

| 临时文件 | 结果 | 证明内容 |
| --- | --- | --- |
| `src/main/config/tester-repro.test.ts` | 测试失败 | 含 `Auto` url-test 组与嵌套逻辑规则的配置经 Smart 覆写后，组重命名为 `Auto(Smart Group)`，但 `AND/OR/NOT` 规则仍引用旧组名 `Auto`；普通规则与 `MATCH` 已更新（D-01） |
| `src/main/config/tester-override-repro.test.ts` | 运行通过并暴露缺陷 | `addOverrideItem` 拒绝 `http://127.0.0.1/evil.js`，而 `updateOverrideItem` 接受并写入该非法 URL；同时在隔离测试目录证明 `setOverride('../config','yaml','PWNED: true\n')` 可写穿到 `root/config.yaml` 并读回（D-02/D-05） |
| `src/renderer/src/components/override/tester-repro.test.tsx` | 运行通过并暴露缺陷 | `EditInfoModal` 对远程 override 输入 `file:///etc/passwd` 会直接调用 `updateOverrideItem` 保存，无校验错误并关闭弹窗（D-05） |

三个临时复现文件已在测试完成后删除；清理后重新执行门禁与全量单测，结果见第 4 节（全部通过）。

## 6. 需求与实施任务覆盖情况

### 6.1 需求覆盖矩阵

| 需求 | 优先级 | 结果 | 依据 / 说明 |
| --- | --- | --- | --- |
| R-01 preload/IPC 白名单、监听器可移除 | P0 | 通过 | 白名单与监听清理有单测与代码核对；非白名单 invoke 被拒绝。附加 sender/导航加固见 D-12；`coreRestartFailed` 漏列见 D-07 |
| R-02 敏感信息脱敏、凭据保护 | P0 | 通过 | 日志脱敏、MCP token 处理等由既有单测覆盖；本次不输出敏感值。未做全量日志渗透验证 |
| R-03 配置/订阅原子写入 | P0 | 通过 | 原子写入实现与单测核对通过 |
| R-04 非法订阅/覆写拒绝、失败回滚 | P0 | 部分通过（失败） | 配置校验/失败回滚代码与单测通过；但远程覆写更新接受 `file://` 等非法 URL（D-05），Smart 覆写可生成无效逻辑规则引用（D-01） |
| R-05 路径穿越/危险字符/文件操作与响应大小防护 | P0 | 不通过 | D-02 override/profile 路径穿越、D-03 任意文件读取、D-04 readTextFile 越界读、D-06 SSRF DNS 绕过、D-09 init shell 拼接；另有 D-12 加固缺口 |
| R-06 单实例、管理员权限检查、内核路径 | P0 | 通过（部分未实测） | 代码/既有单测核对通过；未实际双开实例验证 |
| R-07 自动化测试与工程门禁 | P0 | 通过 | 门禁、全量测试、独立构建通过；但测试覆盖遗漏 D-01/D-05 等 |
| S-02 Smart 覆写与策略组/规则引用同步 | P0 | 不通过 | D-01：嵌套逻辑规则引用未同步（已复现） |
| O-03 Override 导入、编辑、删除体验 | P1 | 不通过（部分） | 创建/列表/删除/本地编辑基本可用；远程编辑更新绕过 URL 校验且 UI 无错误提示（D-05，真实 UI 已复现） |

### 6.2 实施计划任务复核（T-01~T-44）

| 任务范围 | 复核结果 | 说明 |
| --- | --- | --- |
| T-01~T-10（测试基线、Electron stub、文件系统能力等） | 通过 | 测试基线可运行；3 条 symlink 用例因 Windows 能力跳过 |
| T-11~T-16（主进程 IPC/安全边界、内联校验、风险通道限制） | 部分不通过 | T-13 相关的文件/路径/网络边界存在 D-02、D-03、D-04、D-06；其余 IPC 白名单、`assertPathInside` 在 fileStr/ruleStr 等通道工作正常 |
| T-21~T-27（配置与安全、Smart、override、更新/系统命令、GitHub 代理等） | 部分不通过 | T-21 失败（D-01）；T-23 失败（D-05）；T-24 部分失败（D-08、D-09）；T-25 部分失败（D-10）；T-22/T-26/T-27 通过 |
| T-31~T-38（渲染端轮询、列表虚拟化、性能交互） | 通过（代码/单测） | 连接表/日志虚拟化、轮询降频/暂停、指针拖拽/rAF 清理、图片 LRU 等实现与测试通过；T-36 真实 Profiler 对比未执行 |
| T-41~T-43（MCP 结果大小限制、协议与错误处理） | 通过（代码/单测） | 单次序列化 1 MiB 限制、`set_rule_enabled` 复用等有单测；未使用第三方 MCP 客户端做端到端验证 |
| T-44（整体集成与验收） | 不通过 | Developer 记录声称完成，但本次独立验收实际复现 3 个 Critical 与 3 个 Major，未达到验收标准 |

> 说明：Developer 在 `implementation-plan.md` §6.1~§6.3 将 T-13、T-21、T-23、T-24、T-25、T-44 标记为完成，并披露未做人工 UI/Electron/Profiler 验证；本次验收发现上述任务存在实际缺陷，完成声明与测试结果不一致，需要 Developer 修复后重新提交测试说明。

## 7. 测试用例及结果

| 编号 | 测试目标 | 前置条件 | 操作步骤 | 预期结果 | 实际结果 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| TC-01 | 格式门禁 | 清理临时文件后 | 运行 `pnpm run format:check` | 退出码 0 | 退出码 0 | 通过 |
| TC-02 | Lint 门禁 | 同上 | 运行 `pnpm run lint:check` | 0 error，退出码 0 | 0 error / 15 warning，退出码 0 | 通过 |
| TC-03 | 类型检查 | 同上 | 运行 `pnpm run typecheck` | node/web/test 通过 | 全部通过 | 通过 |
| TC-04 | 全量自动化测试 | 同上 | 运行 `pnpm test -- --reporter=dot` | 全部通过 | 108 files，1325 passed / 3 skipped，8.08s | 通过 |
| TC-05 | 独立生产构建 | 同上 | 运行 `pnpm exec electron-vite build` | 生成 out 产物，退出码 0 | 退出码 0，20.41s，非阻断警告 | 通过 |
| TC-06 | 真实 Electron 启动与页面渲染 | 构建完成；使用系统 userData（见第 3 节） | 启动 Electron，CDP 打开 `#/profiles`，读取 DOM、截图与核心日志 | 页面正常渲染，无 runtime error，核心启动 | 标题 `Clash Party`；profiles/侧栏正常；核心 `v1.19.29` 启动（1 次，100ms）；未见 console/runtime 异常 | 通过 |
| TC-07 | Override 编辑弹窗填写非法远程 URL | 页面中注入 remote override 项并 reload | 打开 `#/override` → 菜单「编辑信息」→ 地址改为 `file:///etc/passwd` → 点击「保存」 | 保存被拒绝并显示错误提示，配置不变 | 弹窗关闭且无提示；`getOverrideConfig` 返回 `url: "file:///etc/passwd"` | 失败（D-05） |
| TC-08 | Smart 覆写嵌套逻辑规则引用同步 | 配置含 `Auto` url-test 组及 `AND/OR/NOT` 嵌套逻辑规则 | 运行临时复现测试（原文件已删，步骤保留：调用 Smart 覆写生成逻辑并断言规则引用新组名） | 逻辑规则内旧组名替换为 `Auto(Smart Group)` | 组名已改，普通规则/MATCH 已改，逻辑规则仍引用 `Auto` | 失败（D-01） |
| TC-09 | 远程 override URL 校验一致性（主进程/渲染端） | 隔离测试与组件测试 | `addOverrideItem` 与 `updateOverrideItem` 分别提交 `http://127.0.0.1/evil.js`；组件提交 `file:///etc/passwd` | 创建与更新均拒绝非法 URL，UI 显示错误 | 创建拒绝；更新接受并写入；UI 直接保存 | 失败（D-05） |
| TC-10 | Override IPC 路径穿越 | 真实 Electron 页面或隔离测试目录 | 调用 `setOverride('../ipc-probe','yaml',...)`、`getOverride('../config','yaml')`；隔离测试调用 `setOverride('../config','yaml','PWNED: true\n')` | 非法 id/ext 被拒绝，路径必须位于 dataDir 的 override 目录 | 成功写入/读出 `dataDir/config.yaml`；隔离测试写穿 `config.yaml` 并读回 | 失败（D-02） |
| TC-11 | Profile IPC 路径穿越读取 | 真实 Electron 页面 | 调用 `getProfileStr('../config')` | 路径校验拒绝越界读取 | 返回 `dataDir/config.yaml` 内容（约 1964 字节） | 失败（D-02） |
| TC-12 | `readImageFileDataURL` 文件边界 | 真实 Electron 页面；dataDir 外创建 `probe.txt` | 调用 `readImageFileDataURL(probePath)` 并解码返回的 data URL | 拒绝 dataDir 外路径与非图片扩展名 | 返回 `data:image/png;base64,...`，解码为 `TOP_SECRET_OUTSIDE_DATA_DIR` | 失败（D-03） |
| TC-13 | `readTextFile` dataDir 限制（T-13 架构边界） | 源码核对 + 既有单测 | 检查 `readTextFile` 校验逻辑，并构造/阅读对 dataDir 外 `.yaml/.js` 路径的处理 | T-13 要求路径位于 `dataDir()` 内 | 仅限制扩展名与 32MiB，不限制 dataDir 内，可读任意本地 `.yaml/.yml/.js` | 失败/架构偏差（D-04） |
| TC-14 | `fetchIPInfo` 字面私网地址 | 本机测试 HTTP 服务监听 127.0.0.1:18080 | 调用 `fetchIPInfo('http://127.0.0.1:18080/')` | 拒绝私网/回环地址 | 被拒绝：`URL must not target a private or local host` | 通过 |
| TC-15 | `fetchIPInfo` DNS 解析 SSRF | 同一本机服务 | 调用 `fetchIPInfo('http://localtest.me:18080/')` | 解析后为回环地址应拒绝 | 请求成功并返回本机 JSON `{secret:'LOCAL_ONLY_RESPONSE', path:'/'}` | 失败（D-06） |
| TC-16 | `measureLatency` 与重定向 SSRF（代码审查） | 源码核对 | 检查 `parsePublicHttpUrl`、`chromeRequest` 重定向与 `measureLatency` | DNS 解析与每次重定向目标均为公网；测速目标同时受配置/解析校验 | 与 `fetchIPInfo` 共用仅检查字面 host 的校验，重定向默认 `follow` 未逐跳校验 | 失败（D-06，重定向部分未单独实机验证） |
| TC-17 | 自动重启停止事件到达主窗 | 源码/单测核对 | 检查 `notifyAutomaticRestartStopped`、preload 监听白名单及 renderer 监听 | 主窗收到 `coreRestartFailed` 并提示手动重启 | preload `validListenChannels` 未包含该通道，renderer 无监听；仅 native error box 与日志 | 失败（D-07） |
| TC-18 | 自动更新 macOS `sw_vers` 异步 | 源码/单测核对 | 检查 `autoUpdater.ts` 中 `sw_vers` 调用 | 使用异步 `execFile`，不阻塞主进程 | 仍使用同步 `execFileSync` | 失败（D-08） |
| TC-19 | `init.ts` 系统命令参数化 | 源码核对 | 检查 macOS `chown`/`chmod` 调用 | 参数化调用，无 shell 拼接 | 使用 `exec` 模板字符串拼接 `username`/`dataDirPath` | 失败（D-09） |
| TC-20 | 自动更新下载 URL 的 `githubProxy` 校验 | 源码与同类实现核对 | 对比 `github.ts` 与 `autoUpdater.ts` 的代理 URL 处理 | 非法协议/凭据/路径的代理应拒绝或忽略 | `buildDownloadUrls` 直接字符串拼接，未校验 | 失败（D-10） |
| TC-21 | `chromeRequest` `setHeader` 异常清理 | 源码核对 | 检查 `req.setHeader` 抛错路径的 `settled`、`cleanup(true)` 与 timer | 异常时统一走 `cleanup` 并结束 promise | 直接 `reject`，未设 `settled`、未 cleanup | 失败（D-11） |
| TC-22 | 主窗导航与受信 sender 加固 | 源码核对 | 检查 `assertTrustedSender` 与 `window.ts` 导航监听 | 导航到非应用 origin 被阻止或外部打开；生产校验 sender origin | 生产仅校验 webContents id + 主帧；无 `will-navigate` 监听 | 风险/加固建议（D-12） |
| TC-23 | 核心重启退避、单飞、keepCoreAlive 互斥 | 既有单测 + 代码核对 | 检查 `manager.test.ts` 与 manager 实现 | 1/2/4…60s 退避、8 次上限、稳定 60s 重置、单飞、手动重置 | 实现与单测符合 | 通过 |
| TC-24 | MCP 结果单次序列化与 1 MiB 限制、`set_rule_enabled` 复用 | 既有单测 + 代码核对 | 检查 MCP 工具实现及测试 | 只序列化一次、超过 1 MiB 拒绝、复用规则开关逻辑 | 实现与单测符合；未用第三方客户端端到端验证 | 通过（单测） |
| TC-25 | Windows 真实系统集成（系统代理、TUN、托盘、快捷键、流量监控子进程、自动更新安装） | 需要管理员权限/改变宿主机网络或真实升级包 | 启动真实安装包并逐项操作 | 功能正常、失败可恢复 | 未执行（非管理员且避免影响宿主机网络/无真实安装包） | 未验证 |
| TC-26 | macOS/Linux 平台专项（`sw_vers`、osascript、chown/chmod、平台路径与签名更新） | 需对应操作系统 | 逐项运行人工清单 | 平台行为符合 | 当前环境仅 Windows，未执行 | 未验证 |
| TC-27 | React Profiler / 性能目标对比 | 需 Profiler 与可复现负载 | 采集 1000+ 节点/连接/日志场景渲染耗时与长任务 | 满足性能目标 | 未执行；仅有实现与单测静态核对 | 未验证 |
| TC-28 | Windows `.cmd` 参数转义与便携版更新命令 | 需真实 cmd.exe 与可控更新包 | 用含 `^ % " &` 等字符的路径执行命令测试 | 参数按字面传递，无命令注入/破坏 | 未实测，仅代码审查发现潜在风险 | 未验证（D-13） |

## 8. 缺陷清单

### D-01 — Smart 覆写未同步嵌套逻辑规则引用（Critical）

- 关联需求：S-02（P0）、T-21。
- 位置：[smartOverride.ts](../src/main/config/smartOverride.ts)（模板生成 L21、`nameMapping` L71、重命名 L101-L105、规则同步 L155-L178、新 Smart Group 逻辑规则跳过分支 L292-L295）。
- 复现条件与步骤：
  1. 准备包含 `Auto` url-test 策略组及嵌套逻辑规则（如 `AND,((DOMAIN,a.com),(NETWORK,UDP)),Auto`）的配置；
  2. 执行 Smart 覆写生成；
  3. 检查生成配置中的逻辑规则引用。
- 实际表现：策略组重命名为 `Auto(Smart Group)`，普通规则和 `MATCH` 已更新，但 `AND/OR/NOT` 逻辑规则仍引用 `Auto`；新增 Smart Group 分支还显式跳过包含 `((`/`))` 的规则。临时测试 `tester-repro.test.ts` 实际失败。
- 预期表现：逻辑规则内部的策略组引用同步替换为新组名（且不误替换匹配条件中的 `,` 片段）。
- 影响范围：含嵌套逻辑规则且启用 Smart 覆写的订阅会生成引用不存在策略组的配置，可能导致内核配置校验/启动失败或逻辑分流失效。
- 严重程度：**Critical**。
- 建议修复方向：解析规则时定位规则末尾的策略目标（逻辑规则格式 `TYPE,PAYLOAD,TARGET`，需按括号层级识别最后一个顶层逗号，而非简单 `split(',')`），同步更新所有逻辑规则；补充嵌套逻辑规则单测。

### D-02 — Override/Profile IPC 路径穿越与越界读写删（Critical）

- 关联需求：R-05（P0）、T-13。
- 位置：[override.ts](../src/main/config/override.ts)（`updateOverrideItem` L78-L88、`removeOverrideItem` L103-L113、`createOverride` L160-L190、`getOverride`/`setOverride` L192-L201）、[profile.ts](../src/main/config/profile.ts)（`getProfileStr` L936-L938）、[dirs.ts](../src/main/utils/dirs.ts)（`profilePath` L171-L173、`overridePath` L195-L197）、[misc.ts](../src/main/sys/misc.ts)（`openFile` L61-L67）、[ipc.ts](../src/main/utils/ipc.ts)（handler 映射 L405-L475、validate 仅覆盖 4 个通道 L427-L446）。
- 复现条件与步骤：
  1. 真实 Electron 页面调用 `setOverride('../ipc-probe','yaml','tester: true\n')` 后 `getOverride('../ipc-probe','yaml')`；
  2. 调用 `getOverride('../config','yaml')` 与 `getProfileStr('../config')`；
  3. 隔离测试目录调用 `setOverride('../config','yaml','PWNED: true\n')` 并读回。
- 实际表现：`.id`/`.ext` 无白名单、路径未 `assertPathInside` 限定，`../config` 可读写 `dataDir/config.yaml`；隔离测试可改写并读回。`removeOverrideItem` 可借越界 id/ext 删除目标文件；`openFile('profile'|'override', id, ext)` 静态可对越界路径调用 `shell.openPath`（未 live 调用）。
- 预期表现：所有 id/ext 满足命名白名单，解析后的真实路径必须位于 dataDir 对应子目录内，越界请求拒绝并返回错误。
- 影响范围：可越界读写/删除应用配置、订阅、内核配置及上级/同级目录文件，导致配置篡改、凭据泄露或任意文件删除。
- 严重程度：**Critical**。
- 建议修复方向：在 `profilePath`/`overridePath` 及 IPC 入口统一加入 `isNamedIdentifier`/扩展名白名单与 `assertPathInside`（含符号链接真实路径检查）；`openFile` 复用同一校验；为所有 profile/override 通道接入统一 validate 包装；补充路径穿越/符号链接单测。

### D-03 — `readImageFileDataURL` 可读取任意本地文件（Critical）

- 关联需求：R-05（P0）、T-13、架构 §7.2（文件类 IPC 限定在 dataDir）。
- 位置：[misc.ts](../src/main/sys/misc.ts)（`readImageFileDataURL` L37-L58）、[ipc.ts](../src/main/utils/ipc.ts)（IPC 映射 L419）。
- 复现条件与步骤：
  1. 真实 Electron 页面上下文；
  2. 在 dataDir 外创建 `probe.txt`，内容 `TOP_SECRET_OUTSIDE_DATA_DIR`；
  3. 调用 `window.electron.ipcRenderer.invoke('readImageFileDataURL', probePath)`；
  4. Base64 解码返回值。
- 实际表现：函数仅按扩展名推导 MIME，未知扩展名按 `image/png` 返回；未限制路径必须位于 `dataDir()`、无扩展名白名单、无文件大小限制；返回 `data:image/png;base64,...`，解码得到 `TOP_SECRET_OUTSIDE_DATA_DIR`。
- 预期表现：仅允许读取应用数据目录内的受支持图片类型，限制大小，越界路径与未知类型拒绝。
- 影响范围：任意本地可读文件泄露（配置、密钥、用户文档等），也可被用于读取大文件造成内存/CPU 压力。
- 严重程度：**Critical**。
- 建议修复方向：入口统一执行 `assertPathInside(dataDir(), path)`（含 realpath/符号链接检查）、图片扩展名白名单、单文件大小上限与 `assertFileSize`；未知扩展名直接拒绝而非默认 PNG；增加越界与超大文件测试。

### D-04 — `readTextFile` 未按 T-13 限制在 dataDir 内（Major，需求-架构-实现冲突）

- 关联需求：R-05（P0）、T-13、架构 §2.1；同时与 O-03 / 订阅本地文件导入场景冲突。
- 位置：[misc.ts](../src/main/sys/misc.ts)（`readTextFile` L29-L35）、[pathGuard.ts](../src/main/utils/pathGuard.ts)（`assertImportTextPath`）、[ipc.ts](../src/main/utils/ipc.ts)（`readTextFileGuarded` L207-L211、validate 清单 L427-L446）；渲染端调用点：[override.tsx](../src/renderer/src/pages/override.tsx)（L118、L229）、[profiles.tsx](../src/renderer/src/pages/profiles.tsx)（L190、L365）、[edit-info-modal.tsx](../src/renderer/src/components/override/edit-info-modal.tsx)（L321）。
- 复现条件与步骤（代码核对 + 既有测试）：
  1. 调用 `readTextFile` 传入 dataDir 外部的 `.yaml`/`.yml`/`.js` 路径；
  2. 检查校验逻辑。
- 实际表现：仅通过 `assertImportTextPath` 校验扩展名与 32 MiB 大小，不要求路径在 dataDir 内；因此渲染进程可读取任意本地 `.yaml/.yml/.js` 文件。既有单测覆盖了读取临时目录（dataDir 外）文件。
- 预期表现（按 T-13/架构原文）：`readTextFile` 等文件类 IPC 路径必须位于 `dataDir()` 内，越界拒绝。
- 影响范围：本地 `.yaml/.yml/.js` 文件信息泄露（可能包含其他应用配置、令牌、脚本）；同时若简单收紧为 dataDir 内，会破坏现有“从文件对话框导入外部订阅/覆写”的产品功能，因此存在明确的需求/架构冲突，需在修复时同步决策。
- 严重程度：**Major**（P0 需求/架构偏差；非本次 live 二次利用，但代码路径明确且既有测试可证外部路径可读）。
- 建议修复方向：将文件选择改为主进程 `dialog.showOpenDialog` 并在主进程直接读取返回内容（或签发一次性令牌绑定所选路径），渲染进程不能自行指定任意路径；若产品接受外部任意路径导入，则必须修订架构/需求文档并明确风险，而不是继续在代码中静默偏离。

### D-05 — 远程 Override 更新绕过 URL 安全校验，UI 无错误反馈（Major）

- 关联需求：O-03（P1）、T-23。
- 位置：[override.ts](../src/main/config/override.ts)（`updateOverrideItem` L78-L88 直接 `config.items[index] = item`；`createOverride` L174 才调用 `parseRemoteUrl`）、[edit-info-modal.tsx](../src/renderer/src/components/override/edit-info-modal.tsx)（URL 表单与保存逻辑 L27-L36、L65-L78）。
- 复现条件与步骤：
  1. 真实 UI：override 页面存在 remote 项（`https://example.com/override.js`），打开「编辑信息」；
  2. 将 URL 改为 `file:///etc/passwd` 并点击「保存」；
  3. 检查 `getOverrideConfig`。
  4. 隔离测试：`addOverrideItem` 与 `updateOverrideItem` 分别提交 `http://127.0.0.1/evil.js`，以及组件提交 `file:///etc/passwd`。
- 实际表现：更新路径不调用 `parseRemoteUrl`，直接接受并持久化 `file:///etc/passwd`；UI 无校验错误并直接关闭弹窗；`addOverrideItem` 拒绝的私网 URL 被 `updateOverrideItem` 接受。`updateOverrideItem` 还直接替换完整 item，可被用于篡改现有项的 `id/ext/type` 等字段（代码核对）。
- 预期表现：创建与更新使用同一 URL 安全校验（拒绝 `file://`、内网/回环等）；失败时返回错误并在 UI 显示，不关闭弹窗、不修改配置；只允许修改声明字段。
- 影响范围：安全边界不一致，非法协议/本地 URL 可进入持久化覆写配置，后续可能被打开或执行；字段篡改可造成配置结构异常。
- 严重程度：**Major**。
- 建议修复方向：主进程 `updateOverrideItem` 校验目标索引存在、只接受白名单字段（或禁止变更 id/type/ext），对 remote 类型强制 `parseRemoteUrl`；渲染端在提交前做一致校验并把错误展示在表单中；补充创建/更新一致性与 UI 错误状态测试。

### D-06 — `fetchIPInfo` / `measureLatency` 存在 DNS 与重定向 SSRF 绕过（Major）

- 关联需求：R-05（P0）、T-13、架构 §2.1（`fetchIPInfo`/`measureLatency` 必须访问公网）。
- 位置：[url.ts](../src/main/utils/url.ts)（`parsePublicHttpUrl` L156-L158，仅 `isForbiddenHost(url.hostname)` 检查字面 host）、[ipc.ts](../src/main/utils/ipc.ts)（`fetchIPInfo`/`measureLatency` L222-L235）、[chromeRequest.ts](../src/main/utils/chromeRequest.ts)（默认 `followRedirect = true` L117、`redirect: followRedirect ? 'follow' : 'manual'` L212）；项目中已有可复用实现：[net-guard.ts](../src/main/resolve/plugin/net-guard.ts)（`resolveAllPublicOrThrow` L20、guarded lookup L39-L51）。
- 复现条件与步骤：
  1. 本机启动 HTTP 服务监听 `127.0.0.1:18080`；
  2. 真实 Electron 页面调用 `fetchIPInfo('http://127.0.0.1:18080/')`；
  3. 调用 `fetchIPInfo('http://localtest.me:18080/')`（公网 DNS 解析到 127.0.0.1）。
- 实际表现：字面 `127.0.0.1` 被拒；`localtest.me` 域名成功访问本机服务并返回 `{secret:'LOCAL_ONLY_RESPONSE', path:'/'}`。代码审查同时确认 `chromeRequest` 默认自动跟随重定向且未对跳转目标重新校验；`measureLatency` 共用同一校验路径（其重定向绕过为静态结论，未单独 live 复现）。
- 预期表现：请求前解析全部 A/AAAA 并拒绝私网/回环/链路本地/保留/云元数据地址，连接使用已校验地址（DNS pinning 或 guarded lookup）；重定向逐跳校验，任何一跳不合规即拒绝；`measureLatency` 目标同时受允许列表和解析结果校验。
- 影响范围：可被利用访问本机服务、内网管理面或云元数据接口，造成信息泄露或内网探测（SSRF）。
- 严重程度：**Major**。
- 建议修复方向：复用/统一 `resolveAllPublicOrThrow` 与 guarded lookup，修复 DNS rebinding；`fetchIPInfo`/`measureLatency` 关闭自动重定向或改为手动逐跳调用 `parsePublicHttpUrl` + DNS 校验；补充 DNS 解析到回环、跳转到内网等测试。

### D-07 — 自动重启停止事件 `coreRestartFailed` 无消费者，提示不完整（Minor）

- 关联需求：架构 §2.4、T-20/T-22 相关健壮性；R-04 用户反馈完整性。
- 位置：[manager.ts](../src/main/core/manager.ts)（`notifyAutomaticRestartStopped` L276-L281）、[preload/index.ts](../src/preload/index.ts)（`validListenChannels` L182-L205）。
- 复现条件与步骤：源码核对 + 既有 `manager.test.ts`（仅断言 `send('coreRestartFailed', ...)`）；触发自动重启达到上限停止；检查 preload 订阅与 renderer 行为。
- 实际表现：主进程发送 `coreRestartFailed({ message })`，但 `validListenChannels` 不含该通道，事件被 preload 丢弃；全仓 renderer 无监听。仅 native `showErrorBoxAsync` 与日志提示，且消息为英文、未明确提示手动重启。
- 预期表现：按架构向主窗发送错误并在界面提示用户手动重启或继续排查。
- 影响范围：主窗口用户看不到自动重启终止提示，只能依赖系统错误弹窗；提示体验不完整。
- 严重程度：**Minor**。
- 建议修复方向：将 `coreRestartFailed` 加入 preload/IPC 类型与白名单，renderer 监听并以 i18n 文案显示明确的手动重启指引；同步更新测试。

### D-08 — macOS 自动更新 `sw_vers` 仍同步阻塞（Minor）

- 关联需求：T-24、A-17 相关异步化要求。
- 位置：[autoUpdater.ts](../src/main/resolve/autoUpdater.ts)（L5 导入 `execFileSync`，L207 调用 `execFileSync('sw_vers', ['-productVersion'])`）。
- 复现条件与步骤：代码核对；查看 `autoUpdater.test.ts` mock。
- 实际表现：`sw_vers` 仍同步执行，与同任务异步化目标不一致；对应单测 mock 了 `execFileSync`，未验证异步行为。
- 预期表现：使用异步 `execFile`（带超时与错误处理），不阻塞 Electron 主进程事件循环。
- 影响范围：macOS 检查更新时可能短暂卡顿主进程。
- 严重程度：**Minor**。
- 建议修复方向：改为 `execFile`/promisify 并更新测试 mock 与异步断言。

### D-09 — `init.ts` macOS `chown`/`chmod` 仍 shell 字符串拼接（Minor）

- 关联需求：R-05（P0 危险字符/命令注入防护）、T-24。
- 位置：[init.ts](../src/main/utils/init.ts)（L95-L102，`promisify(exec)` + 模板字符串拼接 `username` 与 `dataDirPath`）。
- 复现条件与步骤：代码核对；与已参数化的 `lifecycle.ts` 对比。
- 实际表现：`` `chown -R "${username}:staff" "${dataDirPath}"` `` 与 `` `chmod -R u+rwX "${dataDirPath}"` ``；`username` 来自 `process.env.USER || LOGNAME`，含双引号、`$`、反引号等字符时存在 shell 解析风险。
- 预期表现：使用 `execFile('chown', [...])` / `execFile('chmod', [...])` 传递参数，不经过 shell。
- 影响范围：macOS 初始化目录权限阶段可能被环境变量注入命令或路径解析异常。
- 严重程度：**Minor**。
- 建议修复方向：与 `lifecycle.ts` 一致改为 `execFile` 参数数组，并校验用户名/路径合法性。

### D-10 — 自动更新下载 URL 未校验 `githubProxy`（Minor）

- 关联需求：T-25、A-17 代理 URL 校验一致性。
- 位置：[autoUpdater.ts](../src/main/resolve/autoUpdater.ts)（`buildDownloadUrls` L72-L75 直接拼接；配置读取 L135-L139、L186）；项目已有校验：[github.ts](../src/main/utils/github.ts)（L198-L199）及 `github.test.ts`（L133-L144）。
- 复现条件与步骤：源码核对；构造空值、非 `https:`、含凭据/路径/查询参数的 `githubProxy` 配置。
- 实际表现：`autoUpdater` 直接 `` `${proxyPref}/${githubUrl}` ``，未复用 `new URL` 与仅 `https:` 的校验逻辑，可能拼出非法协议、含凭据/路径或空值 URL。
- 预期表现：与内核/插件下载一致，仅允许合法 `https:` 代理前缀，非法值忽略或拒绝。
- 影响范围：异常代理配置下更新下载地址畸形或绕过预期协议限制（未 live 验证实际利用）。
- 严重程度：**Minor**。
- 建议修复方向：抽取共享的 `githubProxy` 校验/规范化函数供 `github.ts` 与 `autoUpdater.ts` 共用，并补充单测。

### D-11 — `chromeRequest` `setHeader` 异常路径未 cleanup（Minor）

- 关联需求：A-01 / `chromeRequest` 资源清理质量目标。
- 位置：[chromeRequest.ts](../src/main/utils/chromeRequest.ts)（L222-L228 `setHeader` 循环位于 try/catch 中；对比 `fail` L180-L186）。
- 复现条件与步骤：源码核对或 mock `req.setHeader` 抛错调用 `chromeRequest`。
- 实际表现：catch 直接 `reject(error)`，未设置 `settled = true`，未调用 `cleanup(true)`；`req` 未 abort，后续 timer 仍会被创建且不会被清理。
- 预期表现：统一走 `fail`/`cleanup`，标记已结算、abort 请求、清理计时器/监听器，避免资源泄漏与潜在未处理事件。
- 影响范围：异常头设置场景下的连接/计时器泄漏及 Promise 状态管理问题；正常路径不受影响。
- 严重程度：**Minor**。
- 建议修复方向：`catch` 中调用 `fail(error)`（或显式 `settled = true; cleanup(true); reject(error)`），并添加 `setHeader` 抛错测试。

### D-12 — 主窗缺少导航阻断，生产 sender 仅校验 webContents id（Minor / 安全加固）

- 关联需求：T-13、架构 §2.1 受信 webContents + 主帧要求的延伸加固（非单独明确验收失败项）。
- 位置：[trustedContents.ts](../src/main/utils/trustedContents.ts)（`assertTrustedSender` L36-L50：主帧 + trustedIds 命中即放行，仅 dev 模式校验 dev origin）、[window.ts](../src/main/window.ts)（`webPreferences` L384-L388、`registerTrusted` L397-L400、`setWindowOpenHandler` L599-L604，全仓无 `will-navigate` 监听）。
- 复现条件与步骤：源码核对。
- 实际表现：主窗口未拦截 `will-navigate`/`will-frame-navigate`，也未在生产环境校验 sender URL/origin；若主窗被导航到外部页面或 `data:` URL，preload 仍暴露 API 且原 webContents id 仍被视为受信。当前仅 `setWindowOpenHandler` 拦截新窗口，不能阻止当前窗口导航。
- 预期表现：只允许应用自身 `file://` 构建入口/dev URL 导航；外部 http(s) 链接交给系统浏览器打开并拒绝窗口内导航；生产环境校验 sender URL 属于受信应用入口。
- 影响范围：渲染进程被 XSS 或恶意链接诱导导航后，受信 IPC 边界可能被继续滥用（需要攻击链配合，属加固缺口）。
- 严重程度：**Minor / Suggestion（安全加固）**。
- 建议修复方向：在主窗/子窗 `webContents.on('will-navigate', ...)` 做 origin/URL 白名单；扩展 `assertTrustedSender` 校验 URL 处于受信入口（dev 与生产分别匹配）；保留 `contextIsolation: true`、`nodeIntegration: false`、生产禁用 devTools；添加导航拦截测试。

### D-13 — Windows `.cmd` 参数转义与便携版更新命令存在未验证风险（Suggestion，未实测）

- 关联需求：T-24 自动更新命令安全。
- 位置：[autoUpdater.ts](../src/main/resolve/autoUpdater.ts)（`quoteCmdArgument` 与 portable 命令拼接 L28-L39、L207 附近调用）。
- 复现条件与步骤：代码审查发现 `quoteCmdArgument` 将 `^`→`^^`、`%`→`^%`、`"`→`\"` 并整体加双引号，portable 命令使用 `timeout ... && ... & start ...`；本次未在真实 `cmd.exe` 中用含 `^ % " &` 的路径/参数实测。
- 实际表现/风险：cmd 对双引号内 `%`、`^`、`&` 与 `\"` 的解析规则特殊，当前转义可能无法按字面传递参数，或存在命令拼接风险；仅为静态风险，**未被本次测试证实为实际缺陷**。
- 预期表现：所有参数按字面传递，无注入且可正确启动便携版更新。
- 影响范围：Windows 自动更新安装（尤其路径含特殊字符或恶意命名更新包）可能失败或存在命令注入面。
- 严重程度：**Suggestion（未验证风险）**。
- 建议修复方向：优先避免经 `cmd /c` 拼接，改用 `spawn`/PowerShell 参数化或临时脚本文件 + 严格白名单；如保留 cmd，使用真实 cmd.exe 编写参数边界测试覆盖 `%`、`^`、`"`、`&`、`|`、括号与 Unicode 路径。

## 9. 未验证事项与原因

| 未验证项 | 原因 | 影响 | 建议人工验证方法 |
| --- | --- | --- | --- |
| 真实安装包升级（NSIS/dmg/AppImage、签名校验、原子替换、便携版 cmd 命令） | 当前为 `out/` 开发构建，无签名安装包与可控更新源；本机非管理员且不修改生产更新源 | 无法确认安装路径、权限提升、cmd 引号与回滚在真实包上表现 | 制作测试签名/测试渠道安装包，在独立虚拟机中完成升级、失败中断、权限不足、路径含空格/特殊字符场景 |
| Windows 系统代理、TUN、托盘、全局快捷键、流量监控子进程缺失/恢复 | 需要管理员权限、会修改宿主机网络设置，测试环境不允许影响宿主机 | D-07 等提示链路、子进程清理、TUN 权限与 DNS 行为仅做了代码/单测核对 | 在可恢复快照的 Windows 虚拟机中以管理员/非管理员两种身份逐项操作并核对系统代理、网卡、托盘、快捷键、子进程清理 |
| macOS / Linux 平台专项（`sw_vers`、osascript、chown/chmod、路径与权限、Linux 桌面包） | 当前环境仅 Windows，无对应系统与依赖 | D-08、D-09、D-13 仅代码核对，跨平台行为未实机验证 | 在 macOS（arm64/x64）与 Linux 桌面发行版按 `architecture.md` §8.4 清单执行，并检查权限初始化与更新命令 |
| MCP 第三方客户端端到端与插件网关真实请求 | 未启动第三方 MCP 客户端/外部网关；仅运行单测与代码核对 1 MiB 结论限制、`set_rule_enabled` 复用 | 协议集成与真实客户端兼容性未验证 | 使用真实 MCP 客户端连接本地端点，验证大结果截断/拒绝、错误处理、工具调用与规则开关 |
| React Profiler 与性能目标对比（1000+ 节点/连接/日志、长时间轮询） | 未采集 Profiler trace 与基线的 FPS/长任务/内存对比；仅核对虚拟化、轮询暂停、rAF/指针清理实现与单测 | 无法确认 UI 性能目标实际达成 | 在构建包上使用 React DevTools Profiler/Chromium Performance 采集基线 vs 变更后数据，覆盖 1000+ 连接、长日志流、窗口隐藏/恢复 |
| 多窗口尺寸、最小窗口、多 DPI/主题/窄布局与 i18n | 真实 UI 仅验证默认桌面窗口的 profiles、override 卡片/菜单/编辑弹窗 | 小屏/高 DPI/其他语言下布局与文案未覆盖 | 调整窗口尺寸/缩放至最小与 150%~200%、切换语言与主题，检查溢出、遮挡、空状态与错误状态 |
| 真实 `cmd.exe` 参数转义（D-13） | 未在真实 cmd 中执行便携版更新命令 | 潜在更新失败/注入风险未证实 | 使用含 `^ % " & \| ()` 与中文/空格的路径及参数，在隔离 Windows 环境运行并抓取实际命令行 |
| R-06 单实例双开 | 未实际二次启动实例验证聚焦行为 | 仅代码/单测核对 | 启动应用后再次启动，确认第二实例退出/唤起已有窗口 |

## 10. 最终验收结论

### 10.1 结论

首轮结论：**不通过，不建议交付。**

依据验收规则：P0 需求未全部满足、存在未解决的 Critical 缺陷且关键安全与核心功能已实际复现，因此不满足通过条件。

复测结论（2027-01-01）：**有条件通过，建议完成真实 Electron/UI/平台实机补充验收后交付**。首轮定向缺陷修复的 224 个用例、全量 1405 个用例、类型检查、lint、格式和 Electron 构建均通过；未发现新的 Blocker/Critical，但真实窗口启动未暴露调试端点，部分人工验收项仍未验证。

### 10.2 通过项

- `format:check`、`lint:check`、`typecheck` 全部通过（lint 0 error / 15 warnings）。
- 全量 Vitest：108 个测试文件，1325 passed / 3 skipped，无失败。
- 独立 Electron 构建通过（退出码 0，20.41s）。
- 真实 Electron 43.10.1 启动、profiles 页面渲染、核心 `v1.19.29` 启动通过；未见 console/runtime error。
- 字面私网 URL `http://127.0.0.1:18080/` 被 `fetchIPInfo` 拒绝。
- 代码/单测核对通过的健壮性项：核心重启退避/单飞/上限/重置、快捷键原子切换、窗口加载失败退避、流量监控错误处理、`chromeRequest` 超时/大小/常规清理、原子写入、MCP 结果大小限制、轮询暂停与列表虚拟化等。

### 10.3 失败项

- **D-01 Critical**：Smart 覆写嵌套逻辑规则引用未同步（S-02 P0，独立临时测试失败复现）。
- **D-02 Critical**：Override/Profile IPC 路径穿越，越界读写/删除配置（R-05 P0，真实 Electron IPC 与隔离测试复现）。
- **D-03 Critical**：`readImageFileDataURL` 任意本地文件读取（R-05 P0，真实 Electron IPC 复现）。
- **D-04 Major**：`readTextFile` 未落实 T-13 dataDir 限制（P0 需求/架构偏差，且与外部文件导入产品流程存在冲突需明确解决）。
- **D-05 Major**：远程 override 更新绕过 URL 校验，真实 UI 保存 `file:///etc/passwd` 成功且无错误提示（O-03 P1/T-23）。
- **D-06 Major**：`fetchIPInfo`/`measureLatency` DNS 解析与重定向 SSRF 防护缺失（R-05 P0；`localtest.me` 绕过已 live 复现）。
- Minor：D-07（`coreRestartFailed` 无消费者）、D-08（`sw_vers` 同步）、D-09（init shell 拼接）、D-10（autoUpdater `githubProxy` 未校验）、D-11（`chromeRequest` `setHeader` 异常未 cleanup）、D-12（导航/受信 sender 加固缺口）。
- Suggestion：D-13（Windows cmd 引号未实测风险）。

### 10.4 后续要求

1. Developer 修复 D-01~D-06（必须），并处理 D-07~D-12（建议一并修复）；D-04 需先明确产品导入流程与主进程读取方案，同步更新需求/架构文档。
2. 补充对应自动化测试：Smart 嵌套逻辑规则、override/profile 路径穿越与符号链接、`readImageFileDataURL` 越界/类型/大小、remote override 创建与更新 URL 校验及 UI 错误提示、DNS 解析与重定向 SSRF、`coreRestartFailed` 主窗提示等。
3. Developer 更新 `implementation-plan.md` 实施记录，提交测试说明；Tester 将重新执行相关用例、回归测试、全量门禁与独立构建，并在真实 Electron 中复测 UI。
4. 在具备条件的 Windows 管理员/隔离虚拟机及 macOS/Linux 环境完成第 9 节未验证项后，方可重新评估交付。

## 11. 测试清理与声明

- Tester 未修改任何生产业务代码；仅创建 3 个临时复现测试用于验证缺陷，已全部删除。

## 12. 独立复测（2027-01-01）

### 12.1 定向复测

- 测试目标：复验 D-01~D-13 修复及相关回归。
- 执行命令：`pnpm exec vitest run src/main/config/smartOverride.test.ts src/main/config/override.test.tsx src/main/config/profile.test.ts src/main/sys/misc.test.ts src/main/utils/pathGuard.test.ts src/main/utils/publicHttp.test.ts src/main/utils/chromeRequest.test.ts src/main/utils/trustedContents.test.ts src/main/utils/navigationGuard.test.ts src/main/window.test.ts src/main/resolve/autoUpdater.test.ts src/main/utils/github.test.ts src/main/utils/init.test.ts src/renderer/src/components/override/edit-modals.test.tsx src/renderer/src/hooks/use-core-restart-failed-notice.test.tsx --reporter=dot`
- 实际结果：15 个测试文件通过，共 224 个测试通过。
- 复测结论：Smart 嵌套逻辑规则、Override/Profile 路径与文件边界、远程 URL 校验、公共 HTTP/DNS 重定向、导航受信加固、自动更新、核心重启提示等首轮缺陷均未复现。

### 12.2 全量门禁与构建

| 测试项 | 实际结果 |
| --- | --- |
| `pnpm run format:check` | 通过 |
| `pnpm run lint:check` | 通过，0 errors，19 warnings |
| `pnpm run typecheck` | 通过（node / web / test） |
| `pnpm test -- --reporter=dot` | 通过，113 个测试文件；1405 passed，3 skipped，0 failed |
| `pnpm exec electron-vite build` | 通过，退出码 0 |

### 12.3 缺陷复验结论

| 缺陷 | 复测结论 |
| --- | --- |
| D-01 | 已修复：嵌套逻辑规则引用同步用例通过 |
| D-02/D-03/D-04 | 已修复：遍历、越界、符号链接与文件导入边界用例通过 |
| D-05 | 已修复并通过组件及主进程用例；真实 UI 仍需补充人工验证 |
| D-06 | 已修复：私网/DNS/重定向相关用例通过 |
| D-07 | 已修复：preload、主窗提示及 renderer hook 用例通过 |
| D-08/D-09/D-10/D-11 | 已修复：定向与全量回归通过 |
| D-12 | 已修复：sender、导航、主窗/悬浮窗相关用例通过 |
| D-13 | 已修复且实施计划记录隔离实机探针通过；签名安装包与杀毒拦截仍未验证 |

### 12.4 真实运行复测与限制

- 尝试启动 `dist\win-unpacked\Clash Party.exe --remote-debugging-port=9222`；进程已退出且未暴露 `127.0.0.1:9222/json`，因此无法在本轮完成真实窗口截图、Override 弹窗操作和 IPC live 复测。
- 未验证事项包括签名安装包、真实便携升级回滚、UAC、系统代理、TUN、托盘、快捷键、macOS/Linux 平台行为、第三方 MCP 客户端端到端及平台实机网络场景。
- 未发现可判定为首轮残留 Blocker 或 Critical 的问题；现阶段结论为“有条件通过”，交付前应补做真实 Electron UI 与平台实机验收。
- 已停止本次启动的 Electron 主进程及子进程，确认无残留 `electron`/`mihomo` 进程。
- 已清理临时目录 `%TEMP%\clash-cat-e2e`、临时截图/PID 文件，以及本次启动新创建的 `%APPDATA%\mihomo-party-dev` 测试数据目录。
- 清理后重新运行 `format:check`、`lint:check`、`typecheck`、全量 Vitest 与独立构建，结果见第 4 节。
- 本报告中的实际运行与复现结果均来自本次执行；未执行项目已在第 9 节明确标注，不作为通过依据。
