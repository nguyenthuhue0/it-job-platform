/**
 * Replacement for window.confirm / window.prompt, drawn by <ConfirmDialog /> (mounted once in App).
 *   if (!(await confirmDialog('Xóa tin này? Không thể hoàn tác.', { ok: 'Xóa', tone: 'danger' }))) return;
 *   const reason = await promptDialog('Lý do từ chối:', { value: '...', ok: 'Từ chối' });  // null = cancelled
 * The part of the message up to the first "?" becomes the title, the rest the explanation.
 */
let current = null;
let count = 0;
const listeners = new Set();
const set = (next) => {
  current = next;
  listeners.forEach((fn) => fn());
};

const ask = (request, cancelled) =>
  new Promise((resolve) => {
    current?.close(); // a second question replaces the first one, which counts as cancelled
    const done = (answer) => {
      if (current !== entry) return;
      set(null);
      resolve(answer);
    };
    const entry = { ...request, n: ++count, answer: done, close: () => done(cancelled) };
    set(entry);
  });

/** tone: 'danger' | 'warning' | 'success' | 'primary' */
export const confirmDialog = (message, { ok = 'Đồng ý', tone = 'primary' } = {}) => ask({ message, ok, tone }, false);

export const promptDialog = (message, { ok = 'Đồng ý', tone = 'primary', value = '' } = {}) =>
  ask({ message, ok, tone, input: value }, null);

export const subscribeConfirm = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export const getConfirm = () => current;
