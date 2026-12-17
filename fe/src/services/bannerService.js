import apiClient from './apiClient';

const bannerService = {
  getRunning: () => apiClient.get('/banners'),
  brands: () => apiClient.get('/banners/brands'),
  view: (id) => apiClient.post(`/banners/${id}/view`, {}),
  click: (id) => apiClient.post(`/banners/${id}/click`, {}),
  // Recruiter: own places on the home page (position: home_hero)
  mine: () => apiClient.get('/banners/mine'),
  submitMine: (position, data) => apiClient.put(`/banners/mine/${position}`, data),
  pauseMine: (position, is_paused) => apiClient.put(`/banners/mine/${position}/pause`, { is_paused }),
  discardDraft: (position) => apiClient.delete(`/banners/mine/${position}/draft`),
  // Admin
  slots: () => apiClient.get('/banners/slots'),
  setCapacity: (position, place, capacity) => apiClient.put(`/banners/slots/${position}/${place}`, { capacity }),
  recruiters: () => apiClient.get('/banners/recruiters'),
  approve: (id, updated_at) => apiClient.put(`/banners/recruiters/${id}/approve`, { updated_at }),
  reject: (id, updated_at, reason) => apiClient.put(`/banners/recruiters/${id}/reject`, { updated_at, reason }),
  takeDown: (id, reason) => apiClient.put(`/banners/recruiters/${id}/take-down`, { reason }),
  list: () => apiClient.get('/banners/admin'),
  create: (data) => apiClient.post('/banners', data),
  update: (id, data) => apiClient.put(`/banners/${id}`, data),
  remove: (id) => apiClient.delete(`/banners/${id}`)
};

export default bannerService;
