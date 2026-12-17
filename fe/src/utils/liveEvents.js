/**
 * Live updates: pages refresh their data silently, without a page reload.
 *
 * Two sources feed the same stream of "what changed" paths (e.g. "/interviews/confirm"):
 *  - apiClient, right after this tab's own successful POST/PUT/PATCH/DELETE
 *  - the server's `data_changed` socket event, when somebody else changed something
 */
const listeners = new Set();

// traffic that no list/detail page needs to refetch for
const IGNORE = /^\/(auth|ai|upload|messages|users\/activit)|\/(view|click)$|\/(unread|read|read-all|mark)/;
const ID = /\/[0-9a-f]{24}(?=\/|$)/gi;

export const emitDataChanged = (rawPath) => {
  const path = String(rawPath || '').split('?')[0].replace(ID, '');
  if (!path || IGNORE.test(path)) return;
  listeners.forEach((fn) => fn(path));
};

/** @returns unsubscribe */
export const onDataChanged = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
