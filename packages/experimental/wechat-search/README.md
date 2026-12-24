---
description: "Search dated WeChat messages from macOS Desktop with a local model."
kind: "package-bundle"
---

# WeChat search

English | [中文](README.zh.md)

## Summary

An installable macOS Desktop bundle that searches WeChat history and summarizes dated text and exported images with a dedicated local Ollama process. The Desktop shell opens a private dialog when its Host has loaded this plugin.

## Table of Contents

- [Use this package](#use-this-package)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>
## Use this package

### Run WeChat search from source

Open WeChat search from the DSH application menu on macOS. If you already have this checkout’s development environment and default model, start at step 2. Run all commands from the repository root and keep the hidden `.agents/` directory.

#### 1. Prepare the local model

The default [MLX model](https://ollama.com/library/qwen3.8:27b-mlx) uses Apple silicon. Install WeChat and place [Ollama 0.40.25](https://github.com/ollama/ollama/releases/tag/v0.40.25) in Applications. The plugin checks the exact server version. Start a server for the download in terminal A. Quit Ollama first if it already occupies the port.

```sh
OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS="$HOME/.ollama/models" /Applications/Ollama.app/Contents/Resources/ollama serve
```

Download and check the model in terminal B. Look for `vision` in the output, then press Ctrl+C in terminal A. The plugin starts its own local process for each search.

```sh
ollama_bin=/Applications/Ollama.app/Contents/Resources/ollama
OLLAMA_HOST=127.0.0.1:11434 "$ollama_bin" pull qwen3.8:27b-mlx
OLLAMA_HOST=127.0.0.1:11434 "$ollama_bin" show qwen3.8:27b-mlx
```

#### 2. Install dependencies and start DSH

Use Node.js 26.13.1 and pnpm 11.28.5. If needed, run `xcode-select --install` and finish installing Xcode Command Line Tools. If pnpm is missing, run `npm install -g pnpm@11.28.5`.

```sh
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm --filter @deepseek-ai/dsh-desktop exec install-electron
printf '%s\n' "$PWD/packages/experimental/wechat-search"
DSH_WECHAT_SEARCH=1 pnpm run dev:desktop
```

#### 3. Enable the plugin in DSH

On first use, enable Computer Use under **Plugins**. Select **Add plugin**, paste the absolute path printed above, confirm installation and enable WeChat search. Keep the default model settings. `DSH_WECHAT_SEARCH=1` only disables debug endpoints. DSH manages installation and activation through the Plugins page.

Quit DSH with ⌘Q and run the following command. With Computer Use enabled, the launcher prepares or reuses a local signing identity. Each developer uses their own key. Use this command for subsequent launches and rebuild with the `dev:desktop` command in step 2 after source changes.

```sh
DSH_WECHAT_SEARCH=1 pnpm run start:desktop
```

#### 4. Verify the plugin and run a search

Run the check in another terminal with the same `DSH_HOME` setting. Leave it unset by default.

```sh
pnpm --filter @deepseek-ai/dsh-wechat-search run verify:local
```

The check reads the DSH development profile, checks both plugin selections, imports the built WeChat search package and tests the default model with synthetic text and an image. Expect `OK: Both plugins selected`, `OK: text` and `OK: image` in order. For a missing profile or plugin, revisit step 3. For an unavailable model, check the version and tag in step 1. This check has no access to WeChat and cannot confirm that the running DSH host loaded the plugin.

1. Sign in to WeChat and open a DSH workspace conversation. Choose **Search WeChat** from the macOS application menu. An open search dialog confirms that DSH loaded the plugin. If the entry is missing, check activation and the launch command in step 3.
2. Pick a visible chat in the WeChat sidebar. In the dialog, submit “Find text or images about [topic] in [chat name].” Substitute a known topic and the exact chat name.
3. When prompted, grant the Computer Use helper access in macOS **System Settings → Privacy & Security → Accessibility** and confirm WeChat access in the dialog. Both approvals require user interaction. Screen Recording is unnecessary.
4. Compare the result and source time with the original message. For an image, choose an accessible original and check image recognition progress and search status. The model can misread digits, so verify times and numbers against the original. See the [acceptance plan](../../../mai-specs/999-wechat-search-summary/test/TEST_PLAN.md) for more scenarios.

### Search and troubleshooting

See the [Desktop guide](../../../apps/desktop/README.md) for development directories and signing options. Queries and results travel through Desktop's private IPC and a task-owned in-memory journal.

The search dialog shows the active stage and elapsed time while a query runs. When the Computer Use provider is unavailable, **Open Computer Use** opens its entry in Plugins when available. If the entry is unavailable, Plugins shows its list. Return to the same dialog from **Search WeChat** in the application menu after enabling Computer Use. A new WeChat access grant is confirmed in a sheet attached to the search dialog, before Ollama starts. A dismissed sheet leaves the query available for retry.

Chat selection uses the observed sidebar names and current chat title, prefers an exact name, then accepts a unique match that ignores letter case. Ambiguous names require the exact spelling. Without a named chat, the reader takes up to five visible sidebar entries and flags limited coverage.

An optional date range applies to local message dates and includes both endpoints. The displayed range gives the earliest and latest observed messages.

The dialog identifies the failed operation, cause, target chat and diagnostic code when available, with a recovery step. Image diagnostics distinguish opening the preview, opening Save As, selecting a folder, saving and decoding the file, and local recognition. Native error text stays private. Resubmitting clears the previous notice, summary and sources.

When the macOS window list omits titles, the reader verifies the main and history windows through authorized accessibility observations. An English group history title can include the member count. The reader scrolls the unfiltered history and passes overlapping groups of dated messages to the local model. The dialog shows the observed date range, separates planned, completed, cancelled, and uncertain events, and lists the source message times.

The `wechat-search` config fields are `model` (default `qwen3.8:27b-mlx`), `maxMessages` (default 30) for new messages per model request, `maxHistoryPages` (default 32) for older scrolls per chat, and `requestTimeoutMs` (default 120000). Model selection accepts the exact tag of an installed local model. Desktop allows 180 seconds for the entire search, including all model requests and WeChat operations.

<a id="model-experience"></a>
## Model Experience

### Private history analysis

#### What the model sees

The private Ollama process receives the query, dated messages, evidence in JSON, and original images exported through WeChat’s Save panel into task-owned temporary directories. Exported files are removed after inspection and stay outside the attachment store and ordinary workspace Session. It extracts date bounds, classifies findings from each batch, and groups candidates that refer to the same event. The Host checks each reference against the model input. A completed event also needs a verbatim message excerpt that a separate model request verifies as direct evidence of completion. The dialog shows a person only when a cited message explicitly names them as the actor.

#### Token effect

Each request includes up to `maxMessages` new messages, plus a short overlap. A final review receives candidates and a bounded set of source excerpts.

#### KV Cache effect

The private process is query-owned. Its model cache stays local and is disposed with the process. The workspace model and Session receive no search messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The reader covers visible conversations and marks gaps when it cannot reach the requested start date or cannot join adjacent pages. An unspecified start date leaves coverage incomplete.
- WeChat exposes some first-person messages without author metadata, so the dialog can show an unknown person even when the event is found.
- The reader selects dated image messages in the verified history window, opens each original, and exports it through WeChat’s Save panel for local inspection. Expired originals and unsupported export controls can prevent image retrieval. No Screen Recording permission is required. The reader avoids repeat exports by minute within a chat, so it can miss images sent in the same minute. An image search notice means at least one recognition request returned a parseable result.
- If cancellation or timeout leaves a Save panel, preview or Chat History window open in WeChat, close it before retrying the original query.
- Commercial model routing and file search are outside this preview.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
