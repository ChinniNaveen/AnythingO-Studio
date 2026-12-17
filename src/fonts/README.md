# Fonts that come with Studio (#299)

Under the SIL Open Font License 1.1 or the Apache License 2.0 (the `*-OFL.txt` and `*-LICENSE.txt` files next to them). Downloaded 19 Nov 2026 from github.com/google/fonts (main).

| File | Font name in Studio | Made from |
|---|---|---|
| Inter-SemiBold.ttf | Inter SemiBold | `ofl/inter/Inter[opsz,wght].ttf`, fixed at wght 600, opsz 28 (fontTools varLib.instancer) |
| Inter-ExtraBold.ttf | Inter ExtraBold | the same file at wght 800, opsz 32 |
| JetBrainsMono-Medium.ttf | JetBrains Mono Medium | `ofl/jetbrainsmono/JetBrainsMono[wght].ttf` at wght 500 |
| Orbitron.ttf | Orbitron | `ofl/orbitron/Orbitron[wght].ttf`, unchanged (Orbitron is a Reserved Font Name, so it is not modified) |

The export (ffmpeg drawtext) finds them by file name (`electron/cut-render.mjs`, `fontFolders`); Play and the editor load them with `@font-face` (`src/cut-editor.css`).

## Added the same day for YouTube and story text (Naveen: "bring multiple texts which are good to use in youtube and great for stories")

All are unchanged files from github.com/google/fonts (main), renamed only so Studio finds them by name.

| File | Font name in Studio | From | Licence |
|---|---|---|---|
| Poppins-SemiBold.ttf, Poppins-ExtraBold.ttf | Poppins SemiBold, Poppins ExtraBold | `ofl/poppins/` | OFL |
| BebasNeue-Regular.ttf | Bebas Neue | `ofl/bebasneue/` | OFL |
| Anton-Regular.ttf | Anton | `ofl/anton/` | OFL |
| ArchivoBlack-Regular.ttf | Archivo Black | `ofl/archivoblack/` | OFL |
| Bangers-Regular.ttf | Bangers | `ofl/bangers/` | OFL |
| LilitaOne-Regular.ttf | Lilita One | `ofl/lilitaone/` | OFL (Reserved Font Name "Lilita") |
| PermanentMarker-Regular.ttf | Permanent Marker | `apache/permanentmarker/` | Apache 2.0 |
| SpecialElite-Regular.ttf | Special Elite | `apache/specialelite/` | Apache 2.0 |
| Cinzel.ttf | Cinzel | `ofl/cinzel/Cinzel[wght].ttf`, variable, drawn at its default weight | OFL |
| PlayfairDisplay.ttf | Playfair Display | `ofl/playfairdisplay/PlayfairDisplay[wght].ttf`, variable, default weight | OFL (Reserved Font Name "Playfair Display") |
