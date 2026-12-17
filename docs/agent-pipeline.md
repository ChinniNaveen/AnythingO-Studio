# Agent pipeline: issue to shipped change

How a change to Flows goes from an idea to `main` when an agent (Claude Code) does the work. It follows the "Harness · Loop · Graph" idea: the route each change takes (graph), the retry loop inside it, and the checks around every run (harness). The reason for all of it: an agent can pass every test and still not fix the issue, so "finished" is defined by the issue's **Done when** list, not by green tests alone.

## The route

| Stage | What happens | Where it lives |
|---|---|---|
| Issue | The five-question brief: **Goal and why**, **Done when** checks, what to leave alone, **Show me** (in-between results to see), **Self-check** (what the agent checks before reporting), plus size | `.github/ISSUE_TEMPLATE/task.yml` |
| Plan | Files, docs page, how each check will be proven, posted as an issue comment. Large issues are split first | `.claude/skills/ship-issue/SKILL.md` |
| Build | Branch from `main`, write the failing test first, then the fix | same skill |
| Verify | `npm test`, each Done when check with evidence, self-review of the diff, docs. Stops on success, after 3 rounds, or on a stall (two rounds with no progress), then a draft PR and a report. Tests are never changed to make them pass | same skill, then the Verify check |
| Ship | Pull request with `Closes #N` and the ticked Done when list. Naveen says "merge". The PC session builds and installs | `.github/pull_request_template.md`, [development.md](development.md) |

## The harness

- **Instructions and memory.** `CLAUDE.md` (project rules), `AGENTS.md` (the same rules for Codex, Gemini, Cursor and other agents), the `ship-issue` skill, and the project memory in Claude.
- **Guard hook.** `.claude/hooks/guard.mjs`, run before every Bash command by `.claude/settings.json`. It blocks: a push to `main` or `master`, a plain `--force` push (`--force-with-lease` is allowed), `--no-verify`, `git add` of a `.env` or `.pem` file, and `gh pr merge`. A blocked command returns exit code 2 and the reason goes back to Claude.
- **Checks now (0.6.183, #203).** GitHub's free Actions minutes ran out on 14 Nov 2026, so the Verify workflow below runs **only when started by hand** (Actions > Verify > Run workflow). The checks that count: the agent runs `npm test` (after `node node_modules/ffmpeg-static/install.js` in a fresh cloud container, else the 4 narrate tests fail for want of ffmpeg), the screen tests it touched, `npm run build` and `node scripts/check-pr.mjs` on its branch, merged with the latest `main`, before the PR; then Update now on Naveen's PC runs the tests on Windows before it builds, and installs nothing if one fails. To go back to automatic runs, put back the `pull_request` and `push` triggers in `verify.yml`.
- **Verify check.** `.github/workflows/verify.yml`, on every pull request and push to `main`, on `windows-latest` with Node 22:
  - `npm ci --ignore-scripts` (skips the Electron download; the tests don't need it), `npm test`, `npm run build`.
  - On pull requests, `scripts/check-pr.mjs`: `CHANGELOG.md` and `docs/history.md` changed; a code change also changes a `docs/` page; the version didn't go down; the description has a `## Done when` section with every box ticked; any existing test that was changed or deleted is explained under `## Tests changed`. The check runs again when the description is edited, because re-running an old run keeps the description it started with.
  - Windows because Flows ships on Windows and three tests use Windows paths.
- **Web UI skill.** `.claude/skills/modern-web-guidance/` (and the same files in `.agents/skills/` for Codex and other agents): Google Chrome's Modern Web Guidance (Apache-2.0, guides CC-BY 4.0), added in #141. For work on Studio's screens the agent searches it (`npx -y modern-web-guidance@1.0.0 search "<2-5 words>"`), retrieves the matching guide and follows it, so it uses `<dialog>`, popovers, anchor positioning, view transitions and CSS animation instead of hand-made JS. It is pinned to npm 1.0.0 and only that command is allowed in `.claude/settings.json`; `DISABLE_TELEMETRY=1` there stops it sending search queries to Google. Studio runs only in Electron 38 (Chromium 140), so the browser-support line in `CLAUDE.md` and `AGENTS.md` says no fallbacks or polyfills. Only `SKILL.md` is copied: the guides come with the npm package. `UPSTREAM.md` says how to update it; `tests/web-guidance-skill.test.mjs` keeps both copies equal and pinned.
- **Reviewer.** `.claude/agents/issue-reviewer.md`, a read-only subagent that checks the diff against the Done when list only (no style comments) and answers BLOCKING or APPROVE. It is told to be the harsh reviewer and to check the issue's Self-check and Show me, because a builder's first review is too kind (Ethan Mollick, 2026; Knowledge base `ai-agents/checked-ethan-mollick-agent-methods-2026-11-19.md`). It is never the only gate: the Verify check and Naveen's merge still decide.
- **Trace.** Issue → plan comment → pull request (`Closes #N`) → Verify run → `history.md` entry.
- **Rollback.** A pull request that reverts the merge commit, through the same check, and the previous installer.

## Where this comes from

It follows the "Harness, Loop and Graph" article Naveen shared on 2026-11-07. What it takes from it: the issue is a contract with a clear "done"; `CLAUDE.md` is a short map into `docs/`; state lives in the issue's plan comment and git, not the chat; tests and the Windows check are the sensors; rules that matter are enforced by the hook and CI, not by prose; honest stops (success, budget, stall); no editing tests to get green; no AI reviewer as the only gate (Naveen merges). It stays a single chain with one agent. The article's advice is that most coding agents should stop before fan-out and multi-agent graphs, which cost far more tokens.

Prompting follows Naveen's rule (2026-11-07): thin prompts, thick artifacts and context, thin skills. The issue is the short prompt; the issue, the plan comment and these docs carry the detail; the skill is a one-screen checklist that points here.

When the model changes, try taking pieces of this away one at a time and see whether the results get worse; anything that no longer helps can go.

## Cost

Everything here is free. The repo is private, so the Verify check uses GitHub's free Actions minutes (2,000 a month; Windows minutes count double). One run takes a few minutes. Without a payment method on the GitHub account, Actions stop at the limit rather than charge.

The agent is Claude Code in Naveen's Claude projects (his plan), not the paid Claude Code GitHub Action or an API key. Codex and Grok are left out because they need paid accounts. The PC's Claude Code CLI is signed in with an API key, so it is not used for this without Naveen's OK.

## Changing it

The rules in `scripts/check-pr.mjs` and `.claude/hooks/guard.mjs` are tested in `tests/agent-pipeline.test.mjs`. To make the Verify check required before merging, add it under the repository's Settings > Branches > branch protection for `main` (needs GitHub Pro for a private repo; without it the check still runs and shows red or green).
