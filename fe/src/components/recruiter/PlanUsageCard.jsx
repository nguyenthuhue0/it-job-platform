import usePlanUsage, { planListText } from '@/hooks/usePlanUsage';
import { homePromoText, PROMO_KEYS, PROMO_LABEL } from '@/utils/homePromo';
import { FiAlertTriangle, FiCheckCircle, FiClock, FiLock, FiZap } from 'react-icons/fi';
import { Link } from 'react-router';

const barColor = (pct) => (pct >= 100 ? 'bg-red-500' : pct >= 80 ? 'bg-yellow-500' : 'bg-green-500');

/** Logo card + home-page banner of the current plan, as one line (same wording as the plan cards). */
const PromoRow = ({ brand, banner }) => {
  const text = homePromoText({ brand_top: brand?.limit, banner_top: banner?.limit });
  const waiting = (brand?.queue || 0) > 0 || (banner?.queue || 0) > 0;
  // cheapest plan that adds something: the logo first, then the banner
  const more = !text ? brand?.upgrade_plans : !banner?.enabled ? banner?.upgrade_plans : null;
  return (
    <div className="flex items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-gray-900">{PROMO_LABEL}</p>
        {text && <p className="text-xs text-gray-600 mt-0.5">{text}</p>}
        {more?.length > 0 && <p className="text-xs text-gray-500 mt-0.5">{text ? 'Thêm banner trang chủ từ gói' : 'Cần gói'}: {planListText(more)}</p>}
        {banner?.enabled && <Link to="/recruiter/subscription#home_hero" className="text-xs font-semibold text-blue-700">Thiết lập banner</Link>}
      </div>
      {waiting ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-yellow-800 bg-yellow-100 px-2 py-1 rounded-full shrink-0"><FiClock /> Chờ suất trống</span>
      ) : text ? (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-50 px-2 py-1 rounded-full shrink-0"><FiCheckCircle /> Đã có</span>
      ) : (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded-full shrink-0"><FiLock /> Chưa có</span>
      )}
    </div>
  );
};

const FeatureRow = ({ f }) => {
  const upgrade = f.upgrade_plans?.length ? planListText(f.upgrade_plans) : '';

  if (f.type === 'flag' || f.type === 'rank') {
    return (
      <div className="flex items-start justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900">{f.label}</p>
          {(!f.enabled || f.type === 'rank') && upgrade && <p className="text-xs text-gray-500 mt-0.5">Cần gói: {upgrade}</p>}
          {f.type === 'rank' && f.enabled && <Link to={`/recruiter/subscription#${f.key === 'brand_top' ? 'top_brand' : 'home_hero'}`} className="text-xs font-semibold text-blue-700">Thiết lập banner</Link>}
        </div>
        {f.type === 'rank' && f.queue > 0 ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-yellow-800 bg-yellow-100 px-2 py-1 rounded-full shrink-0"><FiClock /> {`Chờ suất Top ${f.limit}`}</span>
        ) : f.enabled ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700 bg-green-50 px-2 py-1 rounded-full shrink-0"><FiCheckCircle /> {f.type === 'rank' ? `Top ${f.limit}` : 'Đã có'}</span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded-full shrink-0"><FiLock /> Chưa có</span>
        )}
      </div>
    );
  }

  // numeric quota
  if (!f.enabled) {
    return (
      <div className="flex items-start justify-between gap-3 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-gray-900">{f.label}</p>
          {upgrade && <p className="text-xs text-gray-500 mt-0.5">Cần gói: {upgrade}</p>}
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-600 bg-gray-100 px-2 py-1 rounded-full shrink-0"><FiLock /> Chưa có</span>
      </div>
    );
  }
  const pct = f.limit > 0 ? Math.min(100, Math.round(((f.used || 0) / f.limit) * 100)) : 0;
  return (
    <div className="py-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-gray-900">{f.label}</p>
        <p className={`text-sm font-semibold ${f.exceeded ? 'text-red-600' : 'text-gray-900'}`}>
          {f.unlimited ? `Đã dùng ${f.used ?? 0} · Không giới hạn` : `${f.used ?? 0}/${f.limit} ${f.unit}`}
        </p>
      </div>
      {!f.unlimited && (
        <div className="h-2 bg-gray-100 rounded-full overflow-hidden mt-2">
          <div className={`h-full rounded-full ${barColor(pct)}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {f.exceeded && (
        <p className="text-xs text-red-600 mt-1.5 flex items-start gap-1">
          <FiAlertTriangle className="mt-0.5 shrink-0" />
          <span>
            Đã dùng hết hạn mức.
            {f.key === 'job_posts_limit' && ' Bạn không thể đăng thêm tin trong chu kỳ này.'}
            {upgrade && <> Nâng cấp: <b>{upgrade}</b>.</>}
          </span>
        </p>
      )}
    </div>
  );
};

/**
 * Current plan + every plan-controlled feature with usage and "which plan unlocks it".
 * @param {string[]} [only] limit to these feature keys (e.g. ['job_posts_limit'] on the create-job page)
 * @param {boolean} [compact] smaller header, used on dashboard / create job
 */
const PlanUsageCard = ({ only, compact = false }) => {
  const { usage, loading } = usePlanUsage();

  if (loading && !usage) {
    return <div className="bg-white rounded-lg shadow p-6 animate-pulse h-32" />;
  }
  if (!usage) return null;

  const features = only ? usage.features.filter((f) => only.includes(f.key)) : usage.features;
  const sub = usage.subscription;
  // brand_top + banner_top are shown together as one "Quảng bá trên trang chủ" row, where banner_top was
  const promo = Object.fromEntries(features.filter((f) => PROMO_KEYS.includes(f.key)).map((f) => [f.key, f]));
  const rows = features.filter((f) => f.key !== 'brand_top');

  return (
    <div className="bg-white rounded-lg shadow p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
        <div>
          <p className={`${compact ? 'text-base' : 'text-lg'} font-semibold text-gray-900`}>
            Gói hiện tại: <span className="text-blue-700">{usage.plan.name}</span>
          </p>
          <p className="text-sm text-gray-500">
            {sub
              ? `Còn ${sub.days_remaining} ngày · hết hạn ${new Date(sub.end_date).toLocaleDateString('vi-VN')}`
              : 'Bạn đang dùng hạn mức miễn phí. Mua gói để mở thêm tính năng.'}
          </p>
          {usage.period && (
            <p className="text-xs text-gray-500 mt-1">
              Chu kỳ hạn mức: {new Date(usage.period.start).toLocaleDateString('vi-VN')} – {new Date(usage.period.end).toLocaleDateString('vi-VN')}
            </p>
          )}
        </div>
        <Link to="/recruiter/service-plans" className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700">
          <FiZap /> {sub ? 'Nâng cấp / gia hạn' : 'Xem gói dịch vụ'}
        </Link>
      </div>
      {usage.pending_approvals?.length > 0 && (
        <div className="my-3 rounded-lg border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-800">
          {usage.pending_approvals.map((p) => (
            <p key={p.payment_id}>
              ⏳ Gói <b>{p.plan_name || 'mới'}</b> ({Number(p.amount).toLocaleString('vi-VN')}đ) đã thanh toán và <b>đang chờ Admin duyệt</b>.
              Gói sẽ tự kích hoạt khi được duyệt.
            </p>
          ))}
        </div>
      )}
      <div className={`divide-y divide-gray-100 ${compact ? '' : 'grid md:grid-cols-2 md:divide-y-0 md:gap-x-8'}`}>
        {rows.map((f) => (
          <div key={f.key} className={compact ? '' : 'md:border-b md:border-gray-100'}>
            {f.key === 'banner_top' ? <PromoRow brand={promo.brand_top} banner={promo.banner_top} /> : <FeatureRow f={f} />}
          </div>
        ))}
        {!rows.some((f) => f.key === 'banner_top') && promo.brand_top && (
          <div className={compact ? '' : 'md:border-b md:border-gray-100'}>
            <PromoRow brand={promo.brand_top} banner={null} />
          </div>
        )}
      </div>
    </div>
  );
};

export default PlanUsageCard;
