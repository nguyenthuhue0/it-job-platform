const axios = require('axios');

const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://localhost:5000';
const AI_SERVICE_TIMEOUT = parseInt(process.env.AI_SERVICE_TIMEOUT) || 180000;

const aiChatClient = axios.create({
  baseURL: AI_SERVICE_URL,
  timeout: AI_SERVICE_TIMEOUT,
  headers: {
    'Content-Type': 'application/json'
  }
});

const postWithAuth = async (path, body, token) => {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return aiChatClient.post(path, body, { headers });
};

const getWithAuth = async (path, params, token) => {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return aiChatClient.get(path, { headers, params });
};

const handleAIChatServiceError = (error, operation) => {
  if (error.response) {
    console.error(`AI Chat Service Error in ${operation}:`, error.response.data);
    const data = error.response.data || {};
    throw new Error(data.error || data.message || `AI chat error: ${error.response.status}`);
  } else if (error.request) {
    console.error(`AI Chat Service No Response in ${operation}:`, error.message);
    throw new Error('AI chat service is not responding. Please try again later.');
  } else {
    console.error(`AI Chat Service Request Error in ${operation}:`, error.message);
    throw new Error('Failed to communicate with AI chat service');
  }
};

const candidateChatGeneral = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/candidate/chat/general', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'candidateChatGeneral');
  }
};

const candidateChatFit = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/candidate/chat/fit', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'candidateChatFit');
  }
};

const recruiterChatGeneral = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/recruiter/chat/general', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'recruiterChatGeneral');
  }
};

const candidateChatHistory = async (params, token) => {
  try {
    const response = await getWithAuth('/api/ai/candidate/chat/history', params, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'candidateChatHistory');
  }
};

const recruiterChatHistory = async (params, token) => {
  try {
    const response = await getWithAuth('/api/ai/recruiter/chat/history', params, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'recruiterChatHistory');
  }
};

// ---------------------------------------------------------------------------
// AI mock interview ("Phỏng vấn thử bằng AI")
// ---------------------------------------------------------------------------
const mockInterviewStart = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/mock-interview/start', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewStart');
  }
};

const mockInterviewTurn = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/mock-interview/turn', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewTurn');
  }
};

// Same as mockInterviewTurn, but the AI service answers with Server-Sent Events.
// Returns the raw axios response: `.status`, and `.data` as a Node readable stream (also on errors).
const mockInterviewTurnStream = (payload, token) => {
  const headers = { Accept: 'text/event-stream' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return aiChatClient.post('/api/ai/mock-interview/turn/stream', payload, {
    headers,
    responseType: 'stream',
    validateStatus: () => true,
  });
};

// Neural voice: one sentence -> MP3. Returns the raw axios response (status, headers, data = Buffer).
const mockInterviewTts = (payload, token) => {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return aiChatClient.post('/api/ai/mock-interview/tts', payload, {
    headers,
    responseType: 'arraybuffer',
    timeout: 20000,
    validateStatus: () => true,
  });
};

const mockInterviewTtsVoices = async (token) => {
  try {
    const response = await getWithAuth('/api/ai/mock-interview/tts/voices', {}, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewTtsVoices');
  }
};

const mockInterviewFinish = async (payload, token) => {
  try {
    const response = await postWithAuth('/api/ai/mock-interview/finish', payload, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewFinish');
  }
};

const mockInterviewHistory = async (params, token) => {
  try {
    const response = await getWithAuth('/api/ai/mock-interview/history', params, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewHistory');
  }
};

const mockInterviewDetail = async (sessionId, params, token) => {
  try {
    const response = await getWithAuth(`/api/ai/mock-interview/${encodeURIComponent(sessionId)}`, params, token);
    return response.data;
  } catch (error) {
    handleAIChatServiceError(error, 'mockInterviewDetail');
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
  candidateChatGeneral,
  candidateChatFit,
  recruiterChatGeneral,
  candidateChatHistory,
  recruiterChatHistory
};
