# Saving and film audit — 2026-11-08

Scope: installed-version source 0.6.102 (local build checkout). No user film files changed. Browser tests use isolated fixtures, not the installed Electron application. This is an audit, not a certification of all functionality.

## Verified
- Existing Node suite passed (`npm run test:brief`).
- Five focused browser tests passed: delayed film opening, synthetic 100 scenes/1000 shots, Progress/Edit/Story switching, background script completion across tabs, immediate character-picture removal.
- Four Documents film folders each contained six readable JSON/films data files (24 total), and all had script.md. This checks parsing, not semantic correctness or every referenced media file.
- Synthetic storyboard displayed in 209 ms after mocked data delivery in the focused run; real media loading and disk scanning are not measured.

## Confirmed gaps
1. High: Story idea/generated draft is memory-only. An isolated browser probe wrote an idea, generated a mocked script, then reloaded. Before reload the script existed; afterward idea was empty and script editor count was zero. The auto-save preference was enabled in storage, but MovieEditor does not pass recovery into FilmBoard and the run-state map has no disk persistence. This reproduces renderer-reload loss, not an installed-app crash test.
2. High: close protection omits story drafts. MovieEditor reports only assembly dirty/busy state; FilmBoard's story/new-film state does not reach App's close check. FilmBoard tellBusy also excludes story/new-film writing states. Verified by code tracing, not a destructive real-app closure.
3. Misleading crash message: src/main.jsx says 'Nothing was lost' and suggests reloading, although unsaved story drafts can disappear on reload. Do not promise data safety without confirming recovery.
4. Resilience: FilmBoard's model discovery calls desktop.executeHttp without checking the capability. Multiple browser fixtures with a partial bridge crash the whole page. Installed preload normally provides this method; these failures do not establish a production desktop crash.
5. Test coverage drift: older browser checks expect File with a dropdown glyph, old Settings/Picture edit names, and ComfyUI navigation in Studio. Current UI moved or renamed these. Preserve behavioral assertions when bringing tests up to date; do not merely weaken them.

## Further code-review risks (not reproduced)
- film-board-read updates one global boardRoot after an asynchronous read. Out-of-order reads may change the backend save destination even when the UI ignores a stale response. Needs a concurrency regression with two films.
- saveBoardNotes renames the existing file before writing the replacement. A write failure can leave only the .prev file. Needs disk-failure recovery tests; character/details writes already use a temporary replacement file.

## Recommended next work
1. Durable per-film story/new-film drafts respecting the user's optional recovery preference; visible saving failures and restore behavior.
2. Include draft changes and active writing in close protection; cancellation and failed saves must keep the app open.
3. Honest crash/recovery wording and guarded optional model discovery.
4. Two-film save isolation and interrupted-save tests.
5. Refresh obsolete browser fixtures/selectors, then repeat full UI checks, including installed Electron behavior. No live paid generation or GPU render was started.

## Follow-up fixes in 0.6.103
- Optional recovery and explicit local draft saving implemented; reload regression now passes.
- Film draft dirty and running state wired to close handling; normal project Save also keeps film draft recovery. The separate Save script action still exports the screenplay.
- Chat hides the shot drawer with its edit state retained, restoring it when Chat closes; regression passes.
- Optional model discovery guarded and crash wording corrected.
- Standalone flow film links no longer lose to an empty project link; the original linked-film regression passes.
- Current toolbar tests pass at 1024/1400/1920; current Light and Dark theme persistence and guide search pass.
- Node suite and production build pass. Full legacy UI audit after initial fixes: 16 passed, 17 failed. Subsequent standalone-link fix passed its targeted test; do not describe the complete legacy suite as green.
- Tests use browser fixtures. Live paid generation, all media files and installed Electron close behavior were not exercised. User film files were not altered. Backend concurrent-film selection and interrupted notes writes remain follow-up risks, not reproduced defects.
