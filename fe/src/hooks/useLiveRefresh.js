import { onDataChanged } from '@/utils/liveEvents';
import { useEffect, useRef } from 'react';

const DEBOUNCE = 350; // merges this tab's own event with the server's echo

/**
 * Silently refetch when related data changes (this tab, another user, or an admin).
 * @param {string[]} topics words looked up in the changed path, e.g. ['interview', 'application']
 * @param {() => any} refresh must NOT show a full-page spinner, e.g. () => fetchInterviews({ silent: true })
 */
export default function useLiveRefresh(topics, refresh) {
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh; // always the latest filters / page
  });

  const key = topics.join('|');
  useEffect(() => {
    const words = key.split('|');
    let timer = null;
    let missed = false; // changed while the tab was in the background

    const run = () => {
      if (document.hidden) missed = true;
      else Promise.resolve(refreshRef.current?.()).catch(() => {});
    };
    const off = onDataChanged((path) => {
      if (!words.some((w) => path.includes(w))) return;
      clearTimeout(timer);
      timer = setTimeout(run, DEBOUNCE);
    });
    const onVisible = () => {
      if (!document.hidden && missed) {
        missed = false;
        run();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [key]);
}
