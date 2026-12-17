const Candidate = require('../models/Candidate');
const aiChatService = require('../services/aiChatService');

const getBearerToken = (req) => {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return auth.split(' ')[1];
  }
  return null;
};

const resolveCandidateId = async (req) => {
  let candidateId = req.body.candidate_id || req.query.candidate_id;
  if (candidateId) {
    return candidateId;
  }

  const candidate = await Candidate.findOne({ user_id: req.user.id }).select('_id');
  if (!candidate) {
    return null;
  }
  return candidate._id.toString();
};

const candidateChat = async (req, res) => {
  try {
    const { question, session_id, ttl_minutes } = req.body;
    if (!question) {
      return res.status(400).json({ success: false, message: 'question required', data: {} });
    }
    const ttlMinutes = ttl_minutes || parseInt(process.env.AI_CHAT_TTL_MINUTES || '10080', 10);

    const candidateId = await resolveCandidateId(req);
    if (!candidateId) {
      return res.status(404).json({ success: false, message: 'Candidate profile not found', data: {} });
    }

    const payload = {
      candidate_id: candidateId,
      question,
      session_id,
      ttl_minutes: ttlMinutes
    };

    const token = getBearerToken(req);
    const data = await aiChatService.candidateChatGeneral(payload, token);
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

const candidateChatFit = async (req, res) => {
  try {
    const { question, session_id, ttl_minutes, job_id } = req.body;
    if (!question || !job_id) {
      return res.status(400).json({ success: false, message: 'job_id and question required', data: {} });
    }
    const ttlMinutes = ttl_minutes || parseInt(process.env.AI_CHAT_TTL_MINUTES || '10080', 10);

    const candidateId = await resolveCandidateId(req);
    if (!candidateId) {
      return res.status(404).json({ success: false, message: 'Candidate profile not found', data: {} });
    }

    const payload = {
      candidate_id: candidateId,
      job_id,
      question,
      session_id,
      ttl_minutes: ttlMinutes
    };

    const token = getBearerToken(req);
    const data = await aiChatService.candidateChatFit(payload, token);
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

const candidateChatHistory = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '200', 10);

    const candidateId = await resolveCandidateId(req);
    if (!candidateId) {
      return res.status(404).json({ success: false, message: 'Candidate profile not found', data: {} });
    }

    const payload = {
      candidate_id: candidateId,
      limit
    };

    const token = getBearerToken(req);
    const data = await aiChatService.candidateChatHistory(payload, token);
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

const recruiterChatHistory = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '200', 10);
    const payload = {
      recruiter_user_id: req.user.id,
      limit
    };

    const token = getBearerToken(req);
    const data = await aiChatService.recruiterChatHistory(payload, token);
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

const recruiterChat = async (req, res) => {
  try {
    const {
      question,
      session_id,
      ttl_minutes,
      job_id,
      candidate_ids,
      use_applications,
      application_statuses
    } = req.body;

    if (!question) {
      return res.status(400).json({ success: false, message: 'question required', data: {} });
    }
    const ttlMinutes = ttl_minutes || parseInt(process.env.AI_CHAT_TTL_MINUTES || '10080', 10);

    const payload = {
      question,
      session_id,
      ttl_minutes: ttlMinutes,
      job_id,
      candidate_ids,
      use_applications,
      application_statuses,
      recruiter_user_id: req.user.id
    };

    const token = getBearerToken(req);
    const data = await aiChatService.recruiterChatGeneral(payload, token);
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message, data: {} });
  }
};

// ---------------------------------------------------------------------------
// AI mock interview ("Phỏng vấn thử bằng AI")
// candidate_id always comes from the logged-in user, never from the client.
// ---------------------------------------------------------------------------
const ownCandidateId = async (req) => {
  const candidate = await Candidate.findOne({ user_id: req.user.id }).select('_id');
  return candidate ? candidate._id.toString() : null;
};

const sendError = (res, error) => {
  const status = /not found|Không tìm thấy/i.test(error.message) ? 404 : 500;
  return res.status(status).json({ success: false, message: error.message, data: {} });
};

const mockInterviewStart = async (req, res) => {
  try {
    const candidateId = await ownCandidateId(req);
    if (!candidateId) {
      return res.status(404).json({ success: false, message: 'Candidate profile not found', data: {} });
    }
    const { job_id, role, level, num_questions } = req.body;
    if (!job_id && !(role && String(role).trim())) {
      return res.status(400).json({ success: false, message: 'Hãy chọn một việc làm hoặc nhập vị trí muốn phỏng vấn', data: {} });
    }
    const data = await aiChatService.mockInterviewStart(
      { candidate_id: candidateId, job_id, role, level, num_questions },
      getBearerToken(req)
    );
    return res.status(201).json(data);
  } catch (error) {
    return sendError(res, error);
  }
};

// Candidate finished speaking -> AI's next line (follow-up / next topic / closing)
const mockInterviewTurn = async (req, res) => {
  try {
    const candidateId = await ownCandidateId(req);
    const { transcript, duration_sec } = req.body;
    const data = await aiChatService.mockInterviewTurn(
      { candidate_id: candidateId, session_id: req.params.id, transcript, duration_sec },
      getBearerToken(req)
    );
    return res.json(data);
  } catch (error) {
    return sendError(res, error);
  }
};

// Same as mockInterviewTurn, streamed: pipes the AI service's Server-Sent Events to the browser
// so the interviewer starts speaking while the reply is still being generated.
const mockInterviewTurnStream = async (req, res) => {
  let upstream;
  try {
    const candidateId = await ownCandidateId(req);
    const { transcript, duration_sec } = req.body;
    upstream = await aiChatService.mockInterviewTurnStream(
      { candidate_id: candidateId, session_id: req.params.id, transcript, duration_sec },
      getBearerToken(req)
    );
  } catch (error) {
    return sendError(res, error);
  }

  if (upstream.status !== 200) {
    // validation errors (session not found / already finished) come back as JSON
    let body = '';
    for await (const chunk of upstream.data) body += chunk;
    let json;
    try {
      json = JSON.parse(body);
    } catch {
      json = { success: false, message: 'AI service error', data: {} };
    }
    return res.status(upstream.status).json(json);
  }

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform: compression() must not buffer the stream
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  upstream.data.pipe(res);
  upstream.data.on('error', () => res.end());
  res.on('close', () => upstream.data.destroy());
};

// Neural voice for the AI interviewer: { text, voice, rate } -> audio/mpeg
const mockInterviewTts = async (req, res) => {
  try {
    const { text, voice, rate } = req.body;
    if (typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ success: false, message: 'text required', data: {} });
    }
    const upstream = await aiChatService.mockInterviewTts({ text, voice, rate }, getBearerToken(req));
    const type = String(upstream.headers['content-type'] || '');
    if (upstream.status !== 200 || !type.startsWith('audio/')) {
      let json;
      try {
        json = JSON.parse(Buffer.from(upstream.data).toString('utf8'));
      } catch {
        json = { success: false, message: 'TTS error', data: {} };
      }
      return res.status(upstream.status === 200 ? 502 : upstream.status).json(json);
    }
    res.set({ 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' });
    return res.send(Buffer.from(upstream.data));
  } catch (error) {
    return sendError(res, error);
  }
};

const mockInterviewTtsVoices = async (req, res) => {
  try {
    const data = await aiChatService.mockInterviewTtsVoices(getBearerToken(req));
    return res.json(data);
  } catch {
    // the browser then uses its own voices
    return res.json({ success: true, data: { enabled: false, voices: [] } });
  }
};

const mockInterviewFinish = async (req, res) => {
  try {
    const candidateId = await ownCandidateId(req);
    const data = await aiChatService.mockInterviewFinish(
      { candidate_id: candidateId, session_id: req.params.id },
      getBearerToken(req)
    );
    return res.json(data);
  } catch (error) {
    return sendError(res, error);
  }
};

const mockInterviewHistory = async (req, res) => {
  try {
    const candidateId = await ownCandidateId(req);
    if (!candidateId) return res.json({ success: true, data: [] });
    const data = await aiChatService.mockInterviewHistory(
      { candidate_id: candidateId, limit: req.query.limit || 20 },
      getBearerToken(req)
    );
    return res.json(data);
  } catch (error) {
    return sendError(res, error);
  }
};

const mockInterviewDetail = async (req, res) => {
  try {
    const candidateId = await ownCandidateId(req);
    const data = await aiChatService.mockInterviewDetail(
      req.params.id,
      { candidate_id: candidateId },
      getBearerToken(req)
    );
    return res.json(data);
  } catch (error) {
    return sendError(res, error);
  }
};

module.exports = {
  mockInterviewStart,
  mockInterviewTurn,
  mockInterviewTurnStream,
  mockInterviewTts,
  mockInterviewTtsVoices,
  mockInterviewFinish,
  mockInterviewHistory,
  mockInterviewDetail,
  candidateChat,
  candidateChatFit,
  candidateChatHistory,
  recruiterChatHistory,
  recruiterChat
};
