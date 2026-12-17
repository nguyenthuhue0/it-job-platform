/**
 * Two-language UI (Vietnamese / English) without reloading the page.
 *
 * The source language of the code is Vietnamese. This engine watches the page and swaps every known UI sentence
 * (text, placeholder, title, alt, aria-label) using the dictionaries:
 *   vi-en.json  Vietnamese UI -> English   (loaded only when English is selected)
 *   en-vi.json  English messages coming from the server -> Vietnamese
 * Only exact dictionary sentences (or {} patterns) are touched, so user content (names, job titles, messages) is
 * never translated. Add data-no-i18n on an element to leave its subtree alone.
 *
 * To add a sentence: write it in Vietnamese in the JSX and add one line to vi-en.json.
 */
import { useSyncExternalStore } from 'react';
import enVi from './en-vi.json';

const KEY = 'lang';
const ATTRS = ['placeholder', 'title', 'alt', 'aria-label'];
const SKIP = 'script,style,textarea,code,pre,[contenteditable="true"],[data-no-i18n]';

const read = () => {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'vi';
  } catch {
    return 'vi';
  }
};

let lang = read();
let dict = enVi;
let patterns = [];
const listeners = new Set();

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "Còn {} ngày" -> /^Còn (.+?) ngày$/; too-generic patterns ("{} - {}") are ignored. */
const compile = (d) =>
  Object.entries(d)
    .filter(([k]) => k.includes('{}') && !k.includes('{{'))
    .map(([k, v]) => ({ k, v, letters: (k.replace(/\{\}/g, '').match(/\p{L}/gu) || []).length }))
    .filter((p) => p.letters >= 4 || /^\{\} (năm|ngày)$|^Từ \{\} |^\{\} triệu/.test(p.k))
    .sort((a, b) => b.letters - a.letters)
    .map((p) => ({ re: new RegExp(`^${p.k.split('{}').map(esc).join('(.*?)')}$`, 's'), v: p.v }));

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const english = (s) => {
  let m = s.match(/^(?:(\d{1,2}:\d{2}(?::\d{2})?) )?(?:(?:ngày )?(\d{1,2}) )?(?:tháng|thg) (\d{1,2})(?:,| năm)? (\d{4})$/i);
  if (m) return `${m[1] ? `${m[1]} ` : ''}${m[2] ? `${m[2]} ` : ''}${MONTHS[m[3] - 1]} ${m[4]}`;
  m = s.match(/^VD: (.+)$/);
  if (m) return `e.g. ${m[1]}`;
  m = s.match(/^([\d.,/+\-– ]+) (tin|lượt|ngày|năm|phút|giờ|tin tuyển dụng)$/);
  if (m) return `${m[1]} ${{ tin: 'posts', lượt: 'uses', ngày: 'days', năm: 'years', phút: 'min', giờ: 'h', 'tin tuyển dụng': 'jobs' }[m[2]]}`;
  return /^[\d.,MKk+\- ]+VNĐ$/.test(s) ? s.replace('VNĐ', 'VND') : null;
};

const cache = new Map();
const lookup = (core, depth = 0) => {
  const hit = dict[core];
  if (hit !== undefined) return hit;
  if (core.length > 600 || !/\p{L}/u.test(core)) return null;
  if (depth === 0 && cache.has(core)) return cache.get(core);
  let out = lang === 'en' ? english(core) : null;
  if (out === null) {
    for (const { re, v } of patterns) {
      const m = core.match(re);
      if (m) {
        let i = 0;
        out = v.replace(/\{\}/g, () => {
          const part = m[++i] ?? '';
          const t = part.trim();
          return (depth < 2 && t && lookup(t, depth + 1)) || part;
        });
        break;
      }
    }
  }
  if (depth === 0) {
    if (cache.size > 4000) cache.clear();
    cache.set(core, out);
  }
  return out;
};

/** Translate one string into the current language (returned unchanged when unknown). */
export const t = (s) => {
  if (typeof s !== 'string' || !s) return s;
  const core = s.replace(/\s+/g, ' ').trim();
  if (!core) return s;
  const out = lookup(core);
  return out === null || out === undefined ? s : s.match(/^\s*/)[0] + out + s.match(/\s*$/)[0];
};

// ---- DOM engine: remembers the original of everything it changes, so switching back is exact ----
const texts = new WeakMap(); // Text -> { src, out }
const attrs = new WeakMap(); // Element -> { name: { src, out } }

const doText = (n) => {
  const rec = texts.get(n);
  const now = n.nodeValue;
  const src = rec && now === rec.out ? rec.src : now;
  const out = t(src);
  if (out !== now) n.nodeValue = out;
  if (out !== src || rec) texts.set(n, { src, out });
};

const doAttrs = (el) => {
  for (const a of ATTRS) {
    const now = el.getAttribute(a);
    if (!now) continue;
    const recs = attrs.get(el) || {};
    const rec = recs[a];
    const src = rec && now === rec.out ? rec.src : now;
    const out = t(src);
    if (out !== now) el.setAttribute(a, out);
    if (out !== src || rec) attrs.set(el, { ...recs, [a]: { src, out } });
  }
};

const walk = (root) => {
  if (root.nodeType === 3) {
    if (!root.parentElement?.closest(SKIP)) doText(root);
    return;
  }
  if (root.nodeType !== 1) return;
  if (root.closest('script,style,code,pre,[contenteditable="true"],[data-no-i18n]')) return;
  doAttrs(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode: (n) =>
      n.nodeType === 1 && n.matches('script,style,code,pre,[contenteditable="true"],[data-no-i18n]')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.nodeType === 1) doAttrs(n);
    else if (n.parentElement?.tagName !== 'TEXTAREA') doText(n);
  }
};

const apply = () => {
  document.documentElement.lang = lang;
  document.title = lang === 'en' ? 'ITJobs - IT jobs in Vietnam' : 'ITJobs - Việc làm IT';
  walk(document.body);
};

const load = async (next) => {
  dict = next === 'en' ? (await import('./vi-en.json')).default : enVi;
  patterns = compile(dict);
  cache.clear();
};

export const getLang = () => lang;

export const setLang = async (next) => {
  if (next === lang) return;
  await load(next);
  lang = next;
  cache.clear();
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* private mode */
  }
  apply();
  listeners.forEach((fn) => fn());
};

export const subscribeLang = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export const useLang = () => useSyncExternalStore(subscribeLang, getLang);

/** Call once before rendering. */
export const startI18n = async () => {
  await load(lang);
  for (const name of ['alert', 'confirm', 'prompt']) {
    const native = window[name].bind(window);
    window[name] = (msg, ...rest) => native(t(msg), ...rest);
  }
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(walk);
      else if (m.type === 'characterData') walk(m.target);
      else if (!m.target.closest('[data-no-i18n]')) doAttrs(m.target);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  apply();
};
