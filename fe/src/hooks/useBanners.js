import bannerService from '@/services/bannerService';
import { useSyncExternalStore } from 'react';
import { onDataChanged } from '@/utils/liveEvents';

// One request shared by every banner slot on the site; refetched when an admin changes a banner.
let banners = null; // null = not loaded yet
let loading = null;
let timer = null;
let loadedAt = 0;
const MAX_AGE = 60000; // visitors who are not signed in get no live events, so old data is asked again
const listeners = new Set();

const load = () => {
  loading ||= bannerService
    .getRunning()
    .then((res) => {
      banners = res.data || [];
      loadedAt = Date.now();
    })
    .catch(() => {
      banners ||= []; // the built-in banners are shown instead
    })
    .finally(() => {
      loading = null;
      listeners.forEach((fn) => fn());
    });
};

onDataChanged((path) => {
  // a plan that starts or ends puts a recruiter's banner up or down
  if (!/banner|payment|subscription/.test(path) || !listeners.size) return;
  clearTimeout(timer);
  timer = setTimeout(load, 400);
});

const refreshIfOld = () => {
  if (Date.now() - loadedAt > MAX_AGE) load();
};
setInterval(() => listeners.size && !document.hidden && refreshIfOld(), 30000);

const subscribe = (fn) => {
  listeners.add(fn);
  refreshIfOld();
  return () => listeners.delete(fn);
};
const snapshot = () => banners;

/** @returns banners of that position, the built-in ones when the admin has none running, null while loading */
export default function useBanners(position, fallback = []) {
  const all = useSyncExternalStore(subscribe, snapshot);
  if (all === null) return null;
  const mine = all.filter((b) => b.position === position);
  return mine.length ? mine : fallback;
}
