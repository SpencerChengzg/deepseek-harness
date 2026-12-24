---
description: "在 macOS Desktop 中用本机模型搜索带日期的微信记录。"
kind: "package-bundle"
---

# 微信搜索

[English](README.md) | 中文

## 概述

可安装的 macOS Desktop 插件包。它搜索微信聊天记录，并通过独立的本机 Ollama 进程总结带日期的文字和导出的原图。Desktop Host 加载插件后，应用菜单会显示专用对话框的入口。

## 目录

- [使用本包](#use-this-package)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

<a id="use-this-package"></a>
## 使用本包

### 从源码运行微信搜索

微信搜索通过 DSH 的 macOS 应用菜单打开。已有本仓库的开发环境和默认模型时，可直接从第 2 步开始。所有命令都在完整仓库根目录执行，保留隐藏目录 `.agents/`。

#### 1. 准备本机模型

默认 [MLX 模型](https://ollama.com/library/qwen3.8:27b-mlx) 使用 Apple 芯片。安装微信和 [Ollama 0.40.25](https://github.com/ollama/ollama/releases/tag/v0.40.25)，将 Ollama 放入“应用程序”。插件严格检查服务版本。在终端 A 启动下载用的服务。若已有服务占用端口，先退出 Ollama。

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS="$HOME/.ollama/models" /Applications/Ollama.app/Contents/Resources/ollama serve
```

在终端 B 下载并检查模型。确认输出包含 `vision` 后，在终端 A 按 Ctrl+C 停止服务。插件查询时会自行启动本机进程。

```sh
ollama_bin=/Applications/Ollama.app/Contents/Resources/ollama
OLLAMA_HOST=127.0.0.1:11434 "$ollama_bin" pull qwen3.8:27b-mlx
OLLAMA_HOST=127.0.0.1:11434 "$ollama_bin" show qwen3.8:27b-mlx
```

#### 2. 安装依赖并启动 DSH

使用 Node.js 26.13.1 和 pnpm 11.28.5。若缺少 Xcode 命令行工具，执行 `xcode-select --install` 并完成安装。若缺少 pnpm，执行 `npm install -g pnpm@11.28.5`。

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @deepseek-ai/dsh-desktop exec install-electron
printf '%s\n' "$PWD/packages/experimental/wechat-search"
DSH_WECHAT_SEARCH=1 pnpm run dev:desktop
```

#### 3. 在 DSH 启用插件

首次使用时，在「插件」中启用 Computer Use。点击「添加插件」，粘贴上面打印的绝对路径，确认安装并启用「微信搜索」。保留默认模型配置即可。`DSH_WECHAT_SEARCH=1` 只关闭调试端口，安装和启用由 DSH 插件页管理。

用 ⌘Q 完全退出 DSH，再执行下面的命令。启动脚本会为已启用 Computer Use 的开发环境自动准备或复用本机签名。每位开发者使用自己的密钥。以后可直接用此命令启动，源码改动后用第 2 步的 `dev:desktop` 命令重新构建。

```sh
DSH_WECHAT_SEARCH=1 pnpm run start:desktop
```

#### 4. 验证插件和实际搜索

在另一个终端中使用相同的 `DSH_HOME` 设置运行自检。默认无需设置该变量。

```sh
pnpm --filter @deepseek-ai/dsh-wechat-search run verify:local
```

自检读取 DSH 开发配置，检查两个插件是否已选用，导入构建好的微信搜索包，并用默认模型识别测试文字和图片。成功时依次显示 `OK: Both plugins selected`、`OK: text` 和 `OK: image`。缺少配置或插件时回到第 3 步，模型不可用时核对第 1 步的版本和标签。自检不访问微信，也无法确认运行中的 DSH 已加载插件。

1. 登录微信，打开 DSH 工作区会话。在 macOS 应用菜单中选择**搜索微信**。能打开搜索窗口即表示 DSH 已加载插件。缺少入口时检查第 3 步的启用状态和启动命令。
2. 选择微信侧栏可见的聊天，在搜索窗口提交“在【聊天名称】里查找与【主题】相关的文字或图片。”将括号内容替换为自己的聊天名称和已知主题。
3. 按提示在 macOS「系统设置 → 隐私与安全性 → 辅助功能」中允许 Computer Use 辅助程序，并在搜索窗口确认微信访问。这两项授权需要本人操作，无需屏幕录制权限。
4. 核对结果中的内容和来源时间。测试图片时选一张可以打开的原图，确认窗口显示图片识别进度和图片检索状态。模型可能误读数字，时间和编号请对照原图核实。更多场景见[业务测试计划](../../../mai-specs/999-wechat-search-summary/test/TEST_PLAN.md)。

### 查询与排查

开发环境目录和签名选项见 [Desktop 说明](../../../apps/desktop/README.zh.md)。查询和结果通过 Desktop 专用进程间通信和任务内存日志处理。

搜索期间，对话框会显示当前阶段和等待时间。电脑操作不可用时，点击**打开 Computer Use**可直接打开其插件详情。详情不可用时，应用会显示插件列表。启用 Computer Use 后，从应用菜单再次打开**搜索微信**即可回到原对话框。需要新授权时，系统会在 Ollama 启动前从搜索窗口弹出微信访问确认。关闭确认框后，原查询仍可重试。

选择聊天时核对可见列表名称和当前聊天标题，优先使用精确名称，其次接受唯一的忽略字母大小写匹配。名称有歧义时需要输入精确拼写。未指定会话时，插件最多读取侧栏前五项并标明覆盖有限。

查询可以加上时间范围，按本地消息日期筛选，包含首尾两天。结果标注的起止日期只表示读到的最早和最晚消息。

读取失败时，对话框显示当前操作、原因和恢复建议，并在可用时标明目标聊天和诊断码。图片处理分别报告打开预览、另存为、选择目录、保存和解码、本机识别这五个步骤的故障，不显示原生错误原文。重新提交会清除旧提示、汇总和来源。

macOS 的窗口列表省略标题时，插件通过已授权的辅助功能信息核实主窗口和聊天记录窗口。英文界面的群聊记录窗口标题可能附带成员数。插件滚动读取未筛选的聊天记录，将带日期的消息分批交给本机模型，相邻批次保留部分共同消息。对话框显示读到的日期范围，分别列出已安排、已完成、已取消和待确认的事件，并标注来源消息的时间。

`wechat-search` 配置项包括 `model`（默认 `qwen3.8:27b-mlx`）、单次模型请求的新消息上限 `maxMessages`（默认 30）、每个会话向前滚动的次数上限 `maxHistoryPages`（默认 32）和 `requestTimeoutMs`（默认 120000）。模型配置使用已安装的本机模型标签。Desktop 单次查询总时限为 180 秒，包含所有模型请求和微信操作。

<a id="model-experience"></a>
## 模型体验

### 私有聊天记录分析

#### 模型看到的内容

独立的 Ollama 进程接收查询、带日期的消息、JSON 证据，以及通过微信保存面板导出到任务专用临时目录的原图。图片识别后删除导出文件，图片不会进入附件存储或普通工作区 Session。模型提取日期区间，分批识别相关记录，再合并指向同一事件的结果。Host 核对所有引用都出自发给模型的消息。标记为已完成的事件还需提供原文，并由一次单独的模型请求确认原文直接说明事件已完成。只有引用消息明确点名执行人时，对话框才显示其姓名。

#### Token 影响

每次分析请求最多包含 `maxMessages` 条新消息，以及少量上一批消息。最终复核接收候选记录和有限的来源摘录。

#### KV 缓存影响

独立进程只服务本次查询，模型缓存留在本机并随进程释放。搜索消息不会发给工作区模型，也不会进入工作区会话。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 读取范围限于可见会话。未指定起始日期、未读到指定起始日期或无法验证相邻页面连续时，结果会标记覆盖不完整。
- 微信的部分第一人称消息没有提供发言人信息，找到事件时仍可能无法核实人员。
- 插件在已核实的聊天记录窗口选择带日期的图片消息，打开原图，通过微信保存面板导出并交给本机模型识别。原图过期或保存控件不受支持时可能无法取得图片。该流程不需要屏幕录制权限。同一聊天按分钟避免重复导出，同一分钟的多张图片可能漏读。已检索图片只说明至少一次图片识别返回了可解析结果。
- 若取消或超时后微信仍保留保存面板、预览或聊天记录窗口，请先关闭这些窗口，再回到原查询重试。
- 商业模型和文件搜索超出本预览的范围。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作备注，点击展开</summary>

暂无。

</details>
