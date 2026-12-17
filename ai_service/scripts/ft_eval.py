"""
Step 4 of fine-tuning: measure local models on the held-out test interviews.

Every test example is sent to each model with the exact prompt the website sends (same system/user,
JSON mode for JSON tasks) and the answer is compared with the teacher's (Claude's) answer:

  follow-up turn  format ok (HOI_TIEP/CHUYEN) · same decision as the teacher · passes the live quality
                  guards (_good_ack / _good_follow_up, the same checks the website applies) = "usable turn"
  grading         valid JSON · mean absolute error of the 4 criteria vs the teacher · within 1 point
  question plan   valid JSON · has questions · every question ends with "?"
  report summary  valid JSON with every field
  all             latency (seconds per call)

Usage (from ai_service/, Ollama running):
  .venv/bin/python -m scripts.ft_eval --models llama3.2:3b,qwen3:8b,interview-qwen3 --limit 40
Writes data/finetune/eval/<time>.md and .json (the table for the thesis report).
"""
from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import sys
import time
from collections import defaultdict
from typing import Any, Dict, List

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(ROOT, ".env"))

import requests  # noqa: E402

from src import mock_interview as mi  # noqa: E402

DATA_DIR = os.path.join(ROOT, "data", "finetune")
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
CRITERIA = ["relevance", "depth", "structure", "clarity"]
_THINK = re.compile(r"<think>.*?</think>", re.S)


def ask(model: str, system: str, user: str, json_mode: bool, num_ctx: int, temperature: float):
    payload = {
        "model": model, "stream": False, "keep_alive": "30m",
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        "options": {"temperature": temperature, "num_ctx": num_ctx, "num_predict": 1500},
    }
    if json_mode:
        payload["format"] = "json"
    t0 = time.time()
    r = requests.post(OLLAMA_URL, json=payload, timeout=600)
    r.raise_for_status()
    text = ((r.json().get("message") or {}).get("content")) or ""
    return _THINK.sub("", text).strip(), time.time() - t0


def _json(text: str):
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except ValueError:
        return None


def _num(v: Any) -> float:
    try:
        return max(0.0, min(10.0, float(v)))
    except (TypeError, ValueError):
        return 0.0


def score_stream(out: str, teacher: str, meta: Dict[str, Any]) -> Dict[str, float]:
    marker, body = mi._parse_marker(out, final=True)
    t_marker, _ = mi._parse_marker(teacher, final=True)
    text = body.lstrip()
    m = mi._SENTENCE_END.search(text + "\n")
    first = mi._clean_speech(text[: m.end()]) if m else mi._clean_speech(text)
    rest = text[m.end():] if m else ""
    ack_ok = bool(first) and "?" not in first and mi._good_ack(first, meta.get("transcript", ""))
    q = mi._one_question(mi._clean_speech(rest))
    q_ok = marker == mi.STREAM_MARK_FOLLOW and mi._good_follow_up(
        q, meta.get("question", ""), meta.get("asked") or [], meta.get("allowed", ""),
        meta.get("transcript", ""), meta.get("expected_points") or [])
    usable = bool(marker) and ack_ok and (q_ok if marker == mi.STREAM_MARK_FOLLOW else True)
    return {"format_ok": float(bool(marker)), "same_decision": float(marker == t_marker),
            "ack_ok": float(ack_ok), "usable_turn": float(usable)}


def score_json(task: str, out: str, teacher: str) -> Dict[str, float]:
    obj, ref = _json(out), _json(teacher) or {}
    res = {"json_ok": float(obj is not None)}
    if task == "grading":
        if obj is None:
            res.update(mae=10.0, within_1=0.0)
        else:
            errs = [abs(_num(obj.get(c)) - _num(ref.get(c))) for c in CRITERIA]
            res.update(mae=statistics.mean(errs), within_1=float(max(errs) <= 1.0),
                       keys_ok=float(all(k in obj for k in ref)))
    elif task == "question plan":
        qs = (obj or {}).get("questions") or []
        res["keys_ok"] = float(bool(qs) and len(qs) >= len(ref.get("questions") or []))
        res["questions_end_with_?"] = float(bool(qs) and all(str((q or {}).get("question", "")).strip().endswith("?")
                                                            for q in qs if isinstance(q, dict)))
    else:
        res["keys_ok"] = float(obj is not None and all(k in obj for k in ref))
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True, help="comma separated Ollama model names")
    ap.add_argument("--limit", type=int, default=40, help="max examples per task")
    ap.add_argument("--split", default="test")
    ap.add_argument("--num-ctx", type=int, default=8192)
    ap.add_argument("--temperature", type=float, default=0.3)
    args = ap.parse_args()

    rows = [json.loads(l) for l in open(os.path.join(DATA_DIR, f"{args.split}.jsonl"), encoding="utf-8")]
    per_task: Dict[str, List[dict]] = defaultdict(list)
    for r in rows:
        if len(per_task[r["task"]]) < args.limit:
            per_task[r["task"]].append(r)
    models = [m.strip() for m in args.models.split(",") if m.strip()]
    results: Dict[str, Dict[str, Dict[str, List[float]]]] = {m: defaultdict(lambda: defaultdict(list)) for m in models}

    for model in models:
        print(f"== {model}")
        for task, items in per_task.items():
            for i, r in enumerate(items):
                system, user, teacher = (m["content"] for m in r["messages"])
                stream_task = task == "follow-up-stream"
                try:
                    out, secs = ask(model, system, user, not stream_task, args.num_ctx, args.temperature)
                except Exception as exc:
                    print(f"  {task} #{i}: error {exc}")
                    out, secs = "", float("nan")
                sc = score_stream(out, teacher, r.get("meta") or {}) if stream_task else score_json(task, out, teacher)
                sc["latency_s"] = secs
                for k, v in sc.items():
                    if v == v:  # skip NaN
                        results[model][task][k].append(v)
            print(f"  {task}: {len(items)} examples done")

    summary = {m: {t: {k: round(statistics.mean(v), 3) for k, v in ks.items()} for t, ks in ts.items()}
               for m, ts in results.items()}
    stamp = time.strftime("%Y%m%d-%H%M%S")
    os.makedirs(os.path.join(DATA_DIR, "eval"), exist_ok=True)
    with open(os.path.join(DATA_DIR, "eval", f"{stamp}.json"), "w", encoding="utf-8") as f:
        json.dump({"models": models, "counts": {t: len(v) for t, v in per_task.items()}, "summary": summary}, f,
                  ensure_ascii=False, indent=2)

    lines = [f"# Đánh giá model phỏng vấn ({stamp}, tập {args.split})", ""]
    for task in per_task:
        metrics = sorted({k for m in models for k in summary[m].get(task, {})})
        lines += [f"## {task} ({len(per_task[task])} ví dụ)", "",
                  "| Model | " + " | ".join(metrics) + " |", "|---" * (len(metrics) + 1) + "|"]
        for m in models:
            vals = summary[m].get(task, {})
            cells = [(f"{vals[k]:.2f}" if k in ("mae", "latency_s") else f"{vals[k] * 100:.0f}%") if k in vals else "-"
                     for k in metrics]
            lines.append(f"| {m} | " + " | ".join(cells) + " |")
        lines.append("")
    md = "\n".join(lines)
    with open(os.path.join(DATA_DIR, "eval", f"{stamp}.md"), "w", encoding="utf-8") as f:
        f.write(md)
    print(md)


if __name__ == "__main__":
    main()
