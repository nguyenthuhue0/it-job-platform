import servicePlanService from '@/services/servicePlanService';

/**
 * Start buying a plan. Used by every page that sells plans, so the flow is identical everywhere.
 * - after payment the order waits for an admin; the plan is only usable once approved
 * - 'momo': redirect to MoMo; the result page verifies the order with the server (works on localhost)
 * - 'demo': in-app simulated gateway (/payment/checkout/:id)
 * The server always prices the order from the plan; the client never sends an amount.
 *
 * @returns {Promise<{ type: 'redirect' }>}
 */
export async function startCheckout(plan, method, navigate) {
  if (!plan?._id) throw new Error('Chưa chọn gói dịch vụ');

  if (!Number(plan.price)) throw new Error('Gói Miễn phí được áp dụng sẵn, không cần mua');

  if (method === 'demo') {
    const res = await servicePlanService.createDemoPayment(plan._id);
    navigate(res.data.payUrl);
    return { type: 'redirect' };
  }

  if (method === 'momo') {
    const res = await servicePlanService.createMomoPayment({ plan_id: plan._id });
    const payUrl = res?.data?.payUrl;
    if (!payUrl) throw new Error('Không nhận được link thanh toán từ MoMo');
    try {
      localStorage.setItem(
        'pending_payment',
        JSON.stringify({ payment_id: res.data.payment_id, order_id: res.data.order_id, plan_name: plan.name, at: Date.now() })
      );
    } catch {
      /* the result page can still verify by orderId from the MoMo redirect URL */
    }
    window.location.href = payUrl;
    return { type: 'redirect' };
  }

  throw new Error('Phương thức thanh toán chưa được hỗ trợ');
}

export const formatVND = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;
