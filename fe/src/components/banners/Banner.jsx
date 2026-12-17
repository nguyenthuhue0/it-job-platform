import bannerService from '@/services/bannerService';
import { assetUrl } from '@/utils/assetUrl';
import { useEffect, useRef, useState } from 'react';
import { FiArrowRight, FiCpu, FiFileText, FiMessageCircle, FiMic, FiSend } from 'react-icons/fi';
import { Link } from 'react-router';

const ART = { ai: FiCpu, mic: FiMic, rocket: FiSend, doc: FiFileText, chat: FiMessageCircle };
const isReal = (b) => /^[0-9a-f]{24}$/.test(b._id);
const viewed = new Set(); // one view per banner per visit

/**
 * One banner. variant: 'hero' | 'strip' | 'side' | 'list'.
 * With an image and no subtitle/button, only the image is shown (the advert carries its own text).
 */
const Banner = ({ banner, variant, active = true, tabIndex }) => {
  const ref = useRef(null);
  const [broken, setBroken] = useState(false);
  const image = !broken && assetUrl(banner.image_url);
  const showText = !image || banner.subtitle || banner.button_text;
  const Art = ART[banner.art] || FiSend;

  // counted once at least half of it is really on screen
  useEffect(() => {
    if (!active || !isReal(banner) || viewed.has(banner._id)) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        if (viewed.has(banner._id)) return;
        viewed.add(banner._id);
        bannerService.view(banner._id).catch(() => {});
      },
      { threshold: 0.5 }
    );
    io.observe(ref.current);
    return () => io.disconnect();
  }, [banner, active]);

  const onClick = () => {
    if (isReal(banner)) bannerService.click(banner._id).catch(() => {});
  };
  const own = isReal(banner) ? { 'data-no-i18n': true } : {}; // an advertiser's text is never translated

  const body = (
    <>
      {image ? (
        <img src={image} alt={showText ? '' : banner.title} className="banner-img" draggable="false" onError={() => setBroken(true)} />
      ) : (
        <span className="banner-art" aria-hidden="true"><Art /></span>
      )}
      {showText && (
        <span className="banner-text" {...own}>
          <span className="banner-title">{banner.title}</span>
          {banner.subtitle && <span className="banner-sub">{banner.subtitle}</span>}
          {banner.button_text && (
            <span className="banner-btn">{banner.button_text} <FiArrowRight aria-hidden="true" /></span>
          )}
        </span>
      )}
      {banner.advertiser && <span className="banner-ad">Quảng cáo · <span data-no-i18n>{banner.advertiser}</span></span>}
    </>
  );

  const props = { ref, onClick, tabIndex, draggable: false, className: `banner banner-${variant}${image ? ' has-img' : ''}${image && showText ? ' scrim' : ''} tone-${banner.art || 'rocket'}` };
  if (!banner.link_url) return <div {...props} onClick={undefined}>{body}</div>;
  return banner.link_url.startsWith('/') ? (
    <Link {...props} to={banner.link_url}>{body}</Link>
  ) : (
    <a {...props} href={banner.link_url} target="_blank" rel="noopener noreferrer sponsored">{body}</a>
  );
};

export default Banner;
