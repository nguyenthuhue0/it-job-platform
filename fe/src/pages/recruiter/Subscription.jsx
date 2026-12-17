import PlanBanner from '@/components/recruiter/PlanBanner';
import PlanUsageCard from '@/components/recruiter/PlanUsageCard';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import usePlanUsage, { refreshPlanUsage } from '@/hooks/usePlanUsage';
import recruiterService from '@/services/recruiterService';
import servicePlanService from '@/services/servicePlanService';
import { formatVND } from '@/utils/checkout';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'react-toastify';
import { confirmDialog } from '@/components/ui/confirm';

const SUB_STATUS = {
  active: ['Đang hoạt động', 'bg-green-100 text-green-800'],
  pending: ['Chờ duyệt', 'bg-orange-100 text-orange-800'],
  expired: ['Đã hết hạn', 'bg-red-100 text-red-800'],
  cancelled: ['Đã kết thúc', 'bg-gray-100 text-gray-700'],
};
const PAY_STATUS = {
  pending: ['Chưa thanh toán', 'bg-yellow-100 text-yellow-800'],
  processing: ['Chờ Admin duyệt', 'bg-orange-100 text-orange-800'],
  completed: ['Đã duyệt', 'bg-green-100 text-green-800'],
  failed: ['Bị từ chối', 'bg-red-100 text-red-800'],
  cancelled: ['Đã hủy', 'bg-gray-100 text-gray-700'],
  refunded: ['Đã hoàn tiền', 'bg-blue-100 text-blue-800'],
};

const Badge = ({ map, value }) => {
  const [label, tone] = map[value] || [value, 'bg-gray-100 text-gray-700'];
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold ${tone}`}>{label}</span>;
};
const date = (d) => (d ? new Date(d).toLocaleDateString('vi-VN') : '—');

const Table = ({ title, head, empty, children }) => (
  <div className="rounded-lg bg-white p-6 shadow">
    <h2 className="mb-4 text-lg font-bold text-gray-900">{title}</h2>
    {children.length ? (
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-gray-200 text-sm">
          <thead className="bg-gray-50">
            <tr>{head.map((h) => <th key={h} className="px-4 py-3 text-left text-xs font-medium uppercase text-gray-500">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-gray-200">{children}</tbody>
        </table>
      </div>
    ) : (
      <p className="text-sm text-gray-500">{empty}</p>
    )}
  </div>
);

const RecruiterSubscription = () => {
  const { usage } = usePlanUsage();
  const [history, setHistory] = useState([]);
  const [payments, setPayments] = useState([]);
  const [cancelling, setCancelling] = useState(false);

  const load = useCallback(async () => {
    const [subs, pays] = await Promise.allSettled([servicePlanService.getRecruiterSubscriptions(), servicePlanService.getPayments()]);
    if (subs.status === 'fulfilled') setHistory(subs.value?.data || []);
    if (pays.status === 'fulfilled') setPayments(pays.value?.data || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['payment', 'subscription'], load);

  const cancelPlan = async () => {
    if (!(await confirmDialog(`Hủy gói ${usage.plan.name}? Tài khoản trở về gói Miễn phí NGAY LẬP TỨC và không được hoàn tiền số ngày còn lại.`, { ok: 'Hủy gói', tone: 'danger' }))) return;
    try {
      setCancelling(true);
      const res = await recruiterService.cancelSubscription('Nhà tuyển dụng hủy gói');
      await Promise.all([load(), refreshPlanUsage()]);
      toast.success(res?.message || 'Đã hủy gói');
    } catch (error) {
      toast.error(error.message || 'Không thể hủy gói');
    } finally {
      setCancelling(false);
    }
  };

  // orders that were opened but never paid are only noise in the plan history
  const plans = history.filter((s) => s.activated_at || ['active', 'expired'].includes(s.subscription_status) || s.payment_status === 'paid');

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Gói của tôi</h1>
          <p className="mt-1 text-sm text-gray-600">Gói đang dùng, hạn mức còn lại và lịch sử thanh toán</p>
        </div>
        {usage?.has_subscription && (
          <button onClick={cancelPlan} disabled={cancelling} className="px-4 py-2 text-sm font-medium text-red-600 hover:text-red-700 disabled:opacity-50">
            {cancelling ? 'Đang hủy...' : 'Hủy gói'}
          </button>
        )}
      </div>

      <PlanUsageCard />

      <PlanBanner />

      <Table title="Lịch sử gói" head={['Gói', 'Bắt đầu', 'Hết hạn', 'Trạng thái', 'Giá']} empty="Bạn chưa dùng gói trả phí nào.">
        {plans.map((s) => (
          <tr key={s._id}>
            <td className="px-4 py-3 font-medium text-gray-900">{s.plan_name || s.service_plan_id?.name || '—'}</td>
            <td className="px-4 py-3">{date(s.start_date)}</td>
            <td className="px-4 py-3">{date(s.end_date)}</td>
            <td className="px-4 py-3">
              <Badge map={SUB_STATUS} value={s.subscription_status} />
              {s.cancellation_reason && s.subscription_status === 'cancelled' && <p className="mt-1 text-xs text-gray-500">{s.cancellation_reason}</p>}
            </td>
            <td className="px-4 py-3">{formatVND(s.price)}</td>
          </tr>
        ))}
      </Table>

      <Table title="Lịch sử thanh toán" head={['Ngày', 'Gói', 'Số tiền', 'Trạng thái', 'Mã đơn']} empty="Chưa có giao dịch nào.">
        {payments.map((p) => (
          <tr key={p._id}>
            <td className="px-4 py-3">{date(p.created_at)}</td>
            <td className="px-4 py-3 font-medium text-gray-900">{p.subscription_id?.service_plan_id?.name || '—'}</td>
            <td className="px-4 py-3">{formatVND(p.amount)}</td>
            <td className="px-4 py-3">
              <Badge map={PAY_STATUS} value={p.payment_status} />
              {p.failed_reason && <p className="mt-1 text-xs text-gray-500">{p.failed_reason}</p>}
            </td>
            <td className="px-4 py-3 font-mono text-xs">{p.gateway_response?.transaction_ref || p._id}</td>
          </tr>
        ))}
      </Table>

      <p className="text-sm text-gray-500">
        Muốn đổi gói? Xem <Link to="/recruiter/service-plans" className="text-blue-600 hover:underline">tất cả gói dịch vụ</Link>.
      </p>
    </div>
  );
};

export default RecruiterSubscription;
