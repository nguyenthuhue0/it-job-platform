import useLiveRefresh from '@/hooks/useLiveRefresh';
import adminService from '@/services/adminService';
import bannerService from '@/services/bannerService';
import { placeName, POSITION_NAMES } from '@/utils/homePromo';
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';

const POSITIONS = ['home_hero', 'top_brand'];
const FEATURE_OF = { home_hero: 'banner_top', top_brand: 'brand_top' };
const day = (d) => (d ? new Date(d).toLocaleDateString('vi-VN') : '');

const placeOf = (v) => (Number(v) >= 1 ? Math.min(Number(v), 2) : 0); // 3 (older plans) = standard place

/** The plans on sale that include this place, and whether nobody uses it at all. */
const usageOf = (slot, plans) => {
  const usedBy = plans.filter((p) => p.is_active && placeOf(p.features?.[FEATURE_OF[slot.position]]) === slot.place).map((p) => p.name);
  return { usedBy, idle: !usedBy.length && !slot.holding.length && !slot.waiting.length };
};

/** Standard place: no number to manage, companies listed in the order they appear on the home page. */
const StandardPlace = ({ slot, plans }) => {
  const { usedBy, idle } = usageOf(slot, plans);
  return (
      <div className={`rounded-xl border p-4 ${idle ? 'border-dashed border-gray-200 bg-gray-50' : 'border-gray-200'}`}>
        <div className="flex flex-wrap items-center gap-2">
          <b className="text-gray-900">{placeName(slot.position, slot.place)}</b>
          <span className="rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800">{`Không giới hạn · ${slot.holding.length} công ty`}</span>
        </div>
        <p className="mt-1 text-xs text-gray-500">
          {usedBy.length ? <>Có trong gói: <b className="text-gray-700" data-no-i18n>{usedBy.join(', ')}</b>. </> : 'Không gói nào đang bán quyền lợi này. '}
          Xếp sau vị trí đặc biệt, theo thứ tự thời gian mua gói.
        </p>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          {slot.holding.map((h) => (
            <li key={h.company_name + h.since}>
              <span className="flex justify-between gap-3">
                <span className="truncate text-gray-900" data-no-i18n>{h.company_name}</span>
                <span className="shrink-0 text-gray-500"><span>đến</span> <span data-no-i18n>{day(h.end_date)}</span></span>
              </span>
            </li>
          ))}
        </ol>
        {!slot.holding.length && <p className="mt-3 text-sm text-gray-500">Chưa có công ty nào</p>}
        {slot.pending > 0 && <p className="mt-3 text-sm text-yellow-800">{`${slot.pending} đơn đang chờ duyệt thanh toán`}</p>}
      </div>
  );
};

/** Special place of the highest plan: limited seats, the admin sets how many. */
const LimitedPlace = ({ slot, plans, onSaved }) => {
  const { usedBy, idle } = usageOf(slot, plans);
  const [value, setValue] = useState(String(slot.capacity));
  const [saving, setSaving] = useState(false);
  useEffect(() => setValue(String(slot.capacity)), [slot.capacity]);

  const save = async (e) => {
    e.preventDefault();
    try {
      setSaving(true);
      const res = await bannerService.setCapacity(slot.position, slot.place, Number(value));
      onSaved(res.data);
      toast.success(res.message);
    } catch (error) {
      setValue(String(slot.capacity));
      toast.error(error.message || 'Không thể cập nhật số suất');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`rounded-xl border p-4 ${idle ? 'border-dashed border-gray-200 bg-gray-50' : 'border-gray-200'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="text-gray-900">{placeName(slot.position, slot.place)}</b>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${slot.holding.length >= slot.capacity ? 'bg-yellow-100 text-yellow-800' : 'bg-green-100 text-green-800'}`}>
          {slot.holding.length >= slot.capacity ? `Hết suất (${slot.holding.length}/${slot.capacity})` : `Đã dùng ${slot.holding.length}/${slot.capacity} suất`}
        </span>
        <form onSubmit={save} className="ml-auto flex items-center gap-2">
          <input type="number" min={slot.holding.length} max={20} value={value} onChange={(e) => setValue(e.target.value)} aria-label={`Số suất ${placeName(slot.position, slot.place)}`} className="w-16 rounded-lg border border-gray-300 px-2 py-1.5 text-sm" required />
          <button type="submit" disabled={saving || value === String(slot.capacity)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-semibold text-gray-700 disabled:opacity-50">Lưu</button>
        </form>
      </div>
      <p className="mt-1 text-xs text-gray-500">
        {usedBy.length ? <>Có trong gói: <b className="text-gray-700" data-no-i18n>{usedBy.join(', ')}</b></> : 'Không gói nào đang bán quyền lợi này'}
      </p>
      <ul className="mt-3 space-y-1.5 text-sm">
        {slot.holding.map((h) => (
          <li key={h.company_name + h.since} className="flex justify-between gap-3">
            <span className="truncate text-gray-900" data-no-i18n>{h.company_name}</span>
            <span className="shrink-0 text-gray-500"><span>đến</span> <span data-no-i18n>{day(h.end_date)}</span></span>
          </li>
        ))}
        {!slot.holding.length && <li className="text-gray-500">Chưa có công ty giữ suất</li>}
      </ul>
      {slot.waiting.length > 0 && (
        <div className="mt-3 border-t border-gray-200 pt-3 text-sm">
          <p className="mb-1 font-semibold text-gray-700">Hàng chờ</p>
          <ol className="list-decimal space-y-1 pl-5 text-gray-700">
            {slot.waiting.map((w) => <li key={w.company_name + w.queued_at} data-no-i18n>{w.company_name}</li>)}
          </ol>
        </div>
      )}
      {slot.pending > 0 && <p className="mt-3 text-sm text-yellow-800">{`${slot.pending} đơn đang chờ duyệt thanh toán`}</p>}
    </div>
  );
};

const Place = (props) => (props.slot.unlimited ? <StandardPlace {...props} /> : <LimitedPlace {...props} />);

/**
 * Admin: how many companies each home-page place takes at the same time, who holds it and who is waiting.
 * Places are named like the "Quảng bá trên trang chủ" levels recruiters buy. `plans`: the service plans,
 * to say which plans include each place (loaded here when not given).
 */
const SeatManager = ({ plans: givenPlans }) => {
  const [slots, setSlots] = useState([]);
  const [ownPlans, setOwnPlans] = useState([]);
  const plans = givenPlans || ownPlans;
  const load = () => bannerService.slots().then((r) => setSlots(r.data || [])).catch(() => {});
  useEffect(() => {
    load();
    if (!givenPlans) adminService.getServicePlans().then((r) => setOwnPlans(r.data || [])).catch(() => {});
  }, [givenPlans]);
  useLiveRefresh(['/banners', 'payment', 'subscription', 'service-plan'], load);

  if (!slots.length) return null;
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm">
      <h2 className="font-bold text-gray-900">Số suất quảng bá trên trang chủ</h2>
      <p className="mb-4 mt-1 text-sm text-gray-600">
        Chỉ vị trí đặc biệt của gói cao nhất có giới hạn suất (Banner đầu tiên, Logo nổi bật). Hết suất thì công ty mua sau tạm hiển thị ở vị trí thường và tự lên khi có suất trống. Vị trí thường không giới hạn, xếp theo thứ tự thời gian mua gói.
      </p>
      <div className="space-y-5">
        {POSITIONS.map((position) => (
          <div key={position}>
            <h3 className="mb-2 text-sm font-semibold text-gray-700">{POSITION_NAMES[position]}</h3>
            <div className="grid gap-4 md:grid-cols-2">
              {slots.filter((s) => s.position === position).map((s) => <Place key={s.place} slot={s} plans={plans} onSaved={setSlots} />)}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
};

export default SeatManager;
