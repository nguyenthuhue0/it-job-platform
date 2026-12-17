import apiClient from './apiClient';

/**
 * Streamed turn: POST .../turn/stream answers with Server-Sent Events
 *   delta {text}            words to show and speak right away
 *   done  {ai_message, ...} same payload as turn(); the turn is saved
 *   error {message, saved}
 * Calls onDelta(text) for every delta and resolves with the `done` payload.
 * Errors thrown before anything was streamed carry `beforeStream: true` (safe to retry with turn()).
 */
const turnStream = async (sessionId, body, { onDelta, signal } = {}) => {
  let response;
  try {
    response = await fetch(`${apiClient.baseURL}/ai/mock-interview/${sessionId}/turn/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...apiClient.getAuthHeaders() },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    e.beforeStream = true;
    throw e;
  }
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
    const data = await response.json().catch(() => ({}));
    const err = new Error(data.message || `HTTP error! status: ${response.status}`);
    err.status = response.status;
    err.beforeStream = true;
    throw err;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let streamed = false;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sep;
    while ((sep = buffer.indexOf('\n\n')) !== -1) {
      const raw = buffer.slice(0, sep);
      buffer = buffer.slice(sep + 2);
      let event = 'message';
      let data = '';
      raw.split('\n').forEach((line) => {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += line.slice(5).trim();
      });
      const payload = data ? JSON.parse(data) : {};
      if (event === 'delta') {
        streamed = true;
        onDelta?.(payload.text || '');
      } else if (event === 'done') {
        return payload;
      } else if (event === 'error') {
        const err = new Error(payload.message || 'Lỗi khi AI trả lời');
        // nothing saved and nothing heard yet -> the caller may retry with turn()
        err.beforeStream = !payload.saved && !streamed;
        throw err;
      }
    }
  }
  const err = new Error('Mất kết nối với AI giữa chừng');
  err.beforeStream = !streamed;
  throw err;
};

// AI mock interview ("Phỏng vấn thử bằng AI") — backend: /api/v1/ai/mock-interview
const mockInterviewService = {
  // { job_id?, role?, level?, num_questions? } -> session + the AI's opening line (ai_message)
  start: (payload) => apiClient.post('/ai/mock-interview', payload),

  // Candidate finished speaking -> { ai_message, done, current_question }
  turn: (sessionId, { transcript, duration_sec }) =>
    apiClient.post(`/ai/mock-interview/${sessionId}/turn`, { transcript, duration_sec }),

  // Same as turn(), streamed: onDelta(text) fires while the AI is still writing its reply
  turnStream: (sessionId, { transcript, duration_sec }, options) =>
    turnStream(sessionId, { transcript, duration_sec }, options),

  // Server-side neural voice: { enabled, voices: [{id, label, gender}], default_voice, max_chars }
  ttsVoices: () => apiClient.get('/ai/mock-interview/tts/voices'),

  // One sentence -> MP3 Blob (neural voice). Throws on failure so the caller can fall back.
  tts: async ({ text, voice, rate }, { signal } = {}) => {
    const res = await fetch(`${apiClient.baseURL}/ai/mock-interview/tts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...apiClient.getAuthHeaders() },
      body: JSON.stringify({ text, voice, rate }),
      signal,
    });
    if (!res.ok || !(res.headers.get('content-type') || '').startsWith('audio/')) {
      const err = new Error(`TTS HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.blob();
  },

  // End the interview (normally after the AI's closing line) and build the report
  finish: (sessionId) => apiClient.post(`/ai/mock-interview/${sessionId}/finish`, {}),

  history: (limit = 20) => apiClient.get('/ai/mock-interview/history', { limit }),

  getById: (sessionId) => apiClient.get(`/ai/mock-interview/${sessionId}`),
};

export default mockInterviewService;
