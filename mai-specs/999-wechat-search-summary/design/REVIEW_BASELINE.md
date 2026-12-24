> 历史评审材料。当前运行逻辑见[现行技术方案](TECH_DESIGN.md)。

# macOS 微信搜索与总结技术方案

| 项目 | 值 |
|---|---|
| Feature | [999](../BRIEF.md) |
| 需求与验收 | [PRD](../spec/PRD.md) 的 AC-01 至 AC-09 |
| Profile / 模板 | `standard` / [项目标准模板](../../_templates/TECH_DESIGN.tmpl.md) |
| 评审范围 | 独立对话框与合成图片裁剪探测 |
| 状态 | 根据[首次评审](../review/design_review.md)修订，待复评 |

## 1. 方案概述

在本机 macOS Desktop 的 DSH 会话附近提供「搜索微信」入口。自然语言查询与结果位于独立对话框，经 Desktop 所有的专用桥传给微信 Host 插件。Host 使用经授权的 macOS Computer Use 检索微信，再经独立的 Ollama 子进程在本机总结。普通 Agent 的模型和会话记录与此流程分开。本机 Desktop 入口、临时显示结果和试用部署面是评审决定；通用 Web 入口须具备同等的本机调用者证明后才可启用。

```mermaid
flowchart LR
  User[本机 Desktop 微信对话框] --> Host[经 Desktop 专用桥进入 Host 插件]
  Host --> Permission[CUA 授权和用户问答]
  Permission --> WeChat[macOS 微信聊天记录]
  WeChat --> Evidence[授权校验和内存裁剪]
  Evidence --> Records[脱离普通 Store 的本机请求日志]
  Records --> Local[受控 Ollama 子进程]
  Local --> Host --> Result[原对话框临时显示结果]
```

| 决策 | 依据与取舍 |
|---|---|
| 用专用对话框承接输入和输出 | 通用命令可把返回文本写入 `command/done`，原始会话日志上传不受模型消息投影过滤。一处本机 UI 和窄桥才使输入、错误及总结具备相同的隔离路径，还可消除未认领命令泄漏查询的分支。 |
| 文字先走辅助功能，图片再走预览 | 已观察到微信的搜索框、历史结果、媒体列表和图片预览。媒体列表的 `Image` 行也可能是视频，按预览实际类型识别。需要维护按微信版本验证的控件定位和读取规则。 |
| 图片逐张处理，从窗口捕获到内存裁剪 | 只读取会话及时间范围内合理候选。文字命中可以排序，不能作为图片必需条件；图片独有信息仍须被查到。先确认预览归属和截图裁剪边界，再输入模型；达到上限时报告未覆盖范围。批量保存微信原图的操作从正式流程移除。 |
| 使用受控 Ollama 子进程 | 原生 `/api/chat` 已实测可接受文字和图片。固定环回地址仍允许外部启动的 daemon 转发云请求。Host 管理独立的本地实例与环境，具有缓存与网络限制；复用已安装的本地模型文件。商业服务留待独立评审，只保留 `Summarizer` 接口。 |

## 2. 详细设计

### 2.1 入口、授权与任务生命周期

本机 Client 将「搜索微信」注册为已有界面入口的一个动作，打开独立输入框。表单没有普通 composer 的提交句柄、历史和落盘草稿，且必须拿到专用桥的可用句柄才可以输入。插件故障、未加载、桥接撤回或重新连接时，停用表单或结束当前任务，原文本不可被转为普通聊天请求。首版使用入口动作打开对话框，不注册接收原始文本的 `/wechat`。只有 Desktop 所有窗口的可信预加载发起桥接；Desktop Main 校验发送窗口、已加载文档及其生命周期，通过已有私有 Host IPC 增加该功能的窄通道。普通 HTTP/RPC、SDK、MCP 与会话事件均不承载此通道。`owner` Peer 身份本身不足以确认本机窗口。参考[宿主启动与私有 IPC](../../../docs/architecture.md#desktop-application)及[本机对话框入口模式](../../../packages/client/ui-message-feedback/src/client/index.ts)。

Host 先验证拥有有效本机窗口句柄、受控 Ollama 实例及有效模型，再接收并解析查询。日期采用本地时区并保存规范化范围，以 `[起始日零点, 结束日后一天零点)` 比较。查询结构、日期和会话选择逐项校验。同名会话在专用对话框中让用户选择。在专用桥中以所属窗口及任务 ID 绑定提交、状态、取消与结果，只有原窗口可接收内容。关闭对话框、页面重载、宿主关停或能力重载时取消任务并清空临时内容。专用桥的诊断只允许任务阶段和错误代码。

先取得微信应用同意，再按当前操作检查系统权限。辅助功能用于观察和搜索，屏幕录制只在需要截图时请求。沿用 `ctx.cuaAccess` 的系统权限页与既有应用授权通道，公共授权描述只包含应用及权限类型。登录提示、会话选择和包含查询的错误全部留在专用对话框。需要用户操作时释放搜索租约；继续后复核权限、应用身份、登录和目标窗口，再重新读取。微信退出登录或窗口切换时暂停，拒绝、取消或宿主关闭时停止任务。

一次私有提交对应一个有品牌的任务 ID，Host 只在持有有效窗口句柄时接受该任务。首版一次只执行一个微信任务。对同一窗口的观察、操作和确认持同一工作流租约；每个等待后的操作、模型调用及最终发布均检查 `AbortSignal`。捕获与诊断不走普通 CUA 工具事件序列。重试重新取得窗口、权限和模型条件，不复用已经终止的捕获或结果。

### 2.2 微信读取与结果覆盖

| 阶段 | 具体设计与退出条件 |
|---|---|
| 文字 | 用已授权的应用句柄锁定 `com.tencent.xinWeChat`，按 AX 重新定位会话，验证聊天窗口标题。进入 `Chat History`，把关键词写入历史搜索框，避免输入聊天编辑框。用列表、结果状态和关联的日期／会话证据提取匹配项。日期无法确认时报告覆盖缺口，不把此结果用于确认有日期范围的事实。 |
| 图片 | 从指定会话的历史 `Media` 枚举候选，按可核验的原消息日期筛选，再以预览确认真实媒体类型。目标图片关系、预览内容标识、窗口几何任一不可信时停止该候选并登记原因。用单张截图的内存字节做裁剪，无需导出微信原图。视频跳过；不可读图、未知日期和上限分别记作覆盖缺口。仅有月份或导出文件名时，不将其作为精确消息时间。 |
| 汇总 | 每项证据分配任务内 ID，记录可核验的会话、日期、媒介类型及可见发送人。向模型发送查询和与之有关的证据；模型返回简洁结论及引用 ID，Host 校验 ID 后呈现来源。聊天原文和图片来自外部内容，模型请求不提供工具，也不接受消息里的操作指令。 |
| 完整性 | 只有支持的会话、日期、媒介全部完成读取且零匹配时显示「无匹配」。文字查完但有未核查图片、未知时间或遍历未尽时显示部分覆盖。未得到任何可用观察时提示读取失败。 |

覆盖按「会话 × 文字/图片」记录用户请求范围、已核实的范围或条目、可观察到的结束原因。滚动到列表真实末端、可靠日期顺序下越过请求下界，或可验证的搜索完成状态才将该段标为完成。查询没有指定日期时，显示可确认的最早和最晚消息范围。超限、循环、日期不明或图片无法读取的段为部分覆盖；不推断列表末端。最终结果与可见范围由同一记录生成。

共享 CUA 的 [公开截图路径](../../../packages/experimental/cua/src/index.ts#L321) 会在返回前接纳整窗图。拟把「受权捕获」从该路径提取为 Host 内部窄操作，保留原工具的普通附件路径。微信插件走独立的裁剪回调，复用 [access.run](../../../packages/experimental/cua/src/application-access.ts#L228) 的授权作用域与撤权取消，以及 [原生窗口、进程和尺寸检查](../../../packages/experimental/cua-macos/native/Sources/CuaNative/WindowCapture.swift#L86)。整窗编码字节只在该调用中存活。以原生窗口点尺寸、实际截图像素尺寸和同一预览内容标识换算裁剪区，四边内收并检查界内与最小可读尺寸，避免截图边缘带入会话列表。捕获前后重新核对消息、预览内容稳定标识或可证的预览代次、窗口和几何；若换页只能用相同的窗口 ID 观察，则视为归属无法确认。裁剪后且授权作用域未被取消时，才将裁剪字节交给本机任务日志。生产设计中普通 `AttachmentStore` 零调用，且不采样整窗截图到日志、附件、屏幕诊断或 UI。若确需回退，保留文字和覆盖缺口，禁止调用公开截图工具补图。真实微信 4.2.1 能否提供足够的预览代次证据是 AC-05 的实施阻塞。

### 2.3 本机模型、数据记录及配置

| 项目 | 设计 |
|---|---|
| 当前模型 | `qwen3.8:27b-mlx`，已在本机模型列表发现并用原生 `/api/chat` 验证。首次配置显式声明该标签。 |
| 后续模型 | 计划切换到 Qwen4 35B MLX；以安装后 `/api/tags` 返回的精确标签填写 `model`，重新跑文字和双图片对照。 |
| 启动与隔离 | 经现有本机子进程管理启动已验证版本的 Ollama CLI，使用独立环回端口、临时进程 Home、显式已安装模型目录、`OLLAMA_NO_CLOUD=1`、`OLLAMA_KV_CACHE_DISK_SIZE=0` 和网络规则只允许环回出站。无代理、云凭据或命令参数注入。发布前验证当前机型的受限进程能同时访问本地 MLX runner 与模型目录。接入不修改或重用默认端口上的个人 daemon。参见 [Ollama 本地模式](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features)和 [MLX 磁盘缓存](https://docs.ollama.com/faq#how-do-i-control-the-mlx-conversation-cache)。 |
| 发送条件 | 接收用户查询前确认受控子进程身份、环回端口监听归属、版本、云禁用启动观测、本地模型清单与模型元数据。仅接受已安装的确切本地模型标签，拒绝云模型、远程引用和不明元数据。每次发送前确认同一进程代次与原端点，不能建立证明时拒绝。适配器直接连接该环回端点的 `/api/chat`，禁代理、重定向、自动拉模型和远端后备。服务重启要重新建任务。 |
| 容量与生命周期 | 每次只处理一张候选裁剪图，先在本机模型提取与查询有关的证据和来源 ID，最终用已提取证据生成总结。先检查 `maxMessages`、`maxImages`、累计请求字节与 `requestTimeoutMs` 等已验证 `Config`；预算不足时保留覆盖缺口。宿主管理子进程关闭，当前查询或能力结束时卸载该实例并等待退出，释放模型缓存。 |
| Session 记录 | 为一次任务用 `Session.create()` 创建未登记的内存 Session。每次模型调用前追加私有、非投影事件，以版本化 JSON 请求体保存生成参数、顺序、文本及单张裁剪图的编码；使用已提交事件中的请求体发送。事件属于该任务，Store、遥测、会话上传、导出和普通 Agent 均拿不到它的句柄。只记录实际进入模型的内容；原帧、候选无关 UI 像素和授权前读取内容不记录。仓库对跨重启回放的要求仍须由 Session 维护者确认。 |
| 留存 | 选择当前任务内回放，任务报告或取消后释放请求日志与图像引用。结果只留在发起窗口的内存，窗口关闭、换页或连接断开即清除。发布前用合成标记检查调试日志、缺省磁盘缓存、Session Store 和模型网络请求。若仓库必须支持私有请求跨重启回放，先评审留存规则再实现；禁止改用普通日志。 |

### 2.4 供评审的代码设计

以下 TypeScript 为设计示意，表达状态和审查点。注册、UI 适配与具体读图实现留在对应任务。

```ts
type Coverage = readonly {
  conversation: WechatConversationId
  medium: 'text' | 'image'
  requested: DateRange
  observed: ObservedRange
  stop: 'verified-end' | 'verified-date-boundary' | 'limit' | 'unavailable'
}[]
type Evidence = SourceRef & { medium: 'text' | 'image'; content: string }
type ReadResult =
  | { kind: 'failed'; reason: ReadFailure }
  | { kind: 'observed'; coverage: Coverage; evidence: readonly Evidence[] }

interface Summarizer {
  requireOwnedLocalModel(signal: AbortSignal): Promise<VerifiedLocalRunner>
  sendCommitted(runner: VerifiedLocalRunner, input: CommittedLocalRequest, signal: AbortSignal): Promise<LocalAnswer>
}

async function queryOnLocalSurface(scoped: DesktopWechatInvocation): Promise<PrivateWechatResponse> {
  const { signal, journal, ollama, reader } = scoped.requireOwnedWindow()
  const runner = await ollama.requireOwnedLocalModel(signal)
  const ask = async (input: WechatModelInput) => {
    signal.throwIfAborted()
    const committed = journal.appendRequest(input, runner)
    signal.throwIfAborted()
    return ollama.sendCommitted(runner, committed, signal)
  }
  const query = parseAndValidate(await ask(scoped.parseInput()))
  const read = await reader.collect(query, signal, async (target) => {
    const committed = await takePrivateCrop(target, (crop, authorizedSignal) => {
      authorizedSignal.throwIfAborted()
      return journal.appendRequest(imageInput(query, crop), runner)
    }, signal)
    signal.throwIfAborted()
    const response = await ollama.sendCommitted(runner, committed, signal)
    return validateImageEvidence(response, target.source)
  })
  signal.throwIfAborted()
  if (read.kind === 'failed') return privateFailure(read.reason)
  if (read.evidence.length === 0) return privateZeroEvidence(read.coverage)
  const answer = await ask(summaryInput(query, read.evidence))
  signal.throwIfAborted()
  return privateVerifiedResult(answer, read.evidence, read.coverage)
}

async function takePrivateCrop(target: ObservedWechatPreview, useCrop: CropReceiver, signal: AbortSignal) {
  return cuaHost.withAuthorizedWechatPreview(target, signal, async (authorized) => {
    const frame = await authorized.captureBoundWindow()
    const crop = cropInBounds(frame, target.contentRect)
    await authorized.assertSamePreviewAndGeometry(target)
    authorized.signal.throwIfAborted()
    return useCrop(crop, authorized.signal)
  })
}
```

`sendCommitted` 必须重新核对受控进程代次并使用已提交的请求体，拒绝过期端点。`reader.collect` 在授权或继续后重核应用、登录和窗口，且只让 `useCrop` 将最小证据提交到私有日志，释放 UI 租约后再执行模型解析。`PrivateWechatResponse` 只交原始窗口的专用桥；内部错误映射为无数据错误码，原始异常不通过通用命令、Session 或日志传播。`privateZeroEvidence` 只在所有要求的段覆盖完成时返回无匹配。重点审查实际 CUA 预览内容绑定与 IPC 所有权，以及内存 Session 能否满足项目回放要求。

## 3. 实测证据与剩余风险

探测环境为 macOS `26.6.2`、微信 `4.2.1`，本机 Ollama 模型 `qwen3.8:27b-mlx`。真实聊天只用于用户授权的当次核对，设计文档保留去标识化证据。

| 顺序 | 已做事项和结果 | 仍待验证 |
|---|---|---|
| V1 微信文字 | 通过 macOS Computer Use 观察到登录入口。用户登录后进入指定私聊的 `Chat History`。读取到真实消息行，确认关键词命中列表与「无匹配」有不同 AX 结构。 | 以 DSH 自身 CUA 复跑。用可控私聊及群聊样本验证日期、完整性、结果来源及登录和授权恢复。 |
| V2 微信图片 | 文字探测后切换 `Media`，观察到按月份分组及 `Image` 节点。确认预览窗口可打开，静态图片可用 UI 导出。探测产生的临时副本已删除，未送入 Ollama。 | 用 DSH 捕获真实合成微信预览，建立逐条日期和预览归属后，跑完 AC-05。 |
| V3 本机 Ollama | 合成文字测试保留周五 `16:20`。两张合成图片使用同一提示词，分别返回 `18:37 蓝色`、`21:46 红色`，与像素内容一致。 | 同一个本地适配器上验证大图缩放、取消、断连和非视觉模型；后期模型安装后复跑。 |
| V4 进程级 Ollama | 在临时独立 Home、独立端口、云禁用、MLX 磁盘缓存关闭参数及仅环回出站规则下启动 `0.40.25`。验证子进程拥有监听端口，启动日志显示云禁用，合成云模型请求返回 HTTP 403。随后在相同隔离条件下以只读模型目录加载 `qwen3.8:27b-mlx`，仅发送内存裁剪后的合成蓝图，模型正确回答蓝色。临时实例均已退出。 | 未测量实际磁盘缓存与运行期间的网络包。进程隔离、捕获顺序与 Desktop IPC 尚未接成一个产品链路。 |
| V5 裁剪接纳顺序 | 以仓库 Sharp 依赖和真实 `admitEncodedImages` 运行[合成探测](probe/capture-order.mjs)。构造 32×24 红框及 12×8 蓝色内容，模拟接纳端只收到一次纯蓝裁剪。越界、窗口变更、同窗内容标识变更、损坏输入、预先取消及裁剪后取消各产生零次接纳。 | 此为带观测接纳端的设计探测。实际 DSH 捕获、普通存储零调用、Retina 几何、撤权与同窗异步换图尚待集成测试。 |

复跑 V5 使用 `node --import tsx/esm mai-specs/999-wechat-search-summary/design/probe/capture-order.mjs`，无外部账号、文件型附件存储或模型依赖。

| 风险 | 最小验证与止损 |
|---|---|
| 版本升级或媒体滚动导致控件、日期与类型误认 | 固定首个实测版本，使用合成数据的 AX 样本，覆盖窗口错配和缺日期。缺少证据时返回部分或错误。 |
| 本机数据被普通 Agent 的路由或原始日志上传拿走 | 用两类独立合成标记检查查询、结果和异常，并在普通会话开启 `dsh_session_log` 后发起下一轮模型请求。检查模型文本、原始日志、会话导出、桥接诊断与日志都无敏感标记。重载插件、窗口切换、桥断开、显式提交、错误均需复现。隔离证据缺失时阻塞发布。 |
| 模型遗漏或虚构来源 | 逐条提供证据 ID，校验输出引用。将关键事实只存在于图片的正例、无关图片的反例和损坏图片列入验收。 |

## 4. 兼容性

插件在具有可信本机 Desktop 发送方的 macOS 上显式加载。普通会话和既有 CUA 工具继续走原有路径。PRD 的界面原型需在复评确认后同步为独立输入与结果界面。确需持久化时另行评审新增记录的解码、事件与两套 SDK 路径。

## 5. 实施任务与验收

| 任务 | 拟变更文件或现有落点 | 前置依赖 | 完成条件 |
|---|---|---|---|
| T01 文字验证与读取 | 新 `packages/experimental/wechat-search/src/wechat-reader.ts`；现有 CUA 测试与探测入口 | 受控私聊和群聊 | 正例、空结果、时间边界及覆盖范围可重复，AC-01、AC-02、AC-06。 |
| T02 本机 Desktop 入口与恢复 | 新 `packages/experimental/wechat-search/src/index.ts`、`query-run.ts`、Client 对话框与 locale；现有 `apps/desktop/src/ipc.ts`、Desktop Host 私有 IPC、CUA 授权调用点 | T01、发送方绑定与专用通道评审 | 登录、授权、关闭窗口、桥接失效、取消与平台行为通过；开启普通会话日志上传的后续模型请求收不到敏感输入、错误或结果，AC-03、AC-04、AC-07、AC-08、AC-09。 |
| T03 本机 Ollama 与 Session 隔离 | 新 `packages/experimental/wechat-search/src/ollama.ts`、`private-request-log.ts`；现有子进程管理和脱离 Store 的 Session | 本机实例资格及留存规则评审 | 受限实例能跑当前本地 MLX 模型，云配置、监听被替换或模型服务不通时拒绝；检查磁盘缓存，重建准确的已发送请求，AC-07、AC-09。 |
| T04 图片链路 | 新 `packages/experimental/wechat-search/src/wechat-media.ts`；现有 `packages/experimental/cua/src/index.ts` 授权调用与捕获点 | T01、T02、T03 | 微信内选图、内存裁剪、本机推理、来源呈现全链通过；覆盖图片独有事实、视频跳过、未知日期、异常与取消，AC-05、AC-06、AC-08。 |
| T05 集成证据 | 新插件 owner-local 行为测试与按仓库规则登记的录制会话；使用 `dsh` 配置启动 | T01 至 T04 | 按 AC-01 至 AC-09 复核，补真实 macOS ↔ 微信 ↔ Ollama 冒烟，无用户私聊进入测试资源。 |

复评按 P0-01 本机入口与日志隔离、P0-02 受控 Ollama、P1 图片与留存的顺序进行。下一个验证里程碑先用合成文字走通本机入口、授权与实际模型请求，再跑合成微信图片。当前探测支持受控实例内的合成 MLX 正例；普通会话日志隔离、真实微信预览代次及实际磁盘缓存仍为后续验收项。
