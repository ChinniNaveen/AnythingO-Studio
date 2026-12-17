# Vendored Libraries for `shorts-kit` (`window.seek(t)` Offline Renderer)

All vendored libraries in this folder are **MIT-licensed** (worldwide commercial-safe for AnythingO Studio, `@DreamsSkyFilms`, and Client AI-Ads), pinned to exact versions, and loaded offline with zero network calls.

| File | Library & Version | Licence | Upstream | SHA-256 (first 16 hex) |
| :--- | :--- | :--- | :--- | :--- |
| `anime.min.js` | `animejs@3.2.2` | MIT | https://github.com/juliangarnier/anime | `b5ce1be3c3f530f1` |
| `rough.js` | `roughjs@4.6.6` | MIT | https://github.com/rough-stuff/rough | `6853af8619532f39` |

## Usage inside Studio `cut_add_animation` / `shorts-kit`
```html
<script src="vendor/anime.min.js"></script>
<script src="vendor/rough.js"></script>
<script src="motion-kit.js"></script>
```
Always drive animations strictly from `window.seek(t)` via `MotionKit.createSeekTimeline(...)` (`autoplay: false` + `.at(t)`) and `MotionKit.createRough(canvas, seed)` (fixed seed so frames are 100% deterministic).
