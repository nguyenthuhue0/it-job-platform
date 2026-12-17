"""
Neural text-to-speech for the AI mock interview, synthesized on the server so every browser hears
the same natural voice (browsers' own Vietnamese voices are missing in Chrome on macOS, for example).

Provider: Azure AI Speech (REST, no SDK). Enabled when TTS_PROVIDER=azure and a key is set;
otherwise /tts reports disabled and the browser falls back to its own speechSynthesis.

Env:
  TTS_PROVIDER=azure
  AZURE_SPEECH_KEY=...
  AZURE_SPEECH_REGION=southeastasia
  TTS_DEFAULT_VOICE=vi-VN-HoaiMyNeural
  TTS_CACHE_SIZE=300        synthesized sentences kept in memory (greetings / transitions repeat)
"""
from __future__ import annotations

import logging
import os
import threading
from collections import OrderedDict
from typing import Dict, List, Optional, Tuple
from xml.sax.saxutils import escape

import requests

logger = logging.getLogger(__name__)

AZURE_VOICES: List[Dict[str, str]] = [
    {"id": "vi-VN-HoaiMyNeural", "label": "HoaiMy (Nữ)", "gender": "female"},
    {"id": "vi-VN-NamMinhNeural", "label": "NamMinh (Nam)", "gender": "male"},
]
AZURE_FORMAT = "audio-24khz-48kbitrate-mono-mp3"
MAX_TEXT_CHARS = 600  # the browser sends one sentence at a time


class TTSError(RuntimeError):
    pass


class TTSService:
    def __init__(self) -> None:
        self.provider = os.getenv("TTS_PROVIDER", "").strip().lower()
        self.key = os.getenv("AZURE_SPEECH_KEY", "").strip()
        self.region = os.getenv("AZURE_SPEECH_REGION", "southeastasia").strip()
        self.enabled = self.provider == "azure" and bool(self.key)
        if self.provider == "azure" and not self.key:
            logger.warning("TTS_PROVIDER=azure but AZURE_SPEECH_KEY is empty; neural voice disabled")
        voice_ids = {v["id"] for v in AZURE_VOICES}
        default = os.getenv("TTS_DEFAULT_VOICE", AZURE_VOICES[0]["id"]).strip()
        self.default_voice = default if default in voice_ids else AZURE_VOICES[0]["id"]
        self._cache: "OrderedDict[Tuple[str, int, str], bytes]" = OrderedDict()
        self._cache_size = int(os.getenv("TTS_CACHE_SIZE", "300"))
        self._lock = threading.Lock()
        self._session = requests.Session()

    def info(self) -> Dict[str, object]:
        return {
            "enabled": self.enabled,
            "provider": self.provider if self.enabled else None,
            "voices": AZURE_VOICES if self.enabled else [],
            "default_voice": self.default_voice if self.enabled else None,
            "max_chars": MAX_TEXT_CHARS,
        }

    def synthesize(self, text: str, voice: Optional[str] = None, rate: float = 1.0) -> bytes:
        """MP3 bytes for `text`. Raises TTSError."""
        if not self.enabled:
            raise TTSError("neural TTS is not configured")
        text = " ".join(str(text or "").split())
        if not text:
            raise TTSError("empty text")
        if len(text) > MAX_TEXT_CHARS:
            raise TTSError(f"text longer than {MAX_TEXT_CHARS} characters")
        voice = voice if voice in {v["id"] for v in AZURE_VOICES} else self.default_voice
        try:
            rate = float(rate)
        except (TypeError, ValueError):
            rate = 1.0
        percent = int(round((max(0.5, min(2.0, rate)) - 1.0) * 100))  # 1.2x -> +20%

        key = (voice, percent, text)
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]

        audio = self._azure(text, voice, percent)
        with self._lock:
            self._cache[key] = audio
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)
        return audio

    def _azure(self, text: str, voice: str, percent: int) -> bytes:
        ssml = (
            "<speak version='1.0' xml:lang='vi-VN'>"
            f"<voice name='{voice}'><prosody rate='{percent:+d}%'>{escape(text)}</prosody></voice>"
            "</speak>"
        )
        try:
            r = self._session.post(
                f"https://{self.region}.tts.speech.microsoft.com/cognitiveservices/v1",
                data=ssml.encode("utf-8"),
                headers={
                    "Ocp-Apim-Subscription-Key": self.key,
                    "Content-Type": "application/ssml+xml",
                    "X-Microsoft-OutputFormat": AZURE_FORMAT,
                    "User-Agent": "job-portal-mock-interview",
                },
                timeout=15,
            )
        except requests.RequestException as exc:
            raise TTSError(f"Azure TTS unreachable: {exc}") from exc
        if r.status_code != 200 or not r.content:
            # 401 = wrong key or region, 429 = quota / rate limit
            raise TTSError(f"Azure TTS HTTP {r.status_code}: {r.text[:200]}")
        return r.content
