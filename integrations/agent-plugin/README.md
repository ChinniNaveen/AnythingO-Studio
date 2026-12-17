# AnythingO Studio MCP Plugin

Lets your own AI coding agent or MCP client run a whole film in AnythingO Studio: create it, check the plan, make the pictures, start a scene or the overnight run, look at every frame, re-make what failed, finish the film and read the morning report.

## Set it up

1. Open Studio, click **Plugins** at the top right, and choose your AI client under **Add more** (Claude Code, Codex, Antigravity, Claude Desktop, Cursor, Windsurf, VS Code, Gemini CLI, or **Other MCP client**). Press **Install**. Each client has its own switch, and all stay off until you install them.
2. One-click **Install** wires Studio into Claude Code, Codex, Antigravity, Claude Desktop, Cursor, Windsurf, VS Code, and Gemini CLI for you automatically, backing up any existing config file to `<file>.before-anythingo` first. If your client isn't set up yet or you pick **Other MCP client**, the page shows the exact snippet to add by hand:

### Claude Code

```bash
claude mcp add anythingo-studio -- node "<plugin folder>/server/mcp-server.mjs" --client claude
```

Claude Code can also install this folder as a plugin, with `/plugin marketplace add <plugin folder>` and then `/plugin install anythingo-studio@anythingo`.

### Codex (`~/.codex/config.toml`)

```bash
codex mcp add anythingo-studio -- node "<plugin folder>/server/mcp-server.mjs" --client codex
```

### Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "antigravity"]
    }
  }
}
```

### Claude Desktop (`claude_desktop_config.json`)

- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "claude-desktop"]
    }
  }
}
```

### Cursor (`~/.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "cursor"]
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "windsurf"]
    }
  }
}
```

### VS Code (`User/mcp.json`)

- Windows: `%APPDATA%\Code\User\mcp.json`
- macOS: `~/Library/Application Support/Code/User/mcp.json`
- Linux: `~/.config/Code/User/mcp.json`

```json
{
  "servers": {
    "anythingo-studio": {
      "type": "stdio",
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "vscode"]
    }
  }
}
```

### Gemini CLI (`~/.gemini/settings.json`)

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "gemini-cli"]
    }
  }
}
```

### Other MCP client (Cline, Roo Code, Zed, Continue, OpenCode, etc.)

Install **Other MCP client** in Studio's Plugins page, then paste either the generic MCP JSON or the stdio command into your tool:

```json
{
  "mcpServers": {
    "anythingo-studio": {
      "command": "node",
      "args": ["<plugin folder>/server/mcp-server.mjs", "--client", "custom"]
    }
  }
}
```

Stdio command:

```bash
node "<plugin folder>/server/mcp-server.mjs" --client custom
```

## What it can do

| Tool | What it does |
|---|---|
| `studio_status` | Is Studio open, which film, and is something being made? |
| `list_scenes` | Each scene, with the shots left and the cost |
| `estimate_scene` | The cost and PC time of one scene. Starts nothing |
| `start_scene` | Makes the frames and voices. Call it again for the videos |
| `film_plan_format` | The rules and fields for a film plan, and the recipes |
| `create_film` | Creates and opens a film from a plan you wrote, or with no plan an edit-only film for footage you already have (opens in the Editor). Makes no pictures and spends nothing |
| `add_media` | Copies files from elsewhere on the PC into the open film's `media` folder, after Studio asks the person once. Files already in the film are used where they are |
| `open_film` | Opens an existing film from its folder. Makes nothing and spends nothing |
| `what_runs_unattended` | What runs alone, what waits, and what needs a person |
| `stop` | Stops what is being made. Finished files stay |
| `read_morning_report` | The last overnight run's report. Works with Studio closed |
| `list_shots` | Every shot: its plan, its frames as files you can look at, the picture check, plan problems and the re-make list |
| `check_plan` | Plan problems: over-the-shoulder with one person, a direction that fights the action, "no X" wording |
| `set_shot` | Change a shot's plan or route (Exact motion from 3D layout pictures), or put it on the re-make list |
| `set_shot_frames` | Set a shot's start and end pictures from files (copied into 03-stills when outside the film), safe while Studio is open |
| `set_shot_note` | A card note (replace or append) and mark (OK, REDO, TODO, CUT), or a scene note, safe while Studio is open |
| `add_shot` | A new shot in a scene, after a given shot or at the end |
| `remove_shot` | Hide a shot from the board (files stay; Undo brings it back) |
| `split_shot` | Split a long fight, crowd or contact shot into two shorter cards in place (timed beats or the action's sentences shared out; the first keeps its files) |
| `story_changes` | Which shots' frames, video or voice no longer match their story, by scene; keep the ones that are fine |
| `lines_need_voices` | Lines whose speaker has no picked voice; `gate: true` makes talking shots wait for picked voices |
| `set_character_voice` | A character's picked reference clip: talking shots speak with it instead of designing a voice |
| `set_picture_size` | Fast (1024) or Best (1536), and the film's shape: wide 16:9 or tall 9:16 |
| `make_pictures` | Makes the missing character and place pictures |
| `start_overnight` | Makes the whole film with nobody there, in phases, checking every frame |
| `remake_list` | The shots to make again, with reasons |
| `remake_shots` | The re-make list's one button |
| `finish_film` | Joins the clips into the finished film, or the vertical cut |

## What keeps it safe

- It only works from this PC. Studio listens on `127.0.0.1` and refuses web pages.
- Every request needs a secret, which is made new each time the switch turns on, and kept in your own profile.
- A paid model is refused unless `allow_spend_usd` covers the estimate.
- Only one thing is made at a time. It won't start while Studio is making something.
- An approval stop in a recipe can only be passed by you, in Studio.
- It can't change keys or settings, read other files, or open Studio.
