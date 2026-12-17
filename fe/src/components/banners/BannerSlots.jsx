import useBanners from '@/hooks/useBanners';
import { useEffect, useRef, useState } from 'react';
import { FiChevronLeft, FiChevronRight, FiPause, FiPlay } from 'react-icons/fi';
import Banner from './Banner';
import { HERO, LIST_TOP, SIDE, STRIP } from './defaults';

const DELAY = 5000;

/** Sliding banner: autoplay, arrows, dots, swipe; stops on hover, focus, hidden tab and "reduce motion". */
const Carousel = ({ banners, variant, label }) => {
  const [index, setIndex] = useState(0);
  const [hold, setHold] = useState(false);
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const touch = useRef(null);
  const n = banners.length;
  const i = n ? index % n : 0;
  const go = (k) => setIndex((k + n) % n);

  useEffect(() => {
    if (n < 2 || hold || paused) return undefined;
    const t = setTimeout(() => !document.hidden && setIndex((k) => (k + 1) % n), DELAY);
    // a hidden tab is checked again later instead of piling up slides
    const again = setInterval(() => !document.hidden && setIndex((k) => (k + 1) % n), DELAY * 2);
    return () => {
      clearTimeout(t);
      clearInterval(again);
    };
  }, [n, i, hold, paused]);

  if (!n) return null;
  return (
    <section
      className={`carousel carousel-${variant}`}
      aria-roledescription="carousel"
      aria-label={label}
      onMouseEnter={() => setHold(true)}
      onMouseLeave={() => setHold(false)}
      onFocus={() => setHold(true)}
      onBlur={() => setHold(false)}
      onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => {
        const d = e.changedTouches[0].clientX - (touch.current ?? 0);
        if (n > 1 && Math.abs(d) > 45) go(i + (d < 0 ? 1 : -1));
      }}
    >
      <div className="carousel-track" style={{ transform: `translateX(-${i * 100}%)` }}>
        {banners.map((b, k) => (
          <div key={b._id} className="carousel-slide" aria-hidden={k !== i}>
            <Banner banner={b} variant={variant} active={k === i} tabIndex={k === i ? 0 : -1} />
          </div>
        ))}
      </div>
      {n > 1 && (
        <>
          <button type="button" className="carousel-arrow prev" aria-label="Banner trước" onClick={() => go(i - 1)}><FiChevronLeft /></button>
          <button type="button" className="carousel-arrow next" aria-label="Banner sau" onClick={() => go(i + 1)}><FiChevronRight /></button>
          <div className="carousel-dots">
            <button type="button" className="carousel-pause" aria-label={paused ? 'Chạy banner' : 'Dừng banner'} onClick={() => setPaused(!paused)}>
              {paused ? <FiPlay /> : <FiPause />}
            </button>
            {banners.map((b, k) => (
              <button key={b._id} type="button" className={k === i ? 'on' : ''} aria-label={`Banner ${k + 1}`} aria-current={k === i} onClick={() => go(k)}>
                {k === i && !paused && <span key={`${i}-${hold}`} className={hold ? 'hold' : ''} style={{ animationDuration: `${DELAY}ms` }} />}
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  );
};

export const HeroBanner = () => {
  const paid = useBanners('home_hero');
  if (!paid) return <div className="carousel carousel-hero skeleton" />;
  // free places are filled with the site's own banners, so the slider always has three
  const banners = [...paid, ...HERO.slice(0, Math.max(0, 3 - paid.length))];
  return <Carousel banners={banners} variant="hero" label="Banner quảng cáo" />;
};

/** Horizontal strip between two sections: two side by side, more than two slide in pairs. */
export const StripBanner = () => {
  const banners = useBanners('home_strip', STRIP);
  const [page, setPage] = useState(0);
  const pages = banners ? Math.ceil(banners.length / 2) : 0;

  useEffect(() => {
    if (pages < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;
    const t = setInterval(() => !document.hidden && setPage((p) => (p + 1) % pages), 7000);
    return () => clearInterval(t);
  }, [pages]);

  if (!banners?.length) return null;
  const p = page % pages;
  const shown = banners.slice(p * 2, p * 2 + 2);
  return (
    <section aria-label="Banner quảng cáo" key={p} className={`strip ${shown.length === 1 ? 'one' : ''}`}>
      {shown.map((b) => <Banner key={b._id} banner={b} variant="strip" />)}
    </section>
  );
};

export const SideBanner = () => {
  const banners = useBanners('sidebar', SIDE);
  return banners ? <Carousel banners={banners} variant="side" label="Banner quảng cáo" /> : null;
};

export const ListBanner = () => {
  const banners = useBanners('list_top', LIST_TOP);
  return banners ? <Carousel banners={banners} variant="list" label="Banner quảng cáo" /> : <div className="carousel carousel-list skeleton" />;
};
