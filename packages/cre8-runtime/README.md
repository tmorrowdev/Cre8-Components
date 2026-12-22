# cre8 runtime

A website that builds the app you ask for, while you watch. Type a task ("a
to-do list I can clear", "quiz me on the water cycle", "weather for any city")
and Claude answers with a **program**: a cre8 A2UI interface plus the **tools**
that interface needs. The page renders it with `@tmorrow/cre8-wc` and runs it at
once. Ask for a change and the same app is edited in place.

Nothing the model writes is executed as code. A program is data: cre8 component
specs, a state object, and tools made of declarative steps and a fixed table of
pure functions. That extends the A2UI rule ("handlers are names, never code")
from the interface to its behaviour.

```
browser                                   server (Express)
───────────────────────────────           ─────────────────────────────────────
your request ──── AG-UI RunAgentInput ──▶ POST /agui
                                          Claude (claude-opus-5-6) tool loop:
   live narration ◀── REASONING_*,          get_component  live catalog lookup
                      TOOL_CALL_*,          get_example    worked cre8 specs
                      TEXT_MESSAGE_*        submit_program validateProgram ↺ repair
   ProgramRuntime ◀── STATE_SNAPSHOT {program}
     cre8-wc SurfaceModel + SurfaceRenderer + diffSpecs
     state tools run here, instantly
     llm tools  ────────────────────────▶ POST /api/tools/llm   Claude, structured output
     http tools ────────────────────────▶ POST /api/tools/http  GET, allowlisted hosts only
```

## Run it

The package has no workspace dependencies (it reads `../cre8-wc` by path), so
the simplest way in is plain npm, which works on any Node from 22 up:

```bash
cd packages/cre8-runtime
npm install
export ANTHROPIC_API_KEY=sk-ant-...   # or `ant auth login`, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start                             # http://127.0.0.1:8790
```

Or from the repo root with the pinned toolchain (Node 22 and pnpm 8 through
corepack, which the root `engines` and `packageManager` fields require):

```bash
corepack enable && pnpm install && pnpm dev:runtime
```

On a Mac with Apache Ant installed, `ant` may be the Java build tool rather than
the Anthropic CLI ("Buildfile: build.xml does not exist"); use the API key.

The four bundled examples (tip splitter, to-do list, weather check, study buddy)
open without any Claude call, so the page is useful before credentials are set.
Building or changing an app, and an app's `llm` tools, call Claude and are billed
to whichever credentials the server finds.

| Variable | Default | |
|---|---|---|
| `PORT` / `HOST` | `8790` / `127.0.0.1` | Loopback by default, because the endpoints spend Claude credits |
| `CRE8_RUNTIME_TOKEN` | unset | Shared secret for `/agui` and `/api/tools/*`. Set it before listening on anything but loopback |
| `CRE8_RUNTIME_MODEL` | `claude-opus-5-6` | Model that builds programs (effort `high`) |
| `CRE8_RUNTIME_TOOL_MODEL` | same | Model that answers a program's `llm` tools (effort `low`) |
| `CRE8_WC_DIR` | `../cre8-wc` | Where the design system lives |

Requests use server-side refusal fallbacks (`fallbacks: "default"`). Claude Opus
5.6 needs an organization with 30-day data retention; under zero data retention
set `CRE8_RUNTIME_MODEL=claude-opus-5-5`.

## The program

```json
{
  "title": "To-do list",
  "state":   { "draft": "", "todos": [{ "id": "t1", "title": "Book the dentist", "done": false }] },
  "derived": { "/left": { "$fn": "count", "args": [{ "$ref": "/todos" }, "done", false] } },
  "tools": [
    { "name": "add_todo", "kind": "state", "steps": [
      { "op": "guard", "cond": { "$fn": "not", "args": [{ "$fn": "empty", "args": [{ "$ref": "/draft" }] }] }, "message": "Type a task first." },
      { "op": "append", "path": "/todos", "value": { "id": { "$fn": "uuid" }, "title": "{{/draft}}", "done": false } },
      { "op": "set", "path": "/draft", "value": "" } ] },
    { "name": "toggle_todo", "kind": "state", "steps": [{ "op": "toggle", "path": "$item/done" }] }
  ],
  "ui": { "component": "cre8-card", "slots": { "default": [
    { "component": "cre8-field", "props": { "label": "New task", "value": { "$bind": "/draft" } }, "events": { "input": "set:/draft" } },
    { "component": "cre8-button", "props": { "text": "Add" }, "events": { "click": "add_todo" } },
    { "component": "cre8-checkbox-field", "props": { "label": "{{/left}} left" }, "children": [
      { "$each": "/todos", "node": { "component": "cre8-checkbox-field-item",
        "props": { "label": "{{$item/title}}", "checked": { "$bind": "$item/done" } }, "events": { "change": "toggle_todo" } } } ] }
  ] } }
}
```

- **ui** is a cre8 A2UI spec with four additions, all expanded away before cre8-wc
  sees it: `$bind` / `$expr` / `{{…}}` in props and text, `$each` and `$if` in any
  content list, and handler tagging so a tool inside `$each` knows its `$item`.
- **tools** come in three kinds: `state` (steps: set, append, prepend, remove,
  removeWhere, toggle, increment, merge, call, if, guard), `llm` (prompt template
  plus output JSON Schema, answered by Claude with structured output) and `http`
  (GET to the public APIs in `core/hosts.js`, through the server).
- **expressions** are literals, `{{/ref}}` templates, `{ "$ref" }` and
  `{ "$fn": name, "args" }` over the functions in `core/expr.js`. There is no
  `eval` anywhere.
- **derived** values recompute after every change; `init` tools run on load.

`core/validate.js` is the gate. It checks the program's shape, tools, steps,
expressions, http hosts and handlers, then expands the ui against the initial
state (every `$each` and `$if` branch included) and runs cre8-wc's own
`validateSpec`. Every error goes back to the model with a path, and the model
repairs and resubmits.

## How it uses cre8

- `a2ui/catalog.json`, `catalog.compact.json` and `inert-props.json` feed the
  prompt's component index and the `get_component` lookup.
- `a2ui/registry.js` validates; `a2ui/stream` (`SurfaceModel`, `SurfaceRenderer`,
  `diffSpecs`) renders. Each state change re-expands the ui and applies only the
  diff, so a field keeps its element, focus and caret while the app updates.
- `cdn/cre8-wc.esm.js` registers the components; `design-tokens/brands/*` are the
  themes in the header picker. The page opens on `cre8-a2ui` (Mira).

## AG-UI

`POST /agui` takes an AG-UI `RunAgentInput` (validated with `@ag-ui/core`) and
answers with an SSE stream encoded by `@ag-ui/encoder`. `state.program` carries
the current app for edits. Any AG-UI client can drive it; the page reads the
stream with `fetch` and a small SSE parser.

| Event | Meaning here |
|---|---|
| `RUN_STARTED` / `RUN_FINISHED` | one build; `result` has the summary and token usage |
| `STEP_STARTED` / `STEP_FINISHED` | `plan`, `repair`, `summarize` turns |
| `REASONING_*` | Claude's summarized thinking |
| `TOOL_CALL_*`, `TOOL_CALL_RESULT` | catalog lookups and each submit, with the validator's verdict |
| `TEXT_MESSAGE_*` | the one-sentence summary |
| `STATE_SNAPSHOT` | `{ program }`, the accepted app |
| `RUN_ERROR` | credentials, refusals, or no valid program after 10 turns |

## Tests

```bash
pnpm --filter @tmorrow/cre8-runtime test
```

- `core.test.ts`: expressions, templates, validation messages, and every example's tools.
- `dom.test.ts`: each example mounted with the real cre8-wc bundle under jsdom, with typing and clicks simulated.
- `agent.test.ts`: the build loop against a scripted stream (lookup, rejected submit, repair, accepted submit), checking every emitted event against the AG-UI schemas.

## Limits

- Apps live in the browser tab: no accounts, no saving between visits.
- `http` tools reach only the hosts in `core/hosts.js`; adding one is a code change.
- The server keeps no sessions and has a simple per-process rate limit. Put it
  behind `CRE8_RUNTIME_TOKEN` (or real auth) before exposing it.
