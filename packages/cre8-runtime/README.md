# cre8 runtime

A website that builds the app you ask for, while you watch. Type a task ("a
to-do list I can clear", "quiz me on the water cycle", "weather for any city")
and Claude writes the interface in **A2UI Express** and the **tools** that
interface needs. The page draws the cre8 components statement by statement as
Claude writes them, then runs the finished app at once. Ask for a change and the
same app is rewritten in place.

Nothing the model writes is executed as code. The interface is A2UI, compiled
and checked by Google's `@a2ui/agent` SDK against the cre8-wc catalog; the
behaviour is data: a state object and tools made of declarative steps and a
fixed table of pure functions. That extends the A2UI rule ("handlers are names,
never code") from the interface to its behaviour.

```
browser                                   server (Express)
───────────────────────────────           ─────────────────────────────────────
your request ──── AG-UI RunAgentInput ──▶ POST /agui
                                          Claude (claude-opus-5-6) streams text:
                                            <a2ui> A2UI Express </a2ui>
                                            <tools> state, llm, http tools </tools>
   live narration ◀── REASONING_*,        @a2ui/agent: Express → A2UI v1.0
                      TEXT_MESSAGE_*        messages, checked against the cre8-wc
   draws as it ◀───── ACTIVITY_SNAPSHOT /   catalog, one statement at a time
   streams            ACTIVITY_DELTA      core/a2ui-v1.js + validateProgram ↺ repair
                      ("a2ui-surface")
   ProgramRuntime ◀── STATE_SNAPSHOT {program, a2ui}
     cre8-wc SurfaceModel + SurfaceRenderer + diffSpecs
     state tools run here, instantly
     llm tools  ────────────────────────▶ POST /api/tools/llm   Claude, structured output
     http tools ────────────────────────▶ POST /api/tools/http  GET, allowlisted hosts only
```

The version from before Express (Claude writing one JSON program through a
`submit_program` tool) is kept on the `cre8/runtime-json` branch.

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
| `CRE8_RUNTIME_MODEL` | `claude-opus-5-6` | Model that builds apps (effort `high`) |
| `CRE8_RUNTIME_TOOL_MODEL` | same | Model that answers an app's `llm` tools (effort `low`) |
| `CRE8_WC_DIR` | `../cre8-wc` | Where the design system lives |

Requests use server-side refusal fallbacks (`fallbacks: "default"`). Claude Opus
5.6 needs an organization with 30-day data retention; under zero data retention
set `CRE8_RUNTIME_MODEL=claude-opus-5-5`.

## What Claude writes

```
Building a to-do list you can add to and tick off.
<a2ui>
surface("app")
$/draft = ""
$/todos = [{id: "t1", title: "Book the dentist", done: false}]
root = Cre8LayoutContainer(children=[card])
card = Cre8Card(slot_header=[heading], slot_default=[field, add, tasks])
heading = Cre8Heading(type="title-large", children=[Text("To-do list")])
field = Cre8Field(label="New task", value=$/draft)
add = Cre8Button("Add", variant="primary", on_click=Event("add_todo"))
tasks = Cre8CheckboxField(label=$/leftText, children=_template($/todos, row))
row = Cre8CheckboxFieldItem(label=$title, checked=$done)
</a2ui>
<tools>{"title": "To-do list",
  "derived": {"/leftText": {"$fn": "concat", "args": [{"$fn": "count", "args": [{"$ref": "/todos"}, "done", false]}, " left"]}},
  "tools": [{"name": "add_todo", "kind": "state", "steps": [
    {"op": "append", "path": "/todos", "value": {"id": {"$fn": "uuid"}, "title": "{{/draft}}", "done": false}},
    {"op": "set", "path": "/draft", "value": ""}]}]}</tools>
A to-do list with a running count of what's left.
```

- **The interface** is A2UI Express against `catalog/cre8-wc.runtime.json`, the
  cre8-wc 3.0.1 catalog from `tmorrowdev/cre8_a2ui_v1` (vendored as
  `catalog/cre8-wc.a2ui-v1.json`). `scripts/build-catalog.mjs` trims it to what
  cre8-wc's own renderer draws (no `Html*` elements or token style props, only
  props and events the cre8 dialect lists) and adds `when`, the runtime's
  show-only-while-truthy property. The data model is the app's state.
- **The SDK** (`@a2ui/agent`, `src/express.ts`) supplies the Express rules and
  every component signature for the prompt, and compiles each finished
  statement into A2UI v1.0 messages, rejecting anything the catalog doesn't
  allow (an enum value, a property, a missing root) with a plain error.
- **The conversion** (`core/a2ui-v1.js`, shared by server and page) turns those
  messages into cre8 components: bindings read state, templates repeat over
  lists with `$item` in scope, `on_*` events name tools, and a bound `value` or
  `checked` writes back by itself.
- **The tools** come in three kinds: `state` (steps: set, append, prepend,
  remove, removeWhere, toggle, increment, merge, call, if, guard), `llm` (prompt
  template plus output JSON Schema, answered by Claude with structured output)
  and `http` (GET to the public APIs in `core/hosts.js`, through the server).
  Expressions are literals, `{{/ref}}` templates, `{ "$ref" }` and
  `{ "$fn": name, "args" }` over the functions in `core/expr.js`. There is no
  `eval` anywhere. `derived` values recompute after every change; `init` tools
  run on load.

`core/validate.js` is the gate. After the SDK's checks and the conversion, it
checks the tools, steps, expressions, http hosts and that every event names a
tool, then expands the interface against the initial state (every list and
`when` branch included) and runs cre8-wc's own `validateSpec`. Any error goes
back to Claude, which writes the whole app again (up to four tries). Only an
accepted app reaches the page as the final program; until then the streamed
interface shows but its buttons wait.

For a change, the page sends the accepted app's A2UI messages back; the server
turns them into Express again with the SDK's decompiler, so Claude edits the
same text it wrote.

## How it uses cre8

- `a2ui/catalog.json` is the dialect every app is checked against and the source
  for trimming the A2UI v1.0 catalog; `a2ui/registry.js` validates.
- `a2ui/stream` (`SurfaceModel`, `SurfaceRenderer`, `diffSpecs`) renders. Each
  streamed statement and each state change re-expands the interface and applies
  only the diff, so the page grows in place and a field keeps its element,
  focus and caret while the app updates.
- `cdn/cre8-wc.esm.js` registers the components; `design-tokens/brands/*` are the
  themes in the header picker. The page opens on `cre8-a2ui` (Mira).

## AG-UI

`POST /agui` takes an AG-UI `RunAgentInput` (validated with `@ag-ui/core`) and
answers with an SSE stream encoded by `@ag-ui/encoder`. `state.program` and
`state.a2ui` carry the current app for edits. Any AG-UI client can drive it; the
page reads the stream with `fetch` and a small SSE parser.

| Event | Meaning here |
|---|---|
| `RUN_STARTED` / `RUN_FINISHED` | one build; `result` has the summary and token usage |
| `STEP_STARTED` / `STEP_FINISHED` | `write`, then `repair` for each retry |
| `REASONING_*` | Claude's summarized thinking |
| `TEXT_MESSAGE_*` | Claude's narration, with the blocks cut out |
| `ACTIVITY_SNAPSHOT` / `ACTIVITY_DELTA` | `activityType: "a2ui-surface"`: the A2UI v1.0 messages, appended to `content.operations` as each Express statement compiles |
| `CUSTOM` `cre8.rejected` | the checks failed; `value.errors` went back to Claude |
| `STATE_SNAPSHOT` | `{ program, a2ui }`, the accepted app |
| `RUN_ERROR` | credentials, refusals, or no valid app after four tries |

## Tests

```bash
npm test          # or: pnpm --filter @tmorrow/cre8-runtime test
npm run catalog   # rebuild catalog/cre8-wc.runtime*.json after changing cre8-wc
```

- `core.test.ts`: expressions, templates, validation messages, and every example's tools.
- `express.test.ts`: the catalog files are current; the prompt's example streams statement by statement through the SDK and passes every check; conversion of templates, slots, `when`, two-way binding and `@index`; SDK and tools-block errors; an accepted app decompiles to Express and compiles back to the same program.
- `dom.test.ts`: each example, and an Express app drawn while it streams, mounted with the real cre8-wc bundle under jsdom, with typing and clicks simulated.
- `agent.test.ts`: the build agent against a scripted stream (rejected app, repair, accepted app; edits; refusals; giving up), checking every emitted event against the AG-UI schemas.

## Limits

- Apps live in the browser tab: no accounts, no saving between visits.
- `http` tools reach only the hosts in `core/hosts.js`; adding one is a code change.
- Express functions and validation checks (`?required`, catalog functions) aren't
  wired to the runtime; computed values come from `derived`.
- The server keeps no sessions and has a simple per-process rate limit. Put it
  behind `CRE8_RUNTIME_TOKEN` (or real auth) before exposing it.
