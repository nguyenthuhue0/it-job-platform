"""
AI mock interview ("Phỏng vấn thử bằng AI") — a continuous, conversational interview.

The AI interviewer greets the candidate, asks them to introduce themselves, then walks through a
plan of topics (technical / behavioral / situational). After every answer it decides on its own
whether to dig deeper with a follow-up question or to move on, and it closes the interview itself.

Flow (all endpoints are called by the Node backend, which resolves candidate_id from the JWT):
  POST /api/ai/mock-interview/start    -> create a session; returns the AI's opening line
  POST /api/ai/mock-interview/turn     -> candidate's spoken answer -> AI's next line (follow-up / next topic / closing)
  POST /api/ai/mock-interview/turn/stream -> same, streamed as Server-Sent Events so the browser speaks while the AI writes
  GET  /api/ai/mock-interview/tts/voices  -> is the server-side neural voice configured, which voices
  POST /api/ai/mock-interview/tts         -> one sentence -> MP3 (neural voice)
  POST /api/ai/mock-interview/finish   -> wait for grading, build the final report
  GET  /api/ai/mock-interview/history  -> list a candidate's sessions
  GET  /api/ai/mock-interview/<id>     -> one session with its report

LLM providers (see _ask): Claude when LLM_PROVIDER=claude (structured JSON outputs), otherwise the
local Ollama model. If Claude fails, the step retries on Ollama (when enabled), then on templates.

Latency: /turn generates the interviewer's reply FIRST and only then queues the grading of the
answer on a background worker. Grading runs while the AI is speaking and the candidate is
answering, so the conversation itself stays fast. Ollama serves one request at a time, so it gets
one grading worker; Claude gets several.

Sessions are stored in the `mock_interviews` collection.
Every LLM step has a deterministic fallback so the feature still works when no LLM is available.
"""
from __future__ import annotations

import copy
import difflib
import json
import logging
import os
import random
import re
import threading
import time
from concurrent.futures import Future, ThreadPoolExecutor, wait
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from bson import ObjectId
from flask import Blueprint, Response, jsonify, request, stream_with_context

from . import finetune_log as ft
from .claude_service import ClaudeService
from .database import get_database
from .tts_service import TTSError, TTSService

logger = logging.getLogger(__name__)

bp = Blueprint("mock_interview", __name__, url_prefix="/api/ai/mock-interview")
COLLECTION = "mock_interviews"

_llm = None  # Ollama LLMService, set by init_mock_interview()
_claude: Optional[ClaudeService] = None  # set by init_mock_interview()
_tts: Optional[TTSService] = None  # set by init_mock_interview()

LEVEL_LABELS = {
    "intern": "Thực tập sinh",
    "entry": "Fresher",
    "junior": "Junior",
    "mid": "Middle",
    "senior": "Senior",
    "lead": "Lead",
}

# Vietnamese + English filler words counted as hesitation markers
FILLER_PATTERNS = [
    r"\bờ+\b", r"\bà+\b", r"\bừ+m*\b", r"\bờm+\b", r"\bum+\b", r"\buh+\b", r"\bhmm+\b",
    r"\bkiểu như\b", r"\bnói chung là\b", r"\bthì là\b", r"\blà kiểu\b",
]

CRITERIA = ["relevance", "depth", "structure", "clarity"]
CRITERIA_LABELS = {
    "relevance": "Đúng trọng tâm",
    "depth": "Chiều sâu chuyên môn",
    "structure": "Cấu trúc câu trả lời",
    "clarity": "Diễn đạt mạch lạc",
}


SCHEMA_PLACEHOLDERS = {
    "string", "string (tiếng việt)", "none", "null", "n/a",
    "điểm mạnh", "điểm cần cải thiện", "việc cần luyện tập cụ thể", "câu ghi nhận ngắn",
    "câu hỏi nối tiếp hoặc rỗng", "chủ đề ngắn", "2-3 câu nhận xét nói với bạn",
}

QUESTION_KIND_LABELS = {"main": "Câu hỏi chính", "follow_up": "Câu hỏi nối tiếp", "continue": "Nói tiếp", "closing": "Kết thúc"}
# not graded on their own: "continue" answers are merged into the answer they complete
UNGRADED_KINDS = ("closing", "continue")

# Background grading. Ollama is serial, so it gets one worker (grading must never compete with the
# live conversation); Claude handles parallel requests, so it gets several. Created in init.
_grader: Optional[ThreadPoolExecutor] = None
_pending: Dict[str, List[Future]] = {}
_pending_lock = threading.Lock()


def init_mock_interview(app, llm_service) -> None:
    """INTERVIEW_OLLAMA_MODEL (optional): a local model only for the interview, e.g. the fine-tuned
    one, while the chatbot keeps OLLAMA_MODEL. INTERVIEW_NUM_CTX: its context window (the interview
    prompts hold the whole JD and CV, so 4096 tokens is often too small)."""
    global _llm, _claude, _grader, _tts
    _llm = llm_service
    own_model = os.getenv("INTERVIEW_OLLAMA_MODEL", "").strip()
    if own_model and llm_service is not None:
        _llm = copy.copy(llm_service)
        _llm.model = own_model
        _llm.num_ctx = int(os.getenv("INTERVIEW_NUM_CTX", "8192"))
        _llm.temperature = float(os.getenv("INTERVIEW_LLM_TEMPERATURE", str(llm_service.temperature)))
        logger.info("mock interview: local model %s (num_ctx %d)", own_model, _llm.num_ctx)
    _claude = ClaudeService()
    _tts = TTSService()
    if _tts.enabled:
        logger.info("mock interview: neural TTS via %s (%s)", _tts.provider, _tts.default_voice)
    _grader = ThreadPoolExecutor(max_workers=4 if _claude.enabled else 1, thread_name_prefix="mock-grader")
    if _claude.enabled:
        logger.info("mock interview: using Claude (%s, live turn: %s)", _claude.model, _claude.fast_model)
    app.register_blueprint(bp)


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _oid(value: Any) -> Optional[ObjectId]:
    try:
        return ObjectId(str(value))
    except Exception:
        return None


def _col():
    return get_database().get_collection(COLLECTION)


def _ok(data: Any, message: str = "OK", status: int = 200):
    return jsonify({"success": True, "message": message, "data": data}), status


def _err(message: str, status: int = 400):
    return jsonify({"success": False, "message": message, "data": {}}), status


def _claude_enabled() -> bool:
    return bool(_claude and _claude.enabled)


def _ollama_enabled() -> bool:
    return bool(_llm and getattr(_llm, "enabled", False))


def _llm_enabled() -> bool:
    return _claude_enabled() or _ollama_enabled()


_provider = threading.local()  # which provider answered the last _ask() on this thread


def _ask(
    task: str,
    system: str,
    user: str,
    schema: Dict[str, Any],
    ollama_hint: str,
    *,
    fast: bool = False,
    effort: str = "medium",
    timeout: Optional[float] = None,
    max_repair: int = 1,
    record: bool = True,
) -> Dict[str, Any]:
    """Ask Claude for JSON matching `schema`; on failure retry on Ollama; raise if neither works.

    record: save Claude's answer as a fine-tuning example (when FINETUNE_LOG=1). Callers that still
    filter the answer (quality guards) pass False and record it themselves.
    """
    _provider.name = ""
    if _claude_enabled():
        try:
            out = _claude.ask_json(system, user, schema, fast=fast, effort=effort, timeout=timeout)
            _provider.name = "claude"
            if record:
                ft.record(task, system, user, out, schema_hint=ollama_hint)
            return out
        except Exception as exc:
            logger.warning("mock interview: Claude %s failed, trying Ollama: %s", task, exc)
    _provider.name = "ollama"
    if _ollama_enabled():
        out = _llm.ask_json(system, user, schema_hint=ollama_hint, max_repair=max_repair)
        if not isinstance(out, dict) or out.get("parse_error"):
            raise ValueError(f"invalid JSON from Ollama ({task})")
        return out
    raise RuntimeError(f"no LLM available for {task}")


def _obj(properties: Dict[str, Any]) -> Dict[str, Any]:
    """JSON schema object with every property required (what structured outputs expect)."""
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


_STR = {"type": "string"}
_NUM = {"type": "number"}
_STR_LIST = {"type": "array", "items": {"type": "string"}}


def _clamp(v: Any, lo: float = 0, hi: float = 10) -> float:
    try:
        return max(lo, min(hi, float(v)))
    except Exception:
        return lo


def _str_list(v: Any, limit: int = 4) -> List[str]:
    if isinstance(v, str):
        v = [v]
    if not isinstance(v, list):
        return []
    out = []
    for x in v:
        if isinstance(x, dict):
            x = x.get("text") or x.get("value") or x.get("name") or ""
        s = str(x).strip()
        # small models sometimes echo the schema placeholder back ("string", "điểm mạnh"...)
        if len(s) >= 4 and s.lower().strip(" .") not in SCHEMA_PLACEHOLDERS:
            out.append(s)
    return out[:limit]


def _serialize(doc: Dict[str, Any]) -> Dict[str, Any]:
    """Make a session JSON-safe for the frontend."""
    d = dict(doc)
    d["id"] = str(d.pop("_id"))
    for k in ("created_at", "finished_at", "updated_at"):
        if isinstance(d.get(k), datetime):
            d[k] = d[k].isoformat()
    for a in d.get("answers", []):
        if isinstance(a.get("answered_at"), datetime):
            a["answered_at"] = a["answered_at"].isoformat()
    for t in d.get("transcript", []) or []:
        if isinstance(t.get("at"), datetime):
            t["at"] = t["at"].isoformat()
    return d


# ---------------------------------------------------------------------------
# context (job + candidate)
# ---------------------------------------------------------------------------
EDUCATION_LABELS = {
    "high_school": "THPT", "associate": "Cao đẳng", "bachelor": "Đại học",
    "master": "Thạc sĩ", "doctorate": "Tiến sĩ", "other": "Khác",
}
SKILL_LEVEL_LABELS = {"beginner": "cơ bản", "intermediate": "khá", "advanced": "thành thạo", "expert": "chuyên gia"}


def _month(d: Any) -> str:
    return d.strftime("%m/%Y") if isinstance(d, datetime) else ""


def _period(item: Dict[str, Any]) -> str:
    start = _month(item.get("start_date"))
    end = "nay" if item.get("is_current") else _month(item.get("end_date"))
    return f"{start} - {end}" if (start or end) else ""


def _short(text: Any, limit: int) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    return s if len(s) <= limit else s[: limit - 1].rstrip() + "…"


def _load_context(candidate_id: str, job_id: Optional[str], role: str, level: str) -> Dict[str, Any]:
    """Everything the AI may use: the whole JD and the whole CV (no contact details).

    Each JD/CV item gets a label (JD-YC1, CV-KN2...) in ctx["refs"], so the AI can cite what a
    question is based on and the server can check the citation is real.
    """
    db = get_database()
    ctx: Dict[str, Any] = {"role": role.strip(), "level": level, "job": None, "candidate": {}}

    job_oid = _oid(job_id) if job_id else None
    if job_oid:
        job = db.get_collection("jobs").find_one({"_id": job_oid})
        if job:
            reqs = job.get("requirements") or []
            if isinstance(reqs, str):
                reqs = [reqs]
            skills = [s for s in (job.get("skills_required") or []) if isinstance(s, dict) and s.get("skill_name")][:20]
            exp = job.get("experience_required") or {}
            ctx["job"] = {
                "id": str(job["_id"]),
                "title": job.get("title") or "",
                "company": job.get("company_name") or "",
                "description": _short(job.get("description"), 4000),
                "requirements": [_short(r, 300) for r in reqs if str(r).strip()][:15],
                "skills": [s["skill_name"] for s in skills],
                "skills_required": [s["skill_name"] for s in skills if s.get("is_required", True)],
                "seniority": job.get("seniority_level") or "",
                "experience_min": exp.get("min") if isinstance(exp, dict) else None,
                "experience_max": exp.get("max") if isinstance(exp, dict) else None,
                "education_required": job.get("education_required") or "",
            }
            if not ctx["role"]:
                ctx["role"] = ctx["job"]["title"]
            if not level and ctx["job"]["seniority"]:
                ctx["level"] = ctx["job"]["seniority"]

    cand_oid = _oid(candidate_id)
    if cand_oid:
        cand = db.get_collection("candidates").find_one({"_id": cand_oid})
        if cand:
            user = db.get_collection("users").find_one({"_id": cand.get("user_id")}, {"first_name": 1}) or {}
            skills = [s for s in (cand.get("skills_detailed") or []) if isinstance(s, dict) and s.get("skill_name")][:20]
            ctx["candidate"] = {
                # only used in the scripted greeting, never sent to the AI.
                # Vietnamese names: address the candidate by the given name (last word of first_name)
                "name": (str(user.get("first_name") or "").split() or [""])[-1],
                "experience_years": cand.get("experience_years"),
                "education_level": cand.get("education_level") or "",
                "skills": [s["skill_name"] for s in skills],
                "skills_detail": [{
                    "name": s["skill_name"],
                    "level": s.get("skill_level") or "",
                    "years": s.get("years_of_experience"),
                    "primary": bool(s.get("is_primary")),
                } for s in skills],
                "bio": _short(cand.get("bio"), 1000),
                "experience": [{
                    "company": _short(e.get("company_name"), 100),
                    "position": _short(e.get("position"), 100),
                    "period": _period(e),
                    "description": _short(e.get("description"), 800),
                    "technologies": [str(t) for t in (e.get("technologies") or [])][:12],
                } for e in (cand.get("experience") or []) if isinstance(e, dict) and (e.get("company_name") or e.get("position"))][:6],
                "education": [{
                    "school": _short(e.get("school_name"), 150),
                    "degree": _short(e.get("degree"), 100),
                    "major": _short(e.get("major"), 100),
                    "period": _period(e),
                } for e in (cand.get("education") or []) if isinstance(e, dict) and e.get("school_name")][:3],
            }

    if not ctx["role"]:
        ctx["role"] = "Lập trình viên"
    if not ctx["level"]:
        ctx["level"] = "junior"
    ctx["refs"] = _build_refs(ctx)
    return ctx


def _build_refs(ctx: Dict[str, Any]) -> Dict[str, str]:
    """Label -> what the candidate sees as "this question is based on ..."."""
    refs: Dict[str, str] = {}
    job = ctx.get("job") or {}
    if job.get("description"):
        refs["JD-MT"] = "Mô tả công việc trong JD"
    for i, r in enumerate(job.get("requirements") or [], 1):
        refs[f"JD-YC{i}"] = f"Yêu cầu trong JD: “{_short(r, 90)}”"
    required = set(job.get("skills_required") or [])
    for i, s in enumerate(job.get("skills") or [], 1):
        refs[f"JD-SK{i}"] = f"Kỹ năng {s} mà JD {'bắt buộc' if s in required else 'yêu cầu'}"
    cand = ctx.get("candidate") or {}
    if cand.get("bio"):
        refs["CV-GT"] = "Phần giới thiệu trong hồ sơ của bạn"
    for i, e in enumerate(cand.get("experience") or [], 1):
        what = " tại ".join(x for x in (e.get("position"), e.get("company")) if x)
        refs[f"CV-KN{i}"] = f"Kinh nghiệm {what} trong hồ sơ của bạn"
    for i, e in enumerate(cand.get("education") or [], 1):
        what = " ".join(x for x in (e.get("degree"), e.get("major")) if x)
        refs[f"CV-HV{i}"] = f"Học vấn {what} - {e.get('school')}".replace("Học vấn  -", "Học vấn -")
    for i, s in enumerate(cand.get("skills_detail") or [], 1):
        refs[f"CV-SK{i}"] = f"Kỹ năng {s['name']} trong hồ sơ của bạn"
    return refs


def _context_text(ctx: Dict[str, Any]) -> str:
    """JD + CV as labelled lines. Labels in [brackets] are what source_refs may cite."""
    lines = [f"Vị trí phỏng vấn: {ctx['role']} ({LEVEL_LABELS.get(ctx['level'], ctx['level'])})"]
    job = ctx.get("job")
    if job:
        lines.append("\n=== CÔNG VIỆC ỨNG TUYỂN (JD) ===")
        if job.get("company"):
            lines.append(f"Công ty: {job['company']}")
        if job.get("experience_min") is not None or job.get("experience_max") is not None:
            lines.append(f"Kinh nghiệm yêu cầu: {job.get('experience_min') or 0} - {job.get('experience_max') or '?'} năm")
        if job.get("education_required"):
            lines.append(f"Học vấn yêu cầu: {EDUCATION_LABELS.get(job['education_required'], job['education_required'])}")
        if job.get("description"):
            lines.append(f"[JD-MT] Mô tả: {job['description']}")
        for i, r in enumerate(job.get("requirements") or [], 1):
            lines.append(f"[JD-YC{i}] Yêu cầu: {r}")
        required = set(job.get("skills_required") or [])
        if job.get("skills"):
            lines.append("Kỹ năng: " + ", ".join(
                f"[JD-SK{i}] {s}{' (bắt buộc)' if s in required else ''}" for i, s in enumerate(job["skills"], 1)))
    cand = ctx.get("candidate") or {}
    if cand:
        lines.append("\n=== HỒ SƠ ỨNG VIÊN (CV) ===")
        if cand.get("experience_years") is not None:
            lines.append(f"Số năm kinh nghiệm: {cand['experience_years']}")
        if cand.get("education_level"):
            lines.append(f"Trình độ: {EDUCATION_LABELS.get(cand['education_level'], cand['education_level'])}")
        if cand.get("bio"):
            lines.append(f"[CV-GT] Giới thiệu: {cand['bio']}")
        for i, e in enumerate(cand.get("experience") or [], 1):
            head = " tại ".join(x for x in (e.get("position"), e.get("company")) if x)
            line = f"[CV-KN{i}] {head}" + (f" ({e['period']})" if e.get("period") else "")
            if e.get("description"):
                line += f": {e['description']}"
            if e.get("technologies"):
                line += f" | Công nghệ: {', '.join(e['technologies'])}"
            lines.append(line)
        for i, e in enumerate(cand.get("education") or [], 1):
            what = " ".join(x for x in (e.get("degree"), e.get("major")) if x)
            lines.append(f"[CV-HV{i}] {what} - {e.get('school')}" + (f" ({e['period']})" if e.get("period") else ""))
        if cand.get("skills_detail"):
            parts = []
            for i, s in enumerate(cand["skills_detail"], 1):
                extra = ", ".join(x for x in (
                    SKILL_LEVEL_LABELS.get(s.get("level"), ""),
                    f"{s['years']} năm" if s.get("years") else "",
                    "kỹ năng chính" if s.get("primary") else "",
                ) if x)
                parts.append(f"[CV-SK{i}] {s['name']}" + (f" ({extra})" if extra else ""))
            lines.append("Kỹ năng: " + ", ".join(parts))
        elif cand.get("skills"):
            lines.append("Kỹ năng: " + ", ".join(cand["skills"]))
    return "\n".join(lines)


def _sources(ctx: Dict[str, Any], labels: Any) -> List[Dict[str, str]]:
    """Keep only labels that really exist in this JD/CV (the AI cannot cite something made up)."""
    refs = ctx.get("refs") or {}
    out: List[Dict[str, str]] = []
    for label in labels if isinstance(labels, list) else []:
        label = str(label).strip().strip("[]").upper()
        if label in refs and all(s["label"] != label for s in out):
            out.append({"label": label, "text": refs[label]})
    return out[:3]


# ---------------------------------------------------------------------------
# question generation
# ---------------------------------------------------------------------------
BANK_COLLECTION = "interview_question_bank"
LEVEL_ORDER = ["intern", "entry", "junior", "mid", "senior", "lead"]


def _skill_normalizer():
    try:
        from .facts_layer import get_skill_normalizer

        return get_skill_normalizer(os.getenv("SKILLS_JSON_PATH") or os.getenv("SKILLS_CONFIG_PATH") or "./config/skills.json")
    except Exception as exc:
        logger.warning("mock interview: skill normalizer unavailable: %s", exc)
        return None


def _skill_norms(names: List[str]) -> List[str]:
    sn = _skill_normalizer()
    out: List[str] = []
    for name in names or []:
        s = sn.normalize_one_norm(name) if sn else str(name).strip().lower()
        if s and s not in out:
            out.append(s)
    return out


def _retrieve_bank(ctx: Dict[str, Any], candidate_id: str, limit: int = 8) -> List[Dict[str, Any]]:
    """Retrieval step of the RAG: approved bank questions for the JD's skills (or the CV's) and level.

    Order: skills the JD requires first, then the JD's other skills; questions this candidate got in
    recent sessions go last; at most 2 questions per skill.
    """
    job = ctx.get("job") or {}
    cand = ctx.get("candidate") or {}
    required = _skill_norms(job.get("skills_required") or [])
    if job:
        targets = _skill_norms(job.get("skills") or [])
    else:
        sn = _skill_normalizer()
        targets = (sn.detect_in_text(ctx.get("role") or "") if sn else []) + _skill_norms(cand.get("skills") or [])
    targets = list(dict.fromkeys(targets))
    if not targets:
        return []

    level = ctx.get("level") if ctx.get("level") in LEVEL_ORDER else "junior"
    li = LEVEL_ORDER.index(level)
    levels = LEVEL_ORDER[max(0, li - 1): li + 2]
    try:
        recent = set()
        for s in _col().find({"candidate_id": str(candidate_id)}, {"plan.bank_id": 1}).sort("created_at", -1).limit(5):
            recent.update(q.get("bank_id") for q in s.get("plan") or [] if q.get("bank_id"))
        docs = list(_bank_col().find(
            {"status": "approved", "skill_norm": {"$in": targets}, "levels": {"$in": levels}},
            {"skill": 1, "skill_norm": 1, "levels": 1, "question": 1, "reference_answer": 1, "key_points": 1},
        ).limit(300))
    except Exception as exc:
        logger.warning("mock interview: question bank lookup failed: %s", exc)
        return []

    def rank(d: Dict[str, Any]):
        s = d.get("skill_norm")
        return (
            0 if s in required else 1,
            1 if d["_id"] in recent else 0,
            0 if level in (d.get("levels") or []) else 1,
            random.random(),
        )

    picked: List[Dict[str, Any]] = []
    per_skill: Dict[str, int] = {}
    for d in sorted(docs, key=rank):
        s = d.get("skill_norm")
        if per_skill.get(s, 0) >= 2:
            continue
        per_skill[s] = per_skill.get(s, 0) + 1
        picked.append({**d, "_id": str(d["_id"])})
        if len(picked) >= limit:
            break
    return picked


def _bank_col():
    return get_database().get_collection(BANK_COLLECTION)


def _bank_question(ctx: Dict[str, Any], b: Dict[str, Any]) -> Dict[str, Any]:
    """Plan item for a bank question. The wording and reference answer come from the reviewed bank."""
    skill = b.get("skill") or ""
    labels = [label for label, text in (ctx.get("refs") or {}).items()
              if label.startswith(("JD-SK", "CV-SK")) and f"Kỹ năng {skill} " in text]
    return {
        "question": b["question"],
        "type": "technical",
        "focus": skill,
        "expected_points": _str_list(b.get("key_points"), 6),
        "bank_id": b["_id"],
        "reference_answer": str(b.get("reference_answer") or ""),
        "sources": _sources(ctx, labels[:1]) + [{"label": "BANK", "text": f"Ngân hàng câu hỏi {skill} đã được kiểm duyệt"}],
    }


def _fallback_questions(ctx: Dict[str, Any], n: int, bank: Optional[List[Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    role = ctx["role"]
    skills = (ctx.get("job") or {}).get("skills") or (ctx.get("candidate") or {}).get("skills") or []
    qs: List[Dict[str, Any]] = [
        {"question": f"Bạn hãy giới thiệu ngắn gọn về bản thân và lý do bạn ứng tuyển vị trí {role}.", "type": "intro", "focus": "Giới thiệu bản thân", "sources": []},
    ]
    # reviewed bank questions are better than templates
    for b in (bank or [])[: max(0, (n - 1) // 2)]:
        qs.append(_bank_question(ctx, b))
    refs = ctx.get("refs") or {}
    for s in skills[:3]:
        label = next((lb for lb, t in refs.items() if lb.startswith(("JD-SK", "CV-SK")) and f"Kỹ năng {s} " in t), None)
        qs.append({"question": f"Bạn đã sử dụng {s} trong dự án nào? Hãy mô tả một vấn đề khó bạn đã giải quyết với {s}.",
                   "type": "technical", "focus": s, "sources": _sources(ctx, [label] if label else [])})
    qs += [
        {"question": "Hãy kể về một dự án bạn tự hào nhất. Vai trò của bạn là gì và kết quả ra sao?", "type": "behavioral", "focus": "Kinh nghiệm dự án"},
        {"question": "Kể về một lần bạn bất đồng ý kiến với đồng đội. Bạn đã xử lý thế nào?", "type": "behavioral", "focus": "Làm việc nhóm"},
        {"question": "Nếu được giao một tính năng gấp với deadline 2 ngày nhưng yêu cầu chưa rõ ràng, bạn sẽ làm gì?", "type": "situational", "focus": "Xử lý tình huống"},
        {"question": "Bạn định hướng phát triển bản thân thế nào trong 2-3 năm tới?", "type": "behavioral", "focus": "Định hướng nghề nghiệp"},
        {"question": "Bạn thường làm gì để đảm bảo chất lượng code trước khi bàn giao?", "type": "technical", "focus": "Chất lượng phần mềm"},
    ]
    return qs[:n]


def _looks_like_question(text: str) -> bool:
    """Reject model output that is an answer template rather than a question."""
    t = text.strip()
    if len(t) < 12 or "[" in t or "]" in t:
        return False
    low = t.lower()
    if low.startswith(("xin chào, tôi là", "tôi là", "em là", "chào anh", "chào chị")):
        return False
    return True


def _generate_questions(ctx: Dict[str, Any], n: int, bank: Optional[List[Dict[str, Any]]] = None) -> List[Dict[str, Any]]:
    """Interview plan: [intro] + n-1 questions, each citing the JD/CV items (or bank entry) it is based on."""
    bank = bank or []
    # The opening question is fixed: small models tend to write an intro *answer* instead.
    intro = _fallback_questions(ctx, 1)[0]
    if not _llm_enabled():
        return _fallback_questions(ctx, n, bank)

    k = n - 1
    by_id = {b["_id"]: b for b in bank}
    bank_text = ""
    if bank:
        min_bank = min(len(bank), max(1, k // 2))
        bank_text = (
            "\nNGÂN HÀNG CÂU HỎI KỸ THUẬT ĐÃ ĐƯỢC KIỂM DUYỆT (có đáp án tham khảo):\n"
            + "\n".join(f"- id={b['_id']} ({b.get('skill')}): {b['question']}" for b in bank)
            + f"\nDùng ÍT NHẤT {min_bank} câu kỹ thuật từ ngân hàng này (ghi id vào bank_id, giữ nguyên câu hỏi). "
              "Câu tự soạn thì bank_id để rỗng.\n"
        )
    prompt = f"""Bạn là nhà tuyển dụng IT giàu kinh nghiệm, đang chuẩn bị buổi phỏng vấn ứng viên bằng TIẾNG VIỆT.
Hãy soạn đúng {k} CÂU HỎI (không phải câu trả lời) mà nhà tuyển dụng sẽ hỏi ứng viên, dựa trên JD và CV dưới đây.

NỘI DUNG:
- Không hỏi giới thiệu bản thân (đã có).
- Trộn câu hỏi kỹ thuật, câu hỏi hành vi và câu hỏi tình huống. Câu kỹ thuật bám vào kỹ năng JD yêu cầu: với kỹ năng ứng viên đã có thì hỏi họ đã dùng nó cụ thể ra sao; với kỹ năng còn thiếu thì hỏi kiến thức cơ bản hoặc cách họ sẽ tiếp cận.
- Bám sát CV: hỏi về đúng dự án, công ty, công nghệ ứng viên đã ghi. TUYỆT ĐỐI không nhắc tới dự án, công ty, công nghệ không có trong JD hoặc CV.
- Nếu CV không ghi kinh nghiệm làm việc, đừng giả định ứng viên đã đi làm: hỏi về đồ án, dự án môn học, dự án cá nhân, hoặc tình huống giả định.
- Độ khó phù hợp cấp độ: thực tập sinh/fresher hỏi kiến thức nền tảng và cách học hỏi; junior hỏi kinh nghiệm thực tế; middle/senior hỏi thiết kế, đánh đổi, dẫn dắt.

CÁCH ĐẶT CÂU (mỗi câu sẽ được AI đọc thành giọng nói):
- Câu hỏi MỞ, chỉ hỏi MỘT ý: dùng "như thế nào", "vì sao", "hãy kể", "hãy mô tả", "bạn sẽ làm gì". KHÔNG hỏi kiểu có/không ("Bạn đã từng...?", "Bạn có biết...không?").
- Tự nhiên như người thật nói, cụ thể, ngắn gọn (tối đa 2 câu), kết thúc bằng dấu hỏi, trả lời được bằng lời trong 1-2 phút (không yêu cầu viết code).
- Không dùng từ ngữ nội bộ của hướng dẫn này (ví dụ "độ sâu", "ý chính", "kỹ năng còn thiếu") trong câu hỏi.
- Các câu không trùng chủ đề với nhau.
Ví dụ TỐT: "Khi nhận một tính năng mới cần kiểm thử, bạn sẽ xây dựng test case như thế nào?"
Ví dụ KHÔNG TỐT: "Bạn đã từng kiểm tra độ sâu của một tính năng mới chưa?" (có/không, khó hiểu)

TRƯỜNG DỮ LIỆU:
- source_refs: các nhãn trong ngoặc vuông (ví dụ JD-YC2, CV-KN1) của mục JD/CV mà câu hỏi dựa vào. Chỉ dùng nhãn có trong bối cảnh. Câu hỏi hành vi chung có thể để rỗng.
- expected_points: 2-4 ý chính mà một câu trả lời tốt cần có (dùng để chấm điểm, ứng viên không nhìn thấy).
{bank_text}
BỐI CẢNH:
{_context_text(ctx)}
"""
    hint = ('{"questions": [{"question": "câu hỏi tiếng Việt kết thúc bằng ?", "type": "technical|behavioral|situational", '
            '"focus": "chủ đề ngắn", "expected_points": ["ý chính"], "source_refs": ["JD-YC1"], "bank_id": ""}]}')
    schema = _obj({"questions": {"type": "array", "items": _obj({
        "question": _STR,
        "type": {"type": "string", "enum": ["technical", "behavioral", "situational"]},
        "focus": _STR,
        "expected_points": _STR_LIST,
        "source_refs": _STR_LIST,
        "bank_id": _STR,
    })}})
    try:
        out = _ask("question plan", prompt, f"Soạn {k} câu hỏi phỏng vấn.", schema, hint, effort="medium")
        raw = out.get("questions") if isinstance(out, dict) else out
        qs: List[Dict[str, Any]] = []
        used_bank = set()
        for q in raw or []:
            if isinstance(q, str):
                q = {"question": q}
            bank_id = str((q or {}).get("bank_id") or "").strip()
            if bank_id in by_id and bank_id not in used_bank:
                # wording + reference answer from the reviewed bank, never the model's paraphrase
                used_bank.add(bank_id)
                qs.append(_bank_question(ctx, by_id[bank_id]))
                continue
            text = _clean_speech((q or {}).get("question") or "")
            if not text.endswith("?") or not _looks_like_question(text) or _is_closed_question(text):
                logger.info("mock interview: planned question rejected: %r", text)
                continue
            if any(_similar(text, x["question"]) >= 0.75 for x in qs):
                continue
            qtype = str(q.get("type") or "technical").lower()
            if qtype not in ("technical", "behavioral", "situational"):
                qtype = "technical"
            focus = str(q.get("focus") or "").strip()[:60]
            if focus.lower() in ("chủ đề ngắn", "string"):
                focus = ""
            item: Dict[str, Any] = {"question": text, "type": qtype, "focus": focus, "sources": _sources(ctx, q.get("source_refs"))}
            points = _str_list(q.get("expected_points"), 4)
            if points:
                item["expected_points"] = points
            qs.append(item)
        if len(qs) >= max(1, k // 2):
            # top up with fallback questions if the model returned too few
            if len(qs) < k:
                seen = {x["question"] for x in qs}
                spare = [b for b in bank if b["_id"] not in used_bank]
                qs += [x for x in _fallback_questions(ctx, n + 3, spare)[1:] if x["question"] not in seen][: k - len(qs)]
            return [intro] + qs[:k]
    except Exception as exc:
        logger.warning("mock interview: question generation failed: %s", exc)
    return _fallback_questions(ctx, n, bank)


# ---------------------------------------------------------------------------
# answer evaluation
# ---------------------------------------------------------------------------
def _speech_metrics(transcript: str, duration_sec: float) -> Dict[str, Any]:
    text = (transcript or "").strip()
    words = re.findall(r"\w+", text, flags=re.UNICODE)
    word_count = len(words)
    lower = text.lower()
    fillers = sum(len(re.findall(p, lower, flags=re.UNICODE)) for p in FILLER_PATTERNS)
    minutes = max(duration_sec or 0, 1) / 60.0
    wpm = round(word_count / minutes) if duration_sec else None
    if wpm is not None and (duration_sec < 5 or wpm > 260):
        wpm = None  # not real speech (typed or heavily edited answer)
    return {
        "word_count": word_count,
        "duration_sec": round(duration_sec or 0),
        "words_per_minute": wpm,
        "filler_count": fillers,
        "filler_ratio": round(fillers / word_count, 3) if word_count else 0,
    }


_WORD_RE = re.compile(r"\w+", flags=re.UNICODE)


def _verify_quote(quote: str, transcript: str, min_ratio: float = 0.85) -> str:
    """Return the passage of `transcript` that `quote` cites, or "" if the quote is not really there.

    Word-level fuzzy match (tolerates case, punctuation and a word or two of difference); the text
    returned is always the candidate's own words, never the model's version of them.
    """
    q = [w.lower() for w in _WORD_RE.findall(quote or "")][:40]
    if len(q) < 3:
        return ""
    toks = [(m.group(0).lower(), m.start(), m.end()) for m in _WORD_RE.finditer(transcript or "")]
    words = [t[0] for t in toks]
    n = len(q)
    if len(words) < n:
        return ""
    best, best_i = 0.0, -1
    matcher = difflib.SequenceMatcher(None, autojunk=False)
    matcher.set_seq2(q)
    for i in range(len(words) - n + 1):
        matcher.set_seq1(words[i: i + n])
        r = matcher.ratio()
        if r > best:
            best, best_i = r, i
            if r == 1.0:
                break
    if best < min_ratio:
        return ""
    return transcript[toks[best_i][1]: toks[best_i + n - 1][2]]


def _fallback_evaluation(question: Dict[str, str], metrics: Dict[str, Any]) -> Dict[str, Any]:
    wc = metrics["word_count"]
    base = 2 if wc < 15 else 4 if wc < 40 else 6 if wc < 120 else 7
    clarity = max(1, base - min(3, metrics["filler_count"] // 3))
    strengths, improvements = [], []
    if wc >= 40:
        strengths.append("Câu trả lời có độ dài hợp lý, có nội dung để đánh giá.")
    else:
        improvements.append("Câu trả lời quá ngắn, hãy bổ sung ví dụ cụ thể.")
    if metrics["filler_count"] >= 3:
        improvements.append("Dùng nhiều từ đệm (ờ, à, ừm...), hãy dừng ngắn thay vì dùng từ đệm.")
    improvements.append("Áp dụng cấu trúc STAR: Tình huống - Nhiệm vụ - Hành động - Kết quả.")
    return {
        "score": base,
        "criteria": {"relevance": base, "depth": max(1, base - 1), "structure": base, "clarity": clarity},
        "strengths": strengths,
        "improvements": improvements,
        "better_answer": "",
        "comment": "Đánh giá tự động cơ bản (AI chấm chi tiết hiện không khả dụng).",
        "source": "fallback",
    }


def _evaluate_answer(ctx: Dict[str, Any], question: Dict[str, str], transcript: str, metrics: Dict[str, Any]) -> Dict[str, Any]:
    if metrics["word_count"] == 0:
        return {
            "score": 0,
            "criteria": {c: 0 for c in CRITERIA},
            "strengths": [],
            "improvements": ["Bạn chưa trả lời câu hỏi này."],
            "better_answer": "",
            "comment": "Không có câu trả lời.",
            "source": "empty",
        }
    if not _llm_enabled():
        return _fallback_evaluation(question, metrics)

    qtype = question.get("type") or "technical"
    type_rubric = {
        "behavioral": "Câu hỏi hành vi: structure chấm theo STAR (Tình huống - Nhiệm vụ - Hành động - Kết quả); thiếu phần Kết quả thì structure <= 6.",
        "situational": "Câu hỏi tình huống: đánh giá cách tiếp cận có hợp lý, có cân nhắc rủi ro/đánh đổi và có các bước cụ thể không.",
        "technical": "Câu hỏi kỹ thuật: depth đánh giá độ chính xác kiến thức, hiểu bản chất, biết đánh đổi giữa các giải pháp; kiến thức sai thì depth <= 3.",
        "intro": "Giới thiệu bản thân: đánh giá có nêu kinh nghiệm/dự án liên quan tới vị trí và lý do ứng tuyển không, có ngắn gọn (khoảng 1-2 phút) không.",
    }.get(qtype, "")
    points = question.get("expected_points") or []
    points_text = ("CÁC Ý CHÍNH MỘT CÂU TRẢ LỜI TỐT NÊN CÓ:\n" + "\n".join(f"- {p}" for p in points) + "\n") if points else ""
    reference = str(question.get("reference_answer") or "").strip()
    if reference:
        points_text += (
            "ĐÁP ÁN THAM KHẢO (đã được kiểm duyệt, là chuẩn để đánh giá độ chính xác kiến thức):\n"
            f"\"\"\"{reference[:2500]}\"\"\"\n"
            "Ứng viên không cần nói giống đáp án; nội dung đúng bản chất là được. Nếu ứng viên nói điều mâu thuẫn với đáp án tham khảo thì depth <= 3 và nêu rõ chỗ sai trong improvements.\n"
        )
    prompt = f"""Bạn là chuyên gia tuyển dụng IT, chấm điểm câu trả lời phỏng vấn của ứng viên. Trả lời bằng TIẾNG VIỆT, xưng "bạn" với ứng viên.
Câu trả lời được chuyển từ giọng nói sang chữ nên có thể sai chính tả, đừng trừ điểm vì lỗi chính tả.

BỐI CẢNH:
{_context_text(ctx)}

CÂU HỎI ({qtype}): {question.get('question')}
{points_text}
CÂU TRẢ LỜI CỦA ỨNG VIÊN:
\"\"\"{transcript[:3000]}\"\"\"

Chấm từng tiêu chí thang 0-10:
- relevance: trả lời đúng trọng tâm câu hỏi
- depth: chiều sâu chuyên môn, có ví dụ/số liệu cụ thể
- structure: cấu trúc rõ ràng (ví dụ STAR)
- clarity: diễn đạt mạch lạc, dễ hiểu
{type_rubric}
Chấm công bằng và nhất quán: câu trả lời chung chung, không ví dụ thì depth <= 4; chỉ cho 9-10 khi câu trả lời thực sự xuất sắc.
- strengths / improvements: 1-3 ý mỗi loại, cụ thể, dựa trên chính câu trả lời.
- evidence: trích NGUYÊN VĂN 1 đoạn ngắn (tối đa 25 từ) trong câu trả lời thể hiện rõ nhất điểm mạnh hoặc điểm yếu; rỗng nếu không có.
- missing_points: các ý chính ứng viên chưa nhắc tới (rỗng nếu đã đủ).
- better_answer: một câu trả lời mẫu tốt hơn, ngắn gọn (tối đa 4 câu), dựa trên kinh nghiệm ứng viên đã kể, không bịa thêm dự án.
- comment: 1 câu nhận xét chung."""
    hint = ('{"relevance": 0, "depth": 0, "structure": 0, "clarity": 0, '
            '"strengths": ["string"], "improvements": ["string"], "evidence": "string", "missing_points": ["string"], '
            '"better_answer": "string", "comment": "string (1 câu nhận xét chung)"}')
    schema = _obj({
        "relevance": _NUM, "depth": _NUM, "structure": _NUM, "clarity": _NUM,
        "strengths": _STR_LIST, "improvements": _STR_LIST, "evidence": _STR, "missing_points": _STR_LIST,
        "better_answer": _STR, "comment": _STR,
    })
    try:
        out = _ask("grading", prompt, "Chấm điểm câu trả lời.", schema, hint, effort="medium")
        criteria = {c: round(_clamp(out.get(c)), 1) for c in CRITERIA}
        # speech quality nudges clarity down when there are lots of fillers
        if metrics["filler_ratio"] > 0.08:
            criteria["clarity"] = round(max(0, criteria["clarity"] - 1), 1)
        score = round(sum(criteria.values()) / len(CRITERIA), 1)
        ev = {
            "score": score,
            "criteria": criteria,
            "strengths": _str_list(out.get("strengths"), 3),
            "improvements": _str_list(out.get("improvements"), 3),
            "better_answer": str(out.get("better_answer") or "").strip()[:1200],
            "comment": str(out.get("comment") or "").strip()[:300],
            # shown as "quoted from your answer": only if it really is in the answer
            "evidence": _verify_quote(str(out.get("evidence") or ""), transcript),
            "missing_points": _str_list(out.get("missing_points"), 4),
            "reference_used": bool(reference),
            "source": "llm",
        }
        if metrics["filler_count"] >= 4:
            ev["improvements"] = (ev["improvements"] + [f"Bạn dùng {metrics['filler_count']} từ đệm (ờ, à, ừm...), hãy luyện dừng ngắn để suy nghĩ."])[:4]
        return ev
    except Exception as exc:
        logger.warning("mock interview: evaluation failed, using fallback: %s", exc)
        return _fallback_evaluation(question, metrics)


# ---------------------------------------------------------------------------
# final report
# ---------------------------------------------------------------------------
def _grade(score100: float) -> str:
    if score100 >= 85:
        return "Xuất sắc"
    if score100 >= 70:
        return "Tốt"
    if score100 >= 55:
        return "Khá"
    if score100 >= 40:
        return "Trung bình"
    return "Cần cải thiện"


def _avg_wpm(answers: List[Dict[str, Any]]) -> Optional[int]:
    """Average speaking rate over answers that were actually spoken."""
    spoken = [(a.get("metrics") or {}) for a in answers if (a.get("metrics") or {}).get("words_per_minute")]
    words = sum(m.get("word_count", 0) for m in spoken)
    secs = sum(m.get("duration_sec", 0) for m in spoken)
    return round(words / (secs / 60)) if secs else None


def _build_report(session: Dict[str, Any]) -> Dict[str, Any]:
    all_questions = session.get("questions") or []
    # the closing "do you have any questions for us?" is not graded; continuations are part of the answer before
    scored_idx = {i for i, q in enumerate(all_questions) if q.get("kind") not in UNGRADED_KINDS}
    questions = [all_questions[i] for i in sorted(scored_idx)]
    answers = [a for a in (session.get("answers") or []) if a.get("index") in scored_idx]
    evaluated = [a for a in answers if a.get("evaluation")]
    n = max(len(questions), 1)

    criteria_avg = {}
    for c in CRITERIA:
        vals = [a["evaluation"]["criteria"].get(c, 0) for a in evaluated]
        # unanswered questions count as 0
        criteria_avg[c] = round(sum(vals) / n * 10, 1)
    overall = round(sum(criteria_avg.values()) / len(CRITERIA), 1)

    total_words = sum((a.get("metrics") or {}).get("word_count", 0) for a in answers)
    total_sec = sum((a.get("metrics") or {}).get("duration_sec", 0) for a in answers)
    total_fillers = sum((a.get("metrics") or {}).get("filler_count", 0) for a in answers)
    speech = {
        "total_words": total_words,
        "total_speaking_sec": total_sec,
        "avg_words_per_minute": _avg_wpm(answers),
        "filler_count": total_fillers,
        "answered": sum(1 for a in answers if (a.get("metrics") or {}).get("word_count", 0) > 0),
        "total_questions": len(questions),
    }

    strengths = [s for a in evaluated for s in a["evaluation"].get("strengths", [])]
    improvements = [s for a in evaluated for s in a["evaluation"].get("improvements", [])]
    summary = {
        "summary": f"Bạn đạt {overall}/100 điểm ({_grade(overall)}) cho buổi phỏng vấn thử vị trí {session.get('role')}.",
        "top_strengths": strengths[:3],
        "top_improvements": improvements[:3],
        "next_steps": [
            "Luyện trả lời theo cấu trúc STAR với 2-3 dự án tiêu biểu của bạn.",
            "Chuẩn bị số liệu cụ thể (hiệu năng, thời gian, quy mô) để chứng minh kết quả.",
        ],
    }

    if _llm_enabled() and evaluated:
        digest = "\n".join(
            f"- Câu {a['index'] + 1} ({a['evaluation']['score']}/10): tốt: {'; '.join(a['evaluation'].get('strengths', [])[:2])} | cần cải thiện: {'; '.join(a['evaluation'].get('improvements', [])[:2])}"
            for a in evaluated
        )
        prompt = f"""Bạn là HUẤN LUYỆN VIÊN luyện phỏng vấn IT (không phải nhà tuyển dụng). Ứng viên vừa hoàn thành một buổi PHỎNG VẤN THỬ để luyện tập.
Dựa trên kết quả chấm từng câu dưới đây, viết nhận xét tổng kết bằng TIẾNG VIỆT, nói trực tiếp với ứng viên, xưng "bạn".
- KHÔNG hứa hẹn liên hệ, xét tuyển hay thảo luận thêm (đây chỉ là buổi luyện tập).
- next_steps là 2-4 việc cụ thể ứng viên nên LUYỆN TẬP trước buổi phỏng vấn thật.
Vị trí: {session.get('role')} ({LEVEL_LABELS.get(session.get('level'), session.get('level'))}). Điểm tổng: {overall}/100.
Tốc độ nói trung bình: {speech['avg_words_per_minute']} từ/phút, số từ đệm: {total_fillers}.
KẾT QUẢ TỪNG CÂU:
{digest}"""
        hint = ('{"summary": "2-3 câu nhận xét nói với bạn", "top_strengths": ["điểm mạnh"], '
                '"top_improvements": ["điểm cần cải thiện"], "next_steps": ["việc cần luyện tập cụ thể"]}')
        schema = _obj({"summary": _STR, "top_strengths": _STR_LIST, "top_improvements": _STR_LIST, "next_steps": _STR_LIST})
        try:
            out = _ask("report summary", prompt, "Viết nhận xét tổng kết cho buổi luyện tập.", schema, hint, effort="medium")
            text = str((out or {}).get("summary") or "") if isinstance(out, dict) else ""
            # reject recruiter-voice replies ("chúng tôi sẽ liên hệ...")
            if text and not re.search(r"chúng tôi|liên hệ|xét tuyển", text, flags=re.I) and not out.get("parse_error"):
                steps = [s for s in _str_list(out.get("next_steps"), 4) if not re.search(r"liên hệ|thảo luận", s, flags=re.I)]
                if len(steps) < 2:
                    steps = (steps + summary["next_steps"])[:4]
                summary = {
                    "summary": text.strip()[:800],
                    "top_strengths": _str_list(out.get("top_strengths"), 3) or summary["top_strengths"],
                    "top_improvements": _str_list(out.get("top_improvements"), 3) or summary["top_improvements"],
                    "next_steps": steps,
                }
        except Exception as exc:
            logger.warning("mock interview: summary failed: %s", exc)

    return {
        "overall_score": overall,
        "grade": _grade(overall),
        "criteria": criteria_avg,
        "criteria_labels": CRITERIA_LABELS,
        "speech": speech,
        **summary,
    }


# ---------------------------------------------------------------------------
# conversation (the interviewer's "brain")
# ---------------------------------------------------------------------------
CLOSING_QUESTION = "Trước khi kết thúc, bạn có câu hỏi nào muốn hỏi nhà tuyển dụng về vị trí hay công ty không?"
ACKS_GOOD = ["Cảm ơn bạn, câu trả lời khá rõ ràng.", "Mình hiểu rồi, cảm ơn bạn đã chia sẻ cụ thể.", "Cảm ơn bạn đã chia sẻ."]
ACKS_SHORT = ["Cảm ơn bạn.", "Mình ghi nhận rồi.", "Được rồi, cảm ơn bạn."]
# full sentences: the next question is read after them as its own sentence
TRANSITIONS = ["Chúng ta sang câu tiếp theo nhé.", "Chúng ta chuyển sang chủ đề khác nhé.",
               "Mình muốn hỏi thêm về một chủ đề khác.", "Tiếp theo, mình có một câu hỏi khác."]
# follow-ups without an LLM, by question type (a generic "your role in it?" makes no sense after an intro)
GENERIC_FOLLOW_UPS = {
    "intro": ["Điều gì khiến bạn quan tâm tới vị trí này?", "Bạn mong muốn học hỏi được gì nhiều nhất ở vị trí này?"],
    "technical": ["Bạn có thể kể một ví dụ cụ thể bạn đã áp dụng điều đó, và kết quả ra sao?",
                  "Bạn có thể giải thích rõ hơn cách bạn làm điều đó từng bước một không?"],
    "behavioral": ["Trong tình huống đó, cụ thể bạn đã làm gì và kết quả ra sao?",
                   "Nhìn lại, nếu gặp lại tình huống đó bạn sẽ làm khác đi điều gì?"],
    "situational": ["Bạn sẽ ưu tiên làm việc gì trước, và vì sao?",
                    "Nếu cách đó không hiệu quả, bạn sẽ xử lý tiếp như thế nào?"],
}
DONT_KNOW_ACKS = [
    "Không sao, đây là phần bạn có thể tìm hiểu thêm sau buổi phỏng vấn.",
    "Không sao cả, mình ghi nhận rồi.",
]
# the candidate stopped mid-sentence (paused to think, or speech recognition cut them off)
CONTINUE_PROMPTS = [
    "Hình như bạn chưa nói hết ý. Bạn cứ nói tiếp nhé, mình đang nghe.",
    "Mình nghe chưa trọn ý của bạn. Bạn nói tiếp phần còn lại nhé.",
]


def _opening_line(ctx: Dict[str, Any], intro_q: str, n_topics: int) -> str:
    name = (ctx.get("candidate") or {}).get("name") or ""
    company = (ctx.get("job") or {}).get("company") or ""
    hello = f"Xin chào {name}!" if name else "Xin chào bạn!"
    who = f"Mình là AI phỏng vấn viên{' của ' + company if company else ''}."
    plan = (f"Hôm nay chúng ta sẽ trò chuyện khoảng {n_topics * 2} đến {n_topics * 3} phút về vị trí {ctx['role']}. "
            "Bạn cứ trả lời tự nhiên như một buổi phỏng vấn thật nhé, khi nói xong bạn chỉ cần dừng lại vài giây.")
    return f"{hello} {who} {plan} {intro_q}"


# ---------------------------------------------------------------------------
# quality guards for what the interviewer says (applied to every model, every turn)
# ---------------------------------------------------------------------------
# Words a Vietnamese sentence almost never ends on: the answer was cut off mid-sentence.
_DANGLING_WORDS = {
    "là", "thì", "và", "với", "của", "cho", "để", "mà", "khi", "nếu", "vì", "nên", "nhưng", "hoặc", "hay",
    "từ", "ở", "tại", "các", "những", "một", "rất", "đã", "sẽ", "đang", "được", "bị", "như", "bằng", "theo",
    "về", "trong", "sau", "trước", "qua", "do", "bởi", "rằng", "cái", "việc", "cũng", "còn", "lại", "đến", "tới",
    "trên", "dưới", "giữa", "gồm", "giúp", "nhằm", "khiến", "ngoài",
    "and", "or", "the", "to", "of", "with", "because", "so", "on", "in", "for", "a", "an",
}


def _is_unfinished(text: str) -> bool:
    """'...trong dự án của mình là' -> True. Used to invite the candidate to finish instead of moving on."""
    words = _WORD_RE.findall((text or "").lower())
    return bool(words) and words[-1] in _DANGLING_WORDS


_PERSONA_PREFIX = re.compile(r"^\s*(?:AI|Nhà tuyển dụng|Phỏng vấn viên|Người phỏng vấn|Interviewer|Mình)\s*:\s*", re.I)


def _clean_speech(text: str) -> str:
    """What the interviewer says, cleaned for speech: no quotes/markdown/role labels, says "bạn" not "em"."""
    s = re.sub(r"[\"“”«»`*#_]", "", str(text or ""))
    s = _PERSONA_PREFIX.sub("", s)
    # the interviewer calls the candidate "bạn" and itself "mình"; small models slip into "em" / "tôi"
    s = re.sub(r"\b[Ee]m\b", lambda m: "Bạn" if m.group(0)[0] == "E" else "bạn", s)
    s = re.sub(r"\b[Tt]ôi\b", lambda m: "Mình" if m.group(0)[0] == "T" else "mình", s)
    return re.sub(r"\s+", " ", s).strip()


# meta lead-ins before the actual question: "Tôi sẽ hỏi tiếp:", "Để làm rõ hơn, mình muốn hỏi:"
_META_LEAD = re.compile(r"^[^:?]{0,60}\b(hỏi|câu hỏi)\b[^:?]{0,20}:\s*", re.I)


def _one_question(text: str) -> str:
    """Keep a single question: small models ask two at once or wrap it in "I'll ask next: ...".

    The last interrogative sentence is kept (with at most one context sentence right before it)."""
    parts = [p.strip() for p in _SENTENCE_SPLIT.split(text.strip()) if p.strip()]
    q_idx = [i for i, p in enumerate(parts) if p.endswith("?")]
    if not q_idx:
        return _META_LEAD.sub("", text.strip())
    last = q_idx[-1]
    keep = [parts[last]]
    if last > 0 and not parts[last - 1].endswith("?"):
        keep.insert(0, parts[last - 1])  # e.g. "Bạn có nhắc tới index." + "Bạn chọn trường nào?"
    out = " ".join(_META_LEAD.sub("", p) for p in keep).strip()
    return out[:1].upper() + out[1:]


# "không biết", "chưa học": a candidate who says they don't know should not be pressed on the same point
_DONT_KNOW = re.compile(r"\b(không biết|chưa biết|không rõ|chưa rõ|chưa học|chưa tìm hiểu|chưa từng|không nhớ|chưa có kinh nghiệm)\b", re.I)


def _says_dont_know(answer: str) -> bool:
    return bool(_DONT_KNOW.search(answer or "")) and len(_WORD_RE.findall(answer or "")) <= 25


# product / tool / company names in a follow-up must come from the conversation, the JD or the CV
_NAME_TOKEN = re.compile(r"(?<![\w.])([A-Z][A-Za-z0-9]*(?:[.+#][A-Za-z0-9+#]+)*|[a-z]+[A-Z][A-Za-z0-9]*)(?![\w])")
_GENERIC_NAMES = {
    "api", "ui", "ux", "url", "http", "https", "sql", "css", "html", "json", "xml", "ci", "cd", "qa", "qc", "id", "ok",
    "ai", "it", "cv", "jd", "bug", "test", "case", "web", "app", "database", "server", "client", "code", "rest",
    "frontend", "backend", "devops", "agile", "scrum", "sprint", "leader", "team", "deadline", "demo",
    # SQL keywords: speech recognition writes them phonetically ("sê lếch" = SELECT)
    "select", "insert", "update", "delete", "join", "where", "group", "order", "index",
}


def _unknown_names(text: str, allowed: str) -> List[str]:
    """Names in `text` (Selenium, Shopee...) that appear nowhere in `allowed`."""
    low = allowed.lower()
    out = []
    for sentence in _SENTENCE_SPLIT.split(text or ""):
        for i, m in enumerate(_NAME_TOKEN.finditer(sentence)):
            name = m.group(1)
            if i == 0 and m.start() == 0 and name.isalpha() and name[1:].islower():
                continue  # ordinary capital at the start of a sentence ("Khi", "Bạn")
            if name.lower() in _GENERIC_NAMES or name.lower() in low:
                continue
            if not re.fullmatch(r"[A-Za-z0-9.+#]+", name):
                continue  # Vietnamese word with diacritics, not a product name
            out.append(name)
    return out


# syllable pairs too common to show two sentences talk about the same thing
_STOP_BIGRAMS = {
    "bạn có", "có thể", "cho mình", "mình biết", "biết thêm", "như thế", "thế nào", "nói thêm", "kể cho", "làm thế",
    "dự án", "của bạn", "bạn đã", "bạn sẽ", "bạn có", "được không", "hay không", "một chút", "cụ thể", "ví dụ",
    "trong dự", "về cách", "cách bạn", "bạn thường", "mình muốn", "muốn hỏi", "hỏi thêm", "công việc", "làm việc",
}
# generic digging questions that always fit (STAR): result, own role, difficulty, lesson, concrete example
_STAR_PROBE = re.compile(r"\b(kết quả|vai trò|chính bạn|khó khăn|học được|bài học|ví dụ cụ thể|đo lường|vì sao bạn chọn|tại sao bạn chọn)\b", re.I)


def _bigrams(text: str) -> set:
    w = [x.lower() for x in _WORD_RE.findall(text or "")]
    return {f"{a} {b}" for a, b in zip(w, w[1:])} - _STOP_BIGRAMS


def _tech_terms(text: str) -> set:
    """Technical names in AI-written text: Redis, SQL, Node.js, index2... (needs a capital, digit or . + #,
    so plain Vietnamese syllables without diacritics like "trong", "cho" are not taken for names)."""
    out = set()
    for sentence in _SENTENCE_SPLIT.split(text or ""):
        for i, m in enumerate(re.finditer(r"(?<![\w.])[A-Za-z][A-Za-z0-9.+#]+(?![\w])", sentence)):
            x = m.group(0)
            inner = bool(re.search(r"[A-Z0-9.+#]", x[1:]))  # SQL, MongoDB, Node.js, C#
            capitalized = x[0].isupper() and not (i == 0 and m.start() == 0)  # "Redis" mid-sentence, not "Khi ..."
            if inner or capitalized:
                out.add(x.lower())
    return out - _GENERIC_NAMES


def _on_topic(q: str, answer: str, current_question: str, expected_points: Optional[List[str]] = None) -> bool:
    """The follow-up picks up something from the answer / question (or is a STAR probe), not a new topic."""
    if _STAR_PROBE.search(q):
        return True
    source = " ".join([answer or "", current_question or "", " ".join(expected_points or [])])
    if _bigrams(q) & _bigrams(source):
        return True
    # a technical name the candidate said (speech recognition often writes it in lower case: "redis")
    words = set(re.findall(r"[a-z0-9.+#]+", source.lower()))
    if any(t in words for t in _tech_terms(q)):
        return True
    # an English word both use ("cache", "query"); Vietnamese syllables without diacritics don't count
    q_words = {w for w in re.findall(r"(?<![\w.])[a-z]{4,}(?![\w])", q.lower())} - _GENERIC_NAMES - _VI_ASCII_SYLLABLES
    return bool(q_words & words)


# Vietnamese syllables written without diacritics, which would otherwise look like English words
_VI_ASCII_SYLLABLES = {"trong", "nhanh", "theo", "thanh", "chung", "nhung", "cung", "thong", "khong", "nhieu",
                       "trinh", "chinh", "minh", "binh", "tinh", "linh", "sinh", "hinh", "thich", "nhat", "nhan"}


def _allowed_names_text(ctx: Dict[str, Any], question: str, answer: str,
                        topic_history: Optional[List[Dict[str, str]]], expected_points: Optional[List[str]]) -> str:
    parts = [question, answer, _context_text(ctx) if ctx.get("role") else "", " ".join(expected_points or [])]
    parts += [f"{h.get('question', '')} {h.get('answer', '')}" for h in topic_history or []]
    cand = ctx.get("candidate") or {}
    parts += cand.get("skills") or []
    for e in cand.get("experience") or []:
        parts += [e.get("company") or "", e.get("position") or "", " ".join(e.get("technologies") or [])]
    return " ".join(p for p in parts if p)


_OPEN_QUESTION = re.compile(
    r"\b(thế nào|ra sao|gì|sao|nào|bao nhiêu|bao lâu|ở đâu|khi nào|hãy|kể|mô tả|giải thích|chia sẻ|trình bày|"
    r"so sánh|phân biệt|nêu|liệt kê|cách|how|what|why|which)\b", re.I)
_PERSONAL_TOPICS = re.compile(
    r"\b(quê|nơi ở|sống ở|đến từ đâu|bao nhiêu tuổi|tuổi của|gia đình|bố mẹ|kết hôn|lập gia đình|người yêu|tôn giáo|"
    r"sức khỏe|mang thai|có con)\b", re.I)
_OVER_PRAISE = re.compile(r"\b(tuyệt vời|xuất sắc|hoàn hảo|rất ấn tượng|quá hay|tuyệt quá)\b", re.I)


def _is_closed_question(q: str) -> bool:
    """Yes/no question ('Bạn đã từng làm X?'): a weak interview question that invites a one-word answer."""
    return not _OPEN_QUESTION.search(q or "")


def _echoes(sentence: str, answer: str, n: int = 5) -> bool:
    """The sentence repeats n words in a row of the candidate's answer (parroting)."""
    a = [w.lower() for w in _WORD_RE.findall(answer or "")]
    s = " " + " ".join(w.lower() for w in _WORD_RE.findall(sentence or "")) + " "
    return any(f" {' '.join(a[i:i + n])} " in s for i in range(len(a) - n + 1))


def _good_ack(ack: str, answer: str) -> bool:
    """A short neutral acknowledgement: no question, no parroting, no over-praise, no score."""
    words = _WORD_RE.findall(ack or "")
    return (
        2 <= len(words) <= 20
        and "?" not in ack
        and not _echoes(ack, answer)
        and not _OVER_PRAISE.search(ack)
        and not re.search(r"\bđiểm\b", ack, re.I)
    )


def _similar(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, (a or "").lower(), (b or "").lower()).ratio()


def _good_follow_up(q: str, current_question: str, asked: Optional[List[str]] = None,
                    allowed_names: Optional[str] = None, answer: Optional[str] = None,
                    expected_points: Optional[List[str]] = None) -> bool:
    """One clear, open question about the interview topic, not a rerun of what was already asked,
    naming no tool/company the candidate, the JD or the CV did not mention, and picking up on the answer."""
    reason = ""
    if not q.endswith("?") or not _looks_like_question(q) or len(q) > 300:
        reason = "not a question"
    elif len(_WORD_RE.findall(q)) < 5 or q.count("?") > 1:
        reason = "too short or several questions"
    elif _is_closed_question(q):
        reason = "yes/no question"
    elif _PERSONAL_TOPICS.search(q):
        reason = "personal topic"
    elif any(_similar(q, prev) >= 0.75 for prev in [current_question, *(asked or [])] if prev):
        reason = "repeats an earlier question"
    elif allowed_names is not None and _unknown_names(q, allowed_names):
        reason = f"names not in the conversation/JD/CV: {_unknown_names(q, allowed_names)}"
    elif answer is not None and not _on_topic(q, answer, current_question, expected_points):
        reason = "off topic"
    if reason:
        logger.info("mock interview: follow-up rejected (%s): %r", reason, q)
    return not reason


def _template_ack(word_count: int) -> str:
    return random.choice(ACKS_GOOD if word_count >= 40 else ACKS_SHORT)


def _max_follow_ups(plan_len: int) -> int:
    """Follow-ups allowed in the whole interview."""
    return plan_len if _claude_enabled() else max(1, plan_len // 2)


def _can_follow_up(question: Dict[str, Any], questions: List[Dict[str, Any]], state: Dict[str, Any],
                   plan_len: int, metrics: Dict[str, Any]) -> bool:
    """A strong model may dig twice into the same topic; the small local model only once."""
    if question.get("kind") not in ("main", "follow_up", "continue") or metrics["word_count"] < 5:
        return False
    if state.get("follow_ups", 0) >= _max_follow_ups(plan_len):
        return False
    topic = state.get("topic", 0)
    in_topic = sum(1 for q in questions if q.get("topic") == topic and q.get("kind") == "follow_up")
    return in_topic < (2 if _claude_enabled() else 1)


# ---------------------------------------------------------------------------
# the interviewer prompt
# ---------------------------------------------------------------------------
FOLLOW_UP_GUIDE = """CÁCH ĐẶT CÂU HỎI NỐI TIẾP TỐT:
- Chọn MỘT chi tiết cụ thể ứng viên vừa nói (một công cụ, một việc đã làm, một kết quả) và hỏi sâu vào đúng chi tiết đó.
- Câu hỏi mở, chỉ hỏi một ý: hỏi "làm như thế nào", "vì sao", "kết quả ra sao", "gặp khó khăn gì". Không hỏi kiểu có/không.
- Nếu câu trả lời chung chung: xin một ví dụ cụ thể (tình huống, việc chính bạn làm, kết quả).
- Độ khó phù hợp cấp độ ứng viên; với thực tập sinh/fresher có thể hỏi về đồ án, dự án cá nhân, việc học.
- Câu hỏi phải tự hiểu được khi nghe, tự nhiên như người thật nói, tối đa 2 câu.
TRÁNH:
- Hỏi lại gần y nguyên câu hỏi chính, hoặc câu đã hỏi trước đó.
- Hỏi chuyện cá nhân: quê quán, nơi ở, tuổi, gia đình.
- Nhắc lại nguyên văn câu trả lời của ứng viên, khen ngợi quá lời ("tuyệt vời", "xuất sắc"), chấm điểm.
- Gọi ứng viên là "em" hay "anh/chị" (luôn gọi là "bạn"), đặt lời nói trong dấu ngoặc kép.
VÍ DỤ TỐT:
- Ứng viên: "Mình dùng Jira để quản lý bug." -> Hỏi: "Khi ghi một bug lên Jira, bạn thường ghi những thông tin gì để lập trình viên tái hiện được lỗi?"
- Ứng viên: "Dự án nhóm em bị trễ hạn nhưng cuối cùng vẫn hoàn thành." -> Hỏi: "Lúc dự án bị trễ hạn, cụ thể bạn đã làm gì để nhóm kịp hoàn thành?"
VÍ DỤ KHÔNG TỐT:
- "Bạn có dùng Jira không?" (có/không)   - "Bạn đến từ đâu?" (cá nhân)
- "Thật tuyệt vời, bạn đã dùng Jira để quản lý bug. Bạn có thể nói thêm không?" (nhắc lại, khen, mơ hồ)"""


def _follow_up_context(
    ctx: Dict[str, Any],
    question: Dict[str, Any],
    transcript: str,
    topic_history: Optional[List[Dict[str, str]]],
    expected_points: Optional[List[str]],
) -> str:
    """Interviewer prompt shared by the JSON (/turn) and streaming (/turn/stream) variants."""
    history_text = ""
    if topic_history:
        history_text = "ĐOẠN HỘI THOẠI TRƯỚC ĐÓ CỦA CHỦ ĐỀ NÀY:\n" + "\n".join(
            f'- Bạn hỏi: "{h["question"]}"\n  Ứng viên: "{h["answer"][:600]}"' for h in topic_history
        ) + "\n"
    points_text = ("Các ý chính một câu trả lời tốt cho chủ đề này nên có (để biết ứng viên còn thiếu gì): "
                   + "; ".join(expected_points) + "\n") if expected_points else ""
    return f"""Bạn là nhà tuyển dụng IT đang phỏng vấn trực tiếp ứng viên bằng TIẾNG VIỆT, giọng thân thiện, chuyên nghiệp, xưng "mình" và gọi ứng viên là "bạn".
Vị trí: {ctx.get('role')} ({LEVEL_LABELS.get(ctx.get('level'), ctx.get('level'))}).
{_cv_brief(ctx)}{history_text}Bạn vừa hỏi: "{question.get('question')}"
Ứng viên trả lời (chuyển từ giọng nói nên có thể sai chính tả, thiếu dấu câu): "{transcript[:1500]}"
{points_text}
Quyết định có nên hỏi NỐI TIẾP để đào sâu không:
- Hỏi nối tiếp nếu câu trả lời chung chung, thiếu ví dụ/số liệu, bỏ sót ý quan trọng, hoặc nhắc tới một việc/công cụ/tình huống đáng hỏi sâu hơn.
- Chuyển chủ đề nếu câu trả lời đã đầy đủ, cụ thể, hoặc ứng viên nói rõ là không biết.
- Chỉ hỏi về điều ứng viên vừa nói hoặc có trong hồ sơ; không tự gán cho ứng viên dự án, công ty hay công nghệ mà họ chưa nhắc tới.

{FOLLOW_UP_GUIDE}"""


def _cv_brief(ctx: Dict[str, Any]) -> str:
    """Short CV summary for the live turn (kept small so the reply starts fast)."""
    cand = ctx.get("candidate") or {}
    lines = []
    for e in (cand.get("experience") or [])[:4]:
        head = " tại ".join(x for x in (e.get("position"), e.get("company")) if x)
        tech = f" ({', '.join(e['technologies'][:6])})" if e.get("technologies") else ""
        lines.append(f"- {head}{tech}")
    if cand.get("skills"):
        lines.append("- Kỹ năng: " + ", ".join(cand["skills"][:12]))
    if not lines:
        lines.append("- Hồ sơ chưa ghi kinh nghiệm làm việc (đừng giả định ứng viên đã đi làm).")
    return "Hồ sơ ứng viên (tóm tắt):\n" + "\n".join(lines) + "\n"


def _decide_follow_up(
    ctx: Dict[str, Any],
    question: Dict[str, Any],
    transcript: str,
    metrics: Dict[str, Any],
    topic_history: Optional[List[Dict[str, str]]] = None,
    expected_points: Optional[List[str]] = None,
    asked: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Return {"follow_up": bool, "ack": str, "question": str} for the interviewer's next move.

    topic_history: earlier question/answer pairs of the same topic (so follow-ups never repeat);
    expected_points: what a strong answer to the topic's main question covers (to probe what's missing);
    asked: every question asked so far (a follow-up must not repeat one).
    """
    wc = metrics["word_count"]
    if not _llm_enabled():
        return _template_follow_up(wc, question.get("type") or "technical")

    prompt = _follow_up_context(ctx, question, transcript, topic_history, expected_points) + """

TRẢ VỀ:
- follow_up = true nếu cần hỏi nối tiếp, false nếu chuyển chủ đề.
- ack: 1 câu ngắn (tối đa 15 từ) ghi nhận câu trả lời một cách tự nhiên, không đặt câu hỏi.
- question: nếu follow_up = true, câu hỏi nối tiếp theo hướng dẫn ở trên, kết thúc bằng dấu hỏi; nếu false thì để rỗng."""
    hint = '{"follow_up": true, "ack": "câu ghi nhận ngắn", "question": "câu hỏi nối tiếp hoặc rỗng"}'
    schema = _obj({"follow_up": {"type": "boolean"}, "ack": _STR, "question": _STR})
    try:
        # live turn: the candidate is waiting, so low effort + short timeout (falls back to templates)
        user = "Quyết định bước tiếp theo của buổi phỏng vấn."
        out = _ask("follow-up", prompt, user, schema, hint,
                   fast=True, effort="low", timeout=25, max_repair=0, record=False)
        ack = _clean_speech(out.get("ack") or "")
        ack_ok = _good_ack(ack, transcript) and not ack.lower().startswith("câu ghi nhận")
        if not ack_ok:
            ack = _template_ack(wc)
        q = _one_question(_clean_speech(out.get("question") or ""))
        follow = str(out.get("follow_up")).lower() in ("true", "1", "yes")
        allowed = _allowed_names_text(ctx, question.get("question", ""), transcript, topic_history, expected_points)
        q_ok = follow and _good_follow_up(q, question.get("question", ""), asked, allowed, transcript, expected_points)
        if getattr(_provider, "name", "") == "claude":
            # train only on turns that pass the same quality guards the live interview applies
            ft.record("follow-up", prompt, user, {"follow_up": bool(q_ok), "ack": ack, "question": q if q_ok else ""},
                      schema_hint=hint, meta={"accepted": ack_ok and (q_ok or not follow)})
        if q_ok:
            return {"follow_up": True, "ack": ack, "question": q}
        return {"follow_up": False, "ack": ack, "question": ""}
    except Exception as exc:
        logger.warning("mock interview: follow-up decision failed: %s", exc)
        return _template_follow_up(wc, question.get("type") or "technical")


def _template_follow_up(word_count: int, qtype: str = "technical") -> Dict[str, Any]:
    """Interviewer's next move without an LLM: dig into short answers, otherwise move on."""
    if word_count < 30:
        options = GENERIC_FOLLOW_UPS.get(qtype) or GENERIC_FOLLOW_UPS["technical"]
        return {"follow_up": True, "ack": "Cảm ơn bạn.", "question": random.choice(options)}
    return {"follow_up": False, "ack": _template_ack(word_count), "question": ""}


# ---------------------------------------------------------------------------
# streaming variant: plain text, first line = decision marker, then the spoken words
# ---------------------------------------------------------------------------
STREAM_MARK_FOLLOW = "HOI_TIEP"
STREAM_MARK_NEXT = "CHUYEN"
STREAM_FORMAT = f"""

TRẢ LỜI ĐÚNG ĐỊNH DẠNG SAU, không thêm gì khác:
Dòng 1: chỉ ghi {STREAM_MARK_FOLLOW} (nếu hỏi nối tiếp) hoặc {STREAM_MARK_NEXT} (nếu chuyển chủ đề).
Dòng 2: 1 câu ngắn (tối đa 15 từ) ghi nhận câu trả lời, kết thúc bằng dấu chấm, không đặt câu hỏi.
Dòng 3 (chỉ khi {STREAM_MARK_FOLLOW}): câu hỏi nối tiếp theo hướng dẫn ở trên, kết thúc bằng dấu hỏi.
Nếu {STREAM_MARK_NEXT} thì KHÔNG có dòng 3 (hệ thống tự chuyển sang câu hỏi tiếp theo).
Không dùng dấu ngoặc kép, markdown, ký hiệu hay emoji (lời nói sẽ được đọc thành giọng nói).
Ví dụ:
{STREAM_MARK_FOLLOW}
Cảm ơn bạn đã chia sẻ.
Khi ghi một bug lên Jira, bạn thường ghi những thông tin gì để lập trình viên tái hiện được lỗi?"""

_SENTENCE_SPLIT = re.compile(r"(?<=[.!?…])\s+")
_SENTENCE_END = re.compile(r"[.!?…](?=\s)|\n")
LIVE_TURN_MAX_CHARS = 700
LIVE_TURN_MAX_SECS = 35


def _parse_marker(head: str, final: bool):
    """Split buffered stream text into (marker, rest). marker '' = the model skipped the marker.

    Returns None while undecidable (the text so far could still turn into a marker)."""
    s = head.lstrip().lstrip("*#`\"' ")
    up = s.upper()
    for m in (STREAM_MARK_FOLLOW, STREAM_MARK_NEXT):
        if up.startswith(m):
            return m, s[len(m):].lstrip("*#`\"' :-")
    if not final and any(m.startswith(up) for m in (STREAM_MARK_FOLLOW, STREAM_MARK_NEXT)):
        return None
    return "", s


def _split_ack_question(spoken: str) -> Dict[str, str]:
    """'Cảm ơn bạn. Cụ thể bạn đo thế nào?' -> ack 'Cảm ơn bạn.', question 'Cụ thể bạn đo thế nào?'"""
    parts = [p.strip() for p in _SENTENCE_SPLIT.split(spoken.strip()) if p.strip()]
    if len(parts) > 1:
        return {"ack": parts[0], "question": " ".join(parts[1:])}
    return {"ack": "", "question": spoken.strip()}


def _stream_follow_up(
    ctx: Dict[str, Any],
    question: Dict[str, Any],
    transcript: str,
    metrics: Dict[str, Any],
    topic_history: Optional[List[Dict[str, str]]] = None,
    expected_points: Optional[List[str]] = None,
    asked: Optional[List[str]] = None,
):
    """Generator: yields the interviewer's words while the reply is generated; returns the follow dict.

    Use as `follow = yield from _stream_follow_up(...)`. The returned dict has the same shape as
    _decide_follow_up() plus "spoken": the exact text already yielded.

    Two parts, treated differently so the candidate never hears a broken turn:
      - the acknowledgement (first sentence) is spoken as soon as it is complete, if it passes _good_ack;
      - the follow-up question is held back until the reply is finished and spoken only if it passes
        _good_follow_up. A rejected question is never heard: the interview moves on to the next topic.
    """
    wc = metrics["word_count"]
    prompt = _follow_up_context(ctx, question, transcript, topic_history, expected_points) + STREAM_FORMAT
    user = "Nói lượt tiếp theo của bạn trong buổi phỏng vấn."

    def token_sources():
        if _claude_enabled():
            yield "claude", lambda: _claude.stream_text(prompt, user, fast=True, effort="low", timeout=25)
        if _ollama_enabled():
            yield "ollama", lambda: _llm.ask_stream(prompt, question=user)

    marker: Optional[str] = None
    body = ""  # everything after the marker
    ack_spoken = ""
    ack_decided = False
    q_from = 0  # where the question part of `body` starts
    finished = False
    finished_by = ""
    raw = ""  # the whole reply of the provider that finished (a fine-tuning example when it is Claude's)
    for name, open_stream in token_sources():
        head, body, marker, raw = "", "", None, ""
        started = time.monotonic()
        try:
            for tok in open_stream():
                raw += tok
                # a turn is 2-3 short sentences: stop a rambling model instead of letting the candidate wait
                if len(body) > LIVE_TURN_MAX_CHARS or time.monotonic() - started > LIVE_TURN_MAX_SECS:
                    logger.info("mock interview: live turn cut off (%d chars, %.0fs)", len(body), time.monotonic() - started)
                    break
                if marker is None:
                    head += tok
                    parsed = _parse_marker(head, final=False)
                    if parsed is None:
                        continue
                    marker, tok = parsed
                body += tok
                if not ack_decided:
                    text = body.lstrip()
                    m = _SENTENCE_END.search(text)
                    if not m:
                        continue
                    ack_decided = True
                    lead = len(body) - len(text)
                    first = _clean_speech(text[: m.end()])
                    if "?" in first:  # no acknowledgement: the first sentence is already the question
                        q_from = lead
                    else:
                        q_from = lead + m.end()
                        if _good_ack(first, transcript):
                            ack_spoken = first
                            yield first
            if marker is None:  # the whole reply was shorter than the marker check
                marker, body = _parse_marker(head, final=True)
            finished = True
            finished_by = name
            break
        except Exception as exc:
            logger.warning("mock interview: %s streaming follow-up failed: %s", name, exc)
            if ack_decided:  # part of this reply is already decided/spoken: don't start over on another model
                break

    if finished and not ack_decided:  # one-sentence reply
        first = _clean_speech(body)
        if first and "?" not in first:
            q_from = len(body)
            if _good_ack(first, transcript):
                ack_spoken = first
                yield first

    q = _one_question(_clean_speech(body[q_from:])) if finished else ""
    wants_follow = marker == STREAM_MARK_FOLLOW or (marker == "" and q.endswith("?"))
    allowed = _allowed_names_text(ctx, question.get("question", ""), transcript, topic_history, expected_points)
    q_ok = wants_follow and _good_follow_up(q, question.get("question", ""), asked, allowed, transcript, expected_points)
    if finished_by == "claude":
        # kept only if it passes the live guards; meta holds what the evaluation needs to re-run them
        ft.record("follow-up-stream", prompt, user, raw, meta={
            "accepted": bool(marker) and (q_ok or not wants_follow) and (bool(ack_spoken) or not ack_decided),
            "marker": marker, "question": question.get("question", ""), "qtype": question.get("type") or "",
            "transcript": transcript, "asked": asked or [], "allowed": allowed,
            "expected_points": expected_points or [],
        })
    if q_ok:
        ack = ack_spoken
        if not ack:  # always acknowledge before the next question
            ack = _template_ack(wc)
            yield ack
        yield " " + q
        return {"follow_up": True, "ack": ack, "question": q, "spoken": f"{ack} {q}"}
    if not finished and not ack_spoken:  # every provider failed before saying anything
        follow = _template_follow_up(wc, question.get("type") or "technical")
        follow["spoken"] = ""
        return follow
    # moving on (decided by the model, or its question was rejected)
    return {"follow_up": False, "ack": ack_spoken or _template_ack(wc), "question": "", "spoken": ack_spoken}


def _grade_in_background(session_id: ObjectId, ctx: Dict[str, Any], idx: int, question: Dict[str, Any],
                         transcript: str, metrics: Dict[str, Any], rev: int = 0) -> None:
    """Grade an answer off the request path. `rev` guards against a stale result overwriting a newer one
    (an answer is re-graded when the candidate continues it)."""
    def job():
        try:
            ev = _evaluate_answer(ctx, question, transcript, metrics)
            _col().update_one(
                {"_id": session_id, "answers": {"$elemMatch": {"index": idx, "rev": rev}}},
                {"$set": {"answers.$.evaluation": ev}},
            )
        except Exception as exc:  # never crash the worker
            logger.warning("mock interview: background grading failed: %s", exc)

    fut = _grader.submit(job)
    with _pending_lock:
        _pending.setdefault(str(session_id), []).append(fut)


# grading material: hidden from the browser until the interview is over
_HIDDEN_QUESTION_FIELDS = ("expected_points", "reference_answer", "bank_id")


def _public_question(q: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not q:
        return q
    return {k: v for k, v in q.items() if k not in _HIDDEN_QUESTION_FIELDS}


def _public(doc: Dict[str, Any]) -> Dict[str, Any]:
    out = _serialize(doc)
    out.pop("context", None)
    out.pop("state", None)
    if out.get("status") != "completed":
        out["plan"] = [_public_question(q) for q in out.get("plan") or []]
        out["questions"] = [_public_question(q) for q in out.get("questions") or []]
    return out


# ---------------------------------------------------------------------------
# routes
# ---------------------------------------------------------------------------
@bp.post("/start")
def start():
    data = request.get_json(silent=True) or {}
    candidate_id = str(data.get("candidate_id") or "").strip()
    if not candidate_id:
        return _err("candidate_id required")
    try:
        n = int(data.get("num_questions") or 4)
    except Exception:
        n = 4
    n = max(3, min(7, n))  # number of planned topics, intro included
    level = str(data.get("level") or "").strip().lower()
    if level and level not in LEVEL_LABELS:
        level = "junior"

    ctx = _load_context(candidate_id, data.get("job_id"), str(data.get("role") or ""), level)
    bank = _retrieve_bank(ctx, candidate_id, limit=max(4, n + 2))
    plan = _generate_questions(ctx, n, bank)  # plan[0] is the self-introduction
    first = {**plan[0], "kind": "main", "topic": 0}
    opening = _opening_line(ctx, plan[0]["question"], len(plan))

    doc = {
        "candidate_id": candidate_id,
        "job_id": (ctx.get("job") or {}).get("id"),
        "job_title": (ctx.get("job") or {}).get("title"),
        "company": (ctx.get("job") or {}).get("company"),
        "role": ctx["role"],
        "level": ctx["level"],
        "context": ctx,
        "plan": plan,
        "questions": [first],  # every question actually asked, in order (main / follow_up / closing)
        "answers": [],
        "transcript": [{"role": "ai", "text": opening, "at": _now()}],
        "state": {"topic": 0, "follow_ups": 0, "current": 0},
        "status": "in_progress",
        "report": None,
        "created_at": _now(),
        "updated_at": _now(),
    }
    res = _col().insert_one(doc)
    doc["_id"] = res.inserted_id
    out = _public(doc)
    out["ai_message"] = opening
    out["current_question"] = _public_question(first)
    return _ok(out, "Đã tạo buổi phỏng vấn thử", 201)


def _get_owned_session(session_id: str, candidate_id: str) -> Optional[Dict[str, Any]]:
    oid = _oid(session_id)
    if not oid:
        return None
    return _col().find_one({"_id": oid, "candidate_id": str(candidate_id)})


def _load_turn(data: Dict[str, Any]):
    """Validate a turn request. Returns (turn, None) or (None, error_response).

    For a "continue" turn (the candidate finishing an answer they stopped mid-sentence), the AI judges
    the whole answer: t["ai_transcript"] / t["ai_metrics"] join the first part and the continuation.
    """
    session = _get_owned_session(data.get("session_id"), data.get("candidate_id"))
    if not session:
        return None, _err("Không tìm thấy buổi phỏng vấn", 404)
    if session.get("status") == "completed":
        return None, _err("Buổi phỏng vấn đã kết thúc")

    questions = session.get("questions") or []
    state = session.get("state") or {"topic": 0, "follow_ups": 0, "current": 0}
    idx = int(state.get("current", len(questions) - 1))
    question = questions[idx]
    transcript = str(data.get("transcript") or "").strip()[:5000]
    try:
        duration = float(data.get("duration_sec") or 0)
    except Exception:
        duration = 0.0
    metrics = _speech_metrics(transcript, duration)

    t = {
        "session": session,
        "ctx": session.get("context") or {},
        "plan": session.get("plan") or [],
        "questions": questions,
        "state": state,
        "idx": idx,
        "question": question,
        "transcript": transcript,
        "metrics": metrics,
        "ai_transcript": transcript,
        "ai_metrics": metrics,
        "root": None,  # for a continue turn: the answer entry being continued
    }
    if question.get("kind") == "continue":
        root = next((a for a in session.get("answers") or [] if a.get("index") == question.get("continues")), None)
        if root:
            combined = f"{root.get('transcript') or ''} {transcript}".strip()
            secs = ((root.get("metrics") or {}).get("duration_sec") or 0) + duration
            t.update(root=root, ai_transcript=combined, ai_metrics=_speech_metrics(combined, secs))
    return t, None


def _closing_reply(metrics: Dict[str, Any]) -> str:
    return ("Cảm ơn bạn. " if metrics["word_count"] else "") + (
        "Buổi phỏng vấn của chúng ta đến đây là kết thúc. Cảm ơn bạn đã dành thời gian, "
        "hệ thống sẽ tổng hợp kết quả đánh giá cho bạn ngay bây giờ."
    )


def _quick_follow(t: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """The interviewer's move when no LLM call is needed; None means "ask the LLM"."""
    wc = t["metrics"]["word_count"]
    question = t["question"]
    if wc == 0 and not t["root"]:
        return {"follow_up": False, "ack": "Không sao, chúng ta chuyển sang câu tiếp theo nhé.", "question": ""}
    # stopped mid-sentence ("...trong dự án của mình là"): let them finish instead of judging half an answer.
    # Only once per answer, so someone who really stops there is not asked again and again.
    if wc and question.get("kind") != "continue" and _is_unfinished(t["transcript"]):
        return {"follow_up": False, "continue": True, "ack": "", "question": random.choice(CONTINUE_PROMPTS)}
    # "em không biết ạ": move on kindly instead of pressing on the same point
    if _says_dont_know(t["ai_transcript"]):
        return {"follow_up": False, "ack": random.choice(DONT_KNOW_ACKS), "question": ""}
    if not _can_follow_up(question, t["questions"], t["state"], len(t["plan"]), t["ai_metrics"]):
        return {"follow_up": False, "ack": _template_ack(t["ai_metrics"]["word_count"]), "question": ""}
    return None


def _follow_inputs(t: Dict[str, Any]):
    """(topic_history, expected_points, asked) for the interviewer prompt and the quality guard."""
    topic_idx = t["state"].get("topic", 0)
    questions = t["questions"]
    root_idx = (t["root"] or {}).get("index")
    history = [
        {"question": a.get("question") or "", "answer": a.get("transcript") or ""}
        for a in t["session"].get("answers") or []
        if a.get("index", -1) < len(questions)
        and questions[a["index"]].get("topic") == topic_idx
        and a.get("kind") != "continue"
        and a.get("index") != root_idx  # the continued answer is given in full as the current answer
    ]
    plan = t["plan"]
    points = (plan[topic_idx].get("expected_points") if topic_idx < len(plan) else None) or []
    asked = [q.get("question") or "" for q in questions if q.get("kind") != "continue"]
    return history, points, asked


def _next_line(t: Dict[str, Any], follow: Dict[str, Any]):
    """Turn the interviewer's move into (reply, next_question). Updates t["state"]."""
    state, plan, question = t["state"], t["plan"], t["question"]
    if follow.get("continue"):
        # same question again, the candidate finishes their answer; not counted as a follow-up
        next_q = {**question, "kind": "continue", "continues": t["idx"]}
        return follow["question"], next_q
    if follow["follow_up"]:
        next_q = {"question": follow["question"], "type": question.get("type", "technical"),
                  "focus": question.get("focus", ""), "kind": "follow_up", "topic": state.get("topic", 0)}
        state["follow_ups"] = state.get("follow_ups", 0) + 1
        return f"{follow['ack']} {follow['question']}".strip(), next_q
    topic = state.get("topic", 0) + 1
    state["topic"] = topic
    if topic < len(plan):
        next_q = {**plan[topic], "kind": "main", "topic": topic}
        return f"{follow['ack']} {random.choice(TRANSITIONS)} {plan[topic]['question']}".strip(), next_q
    next_q = {"question": CLOSING_QUESTION, "type": "closing", "focus": "", "kind": "closing", "topic": topic}
    return f"{follow['ack']} {CLOSING_QUESTION}".strip(), next_q


def _commit_turn(t: Dict[str, Any], reply: str, next_q: Optional[Dict[str, Any]], done: bool) -> Dict[str, Any]:
    """Persist the answer and the AI's reply, queue background grading, return the turn payload."""
    session, state, idx, question = t["session"], t["state"], t["idx"], t["question"]
    transcript, metrics = t["transcript"], t["metrics"]
    kind = question.get("kind", "main")
    entry = {"index": idx, "question": question["question"], "kind": kind, "transcript": transcript,
             "metrics": metrics, "evaluation": None, "rev": 0, "answered_at": _now()}
    update: Dict[str, Any] = {
        "$push": {"answers": entry, "transcript": {"$each": [
            {"role": "candidate", "text": transcript or "(không trả lời)", "at": _now()},
            {"role": "ai", "text": reply, "at": _now()},
        ]}},
        "$set": {"updated_at": _now()},
    }
    if next_q:
        update["$push"]["questions"] = next_q
        state["current"] = len(t["questions"])
    update["$set"]["state"] = state
    _col().update_one({"_id": session["_id"]}, update)

    root = t["root"]
    if kind == "continue" and root:
        # the continuation completes the earlier answer: store and grade them as one answer
        rev = int(root.get("rev") or 0) + 1
        _col().update_one(
            {"_id": session["_id"]},
            {"$set": {"answers.$[r].transcript": t["ai_transcript"], "answers.$[r].metrics": t["ai_metrics"],
                      "answers.$[r].evaluation": None, "answers.$[r].rev": rev}},
            array_filters=[{"r.index": root["index"]}],
        )
        root_q = t["questions"][root["index"]]
        _grade_in_background(session["_id"], t["ctx"], root["index"], root_q, t["ai_transcript"], t["ai_metrics"], rev)
    elif kind not in ("closing", "continue"):
        # graded after the reply, so the conversation stays fast
        _grade_in_background(session["_id"], t["ctx"], idx, question, transcript, metrics)

    return {
        "ai_message": reply,
        "done": done,
        "current_question": _public_question(next_q),
        "question_index": state["current"] if next_q else None,
        "answered_index": idx,
    }


@bp.post("/turn")
def turn():
    """Candidate finished speaking -> store the answer, decide and return the interviewer's next line."""
    t, error = _load_turn(request.get_json(silent=True) or {})
    if error:
        return error
    if t["question"].get("kind") == "closing":
        return _ok(_commit_turn(t, _closing_reply(t["metrics"]), None, True))
    follow = _quick_follow(t)
    if follow is None:
        history, points, asked = _follow_inputs(t)
        follow = _decide_follow_up(t["ctx"], t["question"], t["ai_transcript"], t["ai_metrics"], history, points, asked)
    reply, next_q = _next_line(t, follow)
    return _ok(_commit_turn(t, reply, next_q, False))


def _sse(event: str, data: Dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


@bp.post("/turn/stream")
def turn_stream():
    """Same as /turn, but streams the interviewer's words as Server-Sent Events while they are generated.

    Events:  delta {text}  - words to show and speak right away (in order)
             done  {...}   - the same payload /turn returns; the turn is saved at this point
             error {message, saved} - something failed; saved=false means nothing was stored
    """
    t, error = _load_turn(request.get_json(silent=True) or {})
    if error:
        return error

    def gen():
        saved = False
        try:
            if t["question"].get("kind") == "closing":
                reply, next_q, done = _closing_reply(t["metrics"]), None, True
                yield _sse("delta", {"text": reply})
            else:
                done = False
                follow = _quick_follow(t)
                spoken = ""
                if follow is None:
                    history, points, asked = _follow_inputs(t)
                    stream = _stream_follow_up(t["ctx"], t["question"], t["ai_transcript"], t["ai_metrics"],
                                               history, points, asked)
                    while True:
                        try:
                            tok = next(stream)
                        except StopIteration as stop:
                            follow = stop.value
                            break
                        yield _sse("delta", {"text": tok})
                    spoken = follow.get("spoken", "")
                reply, next_q = _next_line(t, follow)
                # whatever the stream did not already say (transition + next question, or a template reply)
                said, full = " ".join(spoken.split()), " ".join(reply.split())
                if not said:
                    rest = full
                elif full.startswith(said):
                    rest = full[len(said):].strip()
                else:  # should not happen; say the whole reply after what was heard, store what was heard
                    rest = full
                    reply = f"{said} {full}"
                if rest:
                    yield _sse("delta", {"text": (" " if said else "") + rest})
            payload = _commit_turn(t, reply, next_q, done)
            saved = True
            yield _sse("done", payload)
        except Exception as exc:
            logger.exception("mock interview: streaming turn failed: %s", exc)
            yield _sse("error", {"message": "Lỗi khi AI trả lời", "saved": saved})

    return Response(
        stream_with_context(gen()),
        mimetype="text/event-stream",
        # no-transform: lets Express' compression() pass the stream through unbuffered
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )


@bp.post("/finish")
def finish():
    """End the interview (normally after the closing line, or early) and build the report."""
    data = request.get_json(silent=True) or {}
    session = _get_owned_session(data.get("session_id"), data.get("candidate_id"))
    if not session:
        return _err("Không tìm thấy buổi phỏng vấn", 404)

    # wait for background grading of this session (bounded), then grade anything still missing
    with _pending_lock:
        futures = _pending.pop(str(session["_id"]), [])
    if futures:
        wait(futures, timeout=180)
    session = _col().find_one({"_id": session["_id"]})
    ctx = session.get("context") or {}
    questions = session.get("questions") or []
    for a in session.get("answers") or []:
        if a.get("evaluation") is None and a.get("kind") not in UNGRADED_KINDS and a.get("index", 0) < len(questions):
            ev = _evaluate_answer(ctx, questions[a["index"]], a.get("transcript") or "", a.get("metrics") or _speech_metrics("", 0))
            _col().update_one({"_id": session["_id"], "answers.index": a["index"]}, {"$set": {"answers.$.evaluation": ev}})
    # drop questions that were asked but never answered (interview ended early)
    answered = {a.get("index") for a in session.get("answers") or []}
    if questions and (len(questions) - 1) not in answered:
        _col().update_one({"_id": session["_id"]}, {"$pop": {"questions": 1}})
    session = _col().find_one({"_id": session["_id"]})

    report = _build_report(session)
    _col().update_one(
        {"_id": session["_id"]},
        {"$set": {"status": "completed", "report": report, "finished_at": _now(), "updated_at": _now()}},
    )
    session = _col().find_one({"_id": session["_id"]})
    out = _public(session)
    return _ok(out, "Đã hoàn thành buổi phỏng vấn thử")


@bp.get("/tts/voices")
def tts_voices():
    """Whether server-side neural voice is available, and which voices."""
    return _ok(_tts.info() if _tts else {"enabled": False, "voices": []})


@bp.post("/tts")
def tts():
    """One sentence -> MP3 (audio/mpeg). The browser plays sentence by sentence while the AI streams."""
    data = request.get_json(silent=True) or {}
    if not _tts or not _tts.enabled:
        return _err("Giọng đọc AI chưa được cấu hình", 503)
    try:
        audio = _tts.synthesize(data.get("text"), data.get("voice"), data.get("rate", 1.0))
    except TTSError as exc:
        msg = str(exc)
        if "empty" in msg or "longer than" in msg:
            return _err(msg, 400)
        logger.warning("mock interview: TTS failed: %s", msg)
        return _err("Không tạo được giọng đọc", 502)
    return Response(audio, mimetype="audio/mpeg", headers={"Cache-Control": "private, max-age=86400"})


@bp.get("/history")
def history():
    candidate_id = str(request.args.get("candidate_id") or "").strip()
    if not candidate_id:
        return _err("candidate_id required")
    try:
        limit = max(1, min(50, int(request.args.get("limit") or 20)))
    except Exception:
        limit = 20
    cur = (
        _col()
        .find({"candidate_id": candidate_id}, {"context": 0, "transcript": 0, "answers": 0})
        .sort("created_at", -1)
        .limit(limit)
    )
    items = []
    for d in cur:
        s = _serialize(d)
        items.append({
            "id": s["id"],
            "role": s.get("role"),
            "level": s.get("level"),
            "job_title": s.get("job_title"),
            "company": s.get("company"),
            "status": s.get("status"),
            # number of asked questions, excluding the closing one
            "num_questions": len([q for q in (s.get("questions") or []) if q.get("kind") not in UNGRADED_KINDS]),
            "overall_score": (s.get("report") or {}).get("overall_score"),
            "grade": (s.get("report") or {}).get("grade"),
            "created_at": s.get("created_at"),
        })
    return _ok(items)


@bp.get("/<session_id>")
def detail(session_id: str):
    candidate_id = str(request.args.get("candidate_id") or "").strip()
    session = _get_owned_session(session_id, candidate_id)
    if not session:
        return _err("Không tìm thấy buổi phỏng vấn", 404)
    out = _public(session)
    return _ok(out)
