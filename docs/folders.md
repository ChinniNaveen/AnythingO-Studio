# Folders: where AnythingO Studio keeps everything

One list of every folder and file Studio writes. The list lives in `electron/studio-folders.cjs`; `electron/main.cjs` takes its paths from there, and `tests/studio-folders.test.mjs` fails when this page, the list and the code disagree. To add a new file: add it to the list, add a row here, then use `studioPaths().in('<key>')`.

Nothing was moved when this page was written (0.6.192, #224): every name is the one Studio already used.

## The five places

| Place | What is in it | Where |
|---|---|---|
| **Settings folder** | Keys, sign-ins, your choices, update files, small caches | Windows `%APPDATA%\AnythingOFlow`, Mac `~/Library/Application Support/AnythingOFlow`, Linux `~/.config/AnythingOFlow` |
| **Documents** | New films, projects, workflows and edits, unless you pick another folder | Your Documents folder |
| **Music** | Sounds made with no film open, unless you pick another folder | Your Music folder |
| **A film's folder** | Everything that belongs to one film | Wherever the film was made |
| **Models folder** | The model files | The folder you choose in Plugins, Where models go (since 0.6.199, #228), with one subfolder per kind; ComfyUI's own model folders are still searched. Before a folder is chosen: ComfyUI's own folders (Studio asks ComfyUI where they are) |

The settings folder is still called AnythingOFlow, so settings and keys from older versions are found. Started with `--user-data-dir=<folder>`, Studio uses that folder instead (tests and agents).

## Settings folder

"Keep" says what happens if the file is deleted: **yes** means you lose something you set; **no** means Studio makes it again.

### Keys and sign-ins

| Name | What it holds | Keep | Key in the list |
|---|---|---|---|
| `plugins.json` | Your plugin keys (encrypted), which plugins are on, and the spending limit | yes | `plugins` |
| `plugins.lock` | Stops two Studio windows writing the keys at once | no | `pluginsLock` |
| `plugin-versions.bin` | Which plugin updates you accepted | yes | `pluginVersions` |
| `chatgpt-account.bin` | Your ChatGPT sign-in (encrypted) | yes | `chatgptAccount` |
| `chatgpt-host.json` | The id of this computer for the ChatGPT sign-in | yes | `chatgptHost` |
| `google-account.bin` | Your Google sign-in (encrypted) | yes | `googleAccount` |
| `youtube-account.bin` | Your YouTube sign-in (encrypted) | yes | `youtubeAccount` |
| `flows-account.bin` | Your AnythingO account sign-in (encrypted) | yes | `flowsAccount` |
| `agent-bridge-settings.json` | Whether AI agents may use Studio | yes | `agentBridgeSettings` |
| `agent-bridge.json` | The address agents connect to while Studio is open | no | `agentBridge` |
| `cut-roots.json` | The folders agents may use in Studio Cut | yes | `cutRoots` |

### Your choices

| Name | What it holds | Keep | Key in the list |
|---|---|---|---|
| `studio.json` | Studio settings | yes | `studio` |
| `folders.json` | The default folders you chose for projects, films, pictures, videos and sound | yes | `defaultFolders` |
| `recent-files.json` | The Recent list | yes | `recentFiles` |
| `tool-paths.json` | Where the voice and music tools on this computer are | yes | `toolPaths` |
| `local-writer.json` | The writing model on this computer | yes | `localWriter` |
| `sound-folder.json` | Where Sound saves its files | yes | `soundFolder` |
| `youtube-queue.json` | Videos waiting to go to YouTube | yes | `youtubeQueue` |
| `overnight-film.json` | The film Make it overnight is working on | yes | `overnightFilm` |
| `brain/` | What Studio has learned across your films (the Studio brain) | yes | `brain` |
| `chats/` | Chats that are not about a film | yes | `chats` |
| `brands/` | Your saved Studio brand kits (colours, fonts, logos and caption styles) | yes | `brands` |

### Models

| Name | What it holds | Keep | Key in the list |
|---|---|---|---|
| `models/` | One record for each model Studio installed: the files it downloaded, so Remove deletes exactly those | yes | `models` |
| `model-licences.json` | The model licences you accepted, with the date and the words shown (#226) | yes | `modelLicences` |
| `models-folder.json` | The folder you chose for models (#228) | yes | `modelsFolder` |
| `comfyui-model-paths.yaml` | Tells ComfyUI to save new models in that folder; made again from your choice | no | `comfyModelPaths` |
| `plugin-catalog.json` | The latest plugin list from online | no | `pluginCatalog` |
| `plugin-catalog.sig` | The signature that proves the plugin list is ours | no | `pluginCatalogSig` |
| `model-addons.json` | The latest list of local models from online | no | `modelList` |
| `model-addons.sig` | The signature that proves the model list is ours | no | `modelListSig` |
| `tools/music-skill/` | The music tool Studio set up | no | `musicSkill` |
| `polyhaven-models/` | Downloaded CC0 3D models from Poly Haven | yes | `polyhavenModels` |

### Updates

| Name | What it holds | Keep | Key in the list |
|---|---|---|---|
| `update-source.json` | The folder Update now builds from | yes | `updateSource` |
| `source-update.json` | How the last update went | no | `sourceUpdate` |
| `upgrades/` | Downloaded Studio installers | no | `upgrades` |

### Cache

| Name | What it holds | Keep | Key in the list |
|---|---|---|---|
| `logs/` | Logs: each tool Studio starts writes its output to a file named after the tool id (such as tool-1.log), with the two runs before as tool-1.1.log and tool-1.2.log, at most 2 MB a run (#239); and logs when Studio is started with its own folder for a test | no | `logs` |
| `film-tools/` | Short-lived files for a running job | no | `filmTools` |
| `media-lengths.json` | Remembered clip lengths, so they are not measured twice | no | `mediaLengths` |
| `chat-mcp.json` | Connection details for the chat, written each time it starts | no | `chatMcp` |
| `online-jobs.json` | Pending paid online jobs so Studio can finish or save them after a close or restart | no | `onlineJobs` |

Also in the settings folder, written by Electron and not by Studio's own code: `Local Storage/` (theme, open tabs, autosave and the other small choices listed in [architecture.md](architecture.md)), and Chromium's cache folders.

## Documents

| Folder | What it holds | Key in the list |
|---|---|---|
| `AnythingO Studio Films/` | New films, one folder each | `films` |
| `AnythingO Studio Projects/` | New projects, one folder each | `projects` |
| `AnythingO Studio Flows/` | New workflows | `flows` |
| `AnythingO Studio Cuts/` | New Studio Cut edits | `cuts` |

A film made inside a project goes into that project's `films/` folder instead.

## Music

| Folder | What it holds | Key in the list |
|---|---|---|
| `AnythingO Studio/` | Music, voices and narration made on the Sound page with no film open | `sound` |

This is in your Music folder until you pick another place on the Sound page or in Settings -> Default folders (kept in `sound-folder.json` and `folders.json`).

## Pictures and Videos

When no project is open, Image & Video saves finished pictures and videos into your system Pictures and Videos folders unless you change them in Settings -> Default folders (`folders.json`). When a project is open, those outputs go into `<project>/outputs/pictures` and `<project>/outputs/videos` instead.

| Folder | What it holds |
|---|---|
| `Pictures/AnythingO Studio/` | Pictures edited or generated on Image & Video with no project open |
| `Videos/AnythingO Studio/` | Videos generated or joined on Image & Video with no project open |

## A film's folder

Everything about one film stays in its own folder, so a film can be copied or backed up as one folder. These are the main files; this table is kept by hand, not checked by a test.

| Name | What it holds |
|---|---|
| `<film name>.films` | The file you open |
| `project.json` | The film's name |
| `flows-storyboard.json` | The storyboard: scenes, shots and what each one needs |
| `flows-board.json`, `flows-board.prev.json` | Your marks, notes and picked takes, and the copy before the last change |
| `flows-film-details.json` | The film's settings: Made with, shape, and the other choices on the film page |
| `flows-music.json`, `flows-sound.json` | The film's music and sound choices |
| `flows-overnight.json` | What Make it overnight is doing, so it can carry on after a shutdown |
| `script.md` | The script, when the film was made from one |
| `flows-generations.jsonl` | One line for every picture, clip and voice that was made |
| `run-logs/` | How each run went, with times |
| `_chats/` | Chats about this film |
| `brain/` | What Studio learned on this film |
| `07-export/` | Studio Cut edits and their exports |
| `.history/` | Up to 10 automatic local restore points per saved JSON file (projects, film details/board, Editor cuts, and 3D scenes; since 0.6.248) |

Pictures, clips, voices and music sit in the film folder too, in the folders the storyboard points at. Footage, pictures and sound brought in from elsewhere on the PC (the Editor's **Add media**, a drop on its timeline, **Check project files → Copy into project (`media/`)**, or an agent's `add_media`) are copied into the film's `media` folder (since 0.6.204, #243). An edit-only film starts with an empty `media` folder. User-initiated deletions (saved chats, converted `.sf2` soundbanks, old model-folder copies, and removed unreferenced film sound assets) move files safely to the operating system's Recycle Bin instead of permanently deleting them (since 0.6.248).

## Models

Model files go into ComfyUI's own model folders (`diffusion_models`, `unet`, `text_encoders`, `vae`, `loras` and the others). Studio asks the running ComfyUI for them (`/internal/folder_paths`), so nothing is fixed to one drive.

- **Record.** When Studio installs a model it writes `models/<id>.json` in the settings folder: the files it downloaded and their sizes. Files that were already on the computer are not in the record.
- **Remove** deletes a file only when it is in that record, sits directly in one of ComfyUI's folders for that kind of file, and is on the model's own list; plus the model's half-finished downloads (`.part`). A file another model on the computer also needs is kept and handed to that model's record. A recorded file Remove will not touch (ComfyUI no longer lists its folder, or the model's list changed) stays in the record. Files Studio did not download are never deleted, and that includes models Studio installed before 0.6.192, which have no record.
- **Half-finished downloads** keep the name `<file>.part` beside where the file will be, and Install carries on from there.

One models folder you pick yourself, shared with ComfyUI and movable to another drive, is planned in #228, with grouping the settings files into subfolders.

## The models folder (0.6.199, #228)

One folder for every model, used by Studio and ComfyUI, so nothing is downloaded twice. Code: `electron/models-folder.mjs`; screen: `src/ModelsFolder.jsx` (Plugins, under Models on this PC, and Change where models go on ComfyUI's Set up tab).

- **Choosing it.** The page lists each drive with its free space (`placesFor`): on Windows `<drive>:\AnythingO Models`, on a Mac or Linux `~/AnythingO Models`. The drive with the most free space is picked for you, but never a USB drive (models load slowly from one; marked on the page), one whose kind Windows could not tell (it may be a USB disk), or one with less than 30 GB free; a hard disk comes after an SSD. Any other folder can be chosen. A folder must be a whole path, not a drive's root, not inside the settings folder or holding it (a home folder), not ComfyUI's own folder, with no `%` or `$` in its name (ComfyUI would read those as variables), and one Studio can write to (`checkFolder`). The first Install asks for the folder if none is chosen.
- **How ComfyUI finds it.** Studio writes `comfyui-model-paths.yaml` in the settings folder: ComfyUI's own extra model paths format, with the folder as `base_path`, `is_default: true` (ComfyUI then saves new downloads there first) and one line per kind (`MODEL_KINDS`, the new names: `diffusion_models`, `text_encoders`, ...). When Studio starts ComfyUI's own Python (not a `.bat`, which may not pass it on) it adds `--extra-model-paths-config "<that file>"` to the arguments (`withConfigArg`, through `createStudio(..., { extraArgs })`); the saved arguments are not changed. ComfyUI's own `extra_model_paths.yaml` and its `models` folder are never touched, and the models already there keep working.
- **When ComfyUI is already running.** The page reads ComfyUI's folder list (`comfyUses`): using the folder, still on its old list (Restart ComfyUI, when Studio started it; it waits for the old one to close first), or started by hand (the page shows the argument to add). Install refuses while a running ComfyUI would save somewhere else, and says how to fix it.
- **Moving it** (`moveModels`). Only the model subfolders are ever moved or deleted; anything else kept in the folder stays. When the chosen folder holds models, changing it moves them (choosing refuses to just switch, even from a screen that is out of date): every file is copied (a file already there with the same size is kept, so a stopped move carries on), every size is checked, the install records (`models/`) are moved to the new paths so Remove still finds them, then Studio and ComfyUI switch. The free space is checked first. A new folder that is the old one reached another way (a link, a junction, another drive letter) is refused: real paths are compared, then a test file written in one is looked for in the other (`foldersOverlap`). A link inside the model subfolders stops the move with its name. A failure or Stop before the switch leaves the old folder in use and every file where it was. Install, Remove and choosing wait while a move runs.
- **The old copy** is saved with the choice (`oldCopy` and `oldCopies[]` in `models-folder.json`, since 0.6.249), so the offer survives closing the page or Studio, sequential moves keep track of earlier copies, and the screen cannot name an arbitrary folder. It stays until the person presses Delete the old copy and then Yes (`deleteOldCopy`): the overlap check runs again, only files also in the new folder with the same size are moved to the OS Recycle Bin, then the model subfolders left empty; anything else stays. A file ComfyUI still has open (EBUSY) is left, the page says to restart ComfyUI, and the offer stays; any other error stops with the file's name. When ComfyUI is not running, Studio also reads `models-folder.json` and saved `models/<id>.json` records offline (`offlineFolders`) so model status and removal keep working, and multi-drive installs check free space on every unique target volume.

## Empty cache and Storage & cleanup (0.6.199, #228; 0.6.249)

Settings → **Storage & cleanup** and About → This copy → **Storage & cleanup** show disk usage in three tiers (`electron/storage-manager.mjs`, IPC `storage-analyze`, `storage-clean-cache`, `storage-prune-unpicked`): **Tier 1 Safe Cache** (`upgrades/`, `film-tools/`, `media-lengths.json`, `logs/`, `.cut-cache/`, `sound-review-*`, `.frames/`, and temporary ComfyUI uploads), **Tier 2 Project & Film Space** (separating protected chosen takes/exports from raw intermediates and unpicked takes, with server-verified Recycle Bin cleanup), and **Tier 3 AI Models** (Studio, ComfyUI, Hugging Face, Ollama, and music tools). About → This copy → Cache also keeps the quick **Empty cache** button (`electron/cache.mjs`, `cache-status`, `cache-empty`). A link is never followed; a file in use is left and counted. Keys, sign-ins, choices, chosen takes, and exports are never deleted.

Not done (#228): settings grouped into subfolders. Moving the key and sign-in files was put to Naveen first (18 Nov): an older Studio after a roll-back, and the Claude Code link (`integrations/agent-plugin/server/mcp-server.mjs` reads `agent-bridge.json` and `agent-bridge-settings.json` from the settings folder itself), would not find them.

Not tested: on Windows with a real ComfyUI (ComfyUI 0.45.3 must put the folder first, and the drive kinds come from PowerShell `Get-Partition`, `Get-Disk` and `Get-PhysicalDisk`), a real move of tens of GB.

## A second copy of the agent link (0.6.200, #240)

Studio also writes `agent-bridge.json` and a copy of `agent-bridge-settings.json` to `.anythingo` in your home folder (Windows `C:\Users\<you>\.anythingo`). The Claude desktop app is an MSIX package: what it starts sees the settings folder merged with the package's own cache (`%LOCALAPPDATA%\Packages\Claude_…\LocalCache\Roaming\AnythingOFlow`), and an old copy there wins over the real file. Windows never redirects the home folder itself, so the plugin always reads the real file from there. Studio removes its own copy in both places when it closes. The settings folder copy is still the one Studio reads its switches from. Deleting the folder is safe: Studio writes it again when it opens. `ANYTHINGO_SPARE_DIR` sets another folder (tests).

