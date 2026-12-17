/** Light / dark mode. The class is set before the first paint by the inline script in index.html. */
import { useSyncExternalStore } from 'react';

const KEY = 'theme';
const listeners = new Set();
const root = document.documentElement;

export const getTheme = () => (root.classList.contains('dark') ? 'dark' : 'light');

const apply = (theme) => {
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    /* private mode */
  }
  listeners.forEach((fn) => fn());
};

/** Switch theme with a circular reveal growing from the clicked button (plain switch where unsupported). */
export const toggleTheme = (event) => {
  const next = getTheme() === 'dark' ? 'light' : 'dark';
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduced) return apply(next);

  const r = event?.currentTarget?.getBoundingClientRect?.();
  const x = r ? r.left + r.width / 2 : window.innerWidth - 40;
  const y = r ? r.top + r.height / 2 : 40;
  const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
  const vt = document.startViewTransition(() => apply(next));
  vt.ready
    .then(() =>
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 520, easing: 'cubic-bezier(.4,0,.2,1)', pseudoElement: '::view-transition-new(root)' }
      )
    )
    .catch(() => {});
  return undefined;
};

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useTheme = () => useSyncExternalStore(subscribe, getTheme);
