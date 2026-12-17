"""
Step 1 of fine-tuning: generate training data by distillation (Claude = teacher).

Runs complete mock interviews through the REAL interview API (/start, /turn/stream, /finish) in-process.
Claude plays the interviewer (the code path the website uses), and a second Claude prompt plays the
candidate with a persona and a chosen answer quality (strong, vague, off-topic, "I don't know", stops
mid-sentence...). Every interviewer step Claude takes is saved by src/finetune_log.py:

  question plan · follow-up turn (stream format) · grading · report summary

Output: ai_service/data/finetune/raw/<date>.jsonl   (then run scripts/ft_build_dataset.py)
Personas/jobs are cached in data/finetune/personas.json so a later run reuses them.

Needs LLM_PROVIDER=claude and ANTHROPIC_API_KEY in ai_service/.env.
Sessions are stored in the separate collection `mock_interviews_synthetic` (never mixed with real users').

Usage (from ai_service/):
  .venv/bin/python -m scripts.ft_generate --sessions 2 --max-usd 2          # small trial first
  .venv/bin/python -m scripts.ft_generate --sessions 150 --max-usd 60
Options:
  --personas N   how many synthetic candidates to create the first time (default 40)
  --real-jobs    also interview for the real jobs in MongoDB (default: on)
  --seed S       random seed (default: time based)
  --teacher-model / --turn-model   interviewer models (default CLAUDE_MODEL / CLAUDE_FAST_MODEL)
  --candidate-model M              plays the candidate + writes personas (default claude-haiku-5-5:
                                   its words are not training targets, so the cheap model is enough)
  --grade-rate R                   share of sessions graded by the teacher (grading is ~3/4 of the cost;
                                   ungraded sessions still yield the plan and every interviewer turn)
Small budget (~$8), for example:
  .venv/bin/python -m scripts.ft_generate --sessions 60 --grade-rate 0.2 --max-usd 4
"""
from __future__ import annotations

import argparse
import copy
import json
import os
import random
import re
import sys
import time
import unicodedata
from concurrent.futures import wait
from typing import Any, Dict, List, Optional

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from dotenv import load_dotenv  # noqa: E402

load_dotenv(os.path.join(ROOT, ".env"))
os.environ["FINETUNE_LOG"] = "1"

from flask import Flask  # noqa: E402

from src import finetune_log as ft  # noqa: E402
from src import mock_interview as mi  # noqa: E402
from src.claude_service import ClaudeService  # noqa: E402
from src.database import get_database  # noqa: E402
from src.llm_service import LLMService  # noqa: E402

DATA_DIR = os.path.join(ROOT, "data", "finetune")
PERSONA_FILE = os.path.join(DATA_DIR, "personas.json")
SYNTH_COLLECTION = "mock_interviews_synthetic"
MAX_TURNS = 24

ROLES = [
    ("Backend Developer (Java Spring Boot)", "junior"), ("Backend Developer (Node.js)", "mid"),
    ("Frontend Developer (ReactJS)", "entry"), ("Frontend Developer (VueJS)", "junior"),
    ("Fullstack Developer (MERN)", "junior"), ("Mobile Developer (Flutter)", "junior"),
    ("Mobile Developer (Android Kotlin)", "mid"), ("iOS Developer (Swift)", "junior"),
    (".NET Developer (C#)", "mid"), ("Python Developer (Django/FastAPI)", "junior"),
    ("PHP Developer (Laravel)", "entry"), ("Golang Developer", "mid"),
    ("Data Analyst (SQL, Power BI)", "entry"), ("Data Engineer", "mid"),
    ("AI/Machine Learning Engineer", "junior"), ("DevOps Engineer (AWS, Docker, Kubernetes)", "mid"),
    ("QA/Tester (Manual + Automation)", "intern"), ("Automation Tester (Selenium, Playwright)", "junior"),
    ("Business Analyst", "junior"), ("UI/UX Designer", "entry"),
    ("Embedded Software Engineer (C/C++)", "junior"), ("Game Developer (Unity)", "entry"),
    ("Thực tập sinh Lập trình Web", "intern"), ("Thực tập sinh Kiểm thử phần mềm", "intern"),
    ("Senior Backend Engineer (Microservices)", "senior"), ("Tech Lead (Java)", "lead"),
    ("System Administrator / Network Engineer", "junior"), ("Security Engineer (Pentest)", "mid"),
    ("Project Manager IT", "senior"), ("Salesforce / ERP Consultant", "junior"),
]

# how the simulated candidate answers (weights shift with the persona's strength 1..5)
BEHAVIOURS = {
    "strong": "Trả lời tốt: đúng trọng tâm, có ví dụ cụ thể từ kinh nghiệm/dự án trong hồ sơ, có kết quả hoặc số liệu, 80-160 từ.",
    "average": "Trả lời ở mức trung bình: đúng ý chính nhưng thiếu chi tiết hoặc thiếu ví dụ, 40-90 từ.",
    "vague": "Trả lời chung chung, nói lý thuyết sáo rỗng, không có ví dụ cụ thể, 30-60 từ.",
    "short": "Trả lời rất ngắn, 5-15 từ, như người đang hồi hộp.",
    "rambling": "Trả lời dài dòng, lan man, có ý đúng nhưng lẫn nhiều chi tiết thừa, 140-220 từ.",
    "wrong": "Trả lời tự tin nhưng có một hiểu lầm kỹ thuật rõ ràng (nói sai một khái niệm), 40-90 từ.",
    "off_topic": "Trả lời lệch đề: nói về một chuyện liên quan nhưng không trả lời đúng câu hỏi, 30-70 từ.",
    "dont_know": "Thừa nhận thật thà là chưa biết/chưa làm phần này, có thể nói thêm 1 câu mình sẽ tìm hiểu.",
    "unfinished": "Đang trả lời thì ngập ngừng dừng giữa câu (câu cuối bỏ dở, kết thúc bằng từ như 'là', 'thì', 'và', 'của mình là').",
    "ask_back": "Chưa trả lời ngay mà hỏi lại nhà tuyển dụng để làm rõ câu hỏi (1 câu), rồi trả lời ngắn theo cách hiểu của mình.",
}
CLOSING_BEHAVIOURS = [
    "Hỏi nhà tuyển dụng một câu về mức lương hoặc chế độ đãi ngộ.",
    "Hỏi về quy trình làm việc của team, công nghệ team đang dùng.",
    "Hỏi về cơ hội đào tạo, lộ trình thăng tiến.",
    "Nói là không có câu hỏi nào, cảm ơn nhà tuyển dụng.",
    "Hỏi khi nào có kết quả phỏng vấn.",
]


# answers where the interviewer has to think (the teacher's turn is worth most there);
# "don't know" and "unfinished" are handled by rules before the model is asked, so they are not boosted
HARD_BEHAVIOURS = ("wrong", "ask_back", "off_topic", "vague", "rambling")
HARD_BOOST = 1.0  # set by --hard-cases


def _weights(strength: int) -> Dict[str, float]:
    s = max(1, min(5, int(strength or 3)))
    good = {1: 0.05, 2: 0.12, 3: 0.22, 4: 0.35, 5: 0.5}[s]
    w = {
        "strong": good, "average": 0.30, "vague": 0.20 - good / 4, "short": 0.08, "rambling": 0.06,
        "wrong": 0.07, "off_topic": 0.04, "dont_know": 0.08 - good / 10, "unfinished": 0.05, "ask_back": 0.03,
    }
    return {k: v * (HARD_BOOST if k in HARD_BEHAVIOURS else 1.0) for k, v in w.items()}


# ---------------------------------------------------------------------------
# personas (synthetic candidates + jobs), created once by Claude and cached
# ---------------------------------------------------------------------------
_S, _N = {"type": "string"}, {"type": "number"}
_SL = {"type": "array", "items": _S}
CAND_SCHEMA = mi._obj({
    "name": _S, "experience_years": _N, "education_level": _S, "bio": _S,
    "strength": {"type": "integer"}, "speaking_style": _S,
    "skills_detail": {"type": "array", "items": mi._obj({"name": _S, "level": _S, "years": _N, "primary": {"type": "boolean"}})},
    "experience": {"type": "array", "items": mi._obj({"company": _S, "position": _S, "period": _S, "description": _S, "technologies": _SL})},
    "education": {"type": "array", "items": mi._obj({"school": _S, "degree": _S, "major": _S, "period": _S})},
})
JOB_SCHEMA = mi._obj({
    "title": _S, "company": _S, "description": _S, "requirements": _SL, "skills": _SL, "skills_required": _SL,
    "experience_min": _N, "experience_max": _N, "education_required": _S,
})
PERSONA_SCHEMA = mi._obj({"candidate": CAND_SCHEMA, "job": JOB_SCHEMA})


def _make_persona(claude, role: str, level: str, strength: int, with_job: bool) -> Dict[str, Any]:
    system = """Bạn tạo dữ liệu giả lập (hư cấu, không phải người thật) cho hệ thống luyện phỏng vấn IT tại Việt Nam.
Tạo MỘT hồ sơ ứng viên và MỘT tin tuyển dụng (JD) thực tế, đa dạng, viết bằng tiếng Việt (tên công nghệ giữ tiếng Anh).
- Hồ sơ phải khớp cấp độ: thực tập sinh/fresher chủ yếu có đồ án, dự án cá nhân, có thể chưa đi làm (experience rỗng);
  senior/lead có 5-10 năm, nhiều dự án. Công ty trong kinh nghiệm là tên hư cấu.
- strength (1-5): năng lực ứng viên, đúng như yêu cầu. speaking_style: cách nói chuyện (vd: hồi hộp, nói ngắn; tự tin, nói dài...).
- skill level: beginner / intermediate / advanced / expert. period dạng "03/2022 - 08/2024".
- JD có 5-8 yêu cầu cụ thể, mô tả công việc 80-150 từ, tên công ty hư cấu. Hồ sơ không cần khớp hoàn toàn JD (có kỹ năng thiếu)."""
    user = f"Vị trí: {role}. Cấp độ: {level}. strength = {strength}."
    out = claude.ask_json(system, user, PERSONA_SCHEMA, effort="low", max_tokens=6000)
    cand = out["candidate"]
    cand["skills"] = [s["name"] for s in cand.get("skills_detail") or []]
    job = out["job"] if with_job else None
    if job:
        job["seniority"] = level
    return {"role": role, "level": level, "candidate": cand, "job": job}


def _real_jobs(limit: int = 30) -> List[Dict[str, Any]]:
    """Real JDs from the database (the candidate side is still synthetic)."""
    db = get_database()
    out = []
    for j in db.get_collection("jobs").find({"status": "approved"}, {"_id": 1, "title": 1, "seniority_level": 1}).limit(limit):
        out.append({"job_id": str(j["_id"]), "title": j.get("title") or "", "level": j.get("seniority_level") or "junior"})
    return out


def load_personas(claude, n: int, rnd: random.Random) -> List[Dict[str, Any]]:
    os.makedirs(DATA_DIR, exist_ok=True)
    personas = []
    if os.path.exists(PERSONA_FILE):
        with open(PERSONA_FILE, encoding="utf-8") as f:
            personas = json.load(f)
    real = _real_jobs()
    while len(personas) < n:
        k = len(personas)
        use_real = real and k % 4 == 3  # every 4th persona applies to a real job from the website
        if use_real:
            rj = real[k % len(real)]
            role, level = rj["title"], rj["level"] if rj["level"] in mi.LEVEL_LABELS else "junior"
        else:
            role, level = ROLES[k % len(ROLES)]
        strength = rnd.choice([1, 2, 3, 3, 4, 4, 5])
        print(f"  persona {k + 1}/{n}: {role} ({level}), strength {strength}")
        try:
            p = _make_persona(claude, role, level, strength, with_job=not use_real)
        except Exception as exc:
            print("    failed:", exc)
            continue
        p["id"] = f"syn-{k:03d}"
        if use_real:
            p["real_job_id"] = rj["job_id"]
        personas.append(p)
        with open(PERSONA_FILE, "w", encoding="utf-8") as f:
            json.dump(personas, f, ensure_ascii=False, indent=1)
    return personas[:n] if n else personas


# ---------------------------------------------------------------------------
# context: the interview reads the persona instead of the candidates collection
# ---------------------------------------------------------------------------
_REGISTRY: Dict[str, Dict[str, Any]] = {}
_real_load_context = mi._load_context


def _synthetic_context(candidate_id: str, job_id: Optional[str], role: str, level: str) -> Dict[str, Any]:
    p = _REGISTRY.get(candidate_id)
    if not p:
        return _real_load_context(candidate_id, job_id, role, level)
    if p.get("real_job_id"):
        ctx = _real_load_context("", p["real_job_id"], role, level)  # real JD, no real candidate
    else:
        job = copy.deepcopy(p["job"])
        if job:
            job["id"] = None
        ctx = {"role": role or p["role"], "level": level or p["level"], "job": job, "candidate": {}}
    cand = copy.deepcopy(p["candidate"])
    ctx["candidate"] = {k: cand.get(k) for k in ("name", "experience_years", "education_level", "skills",
                                                 "skills_detail", "bio", "experience", "education")}
    ctx["level"] = level or ctx.get("level") or p["level"]
    ctx["refs"] = mi._build_refs(ctx)
    return ctx


# ---------------------------------------------------------------------------
# the simulated candidate
# ---------------------------------------------------------------------------
ANSWER_SCHEMA = mi._obj({"answer": _S})


def _profile_text(p: Dict[str, Any]) -> str:
    c = p["candidate"]
    exp = "\n".join(f"- {e['position']} tại {e['company']} ({e['period']}): {e['description']} [{', '.join(e['technologies'])}]"
                    for e in c.get("experience") or []) or "- Chưa đi làm"
    edu = "; ".join(f"{e['degree']} {e['major']} - {e['school']}" for e in c.get("education") or [])
    return (f"Tên: {c.get('name')}. Kinh nghiệm: {c.get('experience_years')} năm. Học vấn: {edu}.\n"
            f"Giới thiệu: {c.get('bio')}\nKỹ năng: {', '.join(c.get('skills') or [])}\nKinh nghiệm:\n{exp}\n"
            f"Cách nói chuyện: {c.get('speaking_style')}. Năng lực thật (1-5): {c.get('strength')}.")


def _speechify(text: str, rnd: random.Random) -> str:
    """Make typed text look like browser speech-to-text: lower case, little punctuation, fillers."""
    t = text.replace("\n", " ")
    if rnd.random() < 0.7:
        t = re.sub(r"[,;:()\"“”]", "", t)
    if rnd.random() < 0.5:
        t = re.sub(r"[.!]", "", t)
    if rnd.random() < 0.6:
        t = t[:1].lower() + t[1:]
    if rnd.random() < 0.3:
        words = t.split()
        for _ in range(max(1, len(words) // 40)):
            i = rnd.randrange(0, max(1, len(words)))
            words.insert(i, rnd.choice(["ừm", "à", "kiểu là", "thì"]))
        t = " ".join(words)
    return unicodedata.normalize("NFC", re.sub(r"\s+", " ", t).strip())


def _candidate_answer(claude, p: Dict[str, Any], history: List[Dict[str, str]], question: Dict[str, Any],
                      rnd: random.Random) -> (str, str):
    if question.get("kind") == "closing":
        behaviour, how = "closing", rnd.choice(CLOSING_BEHAVIOURS)
    else:
        w = _weights(p["candidate"].get("strength"))
        behaviour = rnd.choices(list(w), weights=list(w.values()))[0]
        how = BEHAVIOURS[behaviour]
    convo = "\n".join(f"{'Nhà tuyển dụng' if h['role'] == 'ai' else 'Bạn'}: {h['text']}" for h in history[-8:])
    system = f"""Bạn đóng vai ỨNG VIÊN trong một buổi phỏng vấn IT bằng giọng nói (dữ liệu luyện tập, nhân vật hư cấu).
Vị trí ứng tuyển: {p['role']} ({p['level']}).
HỒ SƠ CỦA BẠN (chỉ nói về những gì có trong hồ sơ, có thể thêm chi tiết hợp lý):
{_profile_text(p)}
Xưng "em" hoặc "mình" một cách tự nhiên như văn nói. Không dùng markdown, không gạch đầu dòng."""
    user = f"""ĐOẠN HỘI THOẠI GẦN ĐÂY:
{convo}

Câu nhà tuyển dụng vừa nói/hỏi: "{question.get('question')}"
CÁCH TRẢ LỜI LẦN NÀY: {how}
Chỉ trả về lời nói của bạn."""
    out = claude.ask_json(system, user, ANSWER_SCHEMA, fast=True, effort="low", max_tokens=3000)
    return _speechify(out.get("answer") or "", rnd), behaviour


def _sse_events(body: str) -> List[Dict[str, Any]]:
    events = []
    for block in body.split("\n\n"):
        ev, data = "", ""
        for line in block.splitlines():
            if line.startswith("event:"):
                ev = line[6:].strip()
            elif line.startswith("data:"):
                data += line[5:].strip()
        if ev:
            try:
                events.append({"event": ev, "data": json.loads(data or "{}")})
            except ValueError:
                pass
    return events


def run_session(client, claude, p: Dict[str, Any], tag: str, rnd: random.Random, graded: bool = True) -> Dict[str, Any]:
    """claude: plays the candidate. graded=False: answers get the free rule-based score instead of the
    teacher's grading and the session is not finished (no report): a cheap session that still yields the
    question plan and every interviewer turn (grading is ~3/4 of the teacher's cost)."""
    ft.set_session(tag)
    real_evaluate = mi._evaluate_answer
    if not graded:
        mi._evaluate_answer = lambda ctx, question, transcript, metrics: mi._fallback_evaluation(question, metrics)
    try:
        return _run_session(client, claude, p, rnd, graded)
    finally:
        mi._evaluate_answer = real_evaluate


def _run_session(client, claude, p: Dict[str, Any], rnd: random.Random, graded: bool) -> Dict[str, Any]:
    _REGISTRY[p["id"]] = p
    res = client.post("/api/ai/mock-interview/start", json={
        "candidate_id": p["id"], "role": p["role"], "level": p["level"], "num_questions": rnd.choice([4, 5, 5, 6]),
    })
    data = res.get_json()["data"]
    sid, history = data["id"], [{"role": "ai", "text": data["ai_message"]}]
    question = data["current_question"]
    stats = {"turns": 0, "behaviours": {}}
    for _ in range(MAX_TURNS):
        if not question:
            break
        answer, behaviour = _candidate_answer(claude, p, history, question, rnd)
        stats["behaviours"][behaviour] = stats["behaviours"].get(behaviour, 0) + 1
        history.append({"role": "candidate", "text": answer})
        words = len(answer.split())
        r = client.post("/api/ai/mock-interview/turn/stream", json={
            "session_id": sid, "candidate_id": p["id"], "transcript": answer,
            "duration_sec": round(words / rnd.uniform(1.8, 2.6), 1),
        })
        events = _sse_events(r.get_data(as_text=True))
        done = next((e["data"] for e in events if e["event"] == "done"), None)
        if not done:
            print("    turn failed:", [e for e in events if e["event"] == "error"])
            break
        stats["turns"] += 1
        history.append({"role": "ai", "text": done["ai_message"]})
        if done["done"]:
            break
        question = done["current_question"]
    if graded:
        client.post("/api/ai/mock-interview/finish", json={"session_id": sid, "candidate_id": p["id"]})
    else:
        # background grading jobs must finish while the free grader is still in place
        with mi._pending_lock:
            futures = mi._pending.pop(str(sid), [])
        wait(futures)
    stats["graded"] = graded
    return stats


_CLAUDE = None


def _claude():
    return _CLAUDE


def main() -> None:
    global _CLAUDE
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sessions", type=int, default=2)
    ap.add_argument("--personas", type=int, default=40)
    ap.add_argument("--max-usd", type=float, default=5.0)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--teacher-model", default="", help="interviewer for plan/grading/report (default: CLAUDE_MODEL)")
    ap.add_argument("--turn-model", default="", help="interviewer for the live turn (default: --teacher-model)")
    ap.add_argument("--candidate-model", default="claude-haiku-5-5",
                    help="plays the candidate and writes the personas (not training data, so a cheap model)")
    ap.add_argument("--grade-rate", type=float, default=1.0,
                    help="share of sessions graded by the teacher (the rest: free rule-based score, no report)")
    ap.add_argument("--hard-cases", type=float, default=1.0,
                    help="multiply the chance of hard answers (wrong, asks back, off topic, vague, rambling), e.g. 3")
    args = ap.parse_args()
    global HARD_BOOST
    HARD_BOOST = max(0.0, args.hard_cases)

    rnd = random.Random(args.seed if args.seed is not None else time.time_ns())
    app = Flask("ft_generate")
    mi.COLLECTION = SYNTH_COLLECTION
    mi._load_context = _synthetic_context
    mi.init_mock_interview(app, LLMService())
    if not mi._claude_enabled():
        sys.exit("Cần LLM_PROVIDER=claude và ANTHROPIC_API_KEY trong ai_service/.env (Claude là 'giáo viên').")
    _CLAUDE = mi._claude
    if args.teacher_model:
        _CLAUDE.model = args.teacher_model
    _CLAUDE.fast_model = args.turn_model or args.teacher_model or _CLAUDE.fast_model
    candidate = ClaudeService()  # separate counters, so the budget covers both
    candidate.model = candidate.fast_model = args.candidate_model
    cost = lambda: _CLAUDE.cost_usd() + candidate.cost_usd()  # noqa: E731
    client = app.test_client()

    print(f"teacher: {_CLAUDE.model} (live turn: {_CLAUDE.fast_model}); candidate: {candidate.model}; "
          f"graded sessions: {args.grade_rate:.0%}; budget ${args.max_usd:.2f}")
    personas = load_personas(candidate, args.personas, rnd)
    print(f"{len(personas)} personas ready, cost so far ${cost():.2f}")

    run_id = time.strftime("%Y%m%d-%H%M%S")
    for i in range(args.sessions):
        if cost() >= args.max_usd:
            print(f"budget reached (${cost():.2f}), stopping")
            break
        p = rnd.choice(personas)
        graded = rnd.random() < args.grade_rate
        t0 = time.time()
        try:
            stats = run_session(client, candidate, p, f"{run_id}-{i:03d}", rnd, graded)
        except Exception as exc:
            print(f"  session {i + 1}: failed: {exc}")
            continue
        print(f"  session {i + 1}/{args.sessions}: {p['role']} ({p['level']}){'' if graded else ' [no grading]'} - "
              f"{stats['turns']} turns, {time.time() - t0:.0f}s, total ${cost():.2f}  {stats['behaviours']}")
    ft.set_session("")
    mi._grader.shutdown(wait=True)
    print("token usage:", json.dumps({**_CLAUDE.usage, **{f"candidate:{k}": v for k, v in candidate.usage.items()}}))
    print(f"estimated cost: ${cost():.2f}. Next: python -m scripts.ft_build_dataset")


if __name__ == "__main__":
    main()
