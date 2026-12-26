# DeepSeek Harness

English | [中文](README.zh.md)

## Assignment · WeChat search plugin

The assignment is on the [`my-ai-infra-test` branch](https://github.com/SpencerChengzg/deepseek-harness/tree/my-ai-infra-test). The plugin searches WeChat text and images in DSH on macOS. A local Ollama model summarizes matches with source message timestamps.

- **Plugin** [Setup and first search](packages/experimental/wechat-search/README.md) · [Plugin source](packages/experimental/wechat-search/src) · [Automated tests](packages/experimental/wechat-search/tests)
- **SDD artifacts** [Brief](mai-specs/999-wechat-search-summary/BRIEF.md) · [PRD](mai-specs/999-wechat-search-summary/spec/PRD.md) · [Prototype](mai-specs/999-wechat-search-summary/spec/prototype/index.html) · [Technical design](mai-specs/999-wechat-search-summary/design/TECH_DESIGN.md) · [Design review](mai-specs/999-wechat-search-summary/review/design_review.md) · [Test plan](mai-specs/999-wechat-search-summary/test/TEST_PLAN.md)

On an Apple silicon Mac, install WeChat, Xcode Command Line Tools, Node.js 26.13.1 and pnpm 11.28.5. Follow the plugin setup guide to prepare Ollama 0.40.25 and `qwen3.8:27b-mlx`, then run these commands.

```sh
git clone --branch my-ai-infra-test https://github.com/SpencerChengzg/deepseek-harness.git
cd deepseek-harness
pnpm install --frozen-lockfile
pnpm --filter @deepseek-ai/dsh-desktop exec install-electron
printf '%s\n' "$PWD/packages/experimental/wechat-search"
DSH_WECHAT_SEARCH=1 pnpm run dev:desktop
```

In DSH **Plugins**, enable Computer Use, then add and enable WeChat search using the printed absolute path. Quit DSH with ⌘Q, then check the plugin and restart from the repository root.

```sh
pnpm --filter @deepseek-ai/dsh-wechat-search run verify:local
DSH_WECHAT_SEARCH=1 pnpm run start:desktop
```

The check uses synthetic text and an image. To verify a live search, sign in to WeChat, open a DSH workspace conversation, choose **Search WeChat** from the application menu and follow the permission prompts. Enter a chat name visible in the WeChat sidebar and a topic, then compare the result and timestamp with the original message.

## About DSH

DeepSeek Harness (`dsh`) is an open-source agent harness developed by [DeepSeek AI](https://deepseek.com).

It is built on an **everything-is-a-plugin** architecture and powered by [Cordis](https://github.com/cordiverse/cordis), whose design is described in [_A Programming Paradigm for Spatiotemporal Composability_](https://arxiv.org/abs/2608.25512).

Documentation: [https://deepseek-harness.github.io/deepseek-harness/](https://deepseek-harness.github.io/deepseek-harness/)

## Developer preview

DeepSeek Harness is in _developer preview_ and iterating rapidly. **THERE WILL BE COMPATIBILITY-BREAKING CHANGES.**

Review the [safety notice](SAFETY.md) before running the project.

## Run

### Run from `npm`

Install `Node.js`, then run:

```sh
npx @deepseek-ai/dsh web
```

The command starts the Web UI at `http://127.0.0.1:3080` by default and opens it in the default browser for a local launch. An SSH launch only prints the host URL because the SSH client or editor owns the local forwarded address. Pass `--no-open` to run the server without opening a browser. See [Web UI guide](docs/user/guide/index.md).

### Run from source

To run from a repository checkout:

```sh
git clone https://github.com/deepseek-ai/deepseek-harness.git
cd deepseek-harness
pnpm install
pnpm run build
pnpm dsh web
```

`pnpm run build` prepares the repository artifacts. `pnpm dsh web` uses those built artifacts without rebuilding.

## Community and support

- Submit feedback or bug reports through [GitHub Discussions](https://github.com/deepseek-ai/deepseek-harness/discussions).
- Add the [`dsh-plugin`](https://github.com/topics/dsh-plugin) topic to your plugin repository for discoverability.
- Join <a href="https://discord.gg/4MrtZUhpxg">DeepSeek Harness Discord community</a>.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Development

Start with the [development guide](docs/development.md) and [architecture documentation](docs/architecture.md).

`pnpm run dev:web` builds, serves, and rebuilds client bundles on source edits in one terminal, and `make help` lists the matching Make targets for Web and Desktop; the guide's application commands section owns the full table.

For agents, follow [AGENTS.md](AGENTS.md).

## Citation

```bibtex
@misc{deepseek-harness2026,
  title={DeepSeek Harness: Everything is a Plugin},
  author={DeepSeek-AI},
  year={2026},
  publisher={GitHub},
  howpublished={\url{https://github.com/deepseek-ai/deepseek-harness}},
}
```

## License

[MIT](LICENSE)

Third-party dependencies and their licenses are disclosed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
