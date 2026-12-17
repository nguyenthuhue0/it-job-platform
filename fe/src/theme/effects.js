/**
 * Page-wide visual effects. Everything works from outside React (delegated events, Web Animations), so it applies to
 * every page and never interferes with rendering. Fully off with "reduce motion".
 */
const CARD = '.bg-white:is(.shadow,.shadow-sm,.shadow-md,.shadow-lg,.shadow-xl)[class*="rounded"]:not(.fixed):not(.absolute):not(.sticky)';
const BTN = 'button, a[class*="bg-blue-6"], a[class*="bg-primary-6"], a[class*="bg-green-6"], a[class*="bg-red-6"], a[class*="border"][class*="px-"]';

const ripple = (e) => {
  const btn = e.target.closest?.(BTN);
  if (!btn || btn.disabled) return;
  const r = btn.getBoundingClientRect();
  if (r.width > 520 || r.height > 120) return;
  // drawn in an overlay on top of the button: the button's own DOM is untouched
  const box = document.createElement('div');
  box.className = 'fx-ripple-box';
  Object.assign(box.style, {
    left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    borderRadius: getComputedStyle(btn).borderRadius,
  });
  const size = Math.max(r.width, r.height) * 2;
  const dot = document.createElement('span');
  dot.className = 'fx-ripple';
  Object.assign(dot.style, { width: `${size}px`, height: `${size}px`, left: `${e.clientX - r.left - size / 2}px`, top: `${e.clientY - r.top - size / 2}px` });
  box.appendChild(dot);
  document.body.appendChild(box);
  dot.animate([{ transform: 'scale(0)', opacity: 0.18 }, { transform: 'scale(1)', opacity: 0 }], { duration: 600, easing: 'ease-out' }).onfinish = () => box.remove();
};

const seen = new WeakSet();
const reveal = (el, i = 0) =>
  el.animate(
    [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
    { duration: 300, delay: Math.min(i, 8) * 45, easing: 'cubic-bezier(.22,.8,.3,1)', fill: 'backwards' }
  );

export const startEffects = () => {
  // reading progress + "back to top" (both live outside the React root)
  const bar = document.createElement('div');
  bar.className = 'fx-progress';
  const top = document.createElement('button');
  top.className = 'fx-top';
  top.type = 'button';
  top.setAttribute('aria-label', 'Lên đầu trang');
  top.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
  top.onclick = () => window.scrollTo({ top: 0, behavior: 'smooth' });
  document.body.append(bar, top);
  const onScroll = () => {
    const h = document.documentElement.scrollHeight - window.innerHeight;
    bar.style.transform = `scaleX(${h > 80 ? window.scrollY / h : 0})`;
    top.classList.toggle('show', window.scrollY > 500);
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointerdown', ripple, { passive: true });

  // cards fade up the first time they enter the screen
  const io = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e, i) => {
      io.unobserve(e.target);
      reveal(e.target, i);
    });
  }, { rootMargin: '0px 0px -30px 0px' });
  const watch = (root) => {
    if (root.nodeType !== 1) return;
    const cards = root.matches(CARD) ? [root] : [];
    root.querySelectorAll(CARD).forEach((c) => cards.push(c));
    for (const c of cards) {
      // a nested card moves with its parent; dialogs open instantly
      if (seen.has(c) || c.closest('.fixed') || c.parentElement?.closest(CARD)) continue;
      seen.add(c);
      io.observe(c);
    }
  };
  watch(document.body);
  new MutationObserver((list) => list.forEach((m) => m.addedNodes.forEach(watch))).observe(document.getElementById('root'), { childList: true, subtree: true });
};
