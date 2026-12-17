import { FiAlertTriangle, FiCheck, FiInfo, FiX } from 'react-icons/fi';
import { ToastContainer, cssTransition } from 'react-toastify';

const ICONS = { success: FiCheck, error: FiX, warning: FiAlertTriangle, info: FiInfo, default: FiInfo };
const motion = cssTransition({ enter: 'toast-in', exit: 'toast-out', collapseDuration: 220 });

const Icon = ({ type }) => {
  const Glyph = ICONS[type] || FiInfo;
  return (
    <span className="toast-icon">
      <Glyph aria-hidden="true" />
    </span>
  );
};

const Close = ({ closeToast }) => (
  <button type="button" className="toast-close" aria-label="Đóng" onClick={(e) => { e.stopPropagation(); closeToast(e); }}>
    <FiX aria-hidden="true" />
  </button>
);

/** The only toast container of the site (mounted once in App), styled in index.css under "toasts". */
const Toasts = () => (
  <ToastContainer
    className="toasts"
    position="top-right"
    autoClose={4000}
    limit={5}
    newestOnTop
    closeOnClick
    pauseOnHover
    draggable
    icon={Icon}
    closeButton={Close}
    transition={motion}
    aria-label="Thông báo"
  />
);

export default Toasts;
