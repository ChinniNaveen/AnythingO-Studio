# Development

## Setup

```
npm ci
npm test            # node --test tests/*.test.mjs
npm run test:brief  # same tests, dots and failures only (~100 lines instead of thousands)
npm run dev         # screen only, in a browser (no desktop features)
npm start           # build and open the desktop app
```

Node 20 or newer. In a fresh checkout, Electron's install step sometimes leaves `node_modules/electron` without `electron.exe`. Run `node node_modules/electron/install.js` to fix it.

A copy run from the code uses `node_modules/electron/dist/electron.exe`, which Task Manager lists as "Electron" with Electron's icon. `scripts/name-dev-electron.mjs` (run by `npm start` and after `npm ci`/`npm install`) writes "AnythingO Studio" and `build/icon.ico` into that exe with the `rcedit-x64.exe` electron-builder downloads to its cache (`%LOCALAPPDATA%\electron-builder\Cache\winCodeSign`), the same edit the installer makes to `AnythingO Studio.exe`. It runs once per electron.exe (a `.anythingo-named` mark beside it), does nothing off Windows, and never stops the start: with no rcedit yet (no installer built on this PC) or the exe in use, it prints a line and goes on. Running `electron .` directly works too once the exe is named.

## Tests

The `tests/` folder has one suite per module, using Node's built-in runner (no extra libraries). The engine, agent, presets, schedules, plugins, accounts, HTTP, run, film pipeline and save logic are all plain modules, so they are tested without a browser.

| Suite | Covers |
|---|---|
| `workflow.test.mjs`, `flow.test.mjs` | Format checks, run order, loops, decisions, templates, running |
| `agent.test.mjs` | Model strings, reply parsing, model requests, agent runs with fake models |
| `available-values.test.mjs` | The Insert-a-value list |
| `card-fields.test.mjs` | Which boxes go on a step card's Fill in and Advanced tabs, and saving them |
| `step-details.test.mjs` | `actionsFor` and `presetsFor` |
| `http.test.mjs`, `run.test.mjs` | Real local HTTP server and real child processes |
| `plugins.test.mjs`, `chatgpt-account.test.mjs`, `google-account.test.mjs` | Key storage, hosts, budget, sign-in flows |
| `schedule.test.mjs`, `history.test.mjs`, `save-state.test.mjs`, `canvas-edit.test.mjs`, `desktop-close.test.mjs`, `ui-search.test.mjs` | Smaller modules |
| `film.test.mjs`, `film-pipeline.integration.test.mjs`, `scene-plan.test.mjs`, `movie-project.test.mjs` | Film pipeline, Scene studio and Movie editor logic |

Every test passes on Linux too (0.6.162, #175). Before, three tests failed there (*projects resolve relative paths…*, *FCPXML lists the clips…*, *EDL events follow CMX3600…*) because `resolveProject` and the timeline export read the Windows paths in them with the host's path rules. They now read a Windows path (`D:\…` or `\\server\…`) with `path.win32` on any system, so a red test on Linux is a real failure again.

**Windows test fixes (0.6.202, 18 Nov 2026).** Update now's test step stopped on three tests that only failed on Windows: a check in `tests/cut-render.test.mjs` looked for a Windows path inside JSON text, where each backslash is doubled; `tests/film-pipeline.integration.test.mjs` (it runs only where Python is set up) copied the scripts without `src/cast-kind.mjs`, which `src/shot-card.mjs` imports; and `tests/narrate.test.mjs` made its stand-in voice line from pure silence, which the Windows ffmpeg build crashes on when encoding MP3 (now a quiet tone). When writing a test, compare paths as values, never inside JSON text. **0.6.212:** two more: a test compared a resolved film folder with `/films/A` (Windows makes it `D:\films\A`; compare with `path.resolve`), and one started a script from `new URL(...).pathname` (`/D:/...` on Windows; use `fileURLToPath`). `tests/windows-safe-tests.test.mjs` now fails any test that uses `import.meta.url).pathname`.

### Screen tests (Playwright)

`tests/ui/*.spec.mjs` drive the real screens in Chromium against the Vite dev server, with a fake `window.desktop` (fixtures in `tests/ui-fixtures/`). Run them with `npx playwright test -c tests/playwright.config.mjs --trace off`. The config uses Chrome on Windows, the pre-installed Chromium in a cloud container, or `PW_CHROME`. Since 0.6.162 the Verify check runs them too (job `screen`, on Linux: 3D Studio draws with software WebGL, SwiftShader, and on GitHub's Windows machines that took 16 minutes and still timed out), because outside the check 17 of 86 had gone stale without anyone seeing it: renamed buttons (File, Settings, Guide, Plugins, Templates, Image & Video), the theme key (`flows-theme`), the Export MP4 box (#155), and the character form's Subject, Hair and Wardrobe. When you rename a button or change a screen, run them and update the test in the same PR. Screenshots go to `testInfo.outputPath(...)`, never `process.env.TEMP` (which is only set on Windows; elsewhere it wrote an `undefined/` folder into the repo).

**Screen sweep (0.6.163).** `tests/ui/screen-sweep.spec.mjs` opens every workspace and each part inside it (Image & Video, Films, 3D Studio and Sound tabs) and every top-bar window (Settings, Guide, Plugins, Templates, About) at 1280x720 and 1024x640, with a fake `window.desktop` (a Proxy: unknown calls answer `null`, `on…` calls return an unsubscribe). Each must open with no page error and no sideways scroll; named panels (`aside`/`section` with `aria-label`) must not be drawn over each other, counting anything that spills out of a panel; a window must sit inside the screen with nothing on top of its corners (`document.elementFromPoint`). It saves a screenshot of each. `tests/ui/about-update.spec.mjs` does the same for About after a failed Update now at four sizes. Add a new workspace, part or window to its lists when you make one. When a fake answer of `null` breaks a screen that the real desktop never answers with `null`, give the fake the real answer (as for `cutRun` and `sceneSettings`) rather than changing the screen.

*runs a real program, passes arguments and reports progress* can also time out on a slow machine.

**Test launches use their own profile (0.6.152, #133).** Start Studio with `--user-data-dir=<folder>` (or `--user-data-dir <folder>`) for a smoke test or an agent run: settings, the film list, update downloads and logs then go to that folder, never to the real profile. Studio sets its profile path in code (to keep the old `AnythingOFlow` folder after the rename), and Electron ignores the flag when the code sets the path, so `electron/profile-folder.cjs` reads the flag itself. Without the flag the profile is the same as before. Films and documents still go where the person chose, so point a test at a scratch film folder too. Test: `tests/profile-folder.test.mjs`.

**ffmpeg without drawtext (0.6.276).** The Linux `ffmpeg-static` binary has no `drawtext` filter. Tests that draw text with real ffmpeg check for it first and are skipped without it (`tests/cut-render.test.mjs`, `tests/animation-layer.test.mjs`, and since 0.6.276 the apostrophe-path test in `tests/safe-fs.test.mjs`), so a red test on Linux is a real failure.

The Verify check installs with `npm ci --ignore-scripts`, then runs ffmpeg-static's own download (`node node_modules/ffmpeg-static/install.js`). So the tests that render with real ffmpeg (Studio Cut export, film export, contact sheet) run there with the ffmpeg Studio ships, instead of being skipped.

### Checking the screen

- **Cloud (Linux).** Build with `npx vite build` and open `dist/` with Playwright. Or run the real Electron app under `xvfb-run` with `executablePath: node_modules/electron/dist/electron`.
  - Press Escape first to close the welcome pop-up.
  - Accept confirm dialogs with `page.on('dialog', d => d.accept())`.
- **Naveen's PC.**
  - Start the app with `--remote-debugging-port` and drive it over CDP for click-throughs and screenshots.
  - For the real window frame, capture the screen with `user32 GetWindowRect` and `CopyFromScreen`.
  - Remember the [sandbox note](architecture.md#where-data-is-stored): an app started from a session uses a test profile.

## Building and installing on Naveen's PC

**One command (from 0.6.119):** in PowerShell, from a clone of the repo on the PC:

```
powershell -ExecutionPolicy Bypass -File scripts\install-on-pc.ps1 -Branch <branch>
```

`scripts/install-on-pc.ps1` does the following:

1. Fetches the branch. It stops if the folder has local changes.
2. Runs `npm ci` and `npm run dist:installer`.
3. Stops if AnythingO Studio is open, so unsaved work is never lost.
4. Runs the setup exe with `/S`, finds the install folder (`scripts/studio-folder.ps1`) and prints the old and new version. It fails, with what to do, when the installer exits with an error or the version did not change.

Options: `-BuildOnly` (build, don't install) and `-SkipBuild` (install the newest exe in `release\`).

**Installing with Claude open (from 0.6.132, #119).** Studio ships unpacked (`"asar": false`): the app is the plain folder `resources\app\`, not `resources\app.asar`. Before, the Claude desktop app (an Electron app) kept Studio's `app.asar` open as soon as it touched a path through it, for example when folder access listed Studio's `resources` folder. Electron opens archives without delete sharing, so the installer could neither replace nor move the file, exited 2 ("Failed to uninstall old application files") and left the old version, while the old script still said it worked. Now the Claude app and Claude Code's Studio connector can stay open; only Studio itself is closed. The first install over a packed copy (0.6.131 or older) can still fail while Claude runs, because that old copy is still packed.

**Where Studio is installed.** An upgrade stays in the folder of the first install, so it is not always `%LOCALAPPDATA%\Programs\AnythingO Studio`: It can also be installed for all users: on 13 Nov 2026 Naveen's shortcuts opened `C:\Program Files\AnythingO Studio` (0.6.126), with an older per-user copy left in `Programs\Flows` (0.6.115). `scripts/studio-folder.ps1` reads the real folder from the Windows uninstall entries (all-users first), then tries Program Files and the per-user folders. `install-on-pc.ps1` upgrades an all-users copy with `/S /allusers`, which shows one admin prompt; without it the silent install makes a second, per-user copy that the shortcuts never open.

**The Windows check.** `.github/workflows/install-while-open.yml` builds the real installer and runs `scripts/check-install-while-open.ps1`: it installs, leaves a marker file, starts an Electron app that has read through the install folder (`scripts/install-holder.cjs`, standing in for the Claude app) and the connector with its input kept open, installs again, and passes only if the installer exits 0 and the marker is gone. The same test on the app packed in `app.asar` must fail, which shows that the test reproduces the real lock. It runs on pull requests that change `package.json` or these files.


**Installer (from 2026-11-01):** `npm run dist:installer` makes `release\AnythingO-Studio-<version>-setup.exe` (NSIS, per-user, no admin). Fresh installs go to `%LOCALAPPDATA%\Programs\AnythingO Studio`, while upgrades keep the first install's folder, add Desktop and Start-menu shortcuts, and register under Windows **Installed apps**. Uninstall keeps the user-data folder (settings, keys, recent files). The exe is unsigned (`signExecutable: false`), so Windows SmartScreen may warn on first run.

1. Check out `main`, then run `npm ci`, `npm test` and `npm run build`.
2. Run `npx electron-builder --win dir --x64` for an unpacked folder (`release\win-unpacked`), `npm run dist:installer` for the NSIS installer, or `npm run dist:win` for NSIS + portable + zip.
3. `.flow`, `.scene`, `.anythingo`, and `.films` files are registered per-user by the app at start-up when packaged (`electron/file-icon.cjs`). Double-clicking a file opens it in the running window via the single-instance lock.

The exe is not signed (`signExecutable: false`), so Windows SmartScreen may warn the first time.

## Branches and pull requests

Code work follows the issue-to-ship loop in [Agent pipeline](agent-pipeline.md): an issue with a *Done when* list, a plan, the change, the Verify check, then Naveen's "merge".

- `main` is what is installed.
  - Work goes on a `flows/<topic>` branch and becomes a pull request.
  - Naveen says "merge" before anything is merged.
- Only **one** Claude works on a given Flows code task at a time.
  - The cloud session writes the code, docs and pull requests.
  - The session on the PC builds, installs and tests.
  - Twice, both built the same feature at once, so whoever starts says so in the thread first.
- Never commit API keys or `.env` files. Keys go into Plugins. Tokens typed into a step are never saved.
- Every pull request updates these docs, [history.md](history.md) and the CHANGELOG.

## How to add things

- **A step type.** Add it to `STEP_TYPES` in `src/stepTypes.js`.
  - If it is a control step: add its defaults to `CONTROL_DEFAULTS` and its name to `CONTROL_ACTIONS` in `workflow.mjs`, then add a `case` in `runNode`.
  - If it has its own output dots, add them to `outputHandles` in `StepNode.jsx`.
- **An action.** Add it to `ACTIONS`, to `TYPE_ACTIONS` for the types it fits, to `validateExecution` and to `runNode`. Any new config keys must also go into `STRING_KEYS`, `NUMBER_KEYS` or `LIST_KEYS`, or saved files will reject them.
- **A generator preset.** Add it to `PRESETS` in `src/presets.js`. Add its provider to `PRESET_PROVIDERS`, and what it makes to `PRESET_MAKES`.
- **A provider with a key.** Add it to `PROVIDERS` in `electron/plugins.cjs`, with its official host and auth type.
- **An IPC channel.** Add `ipcMain.handle` in `main.cjs` and a method in `preload.cjs`. Check every argument in the handler.
- **A template.** Add `examples/<name>.flow.json` and an entry in `EXAMPLES` (and optionally `QUICK_STARTS`) in `src/examples.js`.


## Button test (0.6.78)

`scripts/ui-button-sweep.cjs` clicks every pop-up's close button and Esc on every page, alone and with the chat, and checks that no window-drag area covers a close button (Electron applies drag regions in page order, ignoring z-index). Run `npx vite build`, then `xvfb-run -a node scripts/ui-button-sweep.cjs <scratch folder>`; it writes `sweep-result-12.md` there. Synthetic clicks don't go through Windows' hit test, so the drag check is worked out from the layout.
