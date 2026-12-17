"""
Claude (Anthropic API) provider for the AI mock interview.

Enabled with LLM_PROVIDER=claude in .env (credentials: ANTHROPIC_API_KEY).
Every call uses structured outputs (JSON schema), so the result is always valid JSON that matches
the schema - no "repair the JSON" passes like the small local model needs.

Env:
  LLM_PROVIDER=claude            turn the provider on (anything else keeps Ollama)
  ANTHROPIC_API_KEY=...          API key
  CLAUDE_MODEL=claude-opus-5-5   model for planning / grading / the final report
  CLAUDE_FAST_MODEL=...          model for the live interviewer turn (defaults to CLAUDE_MODEL)
  CLAUDE_TIMEOUT=60              seconds per request (the live turn uses a shorter one)
"""
from __future__ import annotations

import json
import logging
import os
import threading
from typing import Any, Dict, Generator, Optional

logger = logging.getLogger(__name__)

DEFAULT_MODEL = "claude-opus-5-5"
# Models that support the server-side refusal fallback (`fallbacks: "default"`).
_FALLBACK_MODELS = ("claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2", "claude-fable-5-1")
_FALLBACK_BETA = "server-side-fallback-2026-07-01"
# USD per 1M tokens (input, output) - only used to estimate spend while generating training data.
PRICES = {
    "claude-opus-5-5": (4.0, 20.0),
    "claude-sonnet-5-5": (2.0, 10.0),
    "claude-haiku-5-5": (0.10, 0.50),
}


class ClaudeError(RuntimeError):
    """Raised when Claude returns no usable answer; callers fall back to Ollama / templates."""


class ClaudeService:
    def __init__(self) -> None:
        self.enabled = str(os.getenv("LLM_PROVIDER", "")).strip().lower() == "claude"
        self.model = os.getenv("CLAUDE_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
        self.fast_model = os.getenv("CLAUDE_FAST_MODEL", "").strip() or self.model
        self.timeout = float(os.getenv("CLAUDE_TIMEOUT", "60"))
        self._client = None
        self._usage_lock = threading.Lock()
        self.usage: Dict[str, Dict[str, int]] = {}  # model -> token counters (whole process)
        if self.enabled:
            try:
                import anthropic  # noqa: F401
            except ImportError:
                logger.error("LLM_PROVIDER=claude but the 'anthropic' package is not installed; using Ollama")
                self.enabled = False

    @property
    def client(self):
        if self._client is None:
            import anthropic

            # Reads ANTHROPIC_API_KEY (or an `ant auth login` profile) from the environment.
            self._client = anthropic.Anthropic(timeout=self.timeout, max_retries=2)
        return self._client

    def _track(self, response: Any) -> None:
        u = getattr(response, "usage", None)
        if u is None:
            return
        model = getattr(response, "model", None) or "unknown"
        with self._usage_lock:
            c = self.usage.setdefault(model, {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0, "requests": 0})
            c["input"] += getattr(u, "input_tokens", 0) or 0
            c["output"] += getattr(u, "output_tokens", 0) or 0
            c["cache_read"] += getattr(u, "cache_read_input_tokens", 0) or 0
            c["cache_write"] += getattr(u, "cache_creation_input_tokens", 0) or 0
            c["requests"] += 1

    def cost_usd(self) -> float:
        """Rough spend so far (cache reads at 10%, cache writes at 125% of the input price)."""
        total = 0.0
        with self._usage_lock:
            for model, c in self.usage.items():
                pin, pout = next((p for m, p in PRICES.items() if model.startswith(m)), PRICES[DEFAULT_MODEL])
                total += (c["input"] + 0.1 * c["cache_read"] + 1.25 * c["cache_write"]) * pin / 1e6
                total += c["output"] * pout / 1e6
        return total

    def ask_json(
        self,
        system: str,
        user: str,
        schema: Dict[str, Any],
        *,
        fast: bool = False,
        effort: str = "medium",
        max_tokens: int = 8000,
        timeout: Optional[float] = None,
    ) -> Dict[str, Any]:
        """One request -> a dict that matches `schema`. Raises ClaudeError / anthropic errors on failure."""
        import anthropic

        model = self.fast_model if fast else self.model
        params: Dict[str, Any] = {
            "model": model,
            "max_tokens": max_tokens,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "output_config": {
                "effort": effort,
                "format": {"type": "json_schema", "schema": schema},
            },
        }
        client = self.client.with_options(timeout=timeout) if timeout else self.client
        try:
            if model in _FALLBACK_MODELS:
                # If a safety classifier declines, the API re-runs the request on a fallback model.
                response = client.beta.messages.create(betas=[_FALLBACK_BETA], fallbacks="default", **params)
            else:
                response = client.messages.create(**params)
        except anthropic.RateLimitError as exc:
            raise ClaudeError(f"rate limited: {exc.message}") from exc
        except anthropic.APIStatusError as exc:
            raise ClaudeError(f"API error {exc.status_code}: {exc.message}") from exc
        except anthropic.APIConnectionError as exc:
            raise ClaudeError(f"connection error: {exc}") from exc

        self._track(response)
        if response.stop_reason == "refusal":
            raise ClaudeError("request declined (refusal)")
        if response.stop_reason == "max_tokens":
            raise ClaudeError("output truncated (max_tokens)")
        text = next((b.text for b in response.content if b.type == "text"), "")
        try:
            data = json.loads(text)
        except (TypeError, ValueError) as exc:
            raise ClaudeError("response is not valid JSON") from exc
        if not isinstance(data, dict):
            raise ClaudeError("response JSON is not an object")
        return data

    def stream_text(
        self,
        system: str,
        user: str,
        *,
        fast: bool = False,
        effort: str = "low",
        max_tokens: int = 4000,
        timeout: Optional[float] = None,
    ) -> Generator[str, None, None]:
        """Yield the reply's text as it is generated (plain text, no JSON schema).

        Raises ClaudeError on API errors or a refusal; text already yielded stays yielded, so the
        caller decides what to do with a partial reply.
        """
        import anthropic

        model = self.fast_model if fast else self.model
        params: Dict[str, Any] = {
            "model": model,
            "max_tokens": max_tokens,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "output_config": {"effort": effort},
        }
        client = self.client.with_options(timeout=timeout) if timeout else self.client
        try:
            if model in _FALLBACK_MODELS:
                # On a mid-stream decline the fallback model continues the same reply.
                manager = client.beta.messages.stream(betas=[_FALLBACK_BETA], fallbacks="default", **params)
            else:
                manager = client.messages.stream(**params)
            with manager as stream:
                for text in stream.text_stream:
                    if text:
                        yield text
                final = stream.get_final_message()
            self._track(final)
        except anthropic.RateLimitError as exc:
            raise ClaudeError(f"rate limited: {exc.message}") from exc
        except anthropic.APIStatusError as exc:
            raise ClaudeError(f"API error {exc.status_code}: {exc.message}") from exc
        except anthropic.APIConnectionError as exc:
            raise ClaudeError(f"connection error: {exc}") from exc
        if final.stop_reason == "refusal":
            raise ClaudeError("request declined (refusal)")
