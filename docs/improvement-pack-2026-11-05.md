# Improvement pack from Naveen, 5 Nov 2026

The working list. Mark each item as it lands. One change at a time, with `docs/`, `docs/history.md` and `CHANGELOG.md` updated, tests run, and each version committed and pushed. No GPU work beside a running test film.

Status: done means built and tested in code. "Render" means it still has to be proven on a real picture or clip.

## Fixes from the 9B and Claude comparison
- A1. Small movements: clip from the first frame only, and let the clip check catch frozen clips. Test one shot both ways first. Open.
- A2. Camera angle differs from the place picture: don't send it. Written, render open.
- A3. Face and shoulders crop, "take the face and clothes only, not the pose". Written, render open.
- A4. Hands-only shots get no person picture. Done in 0.6.41, render open.
- A5. Objects keep their colour in every edit. Written, render open.
- A6. One example film plan for 9B, then compare writers on the same story and seeds. Written, comparison open.

## Sheets and references (changed item 34)
- Sheet is one row of four equal panels, left to right: front, three-quarter turn, full profile, back, full body, same scale. Open.
- The face close-up is a separate picture with its own prompt. Open.
- Never send the whole sheet on films that use crops. Local: face-and-shoulders crop only. Several views only where the model profile allows. Open.
- Older films keep the whole-sheet route. A per-film switch "Use face crops" moves a film over after one test. Open.

## From the first pack, not yet done
- 7. Wan Animate 2 as "Copy acting from a video". This PC only for now.
- 8. FFGO for several people with no still. This PC only for now.
- 9. Restore button on a still.
- 17. Close shots get the face picture, wide shots the sheet views. Test first.
- 18. Small-motion shots (same as A1).
- 20. Fits-your-PC labels and one GPU job at a time. Model packs come back later with these.
- 21. The remaining one-line hints, including Camera.

## Part 2: from other film apps. Ideas only, never their code
- 23. Run the still checks in `src/gates.mjs` on every first frame. A failing frame is made again once with a new seed.
- 24. A "Needs a re-make" list with reasons, and one button to re-make it.
- 25. Takes with a picker: 2 or 3 takes side by side. Default stays 1 on this PC.
- 26. A separate face close-up per character, used for close shots.
- 27. "Who stands where" scene box, copied into every shot, with a warning when a shot swaps sides.
- 28. Shot length from the dialogue: words at about 140 a minute plus action time.
- 29. Coverage presets for a dialogue scene.
- 30. Missing model check before a run.
- 31. Tries per approved second: GPU minutes per finished second.
- 32. Carry on after a crash at every step, saving after each file. This PC has shut down unexpectedly 26 times in 30 days.
- 33. Export the cut to Resolve or Premiere (FCPXML or EDL). Lower priority.

## Part 3: from a pro character sheet workflow. Test first, old prompt against new, same seed
- 34. Four-view sheet with skin texture wording, as changed above.
- 35. The same fixed light line on every sheet in a film, never the scene's light.
- 36. A reference map at the start of each picture prompt: "Image 1: Tom, face and identity only."
- 37. Writer rule: every movement starts, happens and finishes inside the clip.
- 38. Edit prompts in a fixed order: what changes, one change per sentence, then "Keep everything else the same." Point at people by where they are in the frame.

## Part 4: online models
- 39. A profile for every model, local or online, served from the backend: references, end frame, longest clip, prompt limit, negative box, sound, seed, licence, price.
- 40. Rules that change by profile: references, "no text" as a sentence or a real negative, two frames or one frame and a timed action, prompt length, voice first with "make the sound with the video" offered.
- 41. Rules that stay the same: film bible, looks word for word, one job per reference, where a turn stops, one action per clip, re-make list, saved takes.
- 42. Show the cost before an online run: shots × takes × seconds × price, at about 4 tries per kept shot.
- 43. Mix per job, and save the profile name with each take.
- 44. Test online models fairly: same scene, same frames, one model changed.

## Left out on purpose
LTX-2.3, Wan 2.5 to 3.0, SeedVR2, NAG, many shots in one generation, 50 references, draft then final, a second 3D planner, native audio as the default, the very long Seedance prompt. Reasons are in Naveen's message of 5 Nov.
