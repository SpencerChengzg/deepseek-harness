# DeepSeek Harness

[English](README.md) | 中文

## 作业入口 · 微信搜索插件

作业分支为 [`my-ai-infra-test`](https://github.com/SpencerChengzg/deepseek-harness/tree/my-ai-infra-test)。插件在 macOS 版 DSH 中搜索微信聊天文字和图片，用本机 Ollama 汇总结果，并标注来源消息的时间。

- **插件成果** [安装与首次查询](packages/experimental/wechat-search/README.zh.md) · [插件源码](packages/experimental/wechat-search/src) · [自动化测试](packages/experimental/wechat-search/tests)
- **SDD 过程文档** [作业概述](mai-specs/999-wechat-search-summary/BRIEF.md) · [产品需求](mai-specs/999-wechat-search-summary/spec/PRD.md) · [交互原型](mai-specs/999-wechat-search-summary/spec/prototype/index.html) · [技术设计](mai-specs/999-wechat-search-summary/design/TECH_DESIGN.md) · [设计评审](mai-specs/999-wechat-search-summary/review/design_review.md) · [测试计划](mai-specs/999-wechat-search-summary/test/TEST_PLAN.md)

在 Apple 芯片 Mac 上安装微信、Xcode 命令行工具、Node.js 26.13.1 和 pnpm 11.28.5。按插件安装说明准备 Ollama 0.40.25 和 `qwen3.8:27b-mlx`，再运行以下命令。

```sh
git clone --branch my-ai-infra-test https://github.com/SpencerChengzg/deepseek-harness.git
cd deepseek-harness
pnpm install --frozen-lockfile
pnpm --filter @deepseek-ai/dsh-desktop exec install-electron
printf '%s\n' "$PWD/packages/experimental/wechat-search"
DSH_WECHAT_SEARCH=1 pnpm run dev:desktop
```

在 DSH「插件」中启用 Computer Use，用上面打印的绝对路径添加并启用「微信搜索」。按 ⌘Q 退出 DSH，再从仓库根目录执行自检并重启。

```sh
pnpm --filter @deepseek-ai/dsh-wechat-search run verify:local
DSH_WECHAT_SEARCH=1 pnpm run start:desktop
```

自检使用合成文字和图片。要验证真实搜索，请登录微信，打开 DSH 工作区会话，从应用菜单选择**搜索微信**，按提示授权。输入微信侧栏可见的聊天名称和主题，核对结果与原消息的内容及时间。

## DSH 项目简介

DeepSeek Harness（`dsh`）是由 [DeepSeek AI](https://deepseek.com) 开发的开源 agent harness（智能体框架）。

它构建于**一切皆插件**的架构之上，由 [Cordis](https://github.com/cordiverse/cordis) 驱动，其设计参见论文 [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512)。

文档：[https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## 开发者预览

DeepSeek Harness 处于 _开发者预览_ 阶段，正在快速迭代。**未来将出现破坏兼容性的变更。**

运行本项目前，请阅读[安全说明](SAFETY.zh.md)。

<a id="run"></a>

## 运行

### 通过 `npm` 运行

安装 `Node.js`，然后运行：

```sh
npx @deepseek-ai/dsh web
```

该命令默认会在 `http://127.0.0.1:3080` 启动 Web UI，本机启动时还会用默认浏览器打开页面。通过 SSH 启动时只打印宿主机 URL，因为本地转发地址由 SSH 客户端或编辑器持有。传入 `--no-open` 可仅运行服务器而不打开浏览器。详见 [Web UI 指南](docs/user/guide/index.zh.md)。

<a id="run-from-source"></a>

### 从源码运行

如需从仓库源码运行：

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

`pnpm run build` 会准备仓库产物。`pnpm dsh web` 会直接使用这些已构建产物，不会重新构建。

## 社区与支持

- 通过 [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions) 提交反馈或 bug 报告。
- 为你的插件仓库添加 [`dsh-plugin`](https://github.com/topics/dsh-plugin) 话题，便于被发现。
- 欢迎加入 DeepSeek Harness 企微群！扫描下方二维码填写入群问卷，小助手会定期发送入群邀请。

<table>
  <thead>
    <tr>
      <th align="center">入群问卷</th>
      <th align="center">微信公众号</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><a href="https://trtgsjkv6r.feishu.cn/share/base/form/shrcnIt5twSVdLGD52KJBckGCgg"><img src="https://cdn.deepseek.com/harness/readme/community-wecom-survey.png" alt="DeepSeek Harness 入群问卷二维码" width="180" height="180"></a></td>
      <td align="center"><img src="https://cdn.deepseek.com/harness/readme/community-wechat-official-account.png" alt="DeepSeek Harness 团队微信公众号二维码" width="180" height="180"></td>
    </tr>
  </tbody>
</table>

## 参与贡献

参见 [CONTRIBUTING.md](CONTRIBUTING.zh.md)。

## 开发

请先阅读[开发指南](docs/development.zh.md)与[架构文档](docs/architecture.zh.md)。

`pnpm run dev:web` 会在一个终端里完成构建、启动，并在源码修改时重建 client bundle；`make help` 列出 Web 与 Desktop 对应的 Make target。完整表格见开发指南的「应用命令」一节。

面向 agent：请遵循 [AGENTS.md](AGENTS.md)。

## 引用

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## 许可证

[MIT](LICENSE)

第三方依赖及其许可证见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
