/**
 * Auth token storage, isolated per browser tab.
 *
 * Why: all Chrome incognito windows (and all normal tabs) share one localStorage. If the token lived only
 * there, logging into account B in one window silently replaced account A in every other window.
 *
 * How:
 * - sessionStorage (per tab) is the source of truth, so each tab keeps the account it logged in with.
 * - localStorage keeps a copy of the latest login, so a NEW tab (or a page reopened later) starts logged in;
 *   once a tab has its own token it is no longer affected by logins in other tabs.
 */
const KEY = 'token';

const safe = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback; // storage can be unavailable (privacy settings)
  }
};

export const getToken = () => {
  const own = safe(() => sessionStorage.getItem(KEY));
  if (own) return own;
  // new tab: adopt the most recent login, then keep it for this tab only
  const shared = safe(() => localStorage.getItem(KEY));
  if (shared) safe(() => sessionStorage.setItem(KEY, shared));
  return shared;
};

export const setToken = (token) => {
  safe(() => sessionStorage.setItem(KEY, token));
  safe(() => localStorage.setItem(KEY, token));
};

/** Log out this tab. The shared copy is cleared only if it still belongs to this tab's account. */
export const clearToken = () => {
  const own = safe(() => sessionStorage.getItem(KEY));
  safe(() => sessionStorage.removeItem(KEY));
  if (!own || safe(() => localStorage.getItem(KEY)) === own) {
    safe(() => localStorage.removeItem(KEY));
  }
};
