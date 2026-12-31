"""Put the last comparison (npm run eval) into LangSmith: one dataset, one
experiment per language, and a side-by-side experiment between them.

    npm run eval:langsmith              needs LANGSMITH_API_KEY
    npm run eval:langsmith -- --local   run it all without sending anything

Nothing is built or judged again: the recorded results are replayed, so
LangSmith shows the same numbers as .eval/report.md. LangSmith's own latency
and token columns are of the replay; use the feedback columns instead.
"""

import json
import sys
from pathlib import Path

from langsmith import Client, evaluate, schemas, traceable

OUT = Path(__file__).resolve().parent.parent / ".eval"
LOCAL = "--local" in sys.argv
CRITERIA = ("fit", "clarity", "looks")
DATASET = "cre8-runtime: A2UI JSON or Telos"


def read(name: str):
    return json.loads((OUT / name).read_text())


builds = {b["key"]: b for b in read("builds.json")}
used, scores, pairs = read("used.json"), read("scores.json"), read("pairs.json")
# Runs recorded before the language was called Telos say "stroke".
LANGUAGES = {b["language"]: "A2UI JSON" if b["language"] == "a2ui" else "Telos" for b in sorted(builds.values(), key=lambda b: b["language"])}
repeats = sorted({b["repeat"] for b in builds.values()})


def rows() -> list[dict]:
    """One example per request and repeat, so each pair of builds meets exactly once."""
    asks = {a["id"]: a for a in json.loads((Path(__file__).parent / "requests.json").read_text())}
    ids = list(dict.fromkeys(b["id"] for b in builds.values()))
    return [
        {
            "inputs": {"request": asks[i]["ask"], "id": i, "repeat": r},
            "outputs": {"task": asks[i]["task"], "expected": asks[i]["expect"]},
            "metadata": {"set": asks[i]["set"]},
        }
        for r in repeats
        for i in ids
    ]


def replay(language: str):
    def pictures(key: str) -> dict:
        found = {n: OUT / "shots" / f"{key}-{n}.png" for n in ("first", "used")}
        return {n: ("image/png", p.read_bytes()) for n, p in found.items() if p.exists()}

    @traceable(name="pictures", process_inputs=lambda x: {"key": x["key"]})
    def show(key: str, first: schemas.Attachment | None = None, used: schemas.Attachment | None = None) -> str:
        return "The app when it opens, and after the tester used it: see attachments."

    def target(inputs: dict) -> dict:
        key = f"{inputs['id']}-{language}-{inputs['repeat']}"
        b, u = builds[key], used.get(key, {})
        show(key, **{n: schemas.Attachment(mime_type=m, data=d) for n, (m, d) in pictures(key).items()})
        written = json.loads(b.get("written") or "{}")
        return {
            "key": key,
            "written": written.get("source") or json.dumps(written.get("program"), indent=1),
            "error": b.get("error"),
            "rejections": b["rejections"],
            "tester_steps": u.get("steps"),
        }

    return target


def measured(outputs: dict) -> list[dict]:
    b = builds[outputs["key"]]
    u = used.get(b["key"], {})
    built = "program" in b
    out = [
        {"key": "built", "score": built},
        {"key": "accepted_first_time", "score": built and not b["rejected"]},
        {"key": "task_worked", "score": bool(u.get("works")), "comment": u.get("why")},
    ]
    for key, field in {"seconds_to_accepted": "accepted", "seconds_to_first_line": "firstLine", "tokens_written": "outputTokens", "cost_usd": "cost"}.items():
        if b.get(field) is not None:
            out.append({"key": key, "score": b[field]})
    return out


def judged(outputs: dict) -> list[dict]:
    s = scores.get(outputs["key"])
    return [{"key": f"judge_{c}", "score": s[c], "comment": s["why"]} for c in CRITERIA] if s else []


def preferred(point: str):
    def compare(runs: list, example) -> dict:
        i = example.inputs
        pair = next((p for p in pairs if (p["id"], p["repeat"]) == (i["id"], i["repeat"])), None)
        if not pair:
            return {"key": f"prefer_{point}", "scores": {}, "comment": "No pair: one side was not built."}
        win = pair["winner"][point]
        score = {r.id: 0.5 if win == "tie" else float(f"-{win}-" in r.outputs["key"]) for r in runs}
        return {"key": f"prefer_{point}", "scores": score, "comment": "\n\n".join(pair["why"]).replace("is stroke", "is Telos")}

    return compare


def main() -> None:
    if LOCAL:
        from datetime import datetime, timezone
        from uuid import uuid4

        client = Client(api_key="local")
        now = datetime.now(timezone.utc)
        data = [schemas.Example(id=uuid4(), dataset_id=uuid4(), created_at=now, **r) for r in rows()]
    else:
        client = Client()
        name = f"{DATASET} ({(OUT / 'builds.json').stat().st_mtime:.0f})"
        if client.has_dataset(dataset_name=name):
            sys.exit(f'This run is already in LangSmith, as the dataset "{name}".')
        dataset = client.create_dataset(name, description="Small apps asked for in one line, each built in both languages.")
        client.create_examples(dataset_id=dataset.id, examples=rows())
        data = name

    names, outputs = [], []
    for language, title in LANGUAGES.items():
        result = evaluate(replay(language), data=data, evaluators=[measured, judged], experiment_prefix=title, metadata={"language": language}, client=client, max_concurrency=4, upload_runs=not LOCAL)
        names.append(result.experiment_name)
        got: dict[str, list[float]] = {}
        for row in result:
            outputs.append((row["example"], row["run"]))
            for f in row["evaluation_results"]["results"]:
                got.setdefault(f.key, []).append(float(f.score))
        print(title, {k: round(sum(v) / len(v), 3) for k, v in got.items()})

    if LOCAL:
        for point in (*CRITERIA, "overall"):
            wins = dict.fromkeys(LANGUAGES, 0.0)
            for example in data:
                runs = [run for e, run in outputs if e.id == example.id]
                for run_id, score in preferred(point)(runs, example)["scores"].items():
                    wins[next(run.outputs["key"] for run in runs if run.id == run_id).split("-")[1]] += score
            print(f"prefer_{point} (a tie is half each)", wins)
        print("Nothing was sent.")
        return
    evaluate(tuple(names), evaluators=[preferred(p) for p in (*CRITERIA, "overall")], randomize_order=True, max_concurrency=4, experiment_prefix="A2UI JSON or Telos", client=client)
    client.flush()
    print(f"In LangSmith: {client.read_dataset(dataset_name=data).url}")


main()
