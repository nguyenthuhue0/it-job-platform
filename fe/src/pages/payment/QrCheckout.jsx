import servicePlanService from '@/services/servicePlanService';
import { formatVND } from '@/utils/checkout';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FiAlertTriangle, FiCheck, FiClock, FiCopy, FiShield } from 'react-icons/fi';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'react-toastify';
import { confirmDialog } from '@/components/ui/confirm';

/**
 * Bank-transfer (QR) checkout page.
 * NOTE (dev): this is the simulated in-app gateway (payment_method 'demo', PAYMENT_DEMO_ENABLED).
 * No real bank is involved: "Tôi đã chuyển khoản" moves the order to "waiting for admin approval",
 * and the admin confirms the money in "Quản lý thanh toán". The QR only encodes the order reference
 * and amount (no bank account), so scanning it with a real banking app cannot send money anywhere.
 */
const pad = (n) => String(n).padStart(2, '0');

const CopyRow = ({ label, value, display }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available */
    }
  };
  return (
    <div className="flex items-center justify-between gap-3 py-2.5 border-b border-gray-100 last:border-0">
      <span className="text-sm text-gray-500">{label}</span>
      <span className="flex items-center gap-2 min-w-0">
        <span className="font-semibold text-gray-900 truncate">{display ?? value}</span>
        <button onClick={copy} className="text-gray-400 hover:text-blue-600 shrink-0" title="Sao chép">
          {copied ? <FiCheck className="text-green-600" /> : <FiCopy />}
        </button>
      </span>
    </div>
  );
};

const QrCheckout = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [left, setLeft] = useState(null); // seconds until the order expires
  const [processing, setProcessing] = useState(false);
  const finishedRef = useRef(false);

  useEffect(() => {
    servicePlanService
      .getDemoPayment(id)
      .then((res) => setOrder(res.data))
      .catch((e) => setError(e.message || 'Không tìm thấy giao dịch'));
  }, [id]);

  const finish = useCallback(
    async (result) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      try {
        setProcessing(true);
        await servicePlanService.completeDemoPayment(id, result);
      } catch (e) {
        if (result === 'success') {
          toast.error(e.message || 'Không xử lý được giao dịch');
          finishedRef.current = false;
          setProcessing(false);
          return;
        }
      }
      navigate(`/payment/success?gateway=qr&paymentId=${id}`, { replace: true });
    },
    [id, navigate]
  );

  // order already paid / cancelled -> show its result
  useEffect(() => {
    if (order && order.status !== 'pending') navigate(`/payment/success?gateway=qr&paymentId=${id}`, { replace: true });
  }, [order, id, navigate]);

  // countdown; the order is cancelled when it expires
  useEffect(() => {
    if (!order?.expires_at || order.status !== 'pending') return undefined;
    const tick = () => {
      const s = Math.max(0, Math.round((new Date(order.expires_at).getTime() - Date.now()) / 1000));
      setLeft(s);
      if (s === 0) finish('expired');
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [order, finish]);

  if (error) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-xl shadow p-8 max-w-md text-center">
          <FiAlertTriangle className="w-10 h-10 text-red-500 mx-auto mb-3" />
          <p className="text-gray-800 mb-4">{error}</p>
          <button onClick={() => navigate('/recruiter/service-plans')} className="px-4 py-2 rounded-lg bg-blue-600 text-white">Về trang gói dịch vụ</button>
        </div>
      </div>
    );
  }
  if (!order) return <div className="min-h-screen bg-gray-50 flex items-center justify-center text-gray-500">Đang tải thông tin thanh toán...</div>;

  if (order.status !== 'pending') return null; // already handled: the effect above redirects to the result

  const qrValue = `ITJOBS|${order.transfer_content}|${order.amount}|VND`;
  const urgent = left !== null && left < 120;

  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4">
      <div className="max-w-4xl mx-auto">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Thanh toán đơn hàng</h1>
          <p className="text-gray-600 mt-1">Quét mã QR bằng ứng dụng ngân hàng hoặc ví điện tử để thanh toán</p>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 overflow-hidden grid md:grid-cols-2">
          {/* order */}
          <div className="p-6 md:p-8 border-b md:border-b-0 md:border-r border-gray-100">
            <h2 className="text-lg font-semibold text-gray-900 mb-4">Thông tin đơn hàng</h2>
            <div className="rounded-xl bg-blue-50 p-4 mb-5">
              <p className="text-sm text-blue-700">Gói dịch vụ</p>
              <p className="text-xl font-bold text-blue-900">{order.plan?.name}</p>
              <p className="text-sm text-blue-700 mt-1">Thời hạn {order.plan?.duration_days} ngày</p>
            </div>
            <CopyRow label="Số tiền" value={order.amount} display={<span className="text-blue-700 text-lg">{formatVND(order.amount)}</span>} />
            <CopyRow label="Nội dung chuyển khoản" value={order.transfer_content} display={<span className="font-mono">{order.transfer_content}</span>} />
            <CopyRow label="Mã đơn hàng" value={order.order_id} display={<span className="font-mono text-sm">{order.order_id}</span>} />

            <div className="mt-6 text-sm text-gray-600 space-y-2">
              <p className="font-medium text-gray-900">Hướng dẫn thanh toán</p>
              <p>1. Mở ứng dụng ngân hàng hoặc ví điện tử, chọn <b>Quét mã QR</b>.</p>
              <p>2. Kiểm tra đúng <b>số tiền</b> và <b>nội dung chuyển khoản</b> rồi xác nhận.</p>
              <p>3. Sau khi chuyển khoản, bấm <b>“Tôi đã chuyển khoản”</b>. Gói được kích hoạt khi hệ thống xác nhận đã nhận tiền.</p>
            </div>
          </div>

          {/* QR */}
          <div className="p-6 md:p-8 flex flex-col items-center text-center">
            <div className={`flex items-center gap-2 text-sm font-medium mb-4 ${urgent ? 'text-red-600' : 'text-gray-700'}`}>
              <FiClock />
              Giao dịch hết hạn sau {left === null ? '--:--' : `${pad(Math.floor(left / 60))}:${pad(left % 60)}`}
            </div>
            <div className="p-4 rounded-2xl border-2 border-blue-100 bg-white shadow-sm">
              <QRCodeSVG value={qrValue} size={220} level="M" marginSize={1} />
            </div>
            <p className="mt-3 text-2xl font-bold text-gray-900">{formatVND(order.amount)}</p>
            <p className="text-sm text-gray-500">Nội dung: <span className="font-mono font-semibold text-gray-800">{order.transfer_content}</span></p>

            <div className="flex items-center gap-2 mt-4 text-sm text-gray-600">
              <span className="w-2 h-2 rounded-full bg-orange-400 animate-pulse" />
              Đang chờ thanh toán...
            </div>

            <div className="w-full mt-6 space-y-2">
              <button
                disabled={processing}
                onClick={() => finish('success')}
                className="w-full py-3 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-60"
              >
                {processing ? 'Đang xác nhận...' : 'Tôi đã chuyển khoản'}
              </button>
              <button
                disabled={processing}
                onClick={async () => { if (await confirmDialog('Hủy giao dịch này?', { ok: 'Hủy giao dịch', tone: 'danger' })) finish('cancelled'); }}
                className="w-full py-2.5 rounded-lg border border-gray-300 text-gray-700 font-medium hover:bg-gray-50 disabled:opacity-60"
              >
                Hủy giao dịch
              </button>
            </div>
            <p className="flex items-center justify-center gap-1 text-xs text-gray-400 mt-4"><FiShield /> Giao dịch được bảo mật</p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default QrCheckout;
