"""
Question bank for the AI mock interview ("Phỏng vấn thử bằng AI").

Reviewed technical questions with reference answers. At the start of an interview the service
retrieves the bank questions for the JD's skills and level (RAG); when one is asked, its reference
answer is what the answer is graded against. Only items a person approved are ever used.

Workflow (run from the ai_service folder):

  1) See which skills the jobs in the system ask for most:
       .venv/bin/python scripts/question_bank.py skills --top 30

  2) Let Claude DRAFT questions + reference answers into a JSON file (costs API credits):
       .venv/bin/python scripts/question_bank.py draft --skills "React,Node.js,MongoDB" --per-skill 6
       .venv/bin/python scripts/question_bank.py draft --top-jobs 15 --per-skill 6
     New drafts are appended to data/question_bank/bank.json with "approved": false.
     Skills that already have drafts are skipped (add --more to draft extra questions for them).

  3) REVIEW in an editor: fix wrong or outdated facts in reference_answer / key_points, delete
     items you don't want, then set "approved": true on each item you checked.
     Optionally fill "reviewer_note".

  4) Import into MongoDB (only approved items become usable; un-approving an item disables it):
       .venv/bin/python scripts/question_bank.py import

  5) Check what is in the database:
       .venv/bin/python scripts/question_bank.py stats
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, List

from dotenv import load_dotenv

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
os.chdir(PROJECT_ROOT)  # relative paths (config/skills.json, data/...) resolve like the service's
load_dotenv()

from src.facts_layer import get_skill_normalizer  # noqa: E402

COLLECTION = "interview_question_bank"
DEFAULT_FILE = os.path.join("data", "question_bank", "bank.json")
LEVELS = ["intern", "entry", "junior", "mid", "senior", "lead"]
REQUIRED_FIELDS = ("id", "skill", "levels", "question", "reference_answer", "key_points")


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _db():
    from pymongo import MongoClient

    uri = os.getenv("MONGODB_URI")
    if not uri:
        sys.exit("Missing MONGODB_URI in .env")
    return MongoClient(uri)[os.getenv("MONGODB_DB_NAME", "job_portal")]


def _normalizer():
    return get_skill_normalizer(os.getenv("SKILLS_JSON_PATH") or os.getenv("SKILLS_CONFIG_PATH") or "./config/skills.json")


def _slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "skill"


def load_items(path: str) -> List[Dict[str, Any]]:
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        sys.exit(f"{path}: expected a JSON array of questions")
    return data


def save_items(path: str, items: List[Dict[str, Any]]) -> None:
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(items, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def validate_item(item: Dict[str, Any]) -> List[str]:
    """Problems that block an item from being imported."""
    errors = [f"missing {k}" for k in REQUIRED_FIELDS if not item.get(k)]
    levels = item.get("levels") or []
    if not isinstance(levels, list) or any(lv not in LEVELS for lv in levels):
        errors.append(f"levels must be a list of {LEVELS}")
    if not isinstance(item.get("key_points"), list):
        errors.append("key_points must be a list")
    if item.get("question") and not str(item["question"]).strip().endswith("?"):
        errors.append("question should end with '?'")
    return errors


# ---------------------------------------------------------------------------
# skills: what the jobs ask for
# ---------------------------------------------------------------------------
def top_job_skills(top: int) -> List[str]:
    sn = _normalizer()
    counts: Counter = Counter()
    display: Dict[str, str] = {}
    for job in _db().get_collection("jobs").find({}, {"skills_required.skill_name": 1}):
        for s in job.get("skills_required") or []:
            name = (s or {}).get("skill_name")
            norm = sn.normalize_one_norm(name) if name else None
            if norm:
                counts[norm] += 1
                display.setdefault(norm, sn.display_from_norm(norm) if sn.display_from_norm(norm) != norm else name)
    return [display[n] for n, _ in counts.most_common(top)]


def cmd_skills(args) -> None:
    for i, s in enumerate(top_job_skills(args.top), 1):
        print(f"{i:>3}. {s}")


# ---------------------------------------------------------------------------
# draft: Claude writes questions + reference answers (to be reviewed)
# ---------------------------------------------------------------------------
DRAFT_SYSTEM = """Bạn là kỹ sư phần mềm nhiều kinh nghiệm phỏng vấn tuyển dụng, đang soạn NGÂN HÀNG CÂU HỎI PHỎNG VẤN KỸ THUẬT bằng TIẾNG VIỆT (giữ thuật ngữ kỹ thuật tiếng Anh).
Ngân hàng này dùng để chấm điểm ứng viên thật, nên ĐỘ CHÍNH XÁC là quan trọng nhất:
- Chỉ đưa vào kiến thức chuẩn, ổn định, được tài liệu chính thức hoặc cộng đồng công nhận rộng rãi. Không đưa vào nội dung bạn không chắc chắn.
- Nếu một ý phụ thuộc phiên bản (ví dụ React 18, Java 21), ghi rõ phiên bản trong đáp án.
- question: hỏi bằng lời nói được (không yêu cầu viết code), ngắn gọn (tối đa 2 câu), kết thúc bằng dấu hỏi.
- reference_answer: đáp án tham khảo 4-8 câu, đúng bản chất, có ví dụ ngắn khi hữu ích.
- key_points: 3-5 ý chính mà một câu trả lời tốt phải có (để chấm điểm).
- levels: các cấp độ phù hợp trong [intern, entry, junior, mid, senior, lead]; mỗi câu 1-3 cấp liền nhau.
- Phân bố độ khó: khoảng 1/3 cho fresher/junior, 1/3 cho junior/mid, 1/3 cho mid/senior.
- Các câu không trùng ý với nhau và không trùng với các câu đã có."""


def draft_for_skill(claude, skill: str, count: int, existing: List[str]) -> List[Dict[str, Any]]:
    schema = {
        "type": "object",
        "properties": {"questions": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "question": {"type": "string"},
                "reference_answer": {"type": "string"},
                "key_points": {"type": "array", "items": {"type": "string"}},
                "levels": {"type": "array", "items": {"type": "string", "enum": LEVELS}},
            },
            "required": ["question", "reference_answer", "key_points", "levels"],
            "additionalProperties": False,
        }}},
        "required": ["questions"],
        "additionalProperties": False,
    }
    have = ("\nCÁC CÂU ĐÃ CÓ (không lặp lại):\n" + "\n".join(f"- {q}" for q in existing)) if existing else ""
    out = claude.ask_json(
        DRAFT_SYSTEM,
        f"Soạn {count} câu hỏi phỏng vấn kỹ thuật về {skill}.{have}",
        schema,
        effort="high",
        max_tokens=16000,
        timeout=300,
    )
    return out.get("questions") or []


def cmd_draft(args) -> None:
    from src.claude_service import ClaudeService

    if args.skills:
        skills = [s.strip() for s in args.skills.split(",") if s.strip()]
    elif args.top_jobs:
        skills = top_job_skills(args.top_jobs)
    else:
        sys.exit("Give --skills \"React,Node.js\" or --top-jobs N")

    sn = _normalizer()
    items = load_items(args.file)
    claude = ClaudeService()
    print(f"Drafting with {claude.model} into {args.file}")
    for skill in skills:
        norm = sn.normalize_one_norm(skill) or skill.lower()
        same = [it for it in items if (sn.normalize_one_norm(it.get("skill", "")) or "") == norm]
        if same and not args.more:
            print(f"- {skill}: already has {len(same)} item(s), skipped (use --more for extra)")
            continue
        try:
            drafts = draft_for_skill(claude, skill, args.per_skill, [it["question"] for it in same])
        except Exception as exc:  # keep what was drafted so far
            print(f"- {skill}: FAILED ({exc})")
            continue
        prefix = _slug(norm)
        used = [int(m.group(1)) for it in items if (m := re.fullmatch(rf"{re.escape(prefix)}-(\d+)", str(it.get("id", ""))))]
        n = max(used, default=0)
        added = 0
        for d in drafts:
            item = {
                "id": f"{prefix}-{n + 1:03d}",
                "skill": skill,
                "levels": [lv for lv in d.get("levels") or [] if lv in LEVELS] or ["junior"],
                "question": str(d.get("question") or "").strip(),
                "reference_answer": str(d.get("reference_answer") or "").strip(),
                "key_points": [str(p).strip() for p in d.get("key_points") or [] if str(p).strip()],
                "approved": False,
                "reviewer_note": "",
                "origin": "claude_draft",
            }
            if not validate_item(item):
                n += 1
                items.append(item)
                added += 1
        save_items(args.file, items)  # after every skill, so a failure later loses nothing
        print(f"- {skill}: +{added} draft(s)")
    pending = sum(1 for it in items if not it.get("approved"))
    print(f"\nDone. {pending} item(s) waiting for review in {args.file} (set \"approved\": true after checking).")


# ---------------------------------------------------------------------------
# import: approved items -> MongoDB
# ---------------------------------------------------------------------------
def cmd_import(args) -> None:
    from pymongo import ASCENDING, UpdateOne

    sn = _normalizer()
    items = load_items(args.file)
    if not items:
        sys.exit(f"No items in {args.file}")
    col = _db().get_collection(COLLECTION)
    col.create_index([("status", ASCENDING), ("skill_norm", ASCENDING)])

    now = datetime.now(timezone.utc)
    ops, approved, disabled, invalid = [], 0, 0, 0
    seen = set()
    for it in items:
        item_id = str(it.get("id") or "").strip()
        if not item_id or item_id in seen:
            print(f"  ! skipped: missing or duplicate id {item_id!r}")
            invalid += 1
            continue
        seen.add(item_id)
        if not it.get("approved"):
            # un-approved (or never approved): make sure it is not used
            ops.append(UpdateOne({"_id": item_id}, {"$set": {"status": "unapproved", "updated_at": now}}))
            disabled += 1
            continue
        problems = validate_item(it)
        if problems:
            print(f"  ! {item_id}: not imported ({'; '.join(problems)})")
            invalid += 1
            continue
        ops.append(UpdateOne({"_id": item_id}, {"$set": {
            "skill": it["skill"],
            "skill_norm": sn.normalize_one_norm(it["skill"]) or it["skill"].lower(),
            "levels": it["levels"],
            "type": "technical",
            "question": it["question"].strip(),
            "reference_answer": it["reference_answer"].strip(),
            "key_points": [str(p).strip() for p in it["key_points"] if str(p).strip()],
            "status": "approved",
            "origin": it.get("origin") or "manual",
            "reviewer_note": it.get("reviewer_note") or "",
            "updated_at": now,
        }, "$setOnInsert": {"created_at": now}}, upsert=True))
        approved += 1
    if ops:
        col.bulk_write(ops, ordered=False)
    print(f"Imported {approved} approved question(s); {disabled} not approved (disabled); {invalid} skipped.")


def cmd_stats(args) -> None:
    col = _db().get_collection(COLLECTION)
    rows = list(col.aggregate([
        {"$group": {"_id": {"skill": "$skill", "status": "$status"}, "n": {"$sum": 1}}},
        {"$sort": {"_id.skill": 1}},
    ]))
    if not rows:
        print("Question bank is empty.")
        return
    table: Dict[str, Counter] = {}
    for r in rows:
        table.setdefault(r["_id"]["skill"], Counter())[r["_id"]["status"]] += r["n"]
    print(f"{'Skill':<24}{'approved':>10}{'unapproved':>12}")
    for skill, c in table.items():
        print(f"{skill:<24}{c['approved']:>10}{c['unapproved']:>12}")


def main() -> None:
    p = argparse.ArgumentParser(description="Question bank for the AI mock interview (see the docstring for the workflow).")
    sub = p.add_subparsers(dest="cmd", required=True)

    s = sub.add_parser("skills", help="most requested skills in the jobs collection")
    s.add_argument("--top", type=int, default=30)
    s.set_defaults(func=cmd_skills)

    d = sub.add_parser("draft", help="Claude drafts questions into the JSON file (needs review)")
    d.add_argument("--skills", help='comma separated, e.g. "React,Node.js"')
    d.add_argument("--top-jobs", type=int, help="draft for the N most requested skills in jobs")
    d.add_argument("--per-skill", type=int, default=6)
    d.add_argument("--more", action="store_true", help="also draft for skills that already have items")
    d.add_argument("--file", default=DEFAULT_FILE)
    d.set_defaults(func=cmd_draft)

    i = sub.add_parser("import", help="import approved items into MongoDB")
    i.add_argument("--file", default=DEFAULT_FILE)
    i.set_defaults(func=cmd_import)

    st = sub.add_parser("stats", help="questions per skill in MongoDB")
    st.set_defaults(func=cmd_stats)

    args = p.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
