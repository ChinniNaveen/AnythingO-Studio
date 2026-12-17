# Model add-ons: how a local model is described, checked and recommended

Since 0.6.193 (#225) every local model is one **add-on**: a plain record in `src/model-addons.mjs` (`ADDONS`). `src/model-catalog.mjs` builds `MODEL_PACKS` (what the installer and the Plugins page use) from the add-ons marked `ready`. The store screen (#226) and choosing between local models in Made with (#227) build on this.

## What an add-on holds

| Field | Meaning |
|---|---|
| `id`, `name` | Short id (lower-case, dashes) and the name shown |
| `job` | One of `pictures`, `edit`, `video`, `talking`, `voice`, `music` (`ADDON_JOBS`) |
| `does` | One line on what it is for |
| `files` | Each with `url`, `folder` (a ComfyUI model folder), `file`, `bytes` |
| `licence`, `page` | The licence in plain words and the page it comes from |
| `needs` | `systems` (`win32`, `darwin`, `linux`), `cards` (`nvidia`, `amd`, `intel`, `apple`), `gpuFloorGb` (below this it won't fit), `ramGb`, and for a Mac `mac: true` (no FP8 or INT8 files) and `macGb` |
| `tested` | `null`, or what we ran it on: `{ card, vendor, gpuGb, date }`. Only this can make it "Recommended" |
| `ready` | Studio can make with it today, so it is offered for download |
| `lighterOf` | The add-on it is a smaller version of (same ComfyUI graph, smaller files) |
| `sample` | Which sample picture the store shows for it (#226) |
| `makes` | What comes out: `image` or `video` (the tags on the Plugins page) |
| `testing` | An extra warning line, when there is one |

## The add-ons today

| Add-on | Job | Tested on | Offered for download |
|---|---|---|---|
| Qwen-Image 2.1 | pictures | RTX 4070, 12 GB | yes |
| Qwen-Image Edit 2511 (Q4_K_M) | edit | RTX 4070, 12 GB | yes |
| Wan 2.2 (Q5_K_M) | video | RTX 4070, 12 GB | yes |
| InfiniteTalk | talking | RTX 4070, 12 GB | yes |
| Wan 2.2 VACE Fun | video | not tested | yes (as before; Studio does not use it yet) |
| Wan 2.2, lighter (Q4_K_S, 8.7 GB a file) | video | not tested | no, until #227 |
| Wan 2.2, lightest (Q3_K_S, 6.5 GB a file) | video | not tested | no, until #227 |
| Qwen-Image Edit 2511, lighter (Q3_K_S, 9.3 GB) | edit | not tested | no, until #227 |
| Qwen-Image Edit 2511, for Mac (full-size text encoder, no FP8) | edit | not tested | no, until #227 |
| Qwen-Image, for Mac (the first Qwen-Image as GGUF Q4_K_M, 13.1 GB; needs its own graph) | pictures | not tested | no, until #227 |

The five new ones were read from huggingface.co on 17 Nov 2026 (addresses and exact sizes). Their memory floors and the Mac's 36 GB are estimates: nobody has run them. The 8 GB test is #56.

## The safety check (`checkAddon`)

An add-on is refused, with the reason in plain words, unless:

- every address is `https` on an allowed site (`ADDON_HOSTS`, today only `huggingface.co`), with no sign-in, no port, and pointing at a file in a model's own repository (`/<owner>/<repo>/resolve/<version>/<file>`), not at Spaces, datasets or any other part of the site;
- every file is a model file: `.safetensors`, `.gguf`, `.onnx`, or a `.json` / `.txt` beside it. **Not** `.pt`, `.pth`, `.bin`, `.ckpt` (those formats can carry a program), and never `.exe`, `.bat`, `.py` and the like;
- every file name is a plain name of at most 120 letters (no folders, no `..`, no name Windows keeps for devices such as `NUL`, no hidden direction marks), and is the file its address points at;
- every folder is one of ComfyUI's model folders (`ADDON_FOLDERS`); `custom_nodes` is not one;
- it says its job, licence, page, what it needs and each file's size.

An add-on never installs a ComfyUI node or any program.

The installer runs the file part of the check again (`checkFiles`) just before it downloads, so a list that skipped the check still cannot fetch anything else.

**Since 0.6.196 (#227):** a file may carry `sha256`, and then the download is checked against it before the file takes its name; a file that fails is deleted. Redirects are followed by hand, at most five, each to https on `huggingface.co`, `hf.co` or a name under them (`downloadHopOk`); anything else stops the download and names the host. The models that come with Studio have no `sha256` yet (only their size is checked); every add-on from online must have one.

## The recommendation (`recommend`)

`recommend(addon, { platform, gpu, ramGb, freeBytes })` gives exactly one of four, with one line of why. `gpu` is the card from `pickGpu` (#211).

| Says | When |
|---|---|
| **Recommended for this computer** | We ran it on this kind of card with at least this much memory, and the computer has the RAM it wants |
| **Will run, slower** | As above, but the computer has less RAM than the run wants |
| **Not tested here** | It should start, but we have not run it on this: a smaller card than ours, an AMD or Intel Arc card, a Mac, a model we never ran, or a card we could not read |
| **Won't fit** | Wrong system, built-in graphics (for picture and video models), a kind of card it does not run on, a card below the floor, FP8 or INT8 files on a Mac, video on a Mac (too slow), or a Mac with too little memory |

Beside it, `disk` says when the drive is too full ("It needs 32 GB on the drive and 12 GB is free."). `addonsFor(computer)` gives the whole list grouped by job, best first.

For the models Studio uses today the floors are the fit rule's (#209, #211; `JOB_GPU` in `src/pc-check.mjs`): 6 GB floor, 12 GB tested, and a test fails if the two disagree for any card. A card with no maker named is read as NVIDIA, as the fit rule does. On a Mac an add-on uses its own `macGb` when it has one (36 GB for the two Mac add-ons, an estimate: their files are about 30 GB) and otherwise `MAC_PICTURE_GB` (24). A full drive does not change the answer; `disk` says it separately, counting only what is still to download when the caller passes `missingBytes`. RAM is rounded to whole GB first.

Tests: `tests/model-addons.test.mjs`. `tests/fixtures/model-packs-0.6.192.json` is the list before the change; the test fails if a file, address or size of today's models changes.

## The store screen (`src/ModelStore.jsx`, 0.6.194, #226)

Plugins → **Models on this PC** shows every add-on as a card, and a model's page is laid out like an extension page.

- **The list.** `storeItems(status, computer)` joins the add-ons with what the installer says is on this computer (`model-packs-status`, which now also returns `computer: { platform, gpu, ramGb, freeBytes }`; `freeBytes` is the drive ComfyUI's model folder is on). An add-on with `ready: false` is `coming`: it is never shown as installed and has no Install or Remove, whatever the installer says. `storeFilter(items, view)` is the three buttons: All, Fits this computer (everything but Won't fit), Installed.
- **Cards** (`ModelCards`): grouped by job in `ADDON_JOBS` order, best for this computer first. Each card is an `<article>` with the job's drawing, the name (one button stretched over the card), what it does, the recommendation badge, the size and its state (Installed, to download, Stopped part way, Coming soon, Checked when ComfyUI runs). The search box and the On this PC tab filter them.
- **The pictures are drawings** (`JobArt`: one inline SVG for each job), and the screen says so in two places. No sample picture is shown that the model did not make. Real samples need outputs made on a PC with the model.
- **A model's page** (`ModelDetail`): head (drawing, name, kind, source link, the main button: Install, Carry on, Stop or Installed, and Remove), then the notes that need attention (Coming soon, the Remove question, a download that stopped), then three tabs and a side column.
  - **Details:** the recommendation with its reason and the disk line, the drawing, the licence.
  - **What you need:** graphics memory (or Mac memory), RAM, disk with the free space, systems, cards, and the files with their sizes.
  - **Changes:** the day its files and sizes were last checked against its page (`checked` on each add-on).
  - **Side column (Facts):** kind, Runs in ComfyUI, size, on this computer, for this computer, tested on, last checked, link.
- **Tabs:** `role="tablist"`; Left, Right, Home and End move and show the tab; only the selected tab is in the Tab order. The side column drops under the tabs when the page is narrower than 620px (a container query on `.store-page`).

Tests: `tests/model-addons.test.mjs` (the list, Coming soon, the disk line, the filters), `tests/ui/model-store.spec.mjs` (7: cards, filters, page, keyboard, Coming soon, the reason on a Mac, with no card and on a full drive, small and large windows in dark and light), `tests/ui/model-remove.spec.mjs` (Remove on the new page).

## The same page for online plugins and accounts (`src/StorePage.jsx`, 0.6.195, #226 part 2)

`StoreShell` is the page layout on its own: head (picture, name, the small line, one sentence, buttons), notes, tabs, and the Facts column. A tab with no content is left out, and so is a fact with no value. `ModelDetail` now uses it, and so do:

- **An online plugin** (`PluginsPanel.jsx`): **Details** lists the models it brings (`pluginGenerators(id)`, the names shown in a step) and what it costs (your own key and your spending limit; free for a tool on this computer). Under it, **What it costs** is a table from `pluginPrices(id)` (#233): one row per model of that company with its price, the day it was read, "May have changed" after 60 days and a link to the company's price page; a company whose prices we have not read has no table. **Set up** (only once installed) holds what was on the old page: Use in my flows, the API key, Sarvam's tools, Uninstall. **Changes** shows an update that is waiting and the version and notes from the plugin list (`PLUGIN_INFO[id]`: `version`, `changes`, `host`). A plugin that needs a key has **Add your key** in its head, which opens Set up. Facts: kind, makes, key, in my flows, talks to, version, Get a key.
- **ChatGPT account and Google account:** the same head and Facts; Set up appears once signed in.
- The picture is the drawing for the first thing the plugin makes (`writing`, `account` and `plugin` drawings were added).
- **Keyboard:** when a page opens the keyboard goes into it; Escape closes the page first and Plugins second; on closing, the keyboard goes back to the row or card that opened it.
- List rows say what a plugin makes in plain words (Pictures, Video, Voice and music, Writing, Sharper pictures).

Tests: `tests/plugin-page.test.mjs` (3), `tests/ui/plugin-pages.spec.mjs` (6).

Not done in part 2: the same page for ComfyUI and other tools on this PC, YouTube and the AI agents (done in part 3, below), and real sample pictures.

## The same page for tools on this PC, the AI agents and YouTube (0.6.198, #226 part 3)

Every page in Plugins now uses `StoreShell`, except **Add or change tools** (`ToolSettings`), which is a form, not a page about one thing. All pages but that one open wide.

- **ComfyUI and other tools on this PC** (`ToolPage` in `LocalTools.jsx`): the `nodes` drawing for ComfyUI (`plugin` for any other tool). The head holds its state (Running, Starting…, Stopped) and **Start** (only when Studio knows the program that starts it) or **Stop** (only when Studio started it). **Details**: what it does, Free GPU memory (ComfyUI only, while it runs), Show it here, Open in browser, Check again, and **What it costs**: free, it uses this computer's graphics card (for another tool: nothing in Studio, with no claim about the card). **Set up**: its address, when it starts, the program and arguments, and **Add or change tools**. Facts: kind, makes (ComfyUI only; nothing is claimed for someone's own tool), status, address, starts (only what is true: with Studio when set and it has a program; when a job needs it for ComfyUI only; when you press Start; or by you when Studio has no program), and a link to ComfyUI's own page. A message after Start, Stop or Free GPU memory shows as a status line under the head; an error is cleaned of Electron's "Error invoking remote method" prefix.
- **Claude Code and Codex** (`AgentPage` in `PluginsPanel.jsx`): the `agent` drawing; Install in the head, or Connected / Not connected / Working. **Details**: what to ask, Check again, what keeps you safe, and what it costs (nothing in Studio; the agent uses your own Anthropic or OpenAI plan). **Set up** appears once installed: Connect, the command to connect by hand, Uninstall. Facts: kind, made by, works (this PC only), installed, connected (once installed), last used.
- **YouTube** (`YouTubePage.jsx`): the `post` drawing; the head says Connected or Not connected and holds **Sign in with YouTube** until signed in. Tabs: **Post queue** (only once signed in, and the page opens on it), **Details** (what you get, and what it costs: free, your own Google Cloud project, about 6 uploads a day), **Set up** (the channel, the five setup steps, the audit links, Sign in again, Sign out). Facts: kind, makes, channel, waiting to post, units used today, kept. The ↑ and ↓ buttons say which Short they move. When signed in but the channel cannot be read, or when encrypted storage is missing, the reason shows under the head, whatever tab is open.

Tests: `tests/ui/store-pages.spec.mjs` (14: ComfyUI Start, Free GPU memory and Stop; a Start that fails; while it is starting; Set up; a page already running with no program; Claude Code connecting; Codex installing; YouTube signing in; the post queue in the light theme on a small laptop; signed in with a channel that cannot be read (the reason shows under the head); no encrypted storage (the reason Sign in is off shows under the head); the arrow keys and Escape; nothing scrolls sideways on any tab of the five pages at 1024 by 600 in dark and light). The stand-in desktop in `tests/ui-fixtures/models.jsx` gains `?tools`, `?youtube`, `?toolerror`, `?starting`, `?ytproblem` and `?nosafe`.

Not tested: a real ComfyUI starting and stopping, a real Claude Code or Codex connection, a real YouTube sign-in (all need Naveen's PC).

## The model list from online (`electron/model-list.mjs`, 0.6.196, #227 part 1)

More local models can be listed without a new Studio. The list is a small signed file in our own storage; the model files themselves always come from the original site when someone presses Install.

- **Where:** `MODEL_LIST_URL` (the `flows` bucket, `model-addons.json` with `model-addons.json.sig`), signed with the same key as the plugin list. Saved in the settings folder as `model-addons.json` and `model-addons.sig`. **Nothing is published there yet.**
- **Form:** `{ "format": 1, "version": <whole number>, "addons": [ ...add-ons as above... ] }`, at most 200 add-ons, at most 2 MB.
- **When it is used:** `refreshModelList` (once per Studio session, in the background) saves a list only if its signature is ours, its form is right and its version is higher than the saved one. `loadModelList` checks the saved copy again each time it is read. Any failure, or no connection, leaves the models that come with Studio and nothing else.
- **Each add-on is checked on its own** (`checkAddonList`): the safety check above, plus a `sha256` for every file. One that fails is left out with its reason and the rest are kept. An add-on that uses the id of a model that comes with Studio is refused: those change only with a new Studio.
- **Not ready.** Every add-on from online is marked `online` and `ready: false`, whatever the list says, so it is listed as Coming soon and cannot be downloaded. It becomes usable when Studio has a graph for it (the rest of #227).
- **Nodes.** `nodes: [{ name, page }]` names ComfyUI nodes the model needs; `page` must be on github.com. The store says "Needs this node in ComfyUI" with the link. Studio never installs a node.
- **Pictures.** `picture: { url, kind }` on an add-on, and on a plugin in the plugin list. `url` must be a `.png`, `.jpg` or `.webp` directly inside `PICTURE_BASE` (our bucket's `pictures/` folder); `kind` is `sample` (this model made it), `illustration` (it did not) or `logo` (its maker's logo). The store shows Sample or Illustration on the picture; a logo gets no tag and is shown whole on a white panel. The models that come with Studio carry their maker's logo at a fixed address in the same folder (`logo()` in `src/model-addons.mjs`). `StorePicture` shows the drawing first and lays the picture over it once it has loaded; if it does not load, the drawing stays. Keeping pictures between visits is left to the browser's own cache.
- **Uploading pictures:** `node tools/publish-pictures.mjs tools/store-pictures/<file>` on the PC with the Supabase key. The files and where each came from are in `tools/store-pictures/` (`SOURCES.md`). It refuses a bad name, a file over 500 KB, and a picture already online unless `--replace` is given.
- **Publishing:** `node tools/sign-model-list.mjs <model-addons.json>` on the PC with the signing key. It refuses to sign a list in which any add-on would be refused.

Tests: `tests/model-list.test.mjs` (9: nothing online, a signed list, a bad signature online and on disk, a wrong form, redirects, another site, a loop, the fingerprint, the signing tool), `tests/model-addons.test.mjs` (the refusal cases, the redirect rule, the picture rule), `tests/ui/model-store.spec.mjs` (an online model, one that needs a node, a picture that loads and one that does not).

Not done here (the rest of #227): a graph inside an add-on, and choosing between installed local models in Made with. Not tested: a real download through Hugging Face's redirects (the rule for its file servers comes from its forum and help pages, not from a run), and a real published list.

