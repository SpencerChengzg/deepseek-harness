# Feature 999 技术方案评审

> 本文保留当时的评审结论和未决风险。截图裁剪属于早期探测。现行实现使用微信原图导出，参见[技术方案](../design/TECH_DESIGN.md)与[独立验收记录](../test/TEST_PLAN.md)。本文未对新实现追加通过结论。

**复评结论：有条件通过，可进入合成数据联调。** 修订方案在设计层移除了普通会话结果外发的路径，受控 Ollama 已有本机推理正例和云模型拒绝证据。真实微信图片的帧归属仍待验证。下列条件通过后才能启用真实微信内容及验收 AC-05、AC-07。代码基线见[当时的方案](../design/REVIEW_BASELINE.md)。[^rev-design-ipc] [^rev-design-evidence]

## 复评结果

| 首次发现 | 复评状态 | 依据 |
|---|---|---|
| P0-01 普通会话日志外发 | 设计修订通过，待整链验证 | 独立输入和结果对话框、Desktop 专用 IPC、脱离 Session Store 的任务日志，移除了通用命令和 `command/done`。仓库已有主窗口及主 frame 发送者校验、私有 Host 子进程 IPC、带请求 ID 的取消模式。微信端点及其数据隔离仍需实现验证。[^rev-sender] [^rev-host-ipc] [^rev-design-ipc] |
| P0-02 Ollama 转发云推理 | 设计修订通过，待整链验证 | 独立环回端口、启动配置禁云、受限出站和本地模型验证形成发送条件。上一轮 `0.40.25` 拒绝合成云模型（HTTP 403），受限实例加载 `qwen3.8:27b-mlx` 并正确识别合成裁剪图。该证据覆盖单独实例，尚未覆盖产品的连接更替及磁盘留存。[^rev-design-ollama] [^rev-design-evidence] |
| P1-01 内存裁剪和预览归属 | 裁剪顺序已复核，真实帧归属待定 | 原探测使用真实附件接纳函数与观测用替身，成功分支只传入一次 12×8 蓝色像素，六项失败均未接纳。这支持数据流顺序，未观察 DSH 生产路径的普通附件调用次数，且消息标识由探测注入。[^rev-probe] |
| P1-02 请求日志和缓存 | 设计修订覆盖日志所有权，待确认回放政策 | 已约定请求先记入独立内存 Session、使用已提交的请求体发送、任务结束释放引用，并设置 MLX 磁盘缓存限制。由 Session 维护者确认任务内回放足够，并用实际运行检查缓存和诊断输出。[^detached] [^rev-design-ollama] |
| P1-03 日期和覆盖 | 覆盖记录已补，微信界面依据待验 | 已按「会话 × 媒体」记录完成条件及缺口。实机尚需确认同月相邻日期、日期未知、列表提前结束与窗口复用时的判据。[^rev-design-capture] |

## 有条件通过的验收条件

### R1 验证本机专用通道的发送者、接收者和隔离

Desktop 的发送者帮助函数校验应用 origin、`webContents` 和主 frame；现有私有 Host IPC 可以关联响应并取消文件资源请求。这些足以作为复用起点。实现时应将授权绑定到**发起文档的代次**和所属任务，在提交、取消、结果投递时都检查同一所有者。同一窗口重载后仍可能使用相同的应用 URL，因此必须验证晚到响应不会进入新文档。断连、重载、关闭、非主 frame 或旧任务发生时，核对数据既未通过普通通道提交，也未跨到其他窗口。[^rev-sender] [^rev-host-ipc] [^rev-design-ipc]

用不同合成标记标记查询、图片派生文本、总结与错误。先核对正例结果只显示在发起对话框，再开启 `dsh_session_log`，触发后续普通模型请求，检查模型消息、原始日志扩展、会话日志和诊断输出。补测桥未就绪、被撤回、同一窗口重载以及 Host 断开。由 Desktop、Session 与 API 维护者共同复核。该条件对应 P0-01、AC-07、AC-08。[^upload]

### R2 验证实际截图与目标消息绑定

复跑之外做了一个合成反例：将截图像素换成同尺寸的绿色帧，保留原来的窗口、消息标识和重读结果。观测接纳端收到了绿色裁剪。这个结果限定了 V5 的证明范围：`assertCurrent` 比较模拟的观察值，像素由调用者另外传入。它不能证明微信发生同窗异步换图时，截图和当前消息仍是一对。现有原生截图核验进程、窗口和几何，应用内容代次仍要由微信读取流程建立。[^rev-probe] [^native-capture]

在实际 DSH 授权捕获路径，用同一微信预览窗口里的两条合成图片消息做一次正例和一次换图反例。正例要求只读目标消息的裁剪区，并保留其日期、会话和来源。反例要求换图或归属未知时，零次普通附件写入、零次该图片模型请求，并报告覆盖缺口。再抽查 Retina 尺寸、捕获中撤权和取消。真实 UI 无法提供可核验的归属信号时，提交所见证据给产品负责人决定支持范围，保留原图片验收。由 CUA 与微信插件维护者复核。该条件对应 P1-01、P1-03、AC-04 至 AC-06、AC-08。[^rev-design-capture]

### R3 验证 Ollama 连接更替与缓存

用合成数据测试已验证子进程退出、原环回端口由其他监听者接替、以及换为未获准模型。验收观察点是请求体只交给当前受控连接，替代监听者收到零次敏感请求；仅有首次监听者核验加后续独立连接不足以证明这一点。检查配置生效后任务期间和退出后的可定位磁盘缓存及诊断内容。Session 维护者确认任务内准确重建满足仓库约定，模型负责人复核实际连接与缓存结果。该条件对应 P0-02、P1-02、AC-07、AC-09。[^rev-design-ollama] [^session-rule]

## 本次已执行

- `node --import tsx/esm mai-specs/999-wechat-search-summary/design/probe/capture-order.mjs` 通过；另以同一探测函数执行同标识替换帧反例并得到上述结果。
- `node_modules/.bin/vitest run apps/desktop/tests/host-process.spec.ts apps/desktop/tests/platform-view.spec.ts` 初跑的环回监听被沙箱以 `EPERM` 拒绝；同一命令经授权重跑，2 个文件共 74 项通过。通过的是现有 Desktop IPC 与视图机制，本 Feature 的桥接和裁剪尚无产品代码运行证据。

优先实现 R1 的本机专用通道并用合成数据验证零外发，随后验证 R2 的真实捕获归属。沿用现有发送者校验及私有控制请求的生命周期，暂缓通用私有通道框架、商业模型和 Web 入口。PRD 中的会话输入与结果呈现原型在确认本机 Desktop 首发范围后同步。

[^rev-design-ipc]: [修订方案的专用对话框与桥接](../design/REVIEW_BASELINE.md#21-入口授权与任务生命周期)。
[^rev-design-capture]: [修订方案的捕获与覆盖](../design/REVIEW_BASELINE.md#22-微信读取与结果覆盖)。
[^rev-design-ollama]: [修订方案的 Ollama 发送条件和留存](../design/REVIEW_BASELINE.md#23-本机模型数据记录及配置)。
[^rev-design-evidence]: [修订方案的 V4 和 V5 探测记录](../design/REVIEW_BASELINE.md#3-实测证据与剩余风险)。
[^rev-sender]: [Desktop 主窗口与主 frame 校验](../../../apps/desktop/src/main.ts#L508)、[Desktop 发送来源校验](../../../apps/desktop/src/ipc.ts#L121)。
[^rev-host-ipc]: [现有私有 Host 子进程 IPC](../../../apps/desktop/src/host-process.ts#L225)、[控制请求配对与取消](../../../apps/desktop/src/host-process.ts#L340)。
[^rev-probe]: [原裁剪探测](../design/probe/capture-order.mjs#L19)、[观测接纳端](../design/probe/capture-order.mjs#L33)、[六项拒绝和像素验证](../design/probe/capture-order.mjs#L49)。

## 首次评审（历史记录）

**结论：需要修改。** 现有命令结果可以进入普通会话原始日志的上传路径。固定环回地址也无法单独保证 Ollama 在本机执行推理。这两处直接影响 BR-05 和 AC-07。图片方案需要先验证 DSH 授权捕获、内存裁剪和消息归属，再确定实施接口。

| 项目 | 依据 |
|---|---|
| 评审对象 | [技术方案](../design/REVIEW_BASELINE.md)、[PRD 及 AC](../spec/PRD.md)、[需求简述](../BRIEF.md) |
| Profile / 代码基线 | `standard` / [早期评审方案](../design/REVIEW_BASELINE.md) |
| 深入范围 | 命令和会话记录、Ollama 路由、微信图片捕获、来源和覆盖范围 |
| 当前证据 | 仓库源码与现有测试、Ollama 官方文档、技术方案 V1–V3 已登记的探测记录 |

## 阻断事项

### P0-01 微信总结可经普通会话原始日志外发

**已确认现有代码路径，Feature 尚未实现。** 方案 §2.3 将总结交给普通会话的 `command/done`。`recordInput: false` 只省略 `command/run.args`，成功结果的 `result.text` 仍写入 `command/done.text`，异常文本也有独立的事件写入路径。开启 `dsh_session_log` 上传后，DeepSeek 扩展从普通会话取原始待上传事件并逐个序列化；日志事件是否进入 `deriveMessages()` 对该路径没有约束。用户在同一会话继续调用 DeepSeek 时，总结及引用中的微信内容可能被发送。另一个需要验证的入口是命令目录未识别 `/wechat` 时，客户端返回未认领，不能靠已注册命令的正常路径证明敏感查询始终拦在普通模型之前。[^command-log] [^upload] [^command-claim]

**修订要求。** 首版优先用现有命令入口和本机展示，普通会话的成功、错误和进度事件只含状态及无业务含义的关联标识。敏感结果通过本机授权展示交付，或留在明确隔离的本机记录中。方案必须说明呈现路径、数据所有者和生命周期，并明确命令未加载、未就绪及过期认领时如何阻止普通提交。若选用持久化普通会话结果，须另行定义不可外发的会话及其恢复、派生、导出和上传规则。仓库已有上传排除接口，但在贡献已准备后才登记排除没有追溯效果。用合成标记验证真实提交链路，打开 `dsh_session_log` 并触发后续普通模型请求，同时检查请求的消息、原始日志字段和错误载荷。关联 FR-04、BR-05、AC-07，建议由设计负责人和 Session/API 维护者共同复核。[^upload-tests]

### P0-02 Ollama 的本机地址可代理云端推理

**已由官方文档确认服务行为，当前机器的实际配置未核验。** 方案 §2.3 固定 `127.0.0.1`、禁重定向并允许配置模型。Ollama 的本地服务也能使用 Ollama Cloud；客户端连接的地址仍可保持在环回地址。更换模型时，如果只凭地址或模型名称判断，原始查询在解析阶段就可能发往云端，随后还有图片和总结请求。当前 `qwen3.8:27b-mlx` 合成样例成功只支持模型能力判断。[^ollama-start] [^ollama-faq]

**修订要求。** 确定受信 Ollama 实例、可验证的仅本地运行条件及本地产物模型的接纳规则。在解析用户输入和总结前，条件无法建立就停止，并用非敏感状态解释。官方提供 `OLLAMA_NO_CLOUD=1` 或服务配置禁用云能力。设计需要说明运行中的实例如何核验，避免把用户配置文件、标签字符串或 `/api/tags` 清单单独视为充分证明。首版保留模型更换配置和独立适配器，商业调用留到授权规则生效。用合成数据验证云模型、配置无法确认、服务断连和模型替换，并监测实际出站。关联 BR-05、AC-07、AC-09，建议由模型接入负责人复核。[^ollama-faq]

## 重要修订

### P1-01 图片路径须在附件接纳前完成裁剪与身份校验

**已确认现有落点，拟议路径尚待实测。** DSH 的公开 `connectCua()` 绑定已有工具。截图路径先按 Agent 路由选择图像目标，再调用原生捕获，并在缩放或返回之前接纳整窗截图。直接复用该路径后再裁剪，普通附件存储已经接收原图，且可能因普通 Agent 的纯文本模型而拒绝截图。底层 `WindowCapture` 确实使用指定窗口和进程，并在内存编码图片；这些检查约束的是窗口归属与几何，微信在同一预览窗口中翻页时，窗口 ID 或几何可能保持不变。方案 V2 也仅建立了媒体列表、预览和手工导出可用的证据。[^bridge] [^capture-route] [^capture-store] [^native-capture] [^design-evidence]

**修订要求。** 先做仅使用合成消息的 DSH 原型验证。明确 Host 窄接口的调用者、授权句柄、预览及消息归属、几何换算、捕获结果和失败语义。复用 `access.run()` 的即时授权与操作取消。裁剪在任何普通附件接纳、事件、诊断和 UI 输出之前完成，失败时丢弃整窗字节，并报告该图片未覆盖。验证预览翻页或并发切换、Retina 尺寸变化、截图中撤权与取消、预览区域出现无关文字四个反例。普通 Agent 设为纯文本模型时，图片捕获仍只依赖微信插件的本机图片能力。关联 BR-02、BR-03、AC-04、AC-05、AC-08。[^authorization]

### P1-02 明确请求日志生命周期和 MLX 的磁盘缓存

**有可复用的内存日志原语，产品留存规则待定。** `Session.create()` 可创建脱离 Session Store 的实例，独立实例追加事件不会通知 Store 观察者。它可作为专用请求记录的最小候选，但方案尚未明确私有图片引用由谁保存、哪些请求参数可重建、任务结束或进程重启后允许失去什么。Ollama 官方还说明 MLX 可把会话缓存写入磁盘，禁用该缓存需在服务启动前配置 `OLLAMA_KV_CACHE_DISK_SIZE=0`。因此，删除微信导出副本或让插件仅在内存处理，仍不足以承诺整条链路没有持久副本。[^detached] [^session-rule] [^mlx]

**修订要求。** 由设计负责人和仓库 Session 维护者先确定脱离仓库 Store 的本机日志是否满足「模型可见即已记录」的重建要求，再在方案中给出所有者、准确请求重建点、图片字节寿命、取消和重启规则。若首版选择无磁盘缓存，应把 MLX 的磁盘缓存关闭及核验纳入仅本地服务前置条件。若产品接受本机持久化，走留存评审并明确告知数据类型和清理规则。用合成材料验证日志先于发送、记录失败未调用模型，以及进程结束后没有超出选定留存策略的副本。暂缓新建通用私有 Session 基础设施、通用留存治理和商业模型适配器，直到明确现有原语无法满足约定。关联 BR-05、AC-05、AC-07。

### P1-03 日期归属与遍历完成状态缺少可观察判据

**待验证假设。** 方案 §2.2 正确要求图片能够独立命中，也指出导出文件名的日期不能代替消息时间。但 V2 只确认媒体按月份分组，并观察到 `Image` 也可能是视频。即便一张图裁剪成功，也还需要确定它是否处在用户选定的区间、最早已遍历到哪里，以及日期未知的候选如何影响结论。类型 `Coverage` 只有汇总状态和缺口理由，当前正文没有约定其判定及显示所需的逐会话、逐媒介覆盖信息。[^design-evidence] [^design-coverage]

**修订要求。** 在设计里明确候选枚举、确认消息时间的 UI 依据、滚动到边界的结束信号，并用同一覆盖值计算结果及显示已搜索范围。用一个受控私聊与一个群聊验证范围内图片独有事实、相邻日期的同类图片、日期未知、列表截断和只读到文字五种输入。无法确认日期的图片不得用于日期受限的肯定结论；未完成图片检查时应保留部分覆盖。若实机无法取得精确日期或可靠列表边界，交产品负责人决定支持范围，保留原 AC 直至明确更新。关联 AC-01、AC-02、AC-05、AC-06。

## 复评顺序与证据

1. 先修订 P0-01 和 P0-02，给出查询到本机展示的完整数据流，并完成合成数据的实际请求检查。现有命令与直接本机适配器可以保留。
2. 先用 DSH 的已授权 CUA 验证受控私聊和群聊的文字与日期，再补一条受控图片从预览到本机 Ollama 的链路，核对完整性、取消和附件接纳之前的裁剪。
3. 把已确认修订和上述正反例纳入 T01–T05，然后复评。所需业务测试可加入该阶段，不以建立独立测试计划为前置条件。

已执行 `pnpm exec vitest run packages/interaction/commands/tests/commands.spec.ts packages/session/session-log-deepseek/tests/upload.spec.ts packages/experimental/cua/tests/access.spec.ts`，3 个文件共 143 项通过。执行器报告当前 Node `25.8.1` 不在声明范围内，并提示 pnpm 前置依赖检查因无 TTY 未完成，Vitest 使用现有依赖运行。这些测试覆盖已有命令事件、日志上传和权限执行语义；Feature 端到端图片、隐私隔离和当前 Ollama 配置均未实测。

[^command-log]: [命令事件写入](../../../packages/interaction/commands/src/index.ts#L367)、[异常结算](../../../packages/interaction/commands/src/index.ts#L433)。
[^upload]: [DeepSeek 原始会话日志扩展](../../../packages/session/session-log-deepseek/src/index.ts#L196)。
[^command-claim]: [客户端在目录未命中时返回未认领](../../../packages/client/ui-commands/src/client/service.ts#L344)。该处核实了未认领行为，未完成普通发送链路的实机复现。
[^upload-tests]: [已准备贡献与排除规则的测试](../../../packages/session/session-log-deepseek/tests/upload.spec.ts#L499)。
[^ollama-start]: [Ollama Quickstart 的本机与云端服务说明](https://docs.ollama.com/quickstart#build-an-application)。
[^ollama-faq]: [Ollama FAQ 的本地模式配置](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)。
[^bridge]: [CUA 工具绑定](../../../packages/experimental/cua/src/bridge.ts#L6)。
[^capture-route]: [截图的附件存储与 Agent 模型解析](../../../packages/experimental/cua/src/index.ts#L153)。
[^capture-store]: [整窗图像的接纳与缩放](../../../packages/experimental/cua/src/index.ts#L321)。
[^native-capture]: [原生窗口、进程验证与 PNG 编码](../../../packages/experimental/cua-macos/native/Sources/CuaNative/WindowCapture.swift#L86)。
[^authorization]: [授权调度及撤销](../../../packages/experimental/cua/src/application-access.ts#L228)。
[^detached]: [独立 Session 创建](../../../packages/core/session/src/index.ts#L355)、[独立 Session 追加语义](../../../packages/core/session/src/index.ts#L510)。
[^session-rule]: [模型请求须可从 Session 日志重建](../../../docs/architecture.md#session-log)。
[^mlx]: [Ollama FAQ 的 MLX 会话缓存](https://docs.ollama.com/faq#how-do-i-control-the-mlx-conversation-cache)。
[^design-evidence]: [技术方案的 V1–V3 已登记证据](../design/REVIEW_BASELINE.md#3-实测证据与剩余风险)。
[^design-coverage]: [技术方案的读取与覆盖范围](../design/REVIEW_BASELINE.md#22-微信读取与结果覆盖)。
