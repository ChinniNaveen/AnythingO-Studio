# Workflow engine

All in `src/workflow.mjs` (with `src/agent.mjs` for the AI Agent step). It is plain JavaScript with no React, so the tests import it directly.

## The project file (`*.anythingo`)

From 0.6.56 workflows normally live inside a project file, `<name>.anythingo`, written by `projectDocument` and read by `readProject` in `src/project-file.mjs`:

```json
{ "app": "AnythingO Studio", "kind": "project", "version": 1, "name": "The Last Bus Home", "purpose": "showcase short",
  "film": "The Last Bus Home.films", "active": 0,
  "workflows": [ { "name": "Stills", "purpose": "…", "source": "flows\\comfy-image.flow", "nodes": [ … ], "edges": [ … ] } ],
  "scenes": [ { "name": "scene-14-2a", "source": "04-layout\\blender-layout\\scene-14-2a.json", "kind": "blender-layout", "data": { … } } ],
  "edits": [] }
```

Each entry of `workflows` is a workflow as below and goes through `normalizeWorkflow`, so a bad step stops the open with the workflow's number and name. `film` is relative to the project folder unless it is outside it. `scenes` and `edits` are kept as they are and written back on every save. `scripts/make-project.mjs --folder <film folder> --name <name> [--dry-run]` builds a project from an existing film folder (originals untouched). On disk (version 2) the `.anythingo` only lists the parts as `{ "name", "file" }` in `workflows`, `scenes` and `edits`; each workflow is a normal `.flow` in `flows\`, each 3D layout a `.scene` (`{ kind: "scene", name, type, source, data }`) in `scenes\`, each edit an `.edit` in `edits\`. `electron/project-store.mjs` writes and reads them; version 1 files (everything inside) still open. `scripts/check-project.mjs <file.anythingo> [--no-disk] [--json]` lists every file the project points to and which are outside the project folder or missing. While a project is open, the media a run makes is copied into `outputs\<workflow>` in the project folder after the run. The `.films` file beside it is the film's project file (`{ "kind": "film", "name": … }` plus the optional `paths` of `project.json`).

## The workflow file (`*.flow`)

Saved workflows use the `.flow` extension; the content is plain JSON. Open accepts `.flow` and `.json` (so older `.flow.json` files work). The built-in templates in `examples/` keep their `.flow.json` names.

```json
{
  "name": "Prompt to picture",
  "purpose": "Makes one picture from a prompt (optional; the new workflow form's What it is for)",
  "nodes": [
    { "id": "step-1", "type": "step", "position": { "x": 0, "y": 0 },
      "data": {
        "stepType": "image",
        "title": "Make the picture",
        "description": "",
        "status": "todo",
        "details": [{ "key": "prompt", "value": "a red kite" }],
        "files": [{ "name": "ref.png", "path": "D:\\refs\\ref.png", "size": 1234 }],
        "execution": { "action": "http", "url": "http://127.0.0.1:8188/prompt", "body": "{…}" }
      } }
  ],
  "edges": [
    { "id": "e1", "source": "step-0", "target": "step-1", "sourceHandle": "default", "targetHandle": "next" }
  ]
}
```

`normalizeWorkflow` checks every file that is opened, imported or loaded from autosave:

- Step IDs must be unique. Each step needs a position and `data`.
- `status` is one of `todo`, `doing`, `done`. This is the planning status, not the run status.
- `execution` may only contain known keys:
  - text keys: `action text url method body checkUrl readyPath resultTemplate collection prompt command args cwd provider estimateUsd chatgptModel agentModel agentTools`
  - number keys: `timeout checkEvery maxWait agentMaxSteps`
  - list keys: `variables assignments outcomes fields`

  Anything else is rejected, so a file can't carry unexpected settings.
- Every connection must point at existing steps, and connection IDs must be unique.

Bearer tokens are never in the file.

`executionConfig(data)` fills in defaults for any missing key. Control steps always get `action = stepType`.

## Step types

Defined in `src/stepTypes.js`, in three palette groups:

| Group | Types |
|---|---|
| Flow logic | `start`, `screen`, `assign`, `decision`, `loop`, `agent` (all `control: true`), `review` |
| Generate | `input`, `script`, `image`, `video`, `upscale`, `audio`, `game`, `custom` |
| Finish | `output`, `end` (control) |

Control steps have a fixed action. Other steps choose one.

## Actions

| Action | What it does | Where it is offered |
|---|---|---|
| `demo` | Offline sample result (`demo.mjs`): SVG picture, WAV tune, HTML mini game, video poster | Image, video, audio, upscale, game, custom |
| `text` | Fills in a text template | Input, script, custom |
| `http` | Web request, optionally waiting for a slow job to finish | Script ("Ask an AI"), makers, custom |
| `chatgpt` | Text from the signed-in ChatGPT account | Script and custom, only when connected |
| `run` | Runs a program on the PC | Desktop only |
| `motion` | Motion Short: a writer model makes a story and a page drawn in code, which is rendered to an mp4 on this PC (`src/motion-short.mjs`; config `text` = idea, `motionWriter`, `motionSeconds` 15–60, `motionFormat`, `motionFolder`, `motionName`, from 0.6.95 optional `motionVoice` and `motionMusic`, and from 0.6.115 `motionCaptions` (languages joined with +, empty = English), `motionLogo` (a PNG, JPG or WebP for the end card) and `motionCheck` (look check rounds 0–2, default 2)). Output `{ video, story, page, sound, voice, music, tries }`, plus `{ safeToPost, score, worst }` after the checks and `{ thumbnail, post, title }` when the thumbnail and post.json were made. See [the guide](guides/motion-short.md) | Video, custom; desktop only |
| `review` | Pauses until the person approves or rejects | Review |
| `output` | Collects the results | Output |

`actionsFor(stepType, current, { desktop, chatgpt })` decides what the Action menu lists. It uses `TYPE_ACTIONS` (plain labels per type, such as "Try it offline", "Use a generator", "Text I write"). It hides `run` outside the desktop app and `chatgpt` when no account is connected. The step's current action always stays in the list, so old files still show correctly. Types not in `TYPE_ACTIONS` (custom) get every action.

## Connection dots (handles)

`outputHandles(data)` in `StepNode.jsx`:

| Step | Output dots |
|---|---|
| Decision | One per outcome (`outcome.id`), then `default` ("Otherwise") |
| Loop | `each` ("For each item"), `done` ("After last item"). It also has an input dot `next` ("Next item") for the arrow back |
| AI Agent | `tools` ("Tools"), `default` ("When done") |
| End | None |
| Others | One unnamed output |

Start has no input dot.

## Run order: `analyzeFlow(nodes, edges)`

1. **Back edges.** An arrow into a Loop's `next` dot is a back edge. Every other arrow must point forward. A cycle that is not through `next` is an error that tells the user to use a Loop.
2. **Bodies.** For each Loop and AI Agent (`CONTAINER_HANDLE = { loop: 'each', agent: 'tools' }`), everything reachable from that dot is its body.
   - Bodies may nest, but a step can't sit in two separate bodies.
   - Only steps inside a loop may point back to its `next` dot.
3. **Scopes.** Each step belongs to its innermost body (`owner`), or to the top level.
   - `orderFor(scope)` sorts one scope's steps topologically. Ties go to Start first, then left to right, then top to bottom on the canvas.
   - At the top level, steps that aren't connected to anything run last.
4. `flat` is the whole order with each container followed by its body. It is used by "Show run order", the run panel and `availableValues`.

## Running: `executeWorkflow(options)`

The callbacks passed in are `request`, `runCommand`, `requestChatgpt`, `review`, `screen`, `beforeStep` (Debug mode), `onStep`, `onLog`, `sleep` and `signal`. They keep the engine free of Electron, so tests pass fakes.

- **Live arrows.** When a step finishes, its outgoing arrows become live. A Decision makes only the chosen outcome's arrow live. A step whose incoming arrows are all dead is **skipped**. Paths can join again, and a step runs if any incoming arrow is live.
- **Context for templates** inside a step:
  - `input`: one parent's output, or an array when there are several.
  - `inputs`: parent outputs by step ID.
  - `steps`: all outputs so far.
  - `vars`: variables.
  - `item` and `index` inside a loop.
  - `details`: the step's key/value details.
  - `files`: the step's attached files.
- **Loop**:
  - Reads `collection` (a template that keeps its type), turned into a list by `toList`. The limit is 1000 items.
  - Runs its body once per item, and collects the results.
  - The `done` dot continues with the list of results.
- **Decision**: the first outcome whose `testCondition` matches wins, otherwise `default`. The operators are `equals`, `not_equals`, `contains`, `greater`, `less`, `empty` and `not_empty`.
- **Assignment** operators: `set`, `add` (number), `append` (to list), `split` (lines into a list).
- **Screen** pauses with a form. The field types are `text`, `long text`, `number` and `choice`. A choice field takes its choices from typed options, or from `source: 'voice-models'`, which reads the voice models installed on the PC. Each answer is saved to `vars.<name>`.
- **HTTP with "Wait for the result"**:
  - After the first request, it polls `checkUrl` every `checkEvery` seconds, up to `maxWait`, until `readyPath` finds a value.
  - It stops early when ComfyUI reports `execution_error`, or when Seedance reports failed, cancelled or expired.
  - **fal queue** (`provider: 'fal'`): it polls `{{response.status_url}}` while the status is `IN_QUEUE` or `IN_PROGRESS`. On `COMPLETED` it fetches `response.response_url` once and puts that in `ready`. Any other status fails the step.
  - `resultTemplate` picks the final value out of `{response, ready}`.
- **Failure or Stop**: the current step is marked `failed` or `cancelled`, and every step not reached is marked `skipped`. The run returns `{status, outputs, vars, message}`.

## Templates

`{{path}}` looks a value up in the context (`input.text`, `vars.topic`, `steps.step-3.url`, `item`, `ready.0`). An unknown path fails the step with a clear message.

- `renderTemplate(text, ctx, preserveType)`: when the whole string is one placeholder and `preserveType` is set, the raw value is returned (an object or array stays one). Otherwise values are turned into text.
- `renderBody(body, ctx)` parses the JSON body first, then fills placeholders inside string values. This keeps quotes and newlines escaped correctly.

`availableValues(nodes, edges, stepId)` lists the values that really exist for a step:

- `{{input}}`, if the step has a parent.
- `{{item}}` and `{{index}}`, if the step is inside a loop.
- `{{vars.X}}` for every variable set by a Start, Screen or Assignment step. It includes the fixed choices of a Screen choice field.
- `{{steps.ID}}` for steps that run earlier.

The Step details "＋ Insert a value…" picker and the Decision value picklists use this list.

## The AI Agent step (`src/agent.mjs`)

Config:

- `prompt`: the goal, as a template.
- `agentModel`: `provider:model`. The providers are `ollama`, `openai`, `sarvam`, `claude`, `gemini` and `chatgpt`.
- `agentTools`: a comma list of `ask`, `web` and `programs`.
- `agentMaxSteps`: 1–30.

How a run works:

1. **Tools.** Every step connected to the agent's `tools` dot becomes a tool. Its name comes from the step title through `toolName` ("Make a picture!" → `make_a_picture`, with a number added if the name is taken). Its description is the step's description. Built-in tools are added when enabled:
   - `ask_user` pauses with a question in the run panel.
   - `read_web_page` fetches a page and strips it to text.
   - `run_program` asks for approval before every run.
2. **System prompt.** `agentSystemPrompt(tools)` asks the model to reply with exactly one JSON object each turn:
   - `{"thought", "tool", "input"}` to use a tool, or
   - `{"thought", "final"}` when done.

   This works with small local models and needs no function-calling API.
3. **Model request.**
   - `agentModelRequest` builds the HTTP request for each provider. Ollama uses `/api/chat` with `format: json`. OpenAI uses `response_format json_object`. Claude uses `/v1/messages`. Gemini uses `generateContent` with `responseMimeType: application/json`. Sarvam uses its chat completions endpoint.
   - The request goes through the same `request` callback as HTTP steps, so plugin keys and the budget apply.
   - `chatgpt:` goes through the ChatGPT account, with the transcript flattened to one prompt.
4. **Reading the reply.** `parseAgentReply` is forgiving:
   - It finds the first JSON object in the reply.
   - It accepts the names `action`, `tool_name`, `args`, `arguments` and `parameters`.
   - It accepts a reply that uses the tool name as a key.
   - It treats plain text as the final answer.
   - JSON with neither a tool nor a final answer is sent back to the model with a correction.
   - An unknown tool name, or an error inside a tool, goes back to the model as text, so it can try again.
   - Results are cut to 6000 characters. `run_program` has a 10-minute limit, and `read_web_page` strips scripts, styles and tags.
5. **Calling a tool step.** `runAgentTool` runs that tool step and any steps chained after it (its scope), with the agent's input. It returns what the tool produced to the model as the next message. Tool steps run only when called, and they aren't marked skipped when unused.
6. **Ending.** `final` becomes the agent's output on its `default` ("When done") dot. If the agent runs past `agentMaxSteps`, the step fails with advice to raise the limit or make the goal smaller.

Example: `examples/ai-agent-logline.flow.json` (in Templates under "AI agents" and in Quick start).
