import { useCallback, useEffect, useRef, useState } from 'react';
import mockInterviewService from '@/services/mockInterviewService';

/**
 * Speech helpers for the AI mock interview.
 * - Text-to-speech, two engines:
 *     neural  - the server synthesizes each sentence (Azure HoaiMy/NamMinh), same natural voice in every browser;
 *               the next sentence is fetched while the current one plays.
 *     browser - speechSynthesis: the best local Vietnamese voice (Edge "HoaiMy/NamMinh Online (Natural)",
 *               macOS "Linh"...). Also the fallback when a neural sentence fails.
 *   Text is read sentence by sentence (Chrome cuts long utterances).
 * - Speech-to-text: Web Speech API (Chrome/Edge). Chrome stops recognition after silence or ~60s, so we restart it
 *   while the candidate is still answering.
 * - End-of-answer detection: calls onSilence() when the candidate has said something and then stayed quiet.
 *   setUserSpeaking() (from voice activity detection) holds it off while the candidate is still talking.
 */
const SpeechRecognitionImpl =
  typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;

export const speechSupport = {
  recognition: !!SpeechRecognitionImpl,
  synthesis: typeof window !== 'undefined' && 'speechSynthesis' in window,
  audio: typeof window !== 'undefined' && typeof Audio !== 'undefined',
};

const NEURAL = 'neural:';

// ---- neural voice: shared by every hook instance on the page ----
let neuralInfoPromise = null;
const loadNeuralInfo = () => {
  if (!neuralInfoPromise) {
    neuralInfoPromise = mockInterviewService
      .ttsVoices()
      .then((res) => (res?.data?.enabled ? res.data : { enabled: false, voices: [] }))
      .catch(() => ({ enabled: false, voices: [] }));
  }
  return neuralInfoPromise;
};

let sharedAudio = null;
const getAudio = () => {
  if (!sharedAudio && speechSupport.audio) sharedAudio = new Audio();
  return sharedAudio;
};

const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=';
/**
 * Call from a click handler (e.g. "Start interview"): Safari only lets audio play later without a click
 * if the same <audio> element already played once inside a user gesture.
 */
export const unlockAudio = () => {
  const a = getAudio();
  if (!a) return;
  try {
    a.src = SILENT_WAV;
    a.play()?.catch?.(() => {});
  } catch {
    /* ignore */
  }
};

// sentence -> object URL, so "Nghe lại" and repeated phrases don't hit the server again
const audioCache = new Map();
const AUDIO_CACHE_MAX = 60;
const fetchNeuralAudio = async (text, voice, rate, signal) => {
  const key = `${voice}|${rate}|${text}`;
  if (audioCache.has(key)) return audioCache.get(key);
  const blob = await mockInterviewService.tts({ text, voice, rate }, { signal });
  const url = URL.createObjectURL(blob);
  audioCache.set(key, url);
  if (audioCache.size > AUDIO_CACHE_MAX) {
    const [oldKey, oldUrl] = audioCache.entries().next().value;
    audioCache.delete(oldKey);
    URL.revokeObjectURL(oldUrl);
  }
  return url;
};

const PREF_KEY = 'mockInterview.voice';

const readPrefs = () => {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
  } catch {
    return {};
  }
};

const savePrefs = (prefs) => {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    /* storage unavailable: keep in memory only */
  }
};

/** Higher = more natural sounding. */
const voiceQuality = (v) => {
  const n = `${v.name} ${v.voiceURI}`.toLowerCase();
  let s = 0;
  if (/natural|neural/.test(n)) s += 5;
  if (/online/.test(n)) s += 2;
  if (/hoaimy|namminh/.test(n)) s += 3;
  if (/google/.test(n)) s += 2;
  if (/linh/.test(n)) s += 1;
  if (!v.localService) s += 1;
  return s;
};

const describeVoice = (v) => {
  const n = v.name.toLowerCase();
  const gender = /namminh|nam minh|male|\bnam\b/.test(n) ? 'Nam' : /hoaimy|hoài my|linh|female|\bnữ\b/.test(n) ? 'Nữ' : '';
  const quality = voiceQuality(v) >= 5 ? '★ Tự nhiên' : voiceQuality(v) >= 2 ? 'Khá' : 'Cơ bản';
  return `${v.name.replace(/Microsoft |Online \(Natural\) - Vietnamese \(Vietnam\)/g, '').trim()}${gender ? ` (${gender})` : ''} · ${quality}`;
};

// Words a Vietnamese sentence almost never ends on (same list as the server's _DANGLING_WORDS):
// "...trong dự án của mình là" means the candidate paused to think, not that they finished.
const DANGLING_WORDS = new Set([
  'là', 'thì', 'và', 'với', 'của', 'cho', 'để', 'mà', 'khi', 'nếu', 'vì', 'nên', 'nhưng', 'hoặc', 'hay',
  'từ', 'ở', 'tại', 'các', 'những', 'một', 'rất', 'đã', 'sẽ', 'đang', 'được', 'bị', 'như', 'bằng', 'theo',
  'về', 'trong', 'sau', 'trước', 'qua', 'do', 'bởi', 'rằng', 'cái', 'việc', 'cũng', 'còn', 'lại', 'đến', 'tới',
  'trên', 'dưới', 'giữa', 'gồm', 'giúp', 'nhằm', 'khiến', 'ngoài',
  'and', 'or', 'the', 'to', 'of', 'with', 'because', 'so', 'on', 'in', 'for', 'a', 'an',
]);
export const looksUnfinished = (text) => {
  const words = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu);
  return !!words && DANGLING_WORDS.has(words[words.length - 1]);
};
/** Extra silence allowed after a sentence that stops mid-way, before the answer is sent. */
const UNFINISHED_EXTRA_MS = 4000;

const splitSentences = (text) =>
  String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

export default function useSpeechInterview({ lang = 'vi-VN', silenceMs = 3000, onSilence } = {}) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [transcript, setTranscript] = useState(''); // confirmed text (editable)
  const [interim, setInterim] = useState(''); // text still being recognised
  const [elapsed, setElapsed] = useState(0); // seconds spent answering the current question
  const [error, setError] = useState('');
  const [browserVoices, setBrowserVoices] = useState([]); // [{ uri, label, quality }]
  const [neuralVoices, setNeuralVoices] = useState([]); // [{ uri: 'neural:<id>', label, quality, neural }]
  const [voiceURI, setVoiceURIState] = useState(readPrefs().voiceURI || '');
  const [rate, setRateState] = useState(readPrefs().rate || 1);
  const voices = [...neuralVoices, ...browserVoices];

  const recognitionRef = useRef(null);
  const wantListeningRef = useRef(false);
  const startedAtRef = useRef(null);
  const accumulatedRef = useRef(0);
  const timerRef = useRef(null);
  const lastHeardRef = useRef(0);
  const heardSomethingRef = useRef(false);
  const onSilenceRef = useRef(onSilence);
  const speakTokenRef = useRef(0);
  const voiceObjRef = useRef(null); // browser SpeechSynthesisVoice in use (fallback engine)
  const neuralVoiceRef = useRef(null); // neural voice id when the neural engine is selected
  const rateRef = useRef(rate);
  const vadSpeakingRef = useRef(false);
  const abortRef = useRef(null); // aborts neural audio fetches of the current speech
  const finishAudioRef = useRef(null); // ends the neural sentence that is playing
  const answerTextRef = useRef(''); // what the candidate has said so far (for the end-of-answer check)
  const [waitingMore, setWaitingMore] = useState(false); // silence after an unfinished sentence: still waiting

  useEffect(() => {
    onSilenceRef.current = onSilence;
  }, [onSilence]);

  useEffect(() => {
    answerTextRef.current = `${transcript} ${interim}`.trim();
  }, [transcript, interim]);

  // ---- browser voices (load asynchronously in Chrome) ----
  useEffect(() => {
    if (!speechSupport.synthesis) return undefined;
    const load = () => {
      const vi = window.speechSynthesis
        .getVoices()
        .filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('vi'))
        .sort((a, b) => voiceQuality(b) - voiceQuality(a));
      setBrowserVoices(vi.map((v) => ({ uri: v.voiceURI, label: describeVoice(v), quality: voiceQuality(v) })));
    };
    load();
    window.speechSynthesis.addEventListener?.('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', load);
  }, []);

  // ---- neural voices (server) ----
  useEffect(() => {
    if (!speechSupport.audio) return undefined;
    let alive = true;
    loadNeuralInfo().then((info) => {
      if (!alive || !info.enabled) return;
      setNeuralVoices(
        (info.voices || []).map((v) => ({ uri: `${NEURAL}${v.id}`, label: `${v.label} · ★ Giọng AI tự nhiên`, quality: 10, neural: true }))
      );
    });
    return () => {
      alive = false;
    };
  }, []);

  // ---- which voice speaks: the saved choice if still available, else neural, else the best local voice ----
  const applyVoice = useCallback(
    (uri) => {
      if (uri?.startsWith(NEURAL) && neuralVoices.some((v) => v.uri === uri)) {
        neuralVoiceRef.current = uri.slice(NEURAL.length);
        voiceObjRef.current = window.speechSynthesis?.getVoices().find((x) => x.voiceURI === browserVoices[0]?.uri) || null;
        return uri;
      }
      const all = speechSupport.synthesis ? window.speechSynthesis.getVoices() : [];
      const local = all.find((x) => x.voiceURI === uri && browserVoices.some((b) => b.uri === uri));
      if (local) {
        neuralVoiceRef.current = null;
        voiceObjRef.current = local;
        return uri;
      }
      return null;
    },
    [browserVoices, neuralVoices]
  );

  useEffect(() => {
    const chosen =
      applyVoice(readPrefs().voiceURI) || applyVoice(neuralVoices[0]?.uri) || applyVoice(browserVoices[0]?.uri) || '';
    if (!chosen) {
      neuralVoiceRef.current = null;
      voiceObjRef.current = null;
    }
    setVoiceURIState(chosen);
  }, [applyVoice, browserVoices, neuralVoices]);

  const setVoiceURI = useCallback(
    (uri) => {
      if (applyVoice(uri)) {
        setVoiceURIState(uri);
        savePrefs({ ...readPrefs(), voiceURI: uri });
      }
    },
    [applyVoice]
  );

  const setRate = useCallback((r) => {
    rateRef.current = r;
    setRateState(r);
    savePrefs({ ...readPrefs(), rate: r });
  }, []);

  // ---- recognition instance ----
  useEffect(() => {
    if (!SpeechRecognitionImpl) return undefined;
    const rec = new SpeechRecognitionImpl();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      let interimText = '';
      let finalText = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const r = event.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interimText += r[0].transcript;
      }
      lastHeardRef.current = Date.now();
      if ((finalText + interimText).trim()) heardSomethingRef.current = true;
      if (finalText) {
        setTranscript((prev) => `${prev}${prev && !prev.endsWith(' ') ? ' ' : ''}${finalText.trim()}`);
      }
      setInterim(interimText);
    };
    rec.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        setError('Trình duyệt chưa được cấp quyền micro. Hãy bấm biểu tượng 🔒 trên thanh địa chỉ để cho phép micro.');
      } else if (event.error === 'network') {
        setError('Không kết nối được dịch vụ nhận dạng giọng nói (cần Internet). Bạn có thể gõ câu trả lời.');
      } else {
        setError(`Lỗi nhận dạng giọng nói: ${event.error}`);
      }
      wantListeningRef.current = false;
    };
    rec.onend = () => {
      setInterim('');
      if (wantListeningRef.current) {
        try {
          rec.start(); // keep going after Chrome's automatic stop
          return;
        } catch {
          /* already started */
        }
      }
      setListening(false);
    };
    recognitionRef.current = rec;
    return () => {
      wantListeningRef.current = false;
      try {
        rec.abort();
      } catch {
        /* ignore */
      }
    };
  }, [lang]);

  // ---- answer timer + silence detection ----
  const tick = useCallback(() => {
    const running = startedAtRef.current ? (Date.now() - startedAtRef.current) / 1000 : 0;
    setElapsed(Math.round(accumulatedRef.current + running));
    const sinceHeard = Date.now() - lastHeardRef.current;
    // voice activity says the candidate is still talking; trusted for at most 15 s without any recognised
    // words, so steady background noise mistaken for speech cannot block the answer forever
    const stillTalking = vadSpeakingRef.current && sinceHeard < 15000;
    // a sentence that stops mid-way ("...của mình là") gets more time: the candidate is thinking
    const unfinished = looksUnfinished(answerTextRef.current);
    const needed = silenceMs + (unfinished ? UNFINISHED_EXTRA_MS : 0);
    setWaitingMore(wantListeningRef.current && unfinished && !stillTalking && silenceMs > 0 && sinceHeard > silenceMs);
    if (wantListeningRef.current && heardSomethingRef.current && !stillTalking && silenceMs > 0 && sinceHeard > needed) {
      heardSomethingRef.current = false; // fire once
      onSilenceRef.current?.();
    }
  }, [silenceMs]);

  const startListening = useCallback(() => {
    setError('');
    startedAtRef.current = Date.now();
    lastHeardRef.current = Date.now();
    heardSomethingRef.current = false;
    clearInterval(timerRef.current);
    timerRef.current = setInterval(tick, 300);
    if (!recognitionRef.current) {
      setListening(true); // typing mode: still tracks time
      return;
    }
    wantListeningRef.current = true;
    try {
      recognitionRef.current.start();
    } catch {
      /* already running */
    }
    setListening(true);
  }, [tick]);

  const stopListening = useCallback(() => {
    wantListeningRef.current = false;
    heardSomethingRef.current = false;
    setWaitingMore(false);
    if (startedAtRef.current) {
      accumulatedRef.current += (Date.now() - startedAtRef.current) / 1000;
      startedAtRef.current = null;
    }
    clearInterval(timerRef.current);
    setElapsed(Math.round(accumulatedRef.current));
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    setListening(false);
  }, []);

  /** Clear the current answer before the next question. */
  const resetAnswer = useCallback(() => {
    accumulatedRef.current = 0;
    setElapsed(0);
    setTranscript('');
    setInterim('');
    setError('');
  }, []);

  /**
   * Voice activity detection hook-in: while the candidate is talking the end-of-answer timer waits,
   * and the silence is measured from when they stopped.
   */
  const setUserSpeaking = useCallback((on) => {
    vadSpeakingRef.current = on;
    lastHeardRef.current = Date.now();
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1; // invalidates a running speak() queue
    abortRef.current?.abort();
    abortRef.current = null;
    if (speechSupport.synthesis) window.speechSynthesis.cancel();
    const a = getAudio();
    if (a && !a.paused) a.pause();
    finishAudioRef.current?.(true);
    setSpeaking(false);
  }, []);

  /** Play one neural sentence; resolves true when it ended, false if it could not play. */
  const playNeural = useCallback(
    (url, token) =>
      new Promise((resolve) => {
        const a = getAudio();
        if (!a || token !== speakTokenRef.current) {
          resolve(true);
          return;
        }
        let finished = false;
        let guard = null;
        const finish = (ok) => {
          if (finished) return;
          finished = true;
          clearTimeout(guard);
          a.onended = null;
          a.onerror = null;
          a.onloadedmetadata = null;
          if (finishAudioRef.current === finish) finishAudioRef.current = null;
          resolve(ok);
        };
        finishAudioRef.current = finish;
        a.onended = () => finish(true);
        a.onerror = () => finish(false);
        // never hang the interview if 'ended' does not fire
        a.onloadedmetadata = () => {
          clearTimeout(guard);
          if (Number.isFinite(a.duration)) guard = setTimeout(() => finish(true), a.duration * 1000 + 2000);
        };
        guard = setTimeout(() => finish(true), 30000);
        a.src = url;
        a.play().catch(() => finish(false)); // e.g. autoplay blocked -> fall back to the browser voice
      }),
    []
  );

  /** Speak one sentence with the browser voice; resolves when it ends (or right away if interrupted). */
  const speakBrowser = useCallback(
    (sentence, token) =>
      new Promise((resolve) => {
        if (!speechSupport.synthesis || token !== speakTokenRef.current) {
          resolve();
          return;
        }
        const u = new SpeechSynthesisUtterance(sentence);
        u.lang = lang;
        if (voiceObjRef.current) u.voice = voiceObjRef.current;
        u.rate = rateRef.current;
        // Chrome sometimes never fires onend; continue after a generous estimate so the interview never hangs
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(guard);
          resolve();
        };
        const guard = setTimeout(finish, 3000 + (sentence.length / 12 / rateRef.current) * 1000 * 1.6);
        u.onend = finish;
        u.onerror = finish;
        window.speechSynthesis.speak(u);
      }),
    [lang]
  );

  /** One queued sentence: neural audio (already being fetched) or the browser voice. */
  const speakOne = useCallback(
    async (item, token) => {
      if (token !== speakTokenRef.current) return;
      if (item.audio) {
        const url = await item.audio;
        if (token !== speakTokenRef.current) return;
        if (url && (await playNeural(url, token))) return;
        if (token !== speakTokenRef.current) return;
      }
      await speakBrowser(item.text, token); // browser engine, or the neural sentence failed
    },
    [playNeural, speakBrowser]
  );

  /**
   * Speech fed while the text is still arriving (streamed AI reply):
   *   const s = createSpeechStream(); s.push('Cảm ơn bạn. Cụ'); s.push(' thể bạn...?'); s.end(); await s.done;
   * Each complete sentence is spoken as soon as it arrives; `done` resolves after end() once everything
   * was spoken, or when stopSpeaking() interrupts it.
   */
  const createSpeechStream = useCallback(() => {
    if (speechSupport.synthesis) window.speechSynthesis.cancel();
    abortRef.current?.abort();
    const token = ++speakTokenRef.current;
    // engine is fixed for the whole reply, so changing the voice mid-sentence cannot mix voices
    const neuralVoice = neuralVoiceRef.current;
    const rateNow = rateRef.current;
    const controller = neuralVoice ? new AbortController() : null;
    abortRef.current = controller;
    const enqueue = (text) => {
      // start fetching right away: it downloads while the previous sentence is playing
      const audio = neuralVoice
        ? fetchNeuralAudio(text, neuralVoice, rateNow, controller.signal).catch(() => null)
        : null;
      queue.push({ text, audio });
    };
    let buffer = '';
    const queue = [];
    let ended = false;
    let playing = false;
    let settled = false;
    let resolveDone;
    const done = new Promise((r) => {
      resolveDone = r;
    });
    const settle = () => {
      if (settled) return;
      settled = true;
      if (token === speakTokenRef.current) setSpeaking(false);
      resolveDone();
    };
    const playNext = () => {
      if (token !== speakTokenRef.current) {
        settle(); // interrupted by stopSpeaking() or a newer speech
        return;
      }
      if (!queue.length) {
        playing = false;
        if (ended) settle();
        return; // wait for more text
      }
      playing = true;
      setSpeaking(true);
      speakOne(queue.shift(), token).then(playNext);
    };
    return {
      push(text) {
        if (settled || ended || !text) return;
        buffer += text;
        const parts = buffer.split(/(?<=[.!?…])\s+/);
        buffer = parts.pop(); // the last piece may be an unfinished sentence
        parts.map((p) => p.trim()).filter(Boolean).forEach(enqueue);
        if (!playing) playNext();
      },
      end() {
        if (ended) return;
        ended = true;
        if (buffer.trim()) enqueue(buffer.trim());
        buffer = '';
        if (!playing) playNext();
      },
      done,
    };
  }, [speakOne]);

  /** Speak text sentence by sentence; resolves when done (or when interrupted). */
  const speak = useCallback(
    (text) => {
      if (!text || (!speechSupport.synthesis && !neuralVoiceRef.current)) return Promise.resolve();
      const s = createSpeechStream();
      splitSentences(text).forEach((p) => s.push(`${p} `));
      s.end();
      return s.done;
    },
    [createSpeechStream]
  );

  useEffect(
    () => () => {
      clearInterval(timerRef.current);
      wantListeningRef.current = false;
      abortRef.current?.abort();
      if (speechSupport.synthesis) window.speechSynthesis.cancel();
      const a = getAudio();
      if (a && !a.paused) a.pause();
      finishAudioRef.current?.(true);
    },
    []
  );

  const neural = voiceURI.startsWith(NEURAL);

  return {
    listening,
    speaking,
    transcript,
    setTranscript,
    interim,
    elapsed,
    error,
    waitingMore, // the candidate paused mid-sentence: the AI is giving them more time
    voices,
    voiceURI,
    setVoiceURI,
    neural, // the selected voice is the server's neural voice
    canSpeak: neural || browserVoices.length > 0, // false: no voice can read Vietnamese on this device
    setUserSpeaking,
    rate,
    setRate,
    startListening,
    stopListening,
    resetAnswer,
    speak,
    createSpeechStream,
    stopSpeaking,
  };
}
