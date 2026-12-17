# Old web patterns in Studio's screens (14 Nov 2026, #142)

Report only: no app code changed. Made with the Modern Web Guidance skill added in #141.

## How it was checked

- `DISABLE_TELEMETRY=1 npx -y modern-web-guidance@1.0.0 legacy-scan src --json` on main at c4413a3 (117 files in `src/`). The scan checks 33 guides with 35 fixed rules, about 20% of the guide catalog.
- Each finding was checked by hand against the rule's own keep/drop list.
- The scan can't see the other 80%, so `src/` was also searched by hand for the most common old pattern it skips: hand-made popups.

## Scan findings

The scan found 6, all for one guide: `ime-safe-enter-submit`. An Enter key handler that doesn't check `event.isComposing` fires while someone is still typing with an input method (Hindi, Telugu, Chinese and so on, for example Google Input Tools on Windows): pressing Enter to pick a word sends the half-typed message instead.

| File:line | Field | Verdict | Why |
|---|---|---|---|
| `src/ChatPanel.jsx:158` | chat message box (textarea), Enter sends | **Keep** | text box where people may type in an Indian language; Enter sends mid-word |
| `src/PictureEditor.jsx:290` | picture instruction box (textarea), Enter keeps | **Keep** | same: free text, Enter starts the edit |
| `src/CutEditor.jsx:334` | number field, Enter leaves the field | Drop | `type="number"`: input methods don't compose in number fields |
| `src/SceneStage.jsx:296` | metre number field | Drop | `type="number"` |
| `src/SceneStudio.jsx:717` | stage size number fields | Drop | `type="number"` |
| `src/SceneStudio.jsx:1015` | number field | Drop | `type="number"` |

Fix (guide `ime-safe-enter-submit`): add `!e.nativeEvent.isComposing` to the two kept handlers (in React the flag is on `nativeEvent`).

## Beyond the scan: hand-made popups

Studio uses no native `<dialog>`. 13 screens use `role="dialog"` on a plain `<div>` or `<section>`, with their own backdrop, Esc handling and click-outside code:

- **Real popups with a backdrop (7):** `AboutPage.jsx:44`, `FilmBoard.jsx:510` (scene, shot and character details), `MediaZoom.jsx:79`, `QuickStart.jsx:25`, `SchedulePanel.jsx:29`, `TemplateGallery.jsx:19`, `Welcome.jsx:16`. Native `<dialog>` + `showModal()` gives focus trapping, Esc, the top layer (always above everything, no z-index fights), `inert` page behind and focus return for free (guides `dialog`, `light-dismiss-a-dialog`, `prevent-page-scroll-under-modal-dialog`; `closedby="any"` is in Chromium 140).
- **Small floating panel (1):** `BoxHelper.jsx:119` (AI help next to a box) fits the Popover API with anchor positioning (`popover`, `anchor-positioning-*` guides), replacing its own position maths.
- **Full pages marked as dialogs (5):** `HelpPage.jsx:17`, `MovieEditor.jsx:25`, `PictureEditor.jsx:255`, `PluginsPanel.jsx:147`, `StudioPage.jsx:7`. These are pages, not popups, so `role="dialog"` tells screen readers the wrong thing. Use a `<main>`/`<section>` with a heading instead (guide `accessibility`).

## Follow-up issues

- #144 IME-safe Enter in the two text boxes (small).
- #145 Move the 7 popups to native `<dialog>` and BoxHelper to a popover; fix the page roles (large, split first).

Leave alone for now: anything the scan did not cover and no one has reported a problem with. Run `search` for a topic when its screen is next changed (the `CLAUDE.md` rule does this).
