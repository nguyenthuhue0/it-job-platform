/** Address of an uploaded image: absolute URLs stay as they are, "/uploads/..." is served by the API host. */
export const assetUrl = (url) => {
  if (!url) return '';
  return /^(https?:|data:|blob:)/.test(url) ? url : `${import.meta.env.VITE_API_URL || 'http://localhost:5050'}${url}`;
};
