# cre8 runtime

A website that builds the app you ask for, while you watch. Type a task ("a
to-do list I can clear", "quiz me on the water cycle", "weather for any city")
and a model writes it in **Telos**, by Cre8, a small language for interfaces:
one source, drawn in any component library. The page
compiles each line as it arrives, so the app draws itself in `@tmorrow/cre8-wc`
while the model is still writing. Ask for a change and the same app is edited in place.

Nothing the model writes is executed as JavaScript. Telos compiles to a
**program**, which is data: cre8 component
specs, a state object, and tools made of declarative steps and a fixed table of
pure functions. That extends the A2UI rule ("handlers are names, never code")
from the interface to its behaviour.

```
browser                                   server (Express)
───────────────────────────────           ─────────────────────────────────────
your request ──── AG-UI RunAgentInput ──▶ POST /agui
                                          model (via LiteLLM) writes Telos:
   draws line by line ◀─ TOOL_CALL_ARGS     submit_program  compileTelos,
   live narration ◀── REASONING_*,                          validateProgram ↺ repair
                      TEXT_MESSAGE_*
   ProgramRuntime ◀── STATE_SNAPSHOT {program}
     cre8-wc SurfaceModel + SurfaceRenderer + diffSpecs
     state tools run here, instantly
     llm tools  ────────────────────────▶ POST /api/tools/llm   model, structured output
     http tools ────────────────────────▶ POST /api/tools/http  GET, allowlisted hosts only
```

## Run it

The package has no workspace dependencies (it reads `../cre8-wc` by path), so
the simplest way in is plain npm, which works on any Node from 22.15 up:

```bash
cd packages/cre8-runtime
npm install
echo "LITELLM_API_KEY=sk-$(openssl rand -hex 24)" > .env   # once: the gateway's own key

export OPENAI_API_KEY=sk-...
npm run gateway    # terminal 1: LiteLLM on http://127.0.0.1:4000 (needs uv)
npm start          # terminal 2: the site on http://127.0.0.1:8790
```

Every model call goes through [LiteLLM](https://github.com/BerriAI/litellm), which
holds the provider keys. To use another model, add it to `litellm.config.yaml`,
restart the gateway, and name it in `CRE8_RUNTIME_MODEL`. The server still speaks
the Anthropic Messages API; LiteLLM translates it for other providers.

Or from the repo root with the pinned toolchain (Node 22 and pnpm 8 through
corepack, which the root `engines` and `packageManager` fields require):

```bash
corepack enable && pnpm install && pnpm dev:runtime
```

The bundled examples (tip splitter, to-do list, weather check, study buddy, trip
agent, coffee bar site, maker shop) open without any model call, so the page is useful before a key is set.
Building or changing an app, and an app's `llm` tools, call a model and are
billed to the provider key the gateway holds.

| Variable | Default | |
|---|---|---|
| `PORT` / `HOST` | `8790` / `127.0.0.1` | Loopback by default, because the endpoints spend model credits |
| `LITELLM_BASE_URL` / `LITELLM_API_KEY` | `http://127.0.0.1:4000` / from `.env` | The gateway and its key |
| `CRE8_RUNTIME_TOKEN` | unset | Shared secret for `/agui` and `/api/tools/*`. Set it before listening on anything but loopback |
| `CRE8_RUNTIME_HOSTS` | unset | Other names the site is reached by, separated by commas. Needed behind a proxy: a server on loopback answers only to `localhost`, `127.0.0.1` and these |
| `CRE8_RUNTIME_MODEL` | `gpt-6.2-sol` | Model that builds programs |
| `CRE8_RUNTIME_TOOL_MODEL` | `gpt-6-luna` | Model that answers a program's `llm` tools |
| `CRE8_RUNTIME_EFFORT` / `CRE8_RUNTIME_TOOL_EFFORT` | `none` / `none` | How much each model thinks first: `none` (off), `low`, `medium`, `high`, `xhigh` or `max` |
| `CRE8_RUNTIME_DECISION_MODEL` | `gpt-6-luna` | Picks a new app's form before it is written; `off` skips that step |
| `CRE8_RUNTIME_IMAGE_MODEL` | `gpt-image-2.6-flare` | Makes the pictures a page describes, about 2 cents each; `off` leaves plain placeholders |
| `CRE8_WC_DIR` | `../cre8-wc` | Where the design system lives |

## Traces

With the gateway running, two more terminals; the first needs [uv](https://docs.astral.sh/uv/):

```bash
npm run traces         # Phoenix, a local trace viewer: http://127.0.0.1:6006
npm run start:traced   # the site, sending traces to it
```

Each build is one trace: an agent span, a span per turn (`plan`, `repair`,
`summarize`) holding the model call with its messages and tokens, and a span per
`submit_program`; a new app also has a `direct` span with every pick and its
confidence. A rejected submit shows as a failed span holding the source and
its errors. An app's `llm` and `http` tools get
their own traces. Builds from one browser tab share a session.

Traces hold full prompts and answers. Phoenix keeps them in `.phoenix/`; delete
that folder to clear them. Tracing is off under plain `npm start` unless
`OTEL_EXPORTER_OTLP_ENDPOINT` is set. It is standard OTLP over HTTP, so
`OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` can point it at
another backend. `CRE8_RUNTIME_TRACE_PROJECT` names the project.

## Telos

```
draft = ""
todos = [
  { title: "Book the dentist", done: no }
  { title: "Renew the parking permit", done: yes }
]

[
  ### "To-do list"
  ? draft "New task"   !!! "Add" {
    draft or stop "Type a task first."
    todos += { title: draft, done: no }
    draft = ""
  }
  * todos "{count(todos, not done)} left"
    ? done title
  todos.done -> ! "Clear finished" { todos -= done }
]
```

There are no component names. What a line becomes depends on:

- **Mark, the intent:** `#` show, `?` ask, `!` act, `*` many, `[ ]` a surface,
  `( )` a stack, `->` when, `<~` wait for a web API or a model.
- **Scale, the weight:** `!` quiet, `!!` normal, `!!!` the main action; `#` fine
  print to `####` one huge number; `*` rows, `**` to `****` card grids.
- **Touch:** `?` on text is a field, on yes/no a checkbox, on a date a date
  picker, with `in [...]` a menu. `##` on a list of objects is a table.
- **Place:** same line is side by side, a new line stacks, an indent is inside. A
  title first in `[ ]` is its header; actions alone on its last line its footer.
- **Use:** a name something changes is memory; one nothing changes is a formula.

### Trust, consent, time and talk

| Intent | Written |
|---|---|
| Why, how sure, where from | `^ "reason"`, `^ 0.8`, `^ title url`, `^^ sources` |
| What changed | `#### sales from lastMonth`, `## draft from original` |
| Ask before acting, go back | `!? "Send" "This emails 12 people." { … }`, `undoable -> ! "Undo" undo` |
| Tell, copy, save | `say "Saved"`, `copy text`, `save list "tasks.csv"` |
| A process, a conversation, a carousel | `*steps plan`, `*talk chat`, `*slides photos` |
| Views, folds, windows | `?tabs view in [...]`, `+ "More"`, `++ "Settings"` |
| Slider, rating, choose several, long text | `? n in 0..100`, `? stars of 5`, `? tags in [...]` on a list, `?? note` |
| Code, a model's Markdown | `#code text`, `#prose text` |
| Repeat on the clock | `every 1 { left -= 1 }` |

### Connections and your own data

`&` draws things connected to other things, with D3:

```
ties <~ "/data/repo-changes.json" as [{ from, to, month: number, commits: number }]

&&&web ties by commits of areas "What changes together"
&&flow visits by people "Where shoppers go"
```

- `&web` is a network you can drag; `&flow` is a Sankey diagram with moving
  dots, and loops run back underneath. `&` to `&&&` is its height.
- `from`, `to` and `by` name the fields when they are not called that; `of` gives
  the things themselves (`name`, `kind`, `about`). Repeated pairs are added up.
- A timeline is a slider, `every 1 { … }` and a play action: see
  `examples/repo-map.telos`.
- The drawing is one element, `links/links.js`, shared by every library.
  `npm run build` bundles it.

**Add data** on the page takes a CSV, TSV or JSON file and keeps its first 2,000
rows in `.data/` (ignored by git). Tables in `data/` come with the package;
`npm run data` rebuilds them from this repo's git history. When a request is about
your data, the model provider is sent each table's field names, ranges and first
three rows, and the same text appears in traces.

### Pages

```
@logo "Halfmoon Coffee"   ! "Menu" "#menu"

===== dark @ "a small coffee bar at dawn, seen from the street"
#### "Coffee worth getting up for"
!!! "See the menu" "#menu"

==== soft "Menu"
@@@ "latte art being poured, morning light"   (
  ### "Roasted twelve steps from your cup"
  "We roast on Tuesdays and Fridays."
)

=== foot
"14 Mill Lane"
```

- **`===` a section.** Length is space (`===`, `====`, `=====`), a word is the
  background (`soft`, `tint`, `bold`, `dark`, or `foot` for the footer), a string
  names it for `"#links"`, and a picture on the line fills it.
- **`@` a picture,** thumbnail to panorama (`@` to `@@@@`). Words describe one to be
  made; an address needs a second string saying what it shows. `@logo "Name"` sets
  a wordmark, `@logo "address" "Name"` a file.
- **`[soft` `[tint` `[bold` `[dark`** give a surface that background.
- **`~` `~~` `~~~`** are gaps.
- **Place:** a logo and links above the first section are the site header; a
  `=====` section of only words and actions is centred.

`core/site.js` adds these pieces to the cre8 catalog, `public/site.js` and
`public/site.css` draw them from `--cre8-*` tokens. `src/pictures.ts` makes
pictures once their description is final and keeps them, with uploads, in
`.pictures/` (ignored by git). The guidance on composing a good page is in
`src/prompt.ts`.

`src/prompt.ts` is the full reference and `examples/*.telos` are complete apps.
The page's Source panel is live: edit a line and the app follows, or says which
line is wrong. `core/telos-parse.js` parses and `core/telos.js` compiles.

## Drawing it with another library

The compiled ui is a tree of roles. They carry cre8's names because cre8 draws them
as they are; any other library draws the same roles its own way. State, actions, undo
and the language are shared, so a running app can change library without losing
anything. The page's "Drawn with" menu switches between three:

- **cre8**, the default.
- **shadcn/ui** (`shadcn/library.tsx`): React, with shadcn's own component source in
  `shadcn/components/ui` (style `radix-nova`, neutral). `ROLES` has one drawing per
  role. Its reset and theme apply only inside `.shadcn-root`, and the page fetches it
  when it is first picked. Edit `.shadcn-root` in `shadcn/theme.css` to retheme it;
  the page's Theme menu sets cre8 brands and does not reach it.
- **Plain HTML** (`core/library.js`): the browser's own elements. Charts are tables.

**Side by side** (`/compare.html`) runs one source in cre8 and shadcn/ui at once, each
in its own frame with its own state. What you do in one is repeated in the other, and
the page says whether the two states still match. The button above an app opens it with
that app; `/compare.html?example=maker-row` opens the Maker Row shop.

To add one, either call `defineLibrary(name, catalog, table)` to map roles to elements
the shared renderer creates, or, for a framework, return `{ name, render(root, send,
onError) }`, where `render` gives back `draw(spec)` and `close()`. Tests fail when the
compiler emits a role that shadcn/ui, or a cre8 role that plain HTML, does not draw.

`npm start` and `npm test` build `shadcn/` into `public/shadcn/` first (about 2 seconds);
`npm run build` does it alone, for example after an edit while `npm run dev` is running.

## Direction

Before a new app is written, `src/direction.ts` asks the
[Decisions API](https://developers.openai.com/api/reference/resources/decisions/methods/create.md)
(through LiteLLM) to choose its layout, what leads and its density from fixed
options, which takes about a quarter second. Confident picks go to the build model
as a few lines of direction; unsure ones, errors and anything over 1.5 s are
dropped and the build goes ahead without them. Edits skip it. To add a form, add a
choice to `QUESTIONS`. A website gets a layout and a mood (calm, vivid, immersive)
instead of the questions about tools.

## The program it compiles to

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
  removeWhere, toggle, increment, merge, call, if, guard, undo, say, copy, save), `llm` (prompt template
  plus output JSON Schema, answered by a model with structured output) and `http`
  (GET to the public APIs in `core/hosts.js`, through the server).
- **expressions** are literals, `{{/ref}}` templates, `{ "$ref" }` and
  `{ "$fn": name, "args" }` over the functions in `core/expr.js`. There is no
  `eval` anywhere.
- **derived** values recompute after every change; `init` tools run on load.

`core/validate.js` is the gate. It checks the program's shape, tools, steps,
expressions, http hosts and handlers, then expands the ui against the initial
state (every `$each` and `$if` branch included) and runs cre8-wc's own
`validateSpec`. Every error goes back to the model, by source line when the
compiler finds it, and the model repairs and resubmits.

## How it uses cre8

- `core/telos.js` chooses the components, about 20 of them so far; the model never
  names one.
- `a2ui/catalog.json` and `a2ui/registry.js` validate; `a2ui/stream` (`SurfaceModel`, `SurfaceRenderer`,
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
| `REASONING_*` | the model's summarized thinking, when it returns any |
| `TOOL_CALL_*`, `TOOL_CALL_RESULT` | the source as it is written, then the validator's verdict |
| `TEXT_MESSAGE_*` | the one-sentence summary |
| `CUSTOM` (`direction`) | the form picked for a new app |
| `STATE_SNAPSHOT` | `{ program }`, the accepted app |
| `RUN_ERROR` | credentials, refusals, or no valid program after 10 turns |

## Tests

```bash
pnpm --filter @tmorrow/cre8-runtime test
```

- `core.test.ts`: expressions, templates, validation messages, and every example's tools.
- `telos.test.ts`: what each mark compiles to, scoping, and the errors.
- `intents.test.ts`: trust, consent, undo, timers, saving, and every example drawn by the plain library.
- `site.test.ts`: sections, backgrounds, pictures, logos, and drawing while the source arrives.
- `dom.test.ts`: each example mounted with the real cre8-wc bundle under jsdom, with typing and clicks simulated.
- `links.test.ts`: the `&` mark, the flow and network layouts, and reading data files.
- `safety.test.ts`: errors that can be repaired, stops, late answers, undo, editing without repeated calls, and imported numbers.
- `server.test.ts`: requests from other websites and unknown host names are refused.
- `meaning.test.ts`: sorting by a picked field, local dates, web addresses, service errors and access tokens.
- `run.test.ts`: reading the event stream, and cancelling a build.
- `agent.test.ts`: the build loop against a scripted stream (unknown tool, rejected submit, repair, accepted submit), checking every emitted event against the AG-UI schemas.

## Comparing Telos with A2UI JSON

```bash
npm run eval                        # with the gateway and site running; needs Google Chrome
npm run eval -- judge report        # some stages again: build, use, judge, report
npm run eval:langsmith              # put the last run in LangSmith; needs LANGSMITH_API_KEY
npm run eval:langsmith -- --local   # the same, sending nothing
```

Each request in `evals/requests.json` is built twice in each language by the same
model without thinking. The A2UI builder is the last committed one that wrote
JSON, taken from git. A tester model then does a task in every app, and a judge
scores screenshots without being told which language made them: alone, then in
pairs with the sides swapped. Results are in `.eval/` (ignored by git), with the
summary in `.eval/report.md`. The upload replays them and builds nothing again;
it sends LangSmith the requests, the sources, the screenshots and the scores.

## Limits

- `&` draws networks and flows only: no maps, arcs or chord diagrams.
- The build model cannot open a browser, so it cannot test the app it wrote.
- Telos has no way to name a cre8 component it does not already choose.
- No voice, video, maps, file input to the model, node graphs, terminals or web previews. An app's model answers arrive whole, not word by word.
- A site is one page: no routes, export to HTML, or sending of forms.
- The build model never sees uploaded pictures, only their file names.
- Items of a sorted or computed list are copies: they can be shown, not changed.
- Apps live in the browser tab: no accounts, no saving between visits.
- `http` tools reach only the hosts in `core/hosts.js`; adding one is a code change.
- The server keeps no sessions and has a simple per-process rate limit. Put it
  behind `CRE8_RUNTIME_TOKEN` (or real auth) before exposing it.
