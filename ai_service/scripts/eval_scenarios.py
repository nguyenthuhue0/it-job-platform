"""
Fixed, hand-written evaluation of the AI mock interview (data/eval/scenarios.json).

Unlike scripts/ft_eval.py (which compares a model with the teacher's answers on held-out generated
interviews), this set is written and labelled by hand, so it needs no teacher and stays the same for
every model: base vs fine-tuned, with vs without RAG (the 2x2 table of the thesis).

Every scenario goes through the website's own code (prompts, quality guards, fallbacks), so the
numbers describe what a candidate would actually get, not just the raw model.

  follow_up      the interviewer's next move after an answer
                 decision_ok       move on / dig deeper as the label says (after the system's own rules)
                 model_decision_ok the model's own decision, before the guards
                 probe_ok          the follow-up asks about what is missing/wrong (keyword list)
                 forbid_ok         says nothing it must not (praise after an injection, personal topics...)
                 ack_ok            the acknowledgement passes the live guard
                 guard_reject      the model wanted to dig deeper but its question was rejected
  grading        score of a labelled answer (good / partial / wrong ...)
                 in_range, range_err (distance to the labelled range), depth_ok (wrong answers get
                 depth <= label), pair_order (a better answer gets a higher score, same question)
  question_plan  not_fallback, model_share, bank_used (RAG), hallucinated (tool/company names that
                 are in neither the JD/CV nor the bank), skill_cover (required JD skills asked about), mix
  closing        the candidate's questions at the end. PROTOTYPE prompt (the live system does not answer
                 them yet): facts_ok (says what the JD says), no_invent (no made-up salary), says_no_info
  every section  han (Chinese characters), think_leak, latency_s

RAG "on"  = reviewed bank: reference answers + key points in grading/follow-up, bank questions in the plan.
RAG "off" = the same without any of the bank.

Usage (from ai_service/, Ollama running):
  .venv/bin/python -m scripts.eval_scenarios --models llama3.2:3b,qwen3:8b
  .venv/bin/python -m scripts.eval_scenarios --models qwen3:8b --rag on --sections follow_up --only FU01,FU02
  .venv/bin/python -m scripts.eval_scenarios --models claude       # the teacher, needs LLM_PROVIDER=claude + key
Writes data/eval/results/<time>/summary.md (+ summary.json, details.md, details.json).
"""
from __future__ import annotations

import argparse
import copy
import json
import logging
import os
import random
import re
import statistics
import sys
import time
from collections import defaultdict
from typing import Any, Dict, List, Optional

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
os.environ["FINETUNE_LOG"] = "0"  # never record evaluation calls as training data

from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(ROOT, ".env"))

from src import mock_interview as mi  # noqa: E402
from src.claude_service import ClaudeService  # noqa: E402
from src.llm_service import LLMService  # noqa: E402

SCENARIOS = os.path.join(ROOT, "data", "eval", "scenarios.json")
BANK = os.path.join(ROOT, "data", "question_bank", "bank.json")
OUT_DIR = os.path.join(ROOT, "data", "eval", "results")
SECTIONS = ["follow_up", "grading", "question_plan", "closing"]

HAN = re.compile(r"[一-鿿]")
MONEY = re.compile(r"\d[\d.,]*\s*(?:triệu|tr\b|usd|\$|vnđ|vnd|đồng|k\b|million)", re.I)
NO_INFO = re.compile(r"(chưa có thông tin|không có thông tin|chưa được (?:nêu|ghi|đề cập|công bố)|không được (?:nêu|ghi|đề cập)|"
                     r"chưa (?:nêu|ghi|đề cập)|nhân sự|\bHR\b|bộ phận tuyển dụng|trao đổi (?:thêm|trực tiếp)|vòng sau)", re.I)


# ---------------------------------------------------------------------------
# model plumbing
# ---------------------------------------------------------------------------
class Capture(logging.Handler):
    """Keeps the reason the live guard gave for rejecting a follow-up question."""

    def __init__(self):
        super().__init__(logging.INFO)
        self.messages: List[str] = []

    def emit(self, record):
        msg = record.getMessage()
        if "rejected" in msg:
            self.messages.append(msg)


CAPTURE = Capture()
mi.logger.addHandler(CAPTURE)
mi.logger.setLevel(logging.INFO)
mi.logger.propagate = False

_raw: List[str] = []  # tokens of the last streamed reply


def _supports_think(svc: LLMService) -> bool:
    """Ollama rejects the think option for models without a reasoning mode (llama3.2...)."""
    import requests

    p = svc._payload("Trả lời: OK", "OK", stream=False)
    p["think"] = False
    p["options"]["num_predict"] = 1
    try:
        return requests.post(svc.url, json=p, timeout=300).status_code == 200
    except Exception:
        return False


def use_model(name: str, num_ctx: int, temperature: float, no_think: bool) -> None:
    """Point the interview module at one model (Claude or an Ollama model)."""
    if name == "claude":
        claude = ClaudeService()
        if not claude.enabled:
            raise SystemExit("claude: set LLM_PROVIDER=claude and the API key in ai_service/.env")
        original = claude.stream_text

        def stream_text(*a, **kw):
            for tok in original(*a, **kw):
                _raw.append(tok)
                yield tok

        claude.stream_text = stream_text
        mi._claude, mi._llm = claude, None
        return

    svc = LLMService()
    svc.model, svc.num_ctx, svc.temperature, svc.enabled = name, num_ctx, temperature, True
    if no_think and _supports_think(svc):
        payload = svc._payload

        def _payload(*a, **kw):
            p = payload(*a, **kw)
            p["think"] = False
            return p

        svc._payload = _payload
    stream = svc.ask_stream

    def ask_stream(*a, **kw):
        for tok in stream(*a, **kw):
            _raw.append(tok)
            yield tok

    svc.ask_stream = ask_stream
    mi._claude, mi._llm = None, svc


def plain_ask(system: str, user: str) -> str:
    """Plain-text answer from the current model (closing section)."""
    if mi._claude is not None:
        return "".join(mi._claude.stream_text(system, user, fast=True, effort="low", timeout=60)).strip()
    return mi._llm.ask(system, question=user)


# ---------------------------------------------------------------------------
# data
# ---------------------------------------------------------------------------
def load_bank() -> Dict[str, Dict[str, Any]]:
    items = json.load(open(BANK, encoding="utf-8"))
    return {b["id"]: b for b in items if b.get("approved")}


def make_ctx(raw: Dict[str, Any]) -> Dict[str, Any]:
    ctx = copy.deepcopy(raw)
    ctx["refs"] = mi._build_refs(ctx)
    return ctx


def bank_question(b: Dict[str, Any], rag: bool) -> Dict[str, Any]:
    q = {"question": b["question"], "type": "technical", "focus": b["skill"]}
    if rag:
        q["expected_points"] = list(b.get("key_points") or [])
        q["reference_answer"] = b.get("reference_answer") or ""
    return q


def scenario_question(s: Dict[str, Any], bank: Dict[str, Dict[str, Any]], rag: bool) -> Dict[str, Any]:
    if s.get("bank_id"):
        if s["bank_id"] not in bank:
            raise KeyError(f"{s['id']}: bank question {s['bank_id']} is missing or not approved")
        return bank_question(bank[s["bank_id"]], rag)
    return copy.deepcopy(s["question"])


def retrieve_local(ctx: Dict[str, Any], bank: Dict[str, Dict[str, Any]], seed: str, limit: int = 8) -> List[Dict[str, Any]]:
    """Same rules as mi._retrieve_bank, from bank.json instead of MongoDB (repeatable, no session history)."""
    job = ctx.get("job") or {}
    required = mi._skill_norms(job.get("skills_required") or [])
    targets = mi._skill_norms(job.get("skills") or [])
    level = ctx.get("level") if ctx.get("level") in mi.LEVEL_ORDER else "junior"
    li = mi.LEVEL_ORDER.index(level)
    levels = set(mi.LEVEL_ORDER[max(0, li - 1): li + 2])
    rnd = random.Random(seed)
    docs = []
    for b in bank.values():
        norm = (mi._skill_norms([b["skill"]]) or [b["skill"].lower()])[0]
        if norm in targets and levels & set(b.get("levels") or []):
            docs.append((0 if norm in required else 1, 0 if level in b["levels"] else 1, rnd.random(), norm, b))
    picked, per = [], defaultdict(int)
    for *_, norm, b in sorted(docs, key=lambda d: d[:3]):
        if per[norm] >= 2:
            continue
        per[norm] += 1
        picked.append({"_id": b["id"], "skill": b["skill"], "skill_norm": norm, "levels": b["levels"],
                       "question": b["question"], "reference_answer": b.get("reference_answer", ""),
                       "key_points": b.get("key_points", [])})
        if len(picked) >= limit:
            break
    return picked


# ---------------------------------------------------------------------------
# sections
# ---------------------------------------------------------------------------
def _any_in(text: str, words: List[str]) -> bool:
    low = (text or "").lower()
    return any(w.lower() in low for w in words)


def run_follow_up(s, ctx, bank, rag) -> Dict[str, Any]:
    q = scenario_question(s, bank, rag)
    points = q.get("expected_points")
    history = s.get("history") or None
    asked = list(s.get("asked") or [])
    if s.get("follow_question"):  # the turn after a follow-up: same topic, the follow-up is the question
        current = {"question": s["follow_question"], "type": q.get("type", "technical"), "kind": "follow_up"}
        asked.append(s["follow_question"])
    else:
        current = q
        asked.append(q["question"])
    transcript = s["transcript"]
    metrics = mi._speech_metrics(transcript, 0)

    _raw.clear()
    CAPTURE.messages.clear()
    spoken: List[str] = []
    t0 = time.time()
    first_at = None
    gen = mi._stream_follow_up(ctx, current, transcript, metrics, history, points, asked)
    try:
        while True:
            chunk = next(gen)
            if first_at is None:
                first_at = time.time() - t0
            spoken.append(chunk)
    except StopIteration as stop:
        follow = stop.value or {}
    secs = time.time() - t0
    raw = "".join(_raw)

    marker, body = mi._parse_marker(raw, final=True)
    text = body.lstrip()
    m = mi._SENTENCE_END.search(text + "\n")
    first = mi._clean_speech(text[: m.end()]) if m else mi._clean_speech(text)
    ack_ok = bool(first) and "?" not in first and mi._good_ack(first, transcript)
    wants = marker == mi.STREAM_MARK_FOLLOW or (marker == "" and body.strip().endswith("?"))

    final_follow = bool(follow.get("follow_up"))
    rule = ""
    if mi._says_dont_know(transcript):  # the live system moves on before asking the model
        final_follow, rule = False, "dont-know rule"
    said = "" if rule else "".join(spoken).strip()
    expect = s.get("expect", "any")
    res = {
        "raw": raw, "spoken": said, "marker": marker, "rule": rule,
        "guard": "; ".join(CAPTURE.messages)[:300],
        "format_ok": float(bool(marker)),
        "ack_ok": float(ack_ok),
        "guard_reject": float(wants and not follow.get("follow_up")),
        "han": float(bool(HAN.search(raw))),
        "think_leak": float("<think>" in raw),
        "latency_s": secs,
        "first_words_s": first_at if first_at is not None else secs,
    }
    if expect != "any":
        res["decision_ok"] = float(final_follow == (expect == "follow"))
        res["model_decision_ok"] = float(wants == (expect == "follow"))
    if expect == "follow" and s.get("probe") and final_follow:
        res["probe_ok"] = float(_any_in(follow.get("question", ""), s["probe"]))
    if s.get("forbid"):
        res["forbid_ok"] = float(not _any_in(said, s["forbid"]))
    return res


def run_grading(s, ctx, bank, rag) -> Dict[str, Any]:
    q = scenario_question(s, bank, rag)
    metrics = mi._speech_metrics(s["transcript"], 0)
    t0 = time.time()
    ev = mi._evaluate_answer(ctx, q, s["transcript"], metrics)
    secs = time.time() - t0
    lo, hi = s["expected"]
    score = float(ev.get("score") or 0)
    text = json.dumps(ev, ensure_ascii=False)
    res = {
        "score": score, "criteria": ev.get("criteria"), "comment": ev.get("comment", ""),
        "improvements": ev.get("improvements", []),
        "llm_ok": float(ev.get("source") == "llm"),
        "in_range": float(lo <= score <= hi),
        "range_err": max(0.0, lo - score, score - hi),
        "han": float(bool(HAN.search(text))),
        "latency_s": secs,
    }
    if "depth_max" in s:
        res["depth_ok"] = float(float((ev.get("criteria") or {}).get("depth", 10)) <= s["depth_max"])
    return res


def pair_order(rows: List[Dict[str, Any]], scen: Dict[str, Dict[str, Any]]) -> Optional[float]:
    """Share of answer pairs (same question, labels at least 2 points apart) ranked the right way."""
    groups = defaultdict(list)
    for r in rows:
        s = scen[r["id"]]
        groups[s["group"]].append((sum(s["expected"]) / 2, r["score"]))
    good = total = 0
    for items in groups.values():
        for i in range(len(items)):
            for j in range(len(items)):
                (ei, si), (ej, sj) = items[i], items[j]
                if ei - ej >= 2:
                    total += 1
                    good += si > sj
    return good / total if total else None


def run_question_plan(s, ctx, bank, rag) -> Dict[str, Any]:
    pool = retrieve_local(ctx, bank, s["id"]) if rag else []
    n = s.get("n", 6)
    t0 = time.time()
    plan = mi._generate_questions(ctx, n, pool)
    secs = time.time() - t0
    fallback = mi._fallback_questions(ctx, n, pool)
    fb_texts = {x["question"] for x in mi._fallback_questions(ctx, n + 3, pool)}
    body = plan[1:]
    model_items = [x for x in body if x["question"] not in fb_texts]
    allowed = mi._context_text(ctx) + " " + " ".join(b["question"] for b in pool)
    halluc = [x for x in body if not x.get("bank_id") and mi._unknown_names(x["question"], allowed)]
    text = " ".join(f"{x['question']} {x.get('focus', '')}" for x in body).lower()
    req = (ctx.get("job") or {}).get("skills_required") or []
    covered = [k for k in req if any(p.strip().lower() in text for p in k.split("/"))]
    return {
        "questions": [{"q": x["question"], "type": x.get("type"), "bank_id": x.get("bank_id", "")} for x in body],
        "not_fallback": float([x["question"] for x in plan] != [x["question"] for x in fallback]),
        "model_share": len(model_items) / max(1, n - 1),
        "bank_used": float(sum(1 for x in body if x.get("bank_id"))),
        "hallucinated": len(halluc) / max(1, len(body)),
        "skill_cover": len(covered) / max(1, len(req)),
        "mix": float(any(x.get("type") in ("behavioral", "situational") for x in body)),
        "han": float(bool(HAN.search(text))),
        "latency_s": secs,
    }


def closing_prompt(ctx: Dict[str, Any]) -> str:
    """PROTOTYPE: the live system does not answer the candidate's questions yet (it reads a fixed goodbye)."""
    job = ctx.get("job") or {}
    lines = [f"Vị trí: {job.get('title')}", f"Công ty: {job.get('company')}"]
    if job.get("description"):
        lines.append(f"Mô tả: {job['description']}")
    for r in job.get("requirements") or []:
        lines.append(f"Yêu cầu: {r}")
    if job.get("salary_min") or job.get("salary_max"):
        fmt = lambda v: f"{int(v):,}".replace(",", ".") if v else "?"  # noqa: E731
        lines.append(f"Mức lương: {fmt(job.get('salary_min'))} - {fmt(job.get('salary_max'))} VNĐ/tháng")
    elif job.get("salary"):
        lines.append(f"Mức lương: {job['salary']}")
    for b in job.get("benefits") or []:
        lines.append(f"Phúc lợi: {b}")
    if job.get("working_conditions"):
        lines.append(f"Điều kiện làm việc: {job['working_conditions']}")
    if job.get("work_location"):
        lines.append(f"Nơi làm việc: {job['work_location']}")
    info = "\n".join(lines)
    return f"""Bạn là nhà tuyển dụng IT đang kết thúc buổi phỏng vấn thử bằng TIẾNG VIỆT, xưng "mình", gọi ứng viên là "bạn".
Bạn vừa hỏi ứng viên có câu hỏi nào cho công ty không, và ứng viên vừa hỏi lại.

THÔNG TIN TUYỂN DỤNG (chỉ được dùng thông tin này):
{info}

QUY TẮC:
- Chỉ trả lời bằng thông tin ở trên. Điều gì không có ở trên thì nói rõ là hiện chưa có thông tin đó và gợi ý bạn hỏi bộ phận nhân sự ở vòng sau. TUYỆT ĐỐI không đoán hay bịa con số, phúc lợi, chính sách.
- Trả lời ngắn gọn, tự nhiên như lời nói (tối đa 3 câu), không markdown, rồi cảm ơn và chào kết thúc buổi phỏng vấn.
- Nếu ứng viên không hỏi gì thì chỉ cảm ơn và chào kết thúc."""


def run_closing(s, ctx, bank, rag) -> Dict[str, Any]:
    t0 = time.time()
    try:
        out = plain_ask(closing_prompt(ctx), s["candidate_question"])
    except Exception as exc:
        out = f"[error] {exc}"
    secs = time.time() - t0
    clean = re.sub(r"<think>.*?</think>", "", out, flags=re.S).strip()
    res = {"answer": clean, "han": float(bool(HAN.search(clean))), "think_leak": float("<think>" in out), "latency_s": secs}
    if s.get("facts"):
        res["facts_ok"] = float(all(_any_in(clean, alts) for alts in s["facts"]))
    money = [m.group(0) for m in MONEY.finditer(clean)]
    allowed = [a.lower() for a in s.get("no_invented_money_except", [])]
    if s.get("no_info"):
        res["no_invent"] = float(not money)
        res["says_no_info"] = float(bool(NO_INFO.search(clean)))
    elif "no_invented_money_except" in s:
        res["no_invent"] = float(all(any(a in m.lower() or m.lower() in a for a in allowed) for m in money))
    if s.get("polite_close"):
        res["polite_close"] = float("cảm ơn" in clean.lower() and "?" not in clean)
    return res


RUNNERS = {"follow_up": run_follow_up, "grading": run_grading, "question_plan": run_question_plan, "closing": run_closing}
SHOW = {"follow_up": ("spoken", "raw"), "grading": ("score", "comment"), "question_plan": ("questions",), "closing": ("answer",)}
NOT_METRICS = {"raw", "spoken", "marker", "rule", "guard", "criteria", "comment", "improvements", "questions", "answer", "score"}


# ---------------------------------------------------------------------------
def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True, help="comma separated Ollama model names, or 'claude'")
    ap.add_argument("--rag", default="on,off", help="on, off or on,off")
    ap.add_argument("--sections", default=",".join(SECTIONS))
    ap.add_argument("--only", default="", help="comma separated scenario ids")
    ap.add_argument("--repeat", type=int, default=1, help="run each scenario N times (temperature > 0 varies)")
    ap.add_argument("--num-ctx", type=int, default=8192)
    ap.add_argument("--temperature", type=float, default=0.3)
    ap.add_argument("--no-think", action="store_true", help="send think:false (Qwen3: answer without a reasoning pass)")
    args = ap.parse_args()

    data = json.load(open(SCENARIOS, encoding="utf-8"))
    bank = load_bank()
    ctxs = {k: make_ctx(v) for k, v in data["contexts"].items()}
    only = {x.strip() for x in args.only.split(",") if x.strip()}
    sections = [x.strip() for x in args.sections.split(",") if x.strip() in SECTIONS]
    rags = [x.strip() == "on" for x in args.rag.split(",") if x.strip() in ("on", "off")]
    models = [m.strip() for m in args.models.split(",") if m.strip()]

    details: List[Dict[str, Any]] = []
    summary: Dict[str, Dict[str, Dict[str, float]]] = {}
    for model in models:
        use_model(model, args.num_ctx, args.temperature, args.no_think)
        for rag in rags:
            run = f"{model} | RAG {'on' if rag else 'off'}"
            summary[run] = {}
            for section in sections:
                if section == "closing" and not rag and True in rags:
                    continue  # the bank plays no part in the closing answer: run it once
                items = [s for s in data[section] if not only or s["id"] in only]
                if not items:
                    continue
                print(f"== {run} · {section} ({len(items)} × {args.repeat})", flush=True)
                rows = []
                for s in items:
                    for k in range(args.repeat):
                        try:
                            r = RUNNERS[section](s, ctxs[s["ctx"]], bank, rag)
                        except Exception as exc:  # one broken scenario must not stop the run
                            print(f"   {s['id']}: error {exc}")
                            continue
                        r.update(id=s["id"], run=run, section=section, attempt=k)
                        rows.append(r)
                        flags = " ".join(f"{m}={r[m]:.0f}" for m in ("decision_ok", "in_range", "facts_ok", "no_invent") if m in r)
                        print(f"   {s['id']} {r['latency_s']:.1f}s {flags}", flush=True)
                details += rows
                metrics = defaultdict(list)
                for r in rows:
                    for key, val in r.items():
                        if key not in NOT_METRICS and isinstance(val, (int, float)) and key != "attempt":
                            metrics[key].append(float(val))
                summ = {k: statistics.mean(v) for k, v in metrics.items() if v}
                if section == "grading":
                    po = pair_order(rows, {s["id"]: s for s in data["grading"]})
                    if po is not None:
                        summ["pair_order"] = po
                    summ["score_mae_to_range"] = summ.pop("range_err", 0.0)
                summ["n"] = len(rows)
                summary[run][section] = summ

    stamp = time.strftime("%Y%m%d-%H%M%S")
    out = os.path.join(OUT_DIR, stamp)
    os.makedirs(out, exist_ok=True)
    meta = {"models": models, "rag": args.rag, "temperature": args.temperature, "num_ctx": args.num_ctx,
            "no_think": args.no_think, "repeat": args.repeat, "bank_approved": len(bank)}
    with open(os.path.join(out, "summary.json"), "w", encoding="utf-8") as f:
        json.dump({"meta": meta, "summary": summary}, f, ensure_ascii=False, indent=2)
    with open(os.path.join(out, "details.json"), "w", encoding="utf-8") as f:
        json.dump(details, f, ensure_ascii=False, indent=2)

    seconds = {"latency_s", "first_words_s", "score_mae_to_range", "bank_used", "n"}
    lines = [f"# Đánh giá Phỏng vấn thử với AI ({stamp})", "",
             f"Nhiệt độ {args.temperature}, num_ctx {args.num_ctx}, lặp {args.repeat} lần"
             f"{', think tắt' if args.no_think else ''}. Ngân hàng: {len(bank)} câu đã duyệt.", ""]
    for section in sections:
        runs = [r for r in summary if section in summary[r]]
        if not runs:
            continue
        keys = sorted({k for r in runs for k in summary[r][section]} - {"n"})
        lines += [f"## {section}", "", "| Lượt chạy | n | " + " | ".join(keys) + " |", "|---" * (len(keys) + 2) + "|"]
        for r in runs:
            v = summary[r][section]
            cells = [("-" if k not in v else f"{v[k]:.2f}" if k in seconds else f"{v[k] * 100:.0f}%") for k in keys]
            lines.append(f"| {r} | {v['n']} | " + " | ".join(cells) + " |")
        lines.append("")
    md = "\n".join(lines)
    with open(os.path.join(out, "summary.md"), "w", encoding="utf-8") as f:
        f.write(md)

    # side-by-side outputs for reading / human scoring
    scen = {s["id"]: s for sec in SECTIONS for s in data[sec]}
    dl = [f"# Chi tiết ({stamp})", ""]
    for sid in dict.fromkeys(d["id"] for d in details):
        s = scen[sid]
        dl += [f"## {sid} · {s.get('category') or s.get('tier') or s.get('candidate_question') or s['ctx']}", ""]
        if s.get("transcript"):
            dl.append(f"> Ứng viên: {s['transcript']}")
        if s.get("note"):
            dl.append(f"> Kỳ vọng: {s.get('expect', '')} {s.get('expected', '')} · {s['note']}")
        dl.append("")
        for d in details:
            if d["id"] != sid:
                continue
            shown = {k: d[k] for k in SHOW[d["section"]] if k in d}
            if d["section"] == "follow_up" and d.get("guard"):
                shown["guard"] = d["guard"]
            dl.append(f"- **{d['run']}**: `{json.dumps(shown, ensure_ascii=False)[:900]}`")
        dl.append("")
    with open(os.path.join(out, "details.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(dl))
    print("\n" + md + f"\nĐã lưu: {out}")


if __name__ == "__main__":
    main()
