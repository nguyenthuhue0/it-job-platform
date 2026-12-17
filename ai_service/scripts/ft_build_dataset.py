"""
Step 2 of fine-tuning: clean the raw teacher examples and split them into train / val / test.

Reads  data/finetune/raw/*.jsonl            (written by scripts/ft_generate.py)
Writes data/finetune/train.jsonl, val.jsonl, test.jsonl   ({"messages": [...], "task": ...} per line)
       data/finetune/stats.json

Cleaning:
  - drop examples the live quality guards rejected (meta.accepted = false)
  - JSON tasks: the answer must parse and contain every key of its schema
  - drop exact duplicates and examples longer than --max-chars (they would not fit the context window)
Split by SESSION (one interview goes to one split only), so the test set holds interviews the
model has never seen.

Usage (from ai_service/):  .venv/bin/python -m scripts.ft_build_dataset [--val 0.1 --test 0]
"""
from __future__ import annotations

import argparse
import glob
import hashlib
import json
import os
import random
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data", "finetune")

# keys each JSON task must return (taken from the schemas in src/mock_interview.py)
REQUIRED_KEYS = {
    "question plan": ["questions"],
    "grading": ["relevance", "depth", "structure", "clarity", "better_answer", "comment"],
    "report summary": ["summary", "top_strengths", "top_improvements", "next_steps"],
    "follow-up": ["follow_up", "ack", "question"],
}


def _valid(row: dict) -> bool:
    meta = row.get("meta") or {}
    if meta.get("accepted") is False:
        return False
    msgs = row.get("messages") or []
    if len(msgs) != 3 or not all(m.get("content") for m in msgs[:2]):
        return False
    answer = msgs[2].get("content") or ""
    if not answer.strip():
        return False
    task = row.get("task")
    if task == "follow-up-stream":
        return answer.lstrip().upper().startswith(("HOI_TIEP", "CHUYEN"))
    try:
        obj = json.loads(answer)
    except ValueError:
        return False
    if not isinstance(obj, dict):
        return False
    return all(k in obj for k in REQUIRED_KEYS.get(task, []))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--val", type=float, default=0.1)
    ap.add_argument("--test", type=float, default=0.0,
                    help="held-out teacher examples; 0 by default because the report's test set is "
                         "data/eval/scenarios.json (independent of the teacher)")
    ap.add_argument("--max-chars", type=int, default=20000, help="~7k tokens of Vietnamese text (fits an 8k context)")
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--exclude", default="20261215-235102",
                    help="comma-separated session-id prefixes to leave out (default: the pilot run whose "
                         "interviewer was Haiku, not Opus); '' keeps everything")
    ap.add_argument("--exclude-tasks", default="follow-up-stream,question plan",
                    help="which tasks --exclude applies to (Haiku's grading was good enough to keep)")
    args = ap.parse_args()
    excluded = tuple(p.strip() for p in args.exclude.split(",") if p.strip())
    excluded_tasks = {t.strip() for t in args.exclude_tasks.split(",") if t.strip()}

    files = sorted(glob.glob(os.path.join(DATA_DIR, "raw", "*.jsonl")))
    if not files:
        raise SystemExit("Chưa có dữ liệu: chạy scripts/ft_generate.py trước.")
    seen, kept, dropped = set(), [], Counter()
    for path in files:
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                except ValueError:
                    dropped["bad line"] += 1
                    continue
                if (excluded and str(row.get("session") or "").startswith(excluded)
                        and row.get("task") in excluded_tasks):
                    dropped["excluded run"] += 1
                    continue
                if not _valid(row):
                    dropped[f"invalid {row.get('task')}"] += 1
                    continue
                size = sum(len(m["content"]) for m in row["messages"])
                if size > args.max_chars:
                    dropped["too long"] += 1
                    continue
                key = hashlib.sha1(json.dumps(row["messages"], ensure_ascii=False).encode()).hexdigest()
                if key in seen:
                    dropped["duplicate"] += 1
                    continue
                seen.add(key)
                kept.append(row)

    by_session = defaultdict(list)
    for row in kept:
        by_session[row.get("session") or "no-session"].append(row)
    sessions = sorted(by_session)
    random.Random(args.seed).shuffle(sessions)
    n_test = max(1, round(len(sessions) * args.test)) if len(sessions) >= 3 and args.test > 0 else 0
    n_val = max(1, round(len(sessions) * args.val)) if len(sessions) >= 3 and args.val > 0 else 0
    split_of = {s: ("test" if i < n_test else "val" if i < n_test + n_val else "train") for i, s in enumerate(sessions)}

    out = {"train": [], "val": [], "test": []}
    for s, rows in by_session.items():
        out[split_of[s]].extend(rows)
    stats = {"files": len(files), "sessions": len(sessions), "dropped": dict(dropped), "splits": {}}
    for name, rows in out.items():
        rows.sort(key=lambda r: r.get("at") or "")
        with open(os.path.join(DATA_DIR, f"{name}.jsonl"), "w", encoding="utf-8") as f:
            for r in rows:
                f.write(json.dumps({"task": r["task"], "session": r.get("session"), "messages": r["messages"],
                                    "meta": r.get("meta") or {}}, ensure_ascii=False) + "\n")
        chars = [sum(len(m["content"]) for m in r["messages"]) for r in rows]
        stats["splits"][name] = {
            "examples": len(rows),
            "sessions": sum(1 for s in sessions if split_of[s] == name),
            "by_task": dict(Counter(r["task"] for r in rows)),
            "approx_tokens": int(sum(chars) / 3.2),
            "max_chars": max(chars) if chars else 0,
        }
    with open(os.path.join(DATA_DIR, "stats.json"), "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
