import useLiveRefresh from '@/hooks/useLiveRefresh';
import { refreshPlanUsage } from '@/hooks/usePlanUsage';
import useRealtime from '@/hooks/useRealtime';
import servicePlanService from '@/services/servicePlanService';
import { formatVND } from '@/utils/checkout';
import { useEffect, useState } from 'react';
import { FiCheckCircle, FiClock, FiRefreshCw, FiXCircle } from 'react-icons/fi';
import { useNavigate, useSearchParams } from 'react-router';

/**
 * Landing page after a payment.
 * - Demo gateway:  /payment/success?gateway=demo&paymentId=...
 * - MoMo redirect: /payment/success?orderId=...&resultCode=...  (MoMo appends these)
 * For MoMo the server is asked to verify the order with MoMo and activate the plan, so it also works on
 * localhost where MoMo's server-to-server IPN cannot reach the backend.
 */
const readPending = () => {
  try {
    return JSON.parse(localStorage.getItem('pending_payment') || 'null');
  } catch {
    return null;
  }
};

const PaymentResult = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [state, setState] = useState({ status: 'checking' }); // checking | completed | pending | failed | cancelled | error
  const [attempt, setAttempt] = useState(0);

  // this page has no layout: listen here, so "waiting for admin" turns into the result as soon as the admin decides
  useRealtime();
  useLiveRefresh(['admin/payments', 'admin/subscriptions'], () => {
    if (['processing', 'pending'].includes(state.status)) setAttempt((a) => a + 1);
  });

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      try {
        if (['qr', 'demo'].includes(params.get('gateway'))) {
          const res = await servicePlanService.getDemoPayment(params.get('paymentId'));
          const d = res.data;
          if (!cancelled) setState({ status: d.status, planName: d.plan?.name, amount: d.amount, orderId: d.order_id, gateway: 'Chuyển khoản QR' });
          if (['completed', 'processing'].includes(d.status)) refreshPlanUsage();
          return;
        }

        // MoMo
        const pending = readPending();
        const orderId = params.get('orderId') || pending?.order_id;
        let res;
        if (orderId) res = await servicePlanService.verifyMomoOrder(orderId);
        else if (pending?.payment_id) res = await servicePlanService.verifyMomoPayment(pending.payment_id);
        else throw new Error('Không tìm thấy thông tin giao dịch');

        const status = res?.data?.new_status || 'pending';
        if (!cancelled) {
          setState({
            status,
            planName: pending?.plan_name,
            amount: params.get('amount') || null,
            orderId,
            gateway: 'MoMo',
            message: params.get('message') || res?.message,
          });
        }
        if (['completed', 'processing'].includes(status)) {
          refreshPlanUsage();
          try {
            localStorage.removeItem('pending_payment');
          } catch {
            /* ignore */
          }
        }
      } catch (e) {
        if (!cancelled) setState({ status: 'error', message: e.message || 'Không kiểm tra được giao dịch' });
      }
    };
    run();
    return () => {
      cancelled = true;
    };
  }, [params, attempt]);

  const { status } = state;
  const view = {
    checking: { icon: <FiRefreshCw className="w-14 h-14 text-blue-500 animate-spin" />, title: 'Đang xác nhận thanh toán...', tone: 'text-gray-900' },
    completed: { icon: <FiCheckCircle className="w-14 h-14 text-green-500" />, title: 'Thanh toán thành công!', tone: 'text-green-700' },
    processing: { icon: <FiClock className="w-14 h-14 text-orange-500" />, title: 'Đã thanh toán, đang chờ Admin duyệt', tone: 'text-orange-700' },
    pending: { icon: <FiClock className="w-14 h-14 text-yellow-500" />, title: 'Giao dịch đang chờ xử lý', tone: 'text-yellow-700' },
    cancelled: { icon: <FiXCircle className="w-14 h-14 text-gray-400" />, title: 'Bạn đã hủy thanh toán', tone: 'text-gray-700' },
    failed: { icon: <FiXCircle className="w-14 h-14 text-red-500" />, title: 'Thanh toán không thành công', tone: 'text-red-700' },
    error: { icon: <FiXCircle className="w-14 h-14 text-red-500" />, title: 'Không xác nhận được giao dịch', tone: 'text-red-700' },
  }[status] || { icon: <FiClock className="w-14 h-14 text-gray-400" />, title: status, tone: 'text-gray-700' };

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4 py-12">
      <div className="bg-white rounded-2xl shadow-lg max-w-lg w-full p-8 text-center">
        <div className="flex justify-center mb-4">{view.icon}</div>
        <h1 className={`text-2xl font-bold mb-2 ${view.tone}`}>{view.title}</h1>
        {status === 'completed' && (
          <p className="text-gray-600 mb-6">Gói <b>{state.planName}</b> đã được kích hoạt. Các tính năng và hạn mức mới có hiệu lực ngay.</p>
        )}
        {status === 'processing' && (
          <p className="text-gray-600 mb-6">
            Chúng tôi đã nhận thanh toán cho gói <b>{state.planName}</b>. Gói sẽ được kích hoạt ngay khi Admin xác nhận;
            bạn sẽ nhận được thông báo trên chuông. Gói hiện tại (nếu có) vẫn được dùng bình thường trong lúc chờ.
          </p>
        )}
        {status === 'pending' && (
          <p className="text-gray-600 mb-6">Cổng thanh toán chưa xác nhận giao dịch. Nếu bạn đã thanh toán, hãy bấm “Kiểm tra lại” sau ít phút.</p>
        )}
        {['failed', 'cancelled', 'error'].includes(status) && (
          <p className="text-gray-600 mb-6">{state.message || 'Gói hiện tại của bạn (nếu có) vẫn được giữ nguyên, bạn chưa bị trừ tiền.'}</p>
        )}

        {status !== 'checking' && status !== 'error' && (
          <dl className="text-sm text-left bg-gray-50 rounded-lg p-4 mb-6 space-y-2">
            {state.planName && <div className="flex justify-between"><dt className="text-gray-500">Gói dịch vụ</dt><dd className="font-medium">{state.planName}</dd></div>}
            {state.amount && <div className="flex justify-between"><dt className="text-gray-500">Số tiền</dt><dd className="font-medium">{formatVND(state.amount)}</dd></div>}
            {state.gateway && <div className="flex justify-between"><dt className="text-gray-500">Cổng thanh toán</dt><dd className="font-medium">{state.gateway}</dd></div>}
            {state.orderId && <div className="flex justify-between gap-4"><dt className="text-gray-500">Mã đơn</dt><dd className="font-mono text-xs break-all">{state.orderId}</dd></div>}
          </dl>
        )}

        <div className="flex flex-wrap justify-center gap-3">
          {['completed', 'processing'].includes(status) ? (
            <button onClick={() => navigate('/recruiter/subscription')} className="px-5 py-2.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700">Xem gói của tôi</button>
          ) : (
            <>
              {status === 'pending' && (
                <button onClick={() => { setState({ status: 'checking' }); setAttempt((a) => a + 1); }} className="px-5 py-2.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700">Kiểm tra lại</button>
              )}
              <button onClick={() => navigate('/recruiter/service-plans')} className="px-5 py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50">Chọn lại gói</button>
            </>
          )}
          <button onClick={() => navigate('/recruiter/dashboard')} className="px-5 py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50">Về trang tổng quan</button>
        </div>
      </div>
    </div>
  );
};

export default PaymentResult;
