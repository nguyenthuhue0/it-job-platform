const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const aiChatController = require('../controllers/aiChatController');

// @desc    Candidate AI chat (general)
// @route   POST /api/v1/ai/chat/candidate
// @access  Private (Candidate/Admin)
router.post(
  '/chat/candidate',
  protect,
  authorize('candidate', 'admin'),
  aiChatController.candidateChat
);

// @desc    Candidate AI chat (fit)
// @route   POST /api/v1/ai/chat/candidate/fit
// @access  Private (Candidate/Admin)
router.post(
  '/chat/candidate/fit',
  protect,
  authorize('candidate', 'admin'),
  aiChatController.candidateChatFit
);

// @desc    Recruiter AI chat (general)
// @route   POST /api/v1/ai/chat/recruiter
// @access  Private (Recruiter/Admin)
router.post(
  '/chat/recruiter',
  protect,
  authorize('recruiter', 'admin'),
  aiChatController.recruiterChat
);

// ---------------------------------------------------------------------------
// AI mock interview ("Phỏng vấn thử bằng AI") - Private (Candidate)
// ---------------------------------------------------------------------------
const candidateOnly = [protect, authorize('candidate')];

// Neural voice costs provider quota per character: cap sentences per candidate.
// A 20-minute interview speaks roughly 100-150 sentences, so this never limits a real session.
const ttsLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  keyGenerator: (req) => `tts:${req.user.id}`,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { success: false, message: 'Bạn đang tạo giọng đọc quá nhanh, hãy thử lại sau ít phút', data: {} },
});

// @route   GET  /api/v1/ai/mock-interview/tts/voices  -> is the neural voice available
router.get('/mock-interview/tts/voices', ...candidateOnly, aiChatController.mockInterviewTtsVoices);
// @route   POST /api/v1/ai/mock-interview/tts  -> one sentence -> audio/mpeg
router.post('/mock-interview/tts', ...candidateOnly, ttsLimiter, aiChatController.mockInterviewTts);

// @route   POST /api/v1/ai/mock-interview  -> create a session + questions
router.post('/mock-interview', ...candidateOnly, aiChatController.mockInterviewStart);
// @route   GET  /api/v1/ai/mock-interview/history
router.get('/mock-interview/history', ...candidateOnly, aiChatController.mockInterviewHistory);
// @route   GET  /api/v1/ai/mock-interview/:id
router.get('/mock-interview/:id', ...candidateOnly, aiChatController.mockInterviewDetail);
// @route   POST /api/v1/ai/mock-interview/:id/turn  -> candidate's answer -> AI's next line
router.post('/mock-interview/:id/turn', ...candidateOnly, aiChatController.mockInterviewTurn);
// @route   POST /api/v1/ai/mock-interview/:id/turn/stream  -> same, as Server-Sent Events (text/event-stream)
router.post('/mock-interview/:id/turn/stream', ...candidateOnly, aiChatController.mockInterviewTurnStream);
// @route   POST /api/v1/ai/mock-interview/:id/finish  -> final report
router.post('/mock-interview/:id/finish', ...candidateOnly, aiChatController.mockInterviewFinish);

module.exports = router;
