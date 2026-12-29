# Kettu Replay

[简体中文](https://github.com/dashitongzhi/kettu-replay/blob/v0.3.3/README.zh-CN.md) · [Download v0.3.3](https://github.com/dashitongzhi/kettu-replay/releases/tag/v0.3.3) · [MIT license](https://github.com/dashitongzhi/kettu-replay/blob/v0.3.3/LICENSE)

Review failed tool calls, repeated attempts and tool choices in recent Kettu sessions. Open the original session from a finding to see what happened. Scans run on demand, entirely on your computer.

## Install and run

1. Download `kettu-replay-0.3.3.zip` from the GitHub release and extract it. You can also use the source folder containing `plugin.json`.
2. In Kettu, go to **Marketplace → Add → From a folder or file…**. Select the folder, review the permissions below and install. The plugin needs no Node.js installation, credentials or external service.
3. Open **Replay** in the sidebar. Scan the latest 20 or 80 sessions. Open **Tools** for failures or **Tool choice** for interface usage. Select a finding, then an evidence row to open its session.

Suppose a command fails twice with the same connection error, then succeeds. With three consecutive identical calls in one turn, Replay counts two failures, two retries, one possibly invalid retry and one recovery. Check the circumstances before deciding whether the retry was justified.

## How to read the results

- **Audit** compares past calls with the current global memory index and each session’s local `AGENTS.md`. Supported patterns cover delegation mode (`start_session`), `git push`, `git commit` and `npm`. A rule activates only when an instruction matches. One call can match several rules and counts once in the overview. Use the agent, turn, tool number and rule source to verify it.
- **Corrections** records the first matching correction per turn. Suggested rules, skills, evaluation examples and prompts use fixed templates. Check the original conversation before using a suggestion.
- **Tools** gives each failed call one of 13 classifications, including a separate search miss and an unknown category. Structured errors take priority. A retry must immediately follow a failure in the same turn with the same tool kind, title and complete input. Repeated, unchanged nonempty error excerpts flag a possible invalid retry. Intervening calls, cancellations, truncated inputs and search misses cannot establish one.
- **Tool choice** compares browser, desktop and device operations with the user’s stated goal and earlier completed or failed alternatives. It distinguishes requests, fallbacks, possible conflicts, cases for review and insufficient evidence. Sequence alone cannot establish that two calls had the same goal.
- **Tracked** compares new turns and newly created sessions with a saved baseline. Inconclusive rule matches are excluded. Update a baseline to start counting again. Each evidence page holds up to 40 findings, with possible recurrences first.

Rules or permissions may have changed since a session ran. A shell command records an attempt. The result and any exception to a rule still need human review.

## Permissions

| Permission | What Replay uses it for |
| --- | --- |
| `sessions.summary` | List recent, unarchived user sessions when you start a scan. |
| `sessions.content` | Read sampled conversation turns, tool inputs and bounded outputs to classify errors, retries and tool choices. |
| `memory` | Read the global index through `list_memories` only. Kettu combines memory read and write access in this permission. Replay never writes memories. |
| `files.read` | Check and read up to 64 KiB of `AGENTS.md` in each sampled session’s working directory. |

## Privacy and limits

Opening Replay does not scan conversations. A scan reads up to three pages per session, keeps the latest 12 distinct turns and reads up to five pages of the global memory index. It skips pending and cancelled calls. Long outputs use bounded excerpts from the beginning and end. Missing or truncated history can affect the results.

The plugin makes no network requests, runs no historical commands, calls no models and writes no project files. Correction excerpts stay in memory and use basic redaction, which can miss sensitive text. **Clear results** discards the scan. Choosing **Track** stores only the category, counts, timestamp, session identifiers and turn counts locally. **Clear tracking** removes all baselines.

## Develop

Use Node.js 22 or later, Git and the `zip` command. From a clean checkout, fetch the pinned SDK from the official Kettu repository and install the development dependencies.

```sh
npm run setup:sdk
npm ci --ignore-scripts
npm run package
```

This checks syntax and types, runs the synthetic session tests and validates the package before creating the ZIP in `dist/`. Run `npm run preflight` for the checks alone. Kettu Marketplace runs its own checks and review separately.
