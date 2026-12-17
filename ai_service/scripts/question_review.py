"""
Review the question bank quickly, one question at a time, in the terminal.

Reads/writes data/question_bank/bank.json (the same file scripts/question_bank.py uses) and saves
after EVERY decision, so you can quit (q or Ctrl+C) and continue later.

  .venv/bin/python scripts/question_review.py                 # questions not reviewed yet
  .venv/bin/python scripts/question_review.py --skill React   # only one skill
  .venv/bin/python scripts/question_review.py --ids react-001,react-004
  .venv/bin/python scripts/question_review.py --all           # review again, including approved ones
  .venv/bin/python scripts/question_review.py --stats         # numbers for the report

Keys:  a approve   e edit then approve   n note, leave for later   d delete   s skip   q quit

Every decision is also recorded on the item ("review": action, time, edited fields) and deletions go to
data/question_bank/review_log.json, so --stats can report: kept as is / edited / deleted / left open.
After reviewing, import the approved items:  .venv/bin/python scripts/question_bank.py import
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import textwrap
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, List

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANK_FILE = os.path.join(ROOT, "data", "question_bank", "bank.json")
LOG_FILE = os.path.join(ROOT, "data", "question_bank", "review_log.json")
LEVELS = ["intern", "entry", "junior", "mid", "senior", "lead"]
WIDTH = 92

B, DIM, GREEN, RED, YELLOW, CYAN, RESET = "\033[1m", "\033[2m", "\033[32m", "\033[31m", "\033[33m", "\033[36m", "\033[0m"
if not sys.stdout.isatty():
    B = DIM = GREEN = RED = YELLOW = CYAN = RESET = ""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load(path: str, default: Any) -> Any:
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _save(path: str, data: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def _merge_save(item: Dict[str, Any], removed: bool = False) -> None:
    """Write ONE decision into the file as it is on disk now.

    The tool keeps its list in memory while you review, so saving that whole list would overwrite
    anything added to bank.json meanwhile (new questions drafted by someone else). Re-read the file,
    change only this item, save.
    """
    disk = _load(BANK_FILE, [])
    pos = next((n for n, d in enumerate(disk) if d.get("id") == item["id"]), None)
    if removed:
        if pos is not None:
            disk.pop(pos)
    elif pos is None:
        disk.append(item)
    else:
        disk[pos] = item
    _save(BANK_FILE, disk)


def _key(prompt: str) -> str:
    """One key press (no Enter) in a real terminal; a line of input when piped."""
    print(prompt, end="", flush=True)
    try:
        import termios
        import tty

        fd = sys.stdin.fileno()
        old = termios.tcgetattr(fd)
        try:
            tty.setcbreak(fd)
            ch = sys.stdin.read(1)
        finally:
            termios.tcsetattr(fd, termios.TCSADRAIN, old)
        print(ch)
    except Exception:
        line = sys.stdin.readline()
        ch = "q" if not line else (line.strip()[:1] or "\n")
    if ch == "\x03":
        raise KeyboardInterrupt
    return ch.lower()


def _ask(prompt: str, default: str = "") -> str:
    shown = f" [{default[:50]}...]" if len(default) > 50 else (f" [{default}]" if default else "")
    line = input(f"{prompt}{shown}: ").strip()
    return line or default


def _wrap(text: str, indent: str = "  ") -> str:
    return "\n".join(textwrap.fill(p, WIDTH, initial_indent=indent, subsequent_indent=indent) for p in str(text).split("\n"))


def _show(item: Dict[str, Any], pos: int, total: int) -> None:
    print("\n" + "─" * WIDTH)
    print(f"{B}{item['id']}{RESET}  {CYAN}{item.get('skill')}{RESET}  levels: {', '.join(item.get('levels') or [])}   "
          f"{DIM}({pos}/{total}){RESET}")
    print(f"\n{B}Câu hỏi{RESET}\n{_wrap(item.get('question', ''))}")
    print(f"\n{B}Ý chính (key_points){RESET}")
    for p in item.get("key_points") or []:
        print(_wrap(f"• {p}"))
    print(f"\n{B}Đáp án mẫu{RESET}\n{_wrap(item.get('reference_answer', ''))}")
    if item.get("reviewer_note"):
        print(f"\n{YELLOW}Ghi chú: {item['reviewer_note']}{RESET}")
    print()


def _edit(item: Dict[str, Any]) -> List[str]:
    """Interactive field editor; returns the names of the fields that changed."""
    changed: List[str] = []
    while True:
        print("Sửa: [1] câu hỏi  [2] đáp án mẫu  [3] ý chính  [4] cấp độ  [Enter] xong")
        c = _key("> ")
        if c in ("", "\n", "\r", "x", "q"):
            return changed
        if c == "1":
            v = _ask("Câu hỏi mới (Enter = giữ nguyên)", item["question"])
            if v != item["question"]:
                item["question"] = v if v.endswith("?") else v.rstrip(".") + "?"
                changed.append("question")
        elif c == "2":
            v = _ask("Đáp án mới (Enter = giữ nguyên)", item["reference_answer"])
            if v != item["reference_answer"]:
                item["reference_answer"] = v
                changed.append("reference_answer")
        elif c == "3":
            print("Nhập từng ý, mỗi dòng một ý, dòng trống để kết thúc (nhập '-' để giữ nguyên danh sách cũ):")
            new, first = [], True
            while True:
                line = input("  • ").strip()
                if first and line == "-":
                    new = None
                    break
                first = False
                if not line:
                    break
                new.append(line)
            if new:
                item["key_points"] = new
                changed.append("key_points")
        elif c == "4":
            v = _ask(f"Cấp độ, cách nhau dấu phẩy ({', '.join(LEVELS)})", ", ".join(item.get("levels") or []))
            lv = [x.strip().lower() for x in v.split(",") if x.strip()]
            if lv and all(x in LEVELS for x in lv) and lv != item.get("levels"):
                item["levels"] = lv
                changed.append("levels")
            elif lv and not all(x in LEVELS for x in lv):
                print(f"{RED}Cấp độ không hợp lệ, bỏ qua.{RESET}")


def _stats() -> None:
    items = _load(BANK_FILE, [])
    log = _load(LOG_FILE, {"deleted": []})
    reviewed = [i for i in items if i.get("review")]
    actions = Counter(i["review"]["action"] for i in reviewed)
    deleted = log.get("deleted", [])
    approved = sum(1 for i in items if i.get("approved"))
    n_total = len(items) + len(deleted)
    print(f"Tổng số câu AI soạn:        {n_total}")
    print(f"Đã duyệt (approved=true):   {approved}")
    print(f"  giữ nguyên:               {actions.get('approved', 0)}")
    print(f"  có sửa:                   {actions.get('edited', 0)}")
    print(f"Đã xóa:                     {len(deleted)}")
    print(f"Để lại có ghi chú:          {actions.get('noted', 0)}")
    print(f"Chưa duyệt:                 {sum(1 for i in items if not i.get('review') and not i.get('approved'))}")
    fields = Counter(f for i in reviewed for f in (i["review"].get("edited") or []))
    if fields:
        print("Trường hay phải sửa:        " + ", ".join(f"{k} ({v})" for k, v in fields.most_common()))
    done = actions.get("approved", 0) + actions.get("edited", 0) + len(deleted)
    if done:
        print(f"Tỉ lệ cần sửa hoặc loại:    {100 * (actions.get('edited', 0) + len(deleted)) / done:.0f}% (trong {done} câu đã quyết định)")
    by_skill = Counter(i["skill"] for i in items if i.get("approved"))
    if by_skill:
        print("Đã duyệt theo kỹ năng:      " + ", ".join(f"{k} {v}" for k, v in by_skill.items()))


def main() -> None:
    global BANK_FILE, LOG_FILE
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--skill", help="chỉ duyệt một kỹ năng, ví dụ React")
    ap.add_argument("--ids", help="chỉ duyệt các id này, cách nhau dấu phẩy")
    ap.add_argument("--all", action="store_true", help="duyệt lại cả câu đã duyệt")
    ap.add_argument("--stats", action="store_true", help="in số liệu cho báo cáo rồi thoát")
    ap.add_argument("--file", default=BANK_FILE)
    args = ap.parse_args()

    if args.file != BANK_FILE:
        BANK_FILE = args.file
        LOG_FILE = os.path.join(os.path.dirname(args.file), "review_log.json")
    if args.stats:
        return _stats()

    items: List[Dict[str, Any]] = _load(BANK_FILE, [])
    if not items:
        sys.exit(f"Chưa có câu hỏi nào trong {BANK_FILE}")
    log = _load(LOG_FILE, {"deleted": []})
    ids = {x.strip() for x in (args.ids or "").split(",") if x.strip()}
    queue = [i for i in items
             if (args.all or not (i.get("review") or i.get("approved")))
             and (not args.skill or i.get("skill", "").lower() == args.skill.lower())
             and (not ids or i["id"] in ids)]
    if not queue:
        print("Không còn câu nào cần duyệt. Dùng --all để duyệt lại, --stats để xem số liệu.")
        return _stats()

    print(f"{B}Duyệt {len(queue)} câu.{RESET} Phím: a duyệt · e sửa rồi duyệt · n ghi chú để sau · d xóa · s bỏ qua · q thoát")
    counts: Counter = Counter()
    try:
        for pos, item in enumerate(queue, 1):
            while True:
                _show(item, pos, len(queue))
                k = _key(f"{B}[a]{RESET}duyệt  {B}[e]{RESET}sửa  {B}[n]{RESET}ghi chú  {B}[d]{RESET}xóa  {B}[s]{RESET}bỏ qua  {B}[q]{RESET}thoát > ")
                if k == "a":
                    item.update(approved=True, review={"action": "approved", "at": _now(), "edited": []})
                    counts["approved"] += 1
                elif k == "e":
                    changed = _edit(item)
                    item.update(approved=True, review={"action": "edited" if changed else "approved", "at": _now(), "edited": changed})
                    counts["edited" if changed else "approved"] += 1
                elif k == "n":
                    note = _ask("Ghi chú (vì sao chưa duyệt)", item.get("reviewer_note", ""))
                    item.update(approved=False, reviewer_note=note, review={"action": "noted", "at": _now(), "edited": []})
                    counts["noted"] += 1
                elif k == "d":
                    if _key(f"{RED}Xóa {item['id']}? (y/n) {RESET}") != "y":
                        continue
                    reason = _ask("Lý do xóa (tùy chọn)")
                    log["deleted"].append({"id": item["id"], "skill": item.get("skill"), "question": item.get("question"),
                                           "reason": reason, "at": _now()})
                    items.remove(item)
                    counts["deleted"] += 1
                elif k == "s":
                    counts["skipped"] += 1
                elif k == "q":
                    raise KeyboardInterrupt
                else:
                    continue
                if k != "s":
                    _merge_save(item, removed=(k == "d"))
                    _save(LOG_FILE, log)
                if k in ("a", "e"):
                    print(f"{GREEN}✓ đã duyệt {item['id']}{RESET}")
                break
    except (KeyboardInterrupt, EOFError):
        print("\nĐã dừng, mọi quyết định trước đó đã được lưu.")
    _save(LOG_FILE, log)
    print(f"\nPhiên này: duyệt {counts['approved']}, sửa {counts['edited']}, xóa {counts['deleted']}, "
          f"ghi chú {counts['noted']}, bỏ qua {counts['skipped']}.\n")
    _stats()
    print("\nBước tiếp theo, nạp câu đã duyệt vào cơ sở dữ liệu:\n  .venv/bin/python scripts/question_bank.py import")


if __name__ == "__main__":
    main()
