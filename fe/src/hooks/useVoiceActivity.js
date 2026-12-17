import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Voice activity detection (Silero VAD running in the browser, @ricky0123/vad-web).
 * Tells the interview when the candidate starts and stops talking, from the microphone audio itself:
 *  - end of answer: no more cutting the candidate off while they are still speaking but the
 *    speech-to-text has not produced words yet;
 *  - barge-in: the candidate can interrupt the AI by starting to talk.
 *
 * Assets are served from /vad/ (copied from node_modules by scripts/copy-vad-assets.mjs).
 * If anything fails to load, `ready` stays false and the interview falls back to silence timing.
 *
 * mode 'listening' : normal sensitivity, the candidate is answering
 * mode 'ai_speaking': stricter (higher threshold, longer minimum speech), so the AI's own voice
 *                     leaking into the microphone does not count as an interruption
 */
const ASSET_PATH = '/vad/';
const MODES = {
  listening: { positiveSpeechThreshold: 0.5, negativeSpeechThreshold: 0.35, minSpeechMs: 250, redemptionMs: 800 },
  ai_speaking: { positiveSpeechThreshold: 0.85, negativeSpeechThreshold: 0.6, minSpeechMs: 450, redemptionMs: 600 },
};

export default function useVoiceActivity({ enabled = true, mode = 'listening', onSpeechStart, onSpeechRealStart, onSpeechEnd } = {}) {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [speaking, setSpeaking] = useState(false);
  const vadRef = useRef(null);
  const callbacksRef = useRef({});

  useEffect(() => {
    callbacksRef.current = { onSpeechStart, onSpeechRealStart, onSpeechEnd };
  }, [onSpeechStart, onSpeechRealStart, onSpeechEnd]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) return undefined;
    let cancelled = false;
    (async () => {
      try {
        // loaded only when an interview starts (ONNX Runtime is large)
        const { MicVAD } = await import('@ricky0123/vad-web');
        const vad = await MicVAD.new({
          model: 'v5',
          baseAssetPath: ASSET_PATH,
          onnxWASMBasePath: ASSET_PATH,
          ...MODES.listening,
          startOnLoad: false,
          onSpeechStart: () => {
            setSpeaking(true);
            callbacksRef.current.onSpeechStart?.();
          },
          onSpeechRealStart: () => callbacksRef.current.onSpeechRealStart?.(),
          onSpeechEnd: () => {
            setSpeaking(false);
            callbacksRef.current.onSpeechEnd?.();
          },
          onVADMisfire: () => {
            setSpeaking(false);
            callbacksRef.current.onSpeechEnd?.();
          },
        });
        if (cancelled) {
          vad.destroy();
          return;
        }
        await vad.start();
        vadRef.current = vad;
        setReady(true);
      } catch (e) {
        if (!cancelled) setError(e?.message || String(e));
      }
    })();
    return () => {
      cancelled = true;
      setReady(false);
      setSpeaking(false);
      vadRef.current?.destroy();
      vadRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    if (ready) vadRef.current?.setOptions(MODES[mode] || MODES.listening);
  }, [mode, ready]);

  const pause = useCallback(() => vadRef.current?.pause(), []);
  const resume = useCallback(() => vadRef.current?.start(), []);

  return { ready, error, speaking, pause, resume };
}
