import { useEffect, useRef, useSyncExternalStore } from 'react';
import { FiAlertTriangle, FiCheck, FiHelpCircle, FiTrash2 } from 'react-icons/fi';
import { t } from '@/i18n';
import { getConfirm, subscribeConfirm } from './confirm';

const ICONS = { danger: FiAlertTriangle, warning: FiAlertTriangle, success: FiCheck, primary: FiHelpCircle };

const Dialog = ({ request }) => {
  const ref = useRef(null);
  const cancelRef = useRef(null);
  const okRef = useRef(null);
  const inputRef = useRef(null);
  const { message, ok, tone, input, answer, close } = request;
  const isPrompt = input !== undefined;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog.open) dialog.showModal();
    // a destructive action must not be one accidental Enter away
    (inputRef.current || (tone === 'danger' ? cancelRef.current : okRef.current))?.focus();
    inputRef.current?.select();
    window.addEventListener('popstate', close);
    return () => window.removeEventListener('popstate', close);
  }, [tone, close]);

  const text = t(message); // translated as one sentence, then split
  const cut = isPrompt ? -1 : text.indexOf('?');
  const title = cut < 0 ? text : text.slice(0, cut + 1);
  const detail = cut < 0 ? '' : text.slice(cut + 1).trim();
  const Icon = tone === 'danger' && ok.startsWith('Xóa') ? FiTrash2 : ICONS[tone] || FiHelpCircle;

  return (
    <dialog
      ref={ref}
      className={`confirm confirm-${tone}`}
      aria-labelledby="confirm-title"
      aria-describedby={detail ? 'confirm-detail' : undefined}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={close}
      onMouseDown={(e) => e.target === ref.current && close()}
    >
      <form
        className="confirm-card"
        onSubmit={(e) => {
          e.preventDefault();
          answer(isPrompt ? inputRef.current.value.trim() : true);
        }}
      >
        <span className="confirm-icon">
          <Icon aria-hidden="true" />
        </span>
        <h2 id="confirm-title" data-no-i18n>{title}</h2>
        {detail && <p id="confirm-detail" data-no-i18n>{detail}</p>}
        {isPrompt && <textarea ref={inputRef} rows={3} defaultValue={t(input)} aria-labelledby="confirm-title" />}
        <div className="confirm-actions">
          <button ref={cancelRef} type="button" className="confirm-cancel" onClick={close}>Quay lại</button>
          <button ref={okRef} type="submit" className="confirm-ok">{ok}</button>
        </div>
      </form>
    </dialog>
  );
};

/** The site's confirmation box; opened with confirmDialog() / promptDialog(). */
const ConfirmDialog = () => {
  const request = useSyncExternalStore(subscribeConfirm, getConfirm);
  return request ? <Dialog key={request.n} request={request} /> : null;
};

export default ConfirmDialog;
