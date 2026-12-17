"""
Records teacher (Claude) answers of the mock interview as fine-tuning examples ("distillation").

Off by default. Turn on with FINETUNE_LOG=1 (scripts/ft_generate.py does it for you).
Each line of data/finetune/raw/<date>.jsonl is one example:

  {"task": "grading", "session": "...", "messages": [system, user, assistant], "meta": {...}, "at": "..."}

The system/user texts are exactly what the LOCAL model receives at run time (same prompt builder as
LLMService.ask_json), so the fine-tuned model is trained on the very prompts it will be served.

Env:
  FINETUNE_LOG=1                 record
  FINETUNE_LOG_DIR=...           where to write (default: ai_service/data/finetune/raw)
"""
from __future__ import annotations

import json
import os
import threading
from datetime import datetime, timezone
from typing import Any, Dict, Optional

from .facts_layer import clean_text
from .llm_service import build_json_prompt

_DEFAULT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "finetune", "raw")
_lock = threading.Lock()
# Which synthetic session is running (set by the generator, which runs sessions one at a time; a plain
# global rather than a ContextVar because background grading runs on other threads). Used to split
# train/test by session so no interview leaks into both.
_session = ""


def set_session(tag: str) -> None:
    global _session
    _session = tag or ""


def enabled() -> bool:
    return str(os.getenv("FINETUNE_LOG", "")).strip().lower() in ("1", "true", "yes")


def _path() -> str:
    folder = os.getenv("FINETUNE_LOG_DIR") or _DEFAULT_DIR
    os.makedirs(folder, exist_ok=True)
    return os.path.join(folder, datetime.now().strftime("%Y%m%d") + ".jsonl")


def record(task: str, system: str, user: str, output: Any, *, schema_hint: Optional[str] = None,
           meta: Optional[Dict[str, Any]] = None, session: Optional[str] = None) -> None:
    """Append one example. `schema_hint` set = a JSON task (system gets the same JSON suffix as Ollama)."""
    if not enabled():
        return
    try:
        sys_text = build_json_prompt(system, schema_hint) if schema_hint is not None else clean_text(system)
        answer = json.dumps(output, ensure_ascii=False) if not isinstance(output, str) else output.strip()
        row = {
            "task": task,
            "session": session or _session,
            "messages": [
                {"role": "system", "content": sys_text},
                {"role": "user", "content": clean_text(user)},
                {"role": "assistant", "content": answer},
            ],
            "meta": meta or {},
            "at": datetime.now(timezone.utc).isoformat(),
        }
        line = json.dumps(row, ensure_ascii=False, default=str)
        with _lock, open(_path(), "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:  # recording must never break an interview
        pass
