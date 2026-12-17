# src/llm_service.py (V5)
from __future__ import annotations

import json
import os
import re
from typing import Any, Dict, Generator, Optional

import requests

from .facts_layer import clean_text


def _strip_code_fences(text: str) -> str:
    t = text.strip()
    # ```json ... ```
    if t.startswith("```"):
        t = re.sub(r"^```[a-zA-Z0-9_-]*\s*", "", t)
        t = re.sub(r"\s*```$", "", t)
    return t.strip()


def _extract_json_snippet_balanced(text: str) -> Optional[str]:
    """
    Extract the first balanced JSON object/array from arbitrary text.
    Works for common LLM outputs that include leading/trailing prose.
    """
    t = _strip_code_fences(text)
    if not t:
        return None

    # Prefer object
    starts = [(t.find("{"), "{"), (t.find("["), "[")]
    starts = [(i, ch) for i, ch in starts if i != -1]
    if not starts:
        return None
    start_idx, start_ch = min(starts, key=lambda x: x[0])
    end_ch = "}" if start_ch == "{" else "]"

    depth = 0
    in_str = False
    esc = False
    for i in range(start_idx, len(t)):
        c = t[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        else:
            if c == '"':
                in_str = True
                continue
            if c == start_ch:
                depth += 1
            elif c == end_ch:
                depth -= 1
                if depth == 0:
                    return t[start_idx : i + 1]
    return None


def _repair_json_text(snippet: str) -> str:
    # common repairs: trailing commas
    s = snippet.strip()
    s = re.sub(r",\s*([}\]])", r"\1", s)
    return s


def _try_parse_json(text: str) -> Optional[Any]:
    if not text or not isinstance(text, str):
        return None
    t = _strip_code_fences(text)

    # Direct parse
    try:
        return json.loads(t)
    except Exception:
        pass

    snippet = _extract_json_snippet_balanced(t)
    if not snippet:
        return None

    for cand in (snippet, _repair_json_text(snippet)):
        try:
            return json.loads(cand)
        except Exception:
            continue
    return None
def build_json_prompt(prompt: str, schema_hint: str = "") -> str:
    """System prompt that ask_json() sends to Ollama (also used to record fine-tuning data,
    so the training examples match what the local model sees, character for character)."""
    out = clean_text(prompt)
    schema_hint = clean_text(schema_hint)
    if schema_hint:
        out += "\n\nOUTPUT JSON SCHEMA:\n" + schema_hint
    out += "\n\nIMPORTANT: Output ONLY valid JSON. No markdown."
    return out


class LLMService:
    """
    Ollama chat wrapper.
    - ask(): returns text
    - ask_json(): returns dict (best-effort repair)
    - ask_stream(): yields tokens (SSE-ready)
    """

    def __init__(self):
        self.url = os.getenv("OLLAMA_URL", "http://127.0.0.1:11434/api/chat")
        self.model = os.getenv("OLLAMA_MODEL", "llama3.2:3b")
        self.enabled = str(os.getenv("LLM_ENABLED", "true")).lower() == "true"

        # generation tuning
        self.temperature = float(os.getenv("LLM_TEMPERATURE", "0.4"))
        self.top_p = float(os.getenv("LLM_TOP_P", "0.9"))
        self.top_k = int(os.getenv("LLM_TOP_K", "40"))
        self.repeat_penalty = float(os.getenv("LLM_REPEAT_PENALTY", "1.1"))
        self.num_ctx = int(os.getenv("LLM_NUM_CTX", "4096"))
        self.num_predict = int(os.getenv("LLM_NUM_PREDICT", "768"))
        # keep the model loaded in RAM between requests (avoid cold start)
        self.keep_alive = os.getenv("LLM_KEEP_ALIVE", "30m")
        self.timeout = int(os.getenv("LLM_TIMEOUT", "180"))

    def _payload(self, prompt: str, question: str, *, stream: bool, fmt: Optional[str] = None) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "model": self.model,
            "stream": stream,
            "keep_alive": self.keep_alive,
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": question},
            ],
            "options": {
                "temperature": self.temperature,
                "top_p": self.top_p,
                "top_k": self.top_k,
                "repeat_penalty": self.repeat_penalty,
                "num_ctx": self.num_ctx,
                "num_predict": self.num_predict,
            },
        }
        if fmt:
            # Ollama constrained decoding: guarantees syntactically valid JSON
            payload["format"] = fmt
        return payload

    def ask(self, prompt: str, question: str = "", user_text: str = "", fmt: Optional[str] = None) -> str:
        prompt = clean_text(prompt)
        question = clean_text(question) or clean_text(user_text)

        if not self.enabled:
            return "LLM disabled."

        payload = self._payload(prompt, question, stream=False, fmt=fmt)
        r = requests.post(self.url, json=payload, timeout=self.timeout)
        r.raise_for_status()
        data = r.json()
        # Ollama returns {"message":{"role":"assistant","content":"..."}}
        msg = ((data or {}).get("message") or {}).get("content")
        return clean_text(msg)

    def ask_stream(self, prompt: str, question: str = "", user_text: str = "") -> Generator[str, None, None]:
        prompt = clean_text(prompt)
        question = clean_text(question) or clean_text(user_text)

        if not self.enabled:
            yield "LLM disabled."
            return

        payload = self._payload(prompt, question, stream=True)

        with requests.post(self.url, json=payload, stream=True, timeout=self.timeout) as r:
            r.raise_for_status()
            for line in r.iter_lines(decode_unicode=True):
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                except Exception:
                    continue
                if obj.get("done") is True:
                    break
                token = ((obj.get("message") or {}).get("content")) or ""
                if token:
                    yield token

    def ask_json(
        self,
        prompt: str,
        question: str = "",
        user_text: str = "",
        schema_hint: str = "",
        max_repair: int = 1,
    ) -> Dict[str, Any]:
        """
        Best-effort JSON mode:
        1) Ask model to output JSON
        2) If parse fails, do 1 repair pass: ask model to FIX JSON
        """
        schema_hint = clean_text(schema_hint)
        json_prompt = build_json_prompt(prompt, schema_hint)

        txt = self.ask(json_prompt, question=question, user_text=user_text, fmt="json")
        obj = _try_parse_json(txt)
        if obj is not None:
            return obj

        # repair pass
        for _ in range(max(0, int(max_repair))):
            fix_prompt = (
                "You are a JSON repair tool. Return ONLY valid JSON.\n"
                "Given the schema and the invalid JSON, output a corrected JSON that matches the schema.\n\n"
                f"SCHEMA:\n{schema_hint}\n\nINVALID_JSON:\n{txt}"
            )
            fixed = self.ask(fix_prompt, question="Fix JSON", fmt="json")
            obj = _try_parse_json(fixed)
            if obj is not None:
                return obj

        # fallback
        return {"raw": txt, "parse_error": True}
