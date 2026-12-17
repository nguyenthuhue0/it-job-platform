import useSpeechInterview, { speechSupport, unlockAudio } from '@/hooks/useSpeechInterview';
import useVoiceActivity from '@/hooks/useVoiceActivity';
import candidateService from '@/services/candidateService';
import mockInterviewService from '@/services/mockInterviewService';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FiAlertTriangle, FiArrowLeft, FiCheckCircle, FiChevronDown, FiChevronUp, FiClock, FiCpu,
  FiMic, FiMicOff, FiPhoneOff, FiPlay, FiRefreshCw, FiSend, FiSkipForward, FiVideo, FiVideoOff, FiVolume2,
} from 'react-icons/fi';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'react-toastify';
import { confirmDialog } from '@/components/ui/confirm';

const LEVELS = [
  { value: 'intern', label: 'Thực tập sinh' },
  { value: 'entry', label: 'Fresher' },
  { value: 'junior', label: 'Junior' },
  { value: 'mid', label: 'Middle' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead' },
];

const LENGTHS = [
  { value: 3, label: 'Ngắn (~6–9 phút)' },
  { value: 4, label: 'Vừa (~8–12 phút)' },
  { value: 6, label: 'Dài (~12–18 phút)' },
];

const QUESTION_TYPES = {
  intro: { label: 'Giới thiệu', cls: 'bg-gray-100 text-gray-700' },
  technical: { label: 'Chuyên môn', cls: 'bg-blue-100 text-blue-700' },
  behavioral: { label: 'Hành vi', cls: 'bg-purple-100 text-purple-700' },
  situational: { label: 'Tình huống', cls: 'bg-orange-100 text-orange-700' },
  closing: { label: 'Kết thúc', cls: 'bg-gray-100 text-gray-700' },
};

const CRITERIA_LABELS = {
  relevance: 'Đúng trọng tâm',
  depth: 'Chiều sâu chuyên môn',
  structure: 'Cấu trúc câu trả lời',
  clarity: 'Diễn đạt mạch lạc',
};

const SILENCE_SECONDS = 3;

const scoreColor = (s100) =>
  s100 >= 70 ? 'text-green-600' : s100 >= 50 ? 'text-yellow-600' : 'text-red-600';
const barColor = (s100) => (s100 >= 70 ? 'bg-green-500' : s100 >= 50 ? 'bg-yellow-500' : 'bg-red-500');
const fmtTime = (sec) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

// ---------------------------------------------------------------------------
// Small UI pieces
// ---------------------------------------------------------------------------
const ScoreRing = ({ score, size = 140 }) => {
  const r = (size - 14) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(100, score || 0));
  const stroke = pct >= 70 ? '#16a34a' : pct >= 50 ? '#ca8a04' : '#dc2626';
  return (
    <svg width={size} height={size} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} stroke="#e5e7eb" strokeWidth="12" fill="none" />
      <circle
        cx={size / 2} cy={size / 2} r={r} stroke={stroke} strokeWidth="12" fill="none" strokeLinecap="round"
        strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="48%" textAnchor="middle" dominantBaseline="middle" className="fill-gray-900" fontSize="30" fontWeight="700">
        {Math.round(pct)}
      </text>
      <text x="50%" y="66%" textAnchor="middle" className="fill-gray-500" fontSize="12">/ 100</text>
    </svg>
  );
};

const CriteriaBars = ({ criteria, scale = 1 }) => (
  <div className="space-y-3">
    {Object.keys(CRITERIA_LABELS).map((k) => {
      const v = (criteria?.[k] ?? 0) * scale; // scale 10 for per-question (0-10) values
      return (
        <div key={k}>
          <div className="flex justify-between text-sm mb-1">
            <span className="text-gray-700">{CRITERIA_LABELS[k]}</span>
            <span className={`font-semibold ${scoreColor(v)}`}>{Math.round(v)}</span>
          </div>
          <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
            <div className={`h-full rounded-full ${barColor(v)}`} style={{ width: `${Math.min(100, v)}%` }} />
          </div>
        </div>
      );
    })}
  </div>
);

const BulletList = ({ items, icon, empty }) =>
  items?.length ? (
    <ul className="space-y-2">
      {items.map((s, i) => (
        <li key={i} className="flex gap-2 text-sm text-gray-700">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <span>{s}</span>
        </li>
      ))}
    </ul>
  ) : (
    <p className="text-sm text-gray-400">{empty}</p>
  );

// ---------------------------------------------------------------------------
// Voice settings (shared by setup screen and the room)
// ---------------------------------------------------------------------------
const VoiceSettings = ({ speech, compact = false }) => {
  if (!speech.canSpeak) {
    return (
      <div className="flex gap-2 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-700">
        <FiAlertTriangle className="mt-0.5 shrink-0" />
        <span>
          Trình duyệt này không có giọng đọc tiếng Việt nên <b>AI sẽ không đọc thành tiếng</b>, câu hỏi chỉ hiện dạng chữ
          (thường gặp ở Chrome trên macOS). Hãy mở bằng <b>Microsoft Edge</b>, hoặc cài giọng “Linh” trong Cài đặt hệ thống
          → Trợ năng → Nội dung được đọc → Giọng hệ thống, rồi mở lại trình duyệt.
        </span>
      </div>
    );
  }
  const best = speech.voices[0];
  return (
    <div className={compact ? 'grid grid-cols-3 gap-3 items-end' : 'grid grid-cols-1 sm:grid-cols-3 gap-4 items-end'}>
      <div className="sm:col-span-2 col-span-2">
        <label className="block text-sm font-medium text-gray-700 mb-1">Giọng AI</label>
        <select value={speech.voiceURI} onChange={(e) => speech.setVoiceURI(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 text-sm">
          {speech.voices.map((v) => <option key={v.uri} value={v.uri}>{v.label}</option>)}
        </select>
      </div>
      <div>
        <label className={`block font-medium text-gray-700 mb-1 ${compact ? 'text-xs' : 'text-sm'}`}>Tốc độ: {speech.rate.toFixed(1)}x</label>
        <input type="range" min="0.8" max="1.4" step="0.1" value={speech.rate} onChange={(e) => speech.setRate(Number(e.target.value))} className="w-full" />
      </div>
      {!compact && (
        <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
          <button type="button" onClick={() => speech.speak('Xin chào, mình là AI phỏng vấn viên. Rất vui được trò chuyện cùng bạn hôm nay.')} className="inline-flex items-center gap-2 px-3 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">
            <FiVolume2 /> Nghe thử
          </button>
          {!speech.neural && best && best.quality < 5 && (
            <span className="text-xs text-gray-500">Mẹo: mở trang bằng <b>Microsoft Edge</b> để dùng giọng AI tự nhiên “HoaiMy / NamMinh (Natural)”.</span>
          )}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Setup screen
// ---------------------------------------------------------------------------
const SetupScreen = ({ onStart, starting, history, onOpenHistory }) => {
  const [mode, setMode] = useState('job');
  const [jobs, setJobs] = useState([]);
  const [jobId, setJobId] = useState('');
  const [role, setRole] = useState('');
  const [level, setLevel] = useState('junior');
  const [length, setLength] = useState(4);
  const speech = useSpeechInterview();

  useEffect(() => {
    candidateService
      .getCandidateApplications()
      .then((res) => {
        const apps = res?.data?.data || res?.data || [];
        const seen = new Set();
        const list = [];
        apps.forEach((a) => {
          const j = a.job_id;
          if (j && typeof j === 'object' && j._id && !seen.has(j._id)) {
            seen.add(j._id);
            list.push({ id: j._id, title: j.title, company: j.company_name || j.recruiter_id?.company_name || '' });
          }
        });
        setJobs(list);
        if (list.length) setJobId(list[0].id);
        else setMode('role');
      })
      .catch(() => setMode('role'));
  }, []);

  const submit = () => {
    if (mode === 'job' && !jobId) return toast.error('Hãy chọn một việc làm');
    if (mode === 'role' && !role.trim()) return toast.error('Hãy nhập vị trí bạn muốn luyện phỏng vấn');
    speech.stopSpeaking();
    unlockAudio(); // inside the click: lets the AI's voice play later without another click (Safari)
    onStart(mode === 'job' ? { job_id: jobId, num_questions: length } : { role: role.trim(), level, num_questions: length });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      <div className="lg:col-span-2 space-y-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Thiết lập buổi phỏng vấn</h2>

          <div className="flex gap-2 mb-5">
            {[
              { v: 'job', l: 'Theo việc làm đã ứng tuyển' },
              { v: 'role', l: 'Tự nhập vị trí' },
            ].map((o) => (
              <button
                key={o.v}
                onClick={() => setMode(o.v)}
                className={`px-4 py-2 rounded-lg text-sm font-medium border ${mode === o.v ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}`}
              >
                {o.l}
              </button>
            ))}
          </div>

          {mode === 'job' ? (
            <div className="mb-5">
              <label className="block text-sm font-medium text-gray-700 mb-1">Việc làm</label>
              {jobs.length ? (
                <select value={jobId} onChange={(e) => setJobId(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500">
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.title}{j.company ? ` — ${j.company}` : ''}</option>
                  ))}
                </select>
              ) : (
                <p className="text-sm text-gray-500">Bạn chưa ứng tuyển việc làm nào. Hãy chọn “Tự nhập vị trí”.</p>
              )}
              <p className="text-xs text-gray-500 mt-1">AI sẽ hỏi dựa trên yêu cầu của việc làm và hồ sơ của bạn.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Vị trí</label>
                <input value={role} onChange={(e) => setRole(e.target.value)} placeholder="VD: Frontend Developer ReactJS" className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Cấp độ</label>
                <select value={level} onChange={(e) => setLevel(e.target.value)} className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500">
                  {LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </div>
            </div>
          )}

          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-1">Độ dài buổi phỏng vấn</label>
            <div className="flex flex-wrap gap-2">
              {LENGTHS.map((l) => (
                <button key={l.value} onClick={() => setLength(l.value)} className={`px-3 py-2 rounded-lg text-sm border ${length === l.value ? 'bg-blue-50 border-blue-500 text-blue-700' : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                  {l.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-gray-500 mt-1">AI tự quyết định hỏi thêm câu nối tiếp khi câu trả lời của bạn cần làm rõ.</p>
          </div>

          <div className="rounded-lg bg-blue-50 border border-blue-100 p-4 mb-6 text-sm text-blue-900 space-y-1">
            <p className="font-medium">Buổi phỏng vấn diễn ra như thế nào?</p>
            <p>• AI chào bạn, mời bạn giới thiệu bản thân, rồi trò chuyện liên tục như một buổi phỏng vấn thật.</p>
            <p>• Bạn chỉ cần nói. Khi bạn <b>im lặng khoảng {SILENCE_SECONDS} giây</b>, AI hiểu là bạn đã trả lời xong và tự hỏi tiếp.</p>
            <p>• Dùng <b>Chrome</b> hoặc <b>Edge</b>, cho phép <b>micro</b> và <b>camera</b>. Camera chỉ hiển thị trên máy bạn, <b>không ghi lại hay gửi đi</b>; giọng nói được trình duyệt chuyển thành chữ (Chrome dùng dịch vụ của Google).</p>
            <p>• Để soạn câu hỏi và chấm điểm, hệ thống gửi <b>nội dung câu trả lời</b> cùng <b>kỹ năng, kinh nghiệm làm việc, học vấn và phần giới thiệu trong hồ sơ</b> của bạn và mô tả công việc tới dịch vụ AI. Họ tên, email, số điện thoại, địa chỉ và ngày sinh không được gửi.</p>
          </div>

          {!speechSupport.recognition && (
            <div className="flex gap-2 rounded-lg bg-yellow-50 border border-yellow-200 p-3 mb-4 text-sm text-yellow-800">
              <FiAlertTriangle className="mt-0.5 shrink-0" />
              Trình duyệt này không hỗ trợ nhận dạng giọng nói. Bạn vẫn luyện tập được bằng cách gõ câu trả lời.
            </div>
          )}

          <button onClick={submit} disabled={starting} className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 text-white rounded-lg font-medium hover:bg-blue-700 disabled:opacity-60">
            {starting ? <FiRefreshCw className="animate-spin" /> : <FiPlay />}
            {starting ? 'AI đang chuẩn bị buổi phỏng vấn...' : 'Bắt đầu phỏng vấn'}
          </button>
        </div>

        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Giọng nói của AI</h2>
          <VoiceSettings speech={speech} />
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 h-fit">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Lịch sử luyện tập</h2>
        {history.length ? (
          <ul className="divide-y divide-gray-100">
            {history.map((h) => (
              <li key={h.id}>
                <button onClick={() => onOpenHistory(h.id)} className="w-full text-left py-3 flex items-center justify-between gap-3 hover:bg-gray-50 rounded-lg px-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{h.job_title || h.role}</p>
                    <p className="text-xs text-gray-500">{new Date(h.created_at).toLocaleString('vi-VN')} · {h.num_questions} câu hỏi</p>
                  </div>
                  {h.status === 'completed' ? (
                    <span className={`text-lg font-bold ${scoreColor(h.overall_score)}`}>{Math.round(h.overall_score)}</span>
                  ) : (
                    <span className="text-xs text-gray-400">Chưa xong</span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-400">Chưa có buổi phỏng vấn thử nào.</p>
        )}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Interview room: one continuous conversation
//   ai_speaking -> listening -> (silence or "done") -> thinking -> ai_speaking -> ... -> ending
// ---------------------------------------------------------------------------
const InterviewRoom = ({ session, onFinished, onQuit }) => {
  const [phase, setPhase] = useState('ai_speaking');
  const [chat, setChat] = useState([{ role: 'ai', text: session.ai_message }]);
  const [question, setQuestion] = useState(session.current_question || session.questions?.[0] || {});
  const [asked, setAsked] = useState(1);
  const [autoSend, setAutoSend] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [cameraError, setCameraError] = useState('');
  const [totalSec, setTotalSec] = useState(0);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const chatEndRef = useRef(null);
  const sendingRef = useRef(false);
  const endedRef = useRef(false);
  const sendAnswerRef = useRef(() => {});

  const speech = useSpeechInterview({
    silenceMs: autoSend && speechSupport.recognition ? SILENCE_SECONDS * 1000 : 0,
    onSilence: () => sendAnswerRef.current(),
  });
  const { speak, createSpeechStream, stopSpeaking, startListening, stopListening, resetAnswer, setUserSpeaking } = speech;

  // ---- voice activity detection: end of answer + interrupting the AI ----
  const [bargeIn, setBargeIn] = useState(true);
  const phaseRef = useRef(phase);
  const bargeInRef = useRef(bargeIn);
  useEffect(() => {
    phaseRef.current = phase;
    bargeInRef.current = bargeIn;
  }, [phase, bargeIn]);
  const vad = useVoiceActivity({
    enabled: speechSupport.recognition,
    mode: phase === 'ai_speaking' ? 'ai_speaking' : 'listening',
    // also while the AI talks: someone who interrupts is mid-sentence when listening starts
    onSpeechStart: () => setUserSpeaking(true),
    onSpeechEnd: () => setUserSpeaking(false),
    // real speech (not a short noise) while the AI talks = the candidate wants to answer now
    onSpeechRealStart: () => {
      if (phaseRef.current === 'ai_speaking' && bargeInRef.current) stopSpeaking();
    },
  });

  // ---- camera ----
  useEffect(() => {
    let cancelled = false;
    const start = async () => {
      if (!cameraOn) return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCameraError('');
      } catch {
        setCameraError('Không bật được camera (chưa cấp quyền hoặc không có camera).');
      }
    };
    start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [cameraOn]);

  // ---- call timer ----
  useEffect(() => {
    const t = setInterval(() => setTotalSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [chat, speech.interim]);

  /** AI says something, then (unless the interview is over) we listen to the candidate. */
  const aiSays = useCallback(
    async (text, { thenListen = true } = {}) => {
      setPhase('ai_speaking');
      await speak(text);
      if (endedRef.current) return;
      if (thenListen) {
        resetAnswer();
        setPhase('listening');
        startListening();
      }
    },
    [speak, resetAnswer, startListening]
  );

  // opening line
  useEffect(() => {
    // React StrictMode (dev) mounts -> unmounts -> mounts again; the cleanup below marks the room as ended,
    // so re-arm it on every mount.
    endedRef.current = false;
    const t = setTimeout(() => aiSays(session.ai_message), 300);
    return () => {
      clearTimeout(t);
      endedRef.current = true;
      stopSpeaking();
      stopListening();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const endInterview = useCallback(() => {
    endedRef.current = true;
    stopSpeaking();
    stopListening();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    setPhase('ending');
    onFinished();
  }, [onFinished, stopListening, stopSpeaking]);

  const sendAnswer = useCallback(async () => {
    if (sendingRef.current || endedRef.current) return;
    sendingRef.current = true;
    stopListening();
    const text = `${speech.transcript} ${speech.interim}`.trim();
    setChat((c) => [...c, { role: 'candidate', text: text || '(không trả lời)' }]);
    setPhase('thinking');
    const body = { transcript: text, duration_sec: speech.elapsed };
    // Streamed reply: show and speak each sentence while the AI is still writing the rest.
    const voice = createSpeechStream();
    let live = '';
    const onDelta = (t) => {
      if (endedRef.current || !t) return;
      if (!live) {
        setPhase('ai_speaking');
        setChat((c) => [...c, { role: 'ai', text: '' }]);
      }
      live += t;
      const shown = live.trim();
      setChat((c) => [...c.slice(0, -1), { role: 'ai', text: shown }]);
      voice.push(t);
    };
    try {
      let d;
      try {
        d = await mockInterviewService.turnStream(session.id, body, { onDelta });
      } catch (e) {
        if (!e.beforeStream) throw e;
        // streaming unavailable (old backend, proxy...) and nothing was saved: use the plain request
        d = (await mockInterviewService.turn(session.id, body)).data;
        onDelta(d.ai_message);
      }
      voice.end();
      setChat((c) => [...c.slice(0, -1), { role: 'ai', text: d.ai_message }]);
      if (d.current_question) {
        setQuestion(d.current_question);
        setAsked((n) => n + 1);
      }
      await voice.done;
      if (endedRef.current) return;
      if (d.done) {
        endInterview();
      } else {
        resetAnswer();
        setPhase('listening');
        startListening();
      }
    } catch (e) {
      voice.end();
      stopSpeaking();
      if (endedRef.current) return;
      toast.error(`Lỗi kết nối với AI: ${e.message}. Bạn hãy trả lời lại nhé.`);
      // drop the candidate's bubble (and a half-streamed AI bubble)
      setChat((c) => c.slice(0, live ? -2 : -1));
      setPhase('listening');
      startListening();
    } finally {
      sendingRef.current = false;
    }
  }, [createSpeechStream, endInterview, resetAnswer, session.id, speech.elapsed, speech.interim, speech.transcript, startListening, stopListening, stopSpeaking]);

  useEffect(() => {
    sendAnswerRef.current = sendAnswer;
  }, [sendAnswer]);

  const skipAiSpeech = () => stopSpeaking(); // speak() resolves -> starts listening

  const hasAnswer = (speech.transcript + speech.interim).trim().length > 0;
  const type = QUESTION_TYPES[question?.kind === 'closing' ? 'closing' : question?.type] || QUESTION_TYPES.technical;
  const status = {
    ai_speaking: { text: 'AI đang nói...', cls: 'bg-indigo-100 text-indigo-700' },
    listening: { text: speechSupport.recognition ? 'Đang nghe bạn trả lời' : 'Mời bạn gõ câu trả lời', cls: 'bg-red-100 text-red-700' },
    thinking: { text: 'AI đang suy nghĩ...', cls: 'bg-yellow-100 text-yellow-800' },
    ending: { text: 'Đang kết thúc...', cls: 'bg-gray-100 text-gray-700' },
  }[phase];

  return (
    <div className="space-y-4">
      {/* header bar */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900 truncate">{session.job_title || session.role}{session.company ? ` · ${session.company}` : ''}</p>
          <p className="text-xs text-gray-500">Câu hỏi thứ {asked} · <FiClock className="inline -mt-0.5" /> {fmtTime(totalSec)}</p>
        </div>
        <span className={`px-3 py-1 rounded-full text-xs font-medium ${status.cls}`}>{status.text}</span>
        <button
          onClick={async () => { if (await confirmDialog('Kết thúc buổi phỏng vấn ngay và chấm điểm những câu đã trả lời?', { ok: 'Kết thúc phỏng vấn', tone: 'warning' }) && !endedRef.current) endInterview(); }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-medium hover:bg-red-700"
        >
          <FiPhoneOff /> Kết thúc phỏng vấn
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* video tiles */}
        <div className="lg:col-span-3 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="relative aspect-video rounded-xl bg-gradient-to-br from-slate-800 to-indigo-900 flex flex-col items-center justify-center overflow-hidden">
              <div className={`relative w-20 h-20 rounded-full bg-indigo-500 flex items-center justify-center transition-all ${phase === 'ai_speaking' ? 'ring-8 ring-indigo-400/40 scale-105' : ''} ${phase === 'thinking' ? 'animate-pulse' : ''}`}>
                <FiCpu className="w-10 h-10 text-white" />
              </div>
              <p className="mt-2 text-white font-medium text-sm">AI phỏng vấn</p>
              {phase === 'ai_speaking' && (
                <div className="absolute bottom-3 flex gap-1 items-end h-6">
                  {[0, 1, 2, 3, 4].map((i) => (
                    <span key={i} className="w-1.5 bg-indigo-300 rounded-full animate-bounce" style={{ height: `${10 + (i % 3) * 6}px`, animationDelay: `${i * 0.1}s` }} />
                  ))}
                </div>
              )}
              {phase === 'thinking' && <p className="absolute bottom-3 text-indigo-200 text-xs">đang suy nghĩ...</p>}
            </div>
            <div className="relative aspect-video rounded-xl bg-gray-900 overflow-hidden flex items-center justify-center">
              {cameraOn && !cameraError ? (
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover -scale-x-100" />
              ) : (
                <div className="text-center text-gray-400 px-6">
                  <FiVideoOff className="w-8 h-8 mx-auto mb-2" />
                  <p className="text-xs">{cameraError || 'Camera đang tắt'}</p>
                </div>
              )}
              <div className="absolute bottom-2 left-2 flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-black/50 text-white text-xs">Bạn</span>
                {speech.listening && <span className="px-2 py-0.5 rounded bg-red-600 text-white text-xs flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-white animate-pulse" />{fmtTime(speech.elapsed)}</span>}
                {speech.listening && vad.speaking && <span className="px-2 py-0.5 rounded bg-green-600 text-white text-xs">Đang nói…</span>}
              </div>
              <button onClick={() => setCameraOn((v) => !v)} className="absolute bottom-2 right-2 p-2 rounded-full bg-black/50 text-white hover:bg-black/70" title={cameraOn ? 'Tắt camera' : 'Bật camera'}>
                {cameraOn ? <FiVideo /> : <FiVideoOff />}
              </button>
            </div>
          </div>

          {/* current question */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium mb-2 ${type.cls}`}>
                  {question?.kind === 'follow_up' ? 'Câu hỏi nối tiếp' : question?.kind === 'continue' ? 'Bạn nói tiếp ý nhé' : type.label}{question?.focus ? ` · ${question.focus}` : ''}
                </span>
                <p className="text-base font-medium text-gray-900">{question?.question}</p>
                <QuestionSources sources={question?.sources} />
              </div>
              {phase === 'ai_speaking' ? (
                <button onClick={skipAiSpeech} className="shrink-0 inline-flex items-center gap-1 px-3 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"><FiSkipForward /> Bỏ qua lời AI</button>
              ) : (
                <button onClick={() => speak(question?.question)} disabled={phase !== 'listening'} className="shrink-0 inline-flex items-center gap-1 px-3 py-2 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50"><FiVolume2 /> Nghe lại</button>
              )}
            </div>
          </div>

          {/* answer controls */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
            {speech.error && (
              <div className="flex gap-2 rounded-lg bg-red-50 border border-red-200 p-3 mb-3 text-sm text-red-700">
                <FiAlertTriangle className="mt-0.5 shrink-0" /> {speech.error}
              </div>
            )}
            <label className="block text-sm font-medium text-gray-700 mb-1">
              Câu trả lời của bạn {speechSupport.recognition && <span className="font-normal text-gray-400">(có thể sửa chữ nhận dạng sai)</span>}
            </label>
            <textarea
              value={speech.transcript}
              onChange={(e) => speech.setTranscript(e.target.value)}
              rows={3}
              disabled={phase !== 'listening'}
              placeholder={phase === 'listening' ? (speechSupport.recognition ? 'Bạn cứ nói, chữ sẽ hiện ở đây...' : 'Gõ câu trả lời...') : 'Chờ AI nói xong...'}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 disabled:bg-gray-50"
            />
            {speech.interim && <p className="mt-1 text-sm text-gray-400 italic">{speech.interim}</p>}
            {phase === 'listening' && speech.waitingMore && (
              <p className="mt-1 text-sm text-indigo-600">Có vẻ bạn chưa nói hết câu, AI đang chờ bạn nói tiếp… (hoặc bấm “Tôi đã trả lời xong”)</p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 mt-3">
              <div className="flex flex-wrap items-center gap-4 text-sm text-gray-600">
                {speechSupport.recognition ? (
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={autoSend} onChange={(e) => setAutoSend(e.target.checked)} />
                    Tự gửi khi im lặng {SILENCE_SECONDS} giây
                  </label>
                ) : (
                  <span className="inline-flex items-center gap-1 text-yellow-700"><FiMicOff /> Chế độ gõ phím</span>
                )}
                {vad.ready && (
                  <label className="inline-flex items-center gap-2 cursor-pointer" title="Bắt đầu nói khi AI đang nói để trả lời ngay. Nên dùng tai nghe để AI không tự nghe thấy giọng của chính nó.">
                    <input type="checkbox" checked={bargeIn} onChange={(e) => setBargeIn(e.target.checked)} />
                    Cho phép ngắt lời AI <span className="text-gray-400">(nên dùng tai nghe)</span>
                  </label>
                )}
                {phase === 'listening' && speechSupport.recognition && (
                  speech.listening ? (
                    <button onClick={stopListening} className="inline-flex items-center gap-1 text-gray-600 hover:text-gray-900"><FiMicOff /> Tạm tắt micro</button>
                  ) : (
                    <button onClick={startListening} className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800"><FiMic /> Bật lại micro</button>
                  )
                )}
              </div>
              <button
                onClick={sendAnswer}
                disabled={phase !== 'listening'}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-50"
              >
                <FiSend /> {hasAnswer ? 'Tôi đã trả lời xong' : 'Bỏ qua câu này'}
              </button>
            </div>
          </div>
        </div>

        {/* live captions */}
        <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-gray-100 flex flex-col max-h-[640px]">
          <div className="px-4 py-3 border-b border-gray-100 space-y-3">
            <p className="font-semibold text-gray-900 text-sm">Hội thoại</p>
            <VoiceSettings speech={speech} compact />
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {chat.map((m, i) => (
              <div key={i} className={`flex ${m.role === 'ai' ? 'justify-start' : 'justify-end'}`}>
                <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${m.role === 'ai' ? 'bg-indigo-50 text-indigo-900 rounded-tl-sm' : 'bg-blue-600 text-white rounded-tr-sm'}`}>
                  <p className="text-[11px] opacity-70 mb-0.5">{m.role === 'ai' ? 'AI Interviewer' : 'Bạn'}</p>
                  {m.text}
                </div>
              </div>
            ))}
            {phase === 'listening' && hasAnswer && (
              <div className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl px-3 py-2 text-sm bg-blue-100 text-blue-900 rounded-tr-sm italic">
                  {`${speech.transcript} ${speech.interim}`.trim()}
                </div>
              </div>
            )}
            {phase === 'thinking' && <p className="text-xs text-gray-400">AI đang suy nghĩ...</p>}
            <div ref={chatEndRef} />
          </div>
        </div>
      </div>

      <div className="text-right">
        <button onClick={async () => { if (await confirmDialog('Thoát mà không chấm điểm?', { ok: 'Thoát', tone: 'warning' }) && !endedRef.current) { endedRef.current = true; stopSpeaking(); stopListening(); onQuit(); } }} className="text-xs text-gray-400 hover:text-gray-600 underline">
          Thoát không chấm điểm
        </button>
      </div>
    </div>
  );
};

/** "Why this question": the JD/CV items (or reviewed bank) it is based on, checked by the server. */
const QuestionSources = ({ sources }) => {
  if (!sources?.length) return null;
  return (
    <p className="mt-2 text-xs text-gray-500">
      <span className="font-medium">Câu hỏi dựa trên:</span>{' '}
      {sources.map((s, i) => (
        <span key={s.label}>
          {i > 0 && ' · '}
          {s.label === 'BANK' ? <span className="text-emerald-700">✓ {s.text}</span> : s.text}
        </span>
      ))}
    </p>
  );
};

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const QuestionResult = ({ q, answer, idx }) => {
  const [open, setOpen] = useState(idx === 0);
  const ev = answer?.evaluation;
  const score10 = ev?.score ?? 0;
  const type = QUESTION_TYPES[q.type] || QUESTION_TYPES.technical;
  const followUp = q.kind === 'follow_up';
  return (
    <div className={`border rounded-lg ${followUp ? 'border-indigo-200 ml-6' : 'border-gray-200'}`}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center justify-between gap-4 p-4 text-left">
        <div className="min-w-0">
          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium mb-1 ${followUp ? 'bg-indigo-100 text-indigo-700' : type.cls}`}>
            {followUp ? '↳ Câu hỏi nối tiếp' : type.label}
          </span>
          <p className="text-sm font-medium text-gray-900">{q.question}</p>
          <QuestionSources sources={q.sources} />
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <span className={`text-lg font-bold ${scoreColor(score10 * 10)}`}>{ev ? `${score10}/10` : '—'}</span>
          {open ? <FiChevronUp /> : <FiChevronDown />}
        </div>
      </button>
      {open && (
        <div className="px-4 pb-4 space-y-4 border-t border-gray-100 pt-4">
          <div>
            <p className="text-xs font-semibold text-gray-500 uppercase mb-1">Câu trả lời của bạn</p>
            <p className="text-sm text-gray-700 whitespace-pre-wrap bg-gray-50 rounded-lg p-3">{answer?.transcript || <span className="text-gray-400">Bạn đã bỏ qua câu này.</span>}</p>
            {answer?.metrics?.word_count > 0 && (
              <p className="text-xs text-gray-500 mt-1">{answer.metrics.word_count} từ · {answer.metrics.duration_sec}s{answer.metrics.words_per_minute ? ` · ${answer.metrics.words_per_minute} từ/phút` : ''} · {answer.metrics.filler_count} từ đệm</p>
            )}
          </div>
          {ev && (
            <>
              {ev.comment && <p className="text-sm text-gray-700 italic">“{ev.comment}”</p>}
              {ev.evidence && (
                <div className="border-l-4 border-gray-300 pl-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase mb-1">Trích từ câu trả lời của bạn</p>
                  <p className="text-sm text-gray-700 italic">“{ev.evidence}”</p>
                </div>
              )}
              {ev.source !== 'empty' && <CriteriaBars criteria={ev.criteria} scale={10} />}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <p className="text-sm font-semibold text-green-700 mb-2">Điểm tốt</p>
                  <BulletList items={ev.strengths} icon="✅" empty="Chưa có điểm nổi bật." />
                </div>
                <div>
                  <p className="text-sm font-semibold text-orange-700 mb-2">Cần cải thiện</p>
                  <BulletList items={ev.improvements} icon="⚠️" empty="Không có." />
                </div>
              </div>
              {ev.missing_points?.length > 0 && (
                <div>
                  <p className="text-sm font-semibold text-gray-700 mb-2">Ý quan trọng bạn chưa nhắc tới</p>
                  <BulletList items={ev.missing_points} icon="➕" empty="" />
                </div>
              )}
              {ev.better_answer && (
                <div className="rounded-lg bg-blue-50 border border-blue-100 p-3">
                  <p className="text-sm font-semibold text-blue-800 mb-1">Gợi ý câu trả lời tốt hơn</p>
                  <p className="text-sm text-blue-900 whitespace-pre-wrap">{ev.better_answer}</p>
                </div>
              )}
              {q.reference_answer && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-3">
                  <p className="text-sm font-semibold text-emerald-800 mb-1">✓ Đáp án tham khảo (đã kiểm duyệt)</p>
                  <p className="text-sm text-emerald-900 whitespace-pre-wrap">{q.reference_answer}</p>
                  {ev.reference_used && <p className="text-xs text-emerald-700 mt-2">Câu trả lời của bạn được chấm dựa trên đáp án này.</p>}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};

const ReportScreen = ({ session, onRetry, onBack }) => {
  const r = session.report || {};
  const speech = r.speech || {};
  const answersByIndex = Object.fromEntries((session.answers || []).map((a) => [a.index, a]));
  // continuations ("bạn nói tiếp nhé") are merged into the answer they complete, so they are not listed
  const graded = (session.questions || []).map((q, i) => ({ q, i })).filter(({ q }) => q.kind !== 'closing' && q.kind !== 'continue');
  const wpm = speech.avg_words_per_minute;
  const wpmHint = !wpm ? '' : wpm < 90 ? 'hơi chậm' : wpm > 170 ? 'hơi nhanh' : 'phù hợp';
  const [showTranscript, setShowTranscript] = useState(false);

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 flex flex-col md:flex-row gap-6 items-center">
        <ScoreRing score={r.overall_score} />
        <div className="flex-1">
          <p className="text-sm text-gray-500">{session.job_title || session.role}{session.company ? ` · ${session.company}` : ''}</p>
          <h2 className={`text-2xl font-bold ${scoreColor(r.overall_score)}`}>{r.grade}</h2>
          <p className="text-gray-700 mt-2">{r.summary}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="font-semibold text-gray-900 mb-4">Điểm theo tiêu chí</h3>
          <CriteriaBars criteria={r.criteria} />
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="font-semibold text-gray-900 mb-4">Kỹ năng nói</h3>
          <dl className="grid grid-cols-2 gap-4 text-sm">
            <div><dt className="text-gray-500">Đã trả lời</dt><dd className="text-lg font-semibold">{speech.answered}/{speech.total_questions}</dd></div>
            <div><dt className="text-gray-500">Thời gian nói</dt><dd className="text-lg font-semibold">{fmtTime(speech.total_speaking_sec || 0)}</dd></div>
            <div><dt className="text-gray-500">Tốc độ nói</dt><dd className="text-lg font-semibold">{wpm ? `${wpm} từ/phút` : '—'}</dd>{wpmHint && <dd className="text-xs text-gray-500">{wpmHint} (lý tưởng 110–150)</dd>}</div>
            <div><dt className="text-gray-500">Từ đệm</dt><dd className="text-lg font-semibold">{speech.filler_count ?? 0}</dd><dd className="text-xs text-gray-500">ờ, à, ừm, kiểu như...</dd></div>
          </dl>
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="font-semibold text-gray-900 mb-4">Bước tiếp theo</h3>
          <BulletList items={r.next_steps} icon="👉" empty="—" />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="font-semibold text-green-700 mb-3">Điểm mạnh</h3>
          <BulletList items={r.top_strengths} icon="✅" empty="Chưa có điểm nổi bật." />
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <h3 className="font-semibold text-orange-700 mb-3">Cần cải thiện</h3>
          <BulletList items={r.top_improvements} icon="⚠️" empty="Không có." />
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
        <h3 className="font-semibold text-gray-900 mb-4">Chi tiết từng câu hỏi</h3>
        <div className="space-y-3">
          {graded.map(({ q, i }, n) => <QuestionResult key={i} q={q} idx={n} answer={answersByIndex[i]} />)}
        </div>
      </div>

      {session.transcript?.length > 0 && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6">
          <button onClick={() => setShowTranscript((v) => !v)} className="w-full flex items-center justify-between font-semibold text-gray-900">
            Toàn bộ hội thoại {showTranscript ? <FiChevronUp /> : <FiChevronDown />}
          </button>
          {showTranscript && (
            <div className="mt-4 space-y-2">
              {session.transcript.map((m, i) => (
                <p key={i} className="text-sm"><b className={m.role === 'ai' ? 'text-indigo-700' : 'text-blue-700'}>{m.role === 'ai' ? 'AI' : 'Bạn'}:</b> <span className="text-gray-700">{m.text}</span></p>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button onClick={onRetry} className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700"><FiRefreshCw /> Luyện lại vị trí này</button>
        <button onClick={onBack} className="inline-flex items-center gap-2 px-5 py-2 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"><FiArrowLeft /> Về trang phỏng vấn thử</button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
const MockInterview = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [stage, setStage] = useState(id ? 'loading' : 'setup'); // setup | room | scoring | report | loading
  const [session, setSession] = useState(null);
  const [lastConfig, setLastConfig] = useState(null);
  const [starting, setStarting] = useState(false);
  const [history, setHistory] = useState([]);

  const loadHistory = useCallback(() => {
    mockInterviewService.history().then((res) => setHistory(res?.data || [])).catch(() => setHistory([]));
  }, []);

  useEffect(() => {
    if (!id) {
      if (stage !== 'room' && stage !== 'scoring') setStage('setup');
      loadHistory();
      return;
    }
    if (session?.id === id && session?.report) {
      setStage('report');
      return;
    }
    setStage('loading');
    mockInterviewService
      .getById(id)
      .then((res) => {
        setSession(res.data);
        if (res.data.status === 'completed') setStage('report');
        else {
          toast.info('Buổi phỏng vấn này chưa hoàn thành.');
          navigate('/candidate/mock-interview', { replace: true });
        }
      })
      .catch((e) => {
        toast.error(e.message || 'Không tải được kết quả');
        navigate('/candidate/mock-interview', { replace: true });
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const start = async (config) => {
    setStarting(true);
    try {
      const res = await mockInterviewService.start(config);
      setLastConfig(config);
      setSession(res.data);
      setStage('room');
    } catch (e) {
      toast.error(`Không tạo được buổi phỏng vấn: ${e.message}`);
    } finally {
      setStarting(false);
    }
  };

  const finish = useCallback(async () => {
    setStage('scoring');
    try {
      const res = await mockInterviewService.finish(session.id);
      setSession(res.data);
      setStage('report');
      navigate(`/candidate/mock-interview/${res.data.id}`, { replace: true });
    } catch (e) {
      toast.error(`Không chấm được điểm: ${e.message}`);
      setStage('setup');
      loadHistory();
    }
  }, [loadHistory, navigate, session]);

  const retry = () => {
    const n = session?.plan?.length || 4;
    const cfg = lastConfig || (session?.job_id ? { job_id: session.job_id, num_questions: n } : { role: session?.role, level: session?.level, num_questions: n });
    navigate('/candidate/mock-interview', { replace: true });
    start(cfg);
  };

  return (
    <div className="max-w-7xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><FiVideo className="text-blue-600" /> Phỏng vấn thử bằng AI</h1>
        <p className="text-gray-600 mt-1">Trò chuyện bằng giọng nói với AI như một buổi phỏng vấn thật. AI tự đặt câu hỏi, hỏi vặn khi cần, rồi chấm điểm và chỉ ra điểm mạnh, điểm cần cải thiện.</p>
      </div>

      {stage === 'loading' && <div className="text-center py-20 text-gray-500"><FiRefreshCw className="animate-spin w-8 h-8 mx-auto mb-3" />Đang tải...</div>}

      {stage === 'setup' && (
        <SetupScreen onStart={start} starting={starting} history={history} onOpenHistory={(hid) => navigate(`/candidate/mock-interview/${hid}`)} />
      )}

      {stage === 'room' && session && (
        <InterviewRoom
          session={session}
          onFinished={finish}
          onQuit={() => { setStage('setup'); setSession(null); loadHistory(); }}
        />
      )}

      {stage === 'scoring' && (
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12 text-center">
          <FiCheckCircle className="w-12 h-12 mx-auto text-green-500 mb-4" />
          <p className="text-lg font-medium text-gray-900">Buổi phỏng vấn đã kết thúc!</p>
          <p className="text-gray-600 mt-1 flex items-center justify-center gap-2"><FiCpu className="animate-pulse text-indigo-500" /> AI đang chấm điểm và tổng hợp nhận xét...</p>
          <p className="text-sm text-gray-400 mt-1">Thường mất khoảng 10–60 giây.</p>
        </div>
      )}

      {stage === 'report' && session && (
        <ReportScreen session={session} onRetry={retry} onBack={() => { setSession(null); navigate('/candidate/mock-interview'); setStage('setup'); }} />
      )}
    </div>
  );
};

export default MockInterview;
