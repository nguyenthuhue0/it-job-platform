import usePlanUsage from '@/hooks/usePlanUsage';
import { startCheckout, formatVND } from '@/utils/checkout';
import { homePromoText, PROMO_KEYS, PROMO_LABEL } from '@/utils/homePromo';
import { confirmDialog } from '@/components/ui/confirm';
import PaymentMethodModal from '@/components/PaymentMethodModal';
import { useState } from 'react';
import { FiCheck, FiClock, FiX } from 'react-icons/fi';
import { useNavigate } from 'react-router';
import { toast } from 'react-toastify';

const UNLIMITED = 999;
const ROWS = [
  { key: 'job_posts_limit', text: (n) => `${n} tin tuyển dụng / tháng`, unlimited: 'Không giới hạn tin tuyển dụng', none: 'Đăng tin tuyển dụng' },
  { key: 'featured_jobs', text: (n) => `${n} tin nổi bật / tháng`, unlimited: 'Không giới hạn tin nổi bật', none: 'Tin nổi bật' },
  { key: 'cv_downloads', text: (n) => `${n} lượt tải CV / tháng`, unlimited: 'Không giới hạn lượt tải CV', none: 'Tải CV ứng viên' },
  { key: 'home_promo', promo: true }, // logo + banner on the home page, one line
  { key: 'candidate_search', label: 'Tìm kiếm ứng viên' },
  { key: 'advanced_analytics', label: 'Thống kê nâng cao' },
  { key: 'priority_support', label: 'Hỗ trợ ưu tiên' },
];

/** No free seat for one of the plan's home-page places (and the recruiter does not hold it already). */
const promoFull = (plan) =>
  PROMO_KEYS.some((key) => {
    const seat = plan.banner_seats?.[key];
    return seat && !seat.mine && !seat.left;
  });

const rowText = (row, value) => {
  if (row.label) return row.label;
  const n = Number(value || 0);
  if (n >= UNLIMITED) return row.unlimited;
  return n > 0 ? row.text(n) : row.none;
};

// what the main button says/does, decided by the server (plans[].action)
const ACTIONS = {
  current: { label: 'Gói hiện tại', disabled: true },
  included: { label: 'Đã bao gồm trong gói của bạn', disabled: true },
  downgrade: { label: 'Thấp hơn gói hiện tại', disabled: true },
  renew: { label: 'Gia hạn gói này' },
  upgrade: { label: 'Nâng cấp' },
  buy: { label: 'Mua gói này' },
};

/** Every plan, cheapest first, with the current one clearly marked. */
const PlanGrid = () => {
  const navigate = useNavigate();
  const { usage, loading, refresh } = usePlanUsage();
  const [selected, setSelected] = useState(null);
  const [paying, setPaying] = useState(false);

  if (loading && !usage) return <div className="h-96 animate-pulse rounded-xl bg-white shadow" />;
  if (!usage) {
    return (
      <div className="rounded-xl bg-white p-8 text-center shadow">
        <p className="mb-3 text-gray-600">Không tải được danh sách gói.</p>
        <button onClick={refresh} className="rounded-lg bg-blue-600 px-4 py-2 text-white">Thử lại</button>
      </div>
    );
  }

  const waiting = usage.pending_approvals?.[0];

  // no free home-page place: said before paying
  const choose = async (plan) => {
    if (promoFull(plan) && !(await confirmDialog(`Vẫn mua gói ${plan.name}? Quảng bá trên trang chủ của gói này đang tạm hết suất: phần quảng bá sẽ tự bật khi có suất trống, các quyền lợi khác dùng được ngay.`, { ok: 'Vẫn mua', tone: 'warning' }))) return;
    setSelected(plan);
  };

  const pay = async (method) => {
    try {
      setPaying(true);
      await startCheckout(selected, method, navigate);
    } catch (error) {
      toast.error(error.message || 'Có lỗi xảy ra khi thanh toán');
      refresh(); // e.g. another order is already waiting for approval
      setSelected(null);
    } finally {
      setPaying(false);
    }
  };

  return (
    <>
      <div className="grid grid-cols-1 gap-6 pt-3 sm:grid-cols-2 xl:grid-cols-4">
        {usage.plans.map((plan) => {
          const isCurrent = plan.action === 'current' || plan.action === 'renew';
          const isWaiting = waiting && String(waiting.plan_id) === String(plan._id);
          const action = ACTIONS[plan.action] || ACTIONS.buy;
          const disabled = action.disabled || !!waiting;
          return (
            <div
              key={plan._id}
              className={`relative flex flex-col rounded-xl border-2 bg-white p-6 shadow-sm ${
                isCurrent ? 'border-green-500 ring-2 ring-green-100' : plan.is_popular ? 'border-blue-500' : 'border-gray-200'
              }`}
            >
              {(isCurrent || plan.is_popular) && (
                <span
                  className={`absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-3 py-0.5 text-xs font-semibold text-white ${
                    isCurrent ? 'bg-green-600' : 'bg-blue-600'
                  }`}
                >
                  {isCurrent ? 'Gói đang dùng' : 'Phổ biến'}
                </span>
              )}
              <h3 className="text-xl font-bold text-gray-900">{plan.name}</h3>
              <p className="mt-1 min-h-10 text-sm text-gray-600">{plan.description}</p>
              <p className="mt-4">
                <span className="text-3xl font-bold text-gray-900">{Number(plan.price) ? formatVND(plan.price) : '0đ'}</span>
                {Number(plan.price) > 0 && <span className="text-sm text-gray-500"> / {plan.duration_days} ngày</span>}
              </p>

              <ul className="my-5 flex-1 space-y-2.5 text-sm">
                {ROWS.map((row) => {
                  if (row.promo) {
                    const promo = homePromoText(plan.features);
                    const full = promo && promoFull(plan);
                    return (
                      <li key={row.key} className={`flex items-start gap-2 ${promo ? 'text-gray-700' : 'text-gray-400'}`}>
                        {promo ? <FiCheck className="mt-0.5 shrink-0 text-green-600" /> : <FiX className="mt-0.5 shrink-0" />}
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>{promo ? <>{PROMO_LABEL}: <b className="font-semibold">{promo}</b></> : PROMO_LABEL}</span>
                          {full && <span className="whitespace-nowrap rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-semibold text-yellow-800">Tạm hết suất quảng bá</span>}
                        </span>
                      </li>
                    );
                  }
                  const value = plan.features?.[row.key];
                  const seat = plan.banner_seats?.[row.key];
                  const on = row.label ? !!value : Number(value || 0) > 0;
                  return (
                    <li key={row.key} className={`flex items-start gap-2 ${on ? 'text-gray-700' : 'text-gray-400'}`}>
                      {on ? <FiCheck className="mt-0.5 shrink-0 text-green-600" /> : <FiX className="mt-0.5 shrink-0" />}
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{rowText(row, value)}</span>
                        {seat && (
                          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${seat.mine || seat.left ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
                            {seat.mine ? 'Bạn đang giữ suất' : seat.left ? `Còn ${seat.left}/${seat.capacity} suất` : 'Hết suất'}
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>

              <button
                onClick={() => choose(plan)}
                disabled={disabled}
                title={!action.disabled && waiting ? 'Đang có một giao dịch chờ Admin duyệt' : undefined}
                className={`w-full rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors ${
                  isWaiting
                    ? 'bg-orange-100 text-orange-800'
                    : disabled
                      ? 'cursor-not-allowed bg-gray-100 text-gray-500'
                      : plan.action === 'renew'
                        ? 'bg-green-600 text-white hover:bg-green-700'
                        : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {isWaiting ? <span className="inline-flex items-center gap-1.5"><FiClock /> Đang chờ Admin duyệt</span> : action.label}
              </button>
            </div>
          );
        })}
      </div>

      <PaymentMethodModal
        show={!!selected}
        onClose={() => setSelected(null)}
        onConfirm={pay}
        planName={selected?.name || ''}
        amount={selected?.price || 0}
        loading={paying}
      />
    </>
  );
};

export default PlanGrid;
