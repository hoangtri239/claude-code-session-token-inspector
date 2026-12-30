# Claude Code Session Token Inspector

### by **viettel.trihm** · crafted by **Hoàng Minh Trí**

**Where did your Claude Code tokens go?** This extension shows the context size, prompt-cache state and estimated cost of every session, every prompt and every API call, right inside VS Code.

**Free · runs locally · no account, no API key, no telemetry**

![The Session Token Inspector panel inside VS Code](docs/images/overview.png)

## Why you might want it

Claude Code sends the whole conversation with every request. A long session gets slower to reason about and more expensive on each step, and an expired prompt cache has to be written again. This extension puts those numbers in front of you, so you know when to compact, when to start a fresh session, and which prompt was the expensive one.

## Features

### 1. Live status bar for each session

Every active session gets its own item: context size, minutes the cache stays warm, and the cost of the last prompt. The item turns **yellow** at 250k tokens and **red** at 300k (both adjustable). Hover it for the full breakdown.

![Status bar tooltip with model, context, cache and cost breakdown](docs/images/status-bar.png)

| You see | It means |
|---|---|
| `108k` | Tokens in the current context |
| `42m` | Minutes before the prompt cache expires |
| `cold +$1.11` | Cache expired: extra cost of writing it again on your next prompt |
| `$0.11 (2 calls)` | Cost and number of API calls of the last prompt |

### 2. Cost and context, prompt by prompt

Stacked bars split each prompt into cache read, cache write, output and input. The line chart shows how the context grows and where `/compact` cut it back. Click a bar to drill in.

![Cost per prompt and context per prompt charts](docs/images/charts.png)

### 3. Every API call behind a prompt

Which tool ran, how long it took, how large its result was, and what that call cost.

![Table of API calls with tools, tokens and cost](docs/images/api-calls.png)

### 4. Quick list from the Command Palette

Run **viettel.trihm: Cost per Prompt** to search your prompts by cost without opening the panel.

![Quick pick list of prompts with their cost](docs/images/cost-per-prompt.png)

## Getting started

1. Install the extension.
2. Open the folder where you use Claude Code.
3. Run Claude Code as usual. Sessions appear on the right side of the status bar within a few seconds.
4. Click a session to open the inspector.

![Welcome message and status bar after installing](docs/images/welcome.png)

## Commands

| Command | What it does |
|---|---|
| `viettel.trihm: Open Session Inspector` | Open the dashboard |
| `viettel.trihm: Cost per Prompt` | Searchable list of prompts and their cost |
| `viettel.trihm: Refresh Sessions` | Re-read the logs |
| `viettel.trihm: About the Author` | Version and contact |
| `viettel.trihm: Email the Author` | Write to me |

## Settings

| Setting | Default | Description |
|---|---|---|
| `trihmInspector.scope` | `workspace` | `workspace`: sessions of the open folder. `all`: every project. |
| `trihmInspector.warnTokens` | `250000` | Yellow threshold |
| `trihmInspector.dangerTokens` | `300000` | Red threshold |
| `trihmInspector.showMinutes` | `180` | Hide sessions idle for longer than this |
| `trihmInspector.maxSessions` | `4` | Sessions shown in the status bar |
| `trihmInspector.projectsDir` | empty | Claude Code log folder, if not `~/.claude/projects` |

## How the numbers are calculated

The extension reads the usage figures Claude Code writes to `~/.claude/projects/**/*.jsonl` and multiplies them by [Anthropic's list prices](https://platform.claude.com/docs/en/about-claude/pricing), checked on **2026-12-30**. It covers the 1-hour and 5-minute cache writes and the long-prompt tier of Haiku 5.5. A model newer than the price table is priced like its closest sibling and marked as estimated.

**Costs are estimates, not an invoice.** If you use a Claude subscription you do not pay per token; read the figures as a measure of weight. Not included:

- `/compact` summarisation calls (not written to the log)
- subagent logs stored in separate files
- batch, fast mode and data residency price adjustments

## Privacy

Everything stays on your machine. The extension only **reads** Claude Code log files. It makes no network requests, collects nothing and stores no credentials. The only outbound action is opening your mail app when you click **Email the Author**.

## Requirements

VS Code 1.80 or later, and Claude Code. Developed and tested on Windows.

## About the author

![About dialog of the extension](docs/images/about.png)

**Hoàng Minh Trí** · **viettel.trihm**
📧 [hoangtri239@gmail.com](mailto:hoangtri239@gmail.com)

Bugs, ideas, or a model price that looks off? Email me. If the inspector saved you some tokens, a rating on the Marketplace helps others find it.

---

© 2026 Hoàng Minh Trí (viettel.trihm) · MIT License

*An independent personal project. It is not affiliated with, endorsed by or sponsored by Anthropic or Viettel. "Claude" and "Claude Code" are trademarks of Anthropic.*
