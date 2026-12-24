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

### Test from a source checkout

Use macOS with WeChat, Xcode Command Line Tools, Node.js 26.13.1 and pnpm 11.28.5. Keep the full checkout, including the hidden `.agents/` directory. The runner checks for Ollama 0.40.25 at `/Applications/Ollama.app`. Install a local vision model first. The default tag is `qwen3.8:27b-mlx`. Run these commands from the repository root.

```sh
pnpm install
pnpm --filter @deepseek-ai/dsh-desktop exec install-electron
printf '%s\n' "$PWD/packages/experimental/wechat-search"
DSH_WECHAT_SEARCH=1 pnpm run dev:desktop
```

1. Enable Computer Use under **Plugins** in Desktop. In **Add plugin**, paste the absolute path printed above, install the package and enable WeChat search. Desktop manages its own profile. The environment variable turns off debug endpoints and does not install plugins.
2. Quit the development app completely. Run `DSH_WECHAT_SEARCH=1 pnpm run start:desktop` from the same repository root. With Computer Use selected, the launcher prepares or reuses a local signing identity. Each developer has their own key. Keep certificates and development directories private. After changing source files, rebuild with the earlier `dev:desktop` command.
3. Sign in to WeChat and open a workspace conversation. Choose **Search WeChat** from the macOS application menu. If prompted, grant Accessibility to the Computer Use helper and confirm WeChat access in the search window. Screen Recording is unnecessary. If the menu item is missing, check both plugins and the launch environment variable.
4. Choose a test chat visible in the sidebar with a departure time shown only in an order image and a text message without the answer. Substitute its name in the example below and submit in the private search window. Check image recognition progress, the time and its source. See the [acceptance plan](../../../mai-specs/999-wechat-search-summary/test/TEST_PLAN.md) for additional cases.

### Search and troubleshooting

See the [Desktop guide](../../../apps/desktop/README.md) for development directories and signing options. Queries and results travel through Desktop's private IPC and a task-owned in-memory journal.

The search dialog shows the active stage and elapsed time while a query runs. When the Computer Use provider is unavailable, **Open Computer Use** opens its entry in Plugins when available. If the entry is unavailable, Plugins shows its list. Return to the same dialog from **Search WeChat** in the application menu after enabling Computer Use. A new WeChat access grant is confirmed in a sheet attached to the search dialog, before Ollama starts. A dismissed sheet leaves the query available for retry.

Chat selection uses the observed sidebar names and current chat title, prefers an exact name, then accepts a unique match that ignores letter case. Ambiguous names require the exact spelling. Without a named chat, the reader takes up to five visible sidebar entries and flags limited coverage.

For example, enter “Search text and pictures in Travel group over the past month for the departure time.” The range includes both endpoints and applies to local message dates. A travel date on a ticket can differ from the source message date. The displayed range gives the earliest and latest observed messages.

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
