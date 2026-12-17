# Contributing to AnythingO Studio

Thank you for your interest in contributing to **AnythingO Studio**!

## Development Setup

### Prerequisites
- **Node.js 22+**
- **FFmpeg & FFprobe** (either on your system `PATH`, or installed locally into `.tools/` via `npm run setup:media`)
- Optional local engines: **ComfyUI**, **Ollama**, and **Blender 5.x**

### Run Locally
```bash
npm ci
npm run setup:media   # optional: installs local FFmpeg/FFprobe for media tests
npm test              # full Node.js unit & integration suite
npm run build         # Vite renderer build
npm start             # build and launch the Electron desktop app
```

### UI / Screen Tests
```bash
npx playwright test -c tests/playwright.config.mjs --trace off
```

## Pull Request Guidelines
1. Keep the app **local-first, model-agnostic, and privacy-respecting** — zero unsolicited network telemetry, no hardcoded personal paths, and no embedded API keys.
2. Add or update unit tests under `tests/` for every new feature or bugfix, and run `npm test` before opening a PR.
3. Any new shared module under `src/` imported by `electron/` must be listed in `package.json` `build.files` (enforced by `tests/packaging.test.mjs`).
4. Do not bundle GPL/AGPL binaries or non-commercial weights into the repository or installer config; external tools stay user-installed.
5. Update `CHANGELOG.md` and relevant `docs/` pages for user-facing changes.

## License
By contributing to AnythingO Studio, you agree that your contributions will be licensed under the **Apache License 2.0** (`LICENSE`).
