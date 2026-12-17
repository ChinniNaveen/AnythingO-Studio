# Flows check: scenarios, light and dark mode, and UI (2026-11-04)

**Build tested:** `main` plus Codex's unmerged `codex/flows-0-6-10` (Image & Video with the video maker), version 0.6.10. It ran as the real Electron app in the cloud with a test profile, so nothing on your PC was touched.

**Fix:** PR #41, https://github.com/ChinniNaveen/AnythingOFlow/pull/41. It is stacked on Codex's branch, so merging it also merges Codex's video-maker commit.

Screenshots (before and after) are in the project files folder `flows-theme-check-2026-11-04/`; they are not kept in the repo.

## What I tested

| Scenario | Light | Dark |
|---|---|---|
| Start screen "What do you want to make?" | OK | OK |
| Settings → Light / Dark, then restart the app | Choice is saved | Choice is saved |
| Scene studio's own ☾/☀ button | Stays in step with Settings | Same |
| Templates gallery, File, More, Settings menus | OK | OK |
| Make form (A picture) | **Broken** (fixed) | OK |
| Run a flow (Story to pictures, with the "Check the pictures" approval) | Runs. Text fixed | Runs |
| Steps canvas and Inspector, Variables / Log / Gallery tabs | **Several dark parts** (fixed) | Small issues (fixed) |
| Image & Video | **Dropdowns dark** (fixed) | Icon hidden (fixed) |
| Films with a test film: Story, Look, Characters, Storyboard, Progress, Edit, shot drawer | Open tab not shown (fixed) | Scene number invisible (fixed) |
| Studio, AI models and keys, Schedules | OK | OK |
| Help | **Tips unreadable** (fixed) | OK |
| Back buttons (Make form, Image & Video, Films, Studio, Scene studio) | Work | Work |

**Not tested here:** actually changing a picture in Image & Video. That needs ComfyUI running, and the cloud has none, so choosing a picture only shows "The picture maker (ComfyUI) isn't on yet". Making a video has the same limit. To check those, test on your PC.

## Bugs fixed in PR #41

Light mode was where most things broke. Every screen also uses the dark "film" style underneath, so any part without its own light rule stayed dark.

1. **Make form unreadable in light mode.** The form and Results boxes stayed dark while their text turned dark, so the flow name, the questions ("What do you want to see?", Size, Quality) and "Results" were nearly invisible. The chosen size and quality buttons were gold on light grey. *Repro:* Settings → Light, Make → A picture.
2. **Dropdowns dark in light mode, with no arrow.** This affected every dropdown, for example Duration, Resolution and Camera in Image & Video. *Repro:* Light, Image & Video.
3. **Steps canvas in light mode.** The "1 step selected" bar was dark with unreadable text, the minimap was a black box, and run notes on cards ("Finished 3 items") were dark navy bars. *Repro:* Light, Steps, click a step, Run.
4. **Help tips unreadable in light mode.** The "Good to know" boxes had dark text on dark navy. Gold headings and the small "FLOWS GUIDE" / "YOUR CREATIVE TOOLS" labels were very faint.
5. **Films: the open tab wasn't highlighted in light mode.**
6. **Dark mode details.** Flow connection labels and minimap blocks were bright white, the scene number in Storyboard was invisible, there was a bright white line in the Inspector, and the folder icon vanished on the gold "Choose a picture" button.
7. **Help "Getting started" card** was narrower than the other cards, in both modes.
8. **Studio said "Locate the editor tools in Movie → Edit"**, but the tab is called Films now.

After the fix, an automatic contrast check found no unreadable text on any screen in either mode.

## UI review: suggestions, not changed yet

These are judgement calls, so I left them for you to decide.

- **Image & Video has two gold buttons that do the same thing:** "Choose a picture" and "Choose a start image for your video". The second floats on its own above the video box. Suggestion: keep one, or show the video box only after a picture is chosen.
- **The approval screen shows raw code.** "Check the pictures" shows the pictures, then a block of JSON with `data:image/svg+xml…`. A non-technical user only needs the pictures. Suggestion: hide the JSON under "Details".
- **Back and Close aren't consistent.** Most pages have "← Back" at the top left, but Scene studio has Back at the top right, AI models and keys has "✕ Close", and Help has "×".
- **Titles on the start cards are grey** in light mode, while "Start from a ready-made workflow" is dark (fixed in PR #41). Only the Templates card has a "TEMPLATES" label and no "…" button, so it looks a little different from the rest.
- **Help text is out of date.** It says "Open filmmaker workflow in Quick Start", "Run workflow" and "Movie editor in the desktop toolbar", but the buttons are now called Run, Films, and so on.
- **The Inspector repeats itself.** For a Start step, "Where the flow begins. Set starting values" appears twice: under the name and under "What this step does".
- **The Steps canvas opens very zoomed out** on wide flows (the ComfyUI picture flow), so the cards can't be read until you zoom in.
- **"Finished." keeps pulsing** on the Make page after a run is done.
- **A leftover divider line** sits at the right of the top bar on the Make tab, where the Run button is hidden.
- **Raw error text in AI models and keys:** "Error invoking remote method 'google-status': …". Other screens strip that prefix. (In the cloud this came from having no keyring, so on your PC the message itself may not appear.)
- **Storyboard search box** has a double border (a box inside a box) in both modes.
- **Characters and Storyboard use the same icon** in the Films tabs.

## How to repeat the check

`docs/user-interface.md` → Styling explains it: walk each screen with Playwright under `xvfb-run` and flag text whose contrast against its background is below 3.
