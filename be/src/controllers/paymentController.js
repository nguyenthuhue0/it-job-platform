const Payment = require('../models/Payment');
const Recruiter = require('../models/Recruiter');
const momoService = require('../services/momoService');
const {
  CheckoutError, createPendingOrder, failPayment, markGatewayPaid, approvePayment, rejectPayment, refundPayment,
} = require('../services/subscriptionCheckout');

/** Demo gateway is on unless explicitly disabled (PAYMENT_DEMO_ENABLED=false), so local demos never depend on MoMo. */
const demoEnabled = () => String(process.env.PAYMENT_DEMO_ENABLED ?? 'true').toLowerCase() !== 'false';

const ownRecruiter = (req) => Recruiter.findOne({ user_id: req.user.id }).select('_id');

const sendCheckoutError = (res, next, error) => {
  if (error instanceof CheckoutError) {
    return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  }
  return next(error);
};

/** Ask MoMo for the real status of an order and apply it (used when the IPN cannot reach us, e.g. localhost). */
const syncMomoPayment = async (payment) => {
  const orderId = payment.gateway_response?.transaction_ref;
  const statusResult = await momoService.checkTransactionStatus(orderId, `${orderId}_${Date.now()}`);
  if (!statusResult.success) {
    return { ok: false, status: payment.payment_status, message: 'Không kiểm tra được trạng thái với MoMo', error: statusResult.error };
  }
  const { resultCode, message } = statusResult.data;
  const momoStatus = momoService.parseResultCode(resultCode);
  if (momoStatus === 'completed') {
    await markGatewayPaid(payment._id, { response_code: resultCode, response_message: message, raw: statusResult.data });
  } else if (momoStatus === 'failed' || momoStatus === 'cancelled') {
    await failPayment(payment._id, momoService.getResultMessage(resultCode), momoStatus);
  }
  return { ok: true, status: momoStatus, message, resultCode };
};


// @desc    Get all payments
// @route   GET /api/v1/payments
// @access  Private/Admin
exports.getPayments = async (req, res, next) => {
  try {
    let query = {};
    
    // Filter by recruiter if not admin
    if (req.user.role === 'recruiter') {
      const recruiter = await Recruiter.findOne({ user_id: req.user.id });
      if (!recruiter) return res.status(200).json({ success: true, count: 0, data: [] });
      query.recruiter_id = recruiter._id;
    } else if (req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Bạn không có quyền xem danh sách thanh toán' });
    }
    
    // Filter by status if provided
    if (req.query.payment_status) {
      query.payment_status = req.query.payment_status;
    }
    
    const payments = await Payment.find(query).
    populate('recruiter_id').
    
    sort('-created_at');
    
    res.status(200).json({
      success: true,
      count: payments.length,
      data: payments
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single payment
// @route   GET /api/v1/payments/:id
// @access  Private
exports.getPayment = async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }
    
    // Check authorization
    if (req.user.role !== 'admin') {
      const recruiter = await require('../models/Recruiter').findOne({ user_id: req.user.id });
      if (!recruiter || String(payment.recruiter_id?._id || payment.recruiter_id) !== recruiter._id.toString()) {
        return res.status(401).json({
          success: false,
          message: 'Not authorized to access this payment'
        });
      }
    }
    
    res.status(200).json({
      success: true,
      data: payment
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Payments are only created by the checkout flow (amount and status are decided by the server)
// @route   POST /api/v1/payments
exports.createPayment = async (req, res) =>
  res.status(400).json({ success: false, code: 'USE_CHECKOUT', message: 'Hãy chọn gói và thanh toán qua MoMo hoặc chuyển khoản QR.' });

// @desc    Update payment status
// @route   PUT /api/v1/payments/:id/status
// @access  Private/Admin
// @desc    Admin: approve (completed) / reject (failed|cancelled) / set another status
// @route   PUT /api/v1/payments/:id/status  and  PUT /api/v1/admin/payments/:id/status
exports.updatePaymentStatus = async (req, res, next) => {
  try {
    const { payment_status, failed_reason } = req.body;
    const existing = await Payment.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    // Approve / reject a plan purchase: goes through the checkout service (activation + notifications)
    if (existing.subscription_id && payment_status === 'completed') {
      const { payment, subscription } = await approvePayment(existing._id);
      return res.status(200).json({ success: true, message: 'Đã duyệt thanh toán và kích hoạt gói', data: { ...payment.toObject(), subscription } });
    }
    if (existing.subscription_id && ['failed', 'cancelled'].includes(payment_status)) {
      const payment = await rejectPayment(existing._id, failed_reason || 'Admin không xác nhận được khoản thanh toán');
      return res.status(200).json({ success: true, message: 'Đã từ chối thanh toán', data: payment });
    }

    return res.status(400).json({ success: false, message: 'Trạng thái không hợp lệ. Chỉ có thể duyệt, từ chối hoặc hoàn tiền.' });
  } catch (error) {
    if (error instanceof CheckoutError) return res.status(error.status).json({ success: false, message: error.message });
    next(error);
  }
};

// @desc    Process refund
// @route   PUT /api/v1/payments/:id/refund
// @access  Private/Admin
exports.processRefund = async (req, res, next) => {
  try {
    const payment = await refundPayment(req.params.id, { amount: req.body.refund_amount });
    res.status(200).json({ success: true, message: 'Đã hoàn tiền và thu hồi gói', data: payment });
  } catch (error) {
    sendCheckoutError(res, next, error);
  }
};

// @desc    Delete payment
// @route   DELETE /api/v1/payments/:id
// @access  Private/Admin
exports.deletePayment = async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }
    
    if (['processing', 'completed'].includes(payment.payment_status)) {
      return res.status(400).json({ success: false, message: 'Không thể xóa giao dịch đã có tiền. Hãy từ chối hoặc hoàn tiền.' });
    }
    await payment.deleteOne();
    
    res.status(200).json({
      success: true,
      data: {}
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create MoMo payment
// @route   POST /api/v1/payments/momo/create
// @access  Private/Recruiter
// @desc    Start a MoMo payment for a plan. The amount always comes from the plan, never from the client.
// @route   POST /api/v1/payments/momo/create   body: { plan_id }
exports.createMomoPayment = async (req, res, next) => {
  try {
    const recruiter = await ownRecruiter(req);
    if (!recruiter) return res.status(400).json({ success: false, message: 'Tài khoản không phải nhà tuyển dụng' });

    const orderId = `PAY_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
    const { plan, payment, amount } = await createPendingOrder({
      recruiterId: recruiter._id, planId: req.body.plan_id, method: 'momo', orderId,
    });

    const momoPayment = await momoService.createPayment({
      orderId,
      amount,
      orderInfo: `Thanh toan goi ${plan.name}`,
      extraData: { payment_id: payment._id.toString(), subscription_id: String(payment.subscription_id?._id || payment.subscription_id) },
    });

    if (!momoPayment.success || !momoPayment.data?.payUrl) {
      const reason = momoPayment.data?.message || momoPayment.error?.message ||
        (typeof momoPayment.error === 'string' && momoPayment.error.includes('403') ? 'MoMo từ chối kết nối (403)' : 'Không tạo được giao dịch MoMo');
      await failPayment(payment._id, reason);
      return res.status(502).json({
        success: false,
        code: 'MOMO_UNAVAILABLE',
        message: `Không kết nối được cổng MoMo: ${reason}.` + (demoEnabled() ? ' Bạn có thể chọn "Chuyển khoản ngân hàng (QR)".' : ''),
      });
    }

    payment.gateway_response.response_code = String(momoPayment.data.resultCode ?? '');
    payment.gateway_response.response_message = momoPayment.data.message;
    await payment.save();

    res.status(200).json({
      success: true,
      data: { payment_id: payment._id, order_id: orderId, payUrl: momoPayment.data.payUrl, qrCodeUrl: momoPayment.data.qrCodeUrl, deeplink: momoPayment.data.deeplink },
    });
  } catch (error) {
    sendCheckoutError(res, next, error);
  }
};

// @desc    Handle MoMo callback (IPN)
// @route   POST /api/v1/payments/momo/callback
// @access  Public
// @desc    MoMo IPN (server-to-server). Only reachable when the backend has a public URL.
// @route   POST /api/v1/payments/momo/callback
exports.handleMomoCallback = async (req, res, next) => {
  try {
    const data = req.body || {};
    if (!momoService.verifySignature(data)) {
      console.warn('[MoMo IPN] invalid signature for order', data.orderId);
      return res.status(400).json({ success: false, message: 'Invalid signature' });
    }
    const payment = await Payment.findOne({ 'gateway_response.transaction_ref': data.orderId, payment_method: 'momo' });
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found' });
    if (Number(data.amount) !== Number(payment.amount)) {
      console.warn('[MoMo IPN] amount mismatch', data.amount, payment.amount);
      return res.status(400).json({ success: false, message: 'Amount mismatch' });
    }

    const status = momoService.parseResultCode(data.resultCode);
    if (status === 'completed') {
      await markGatewayPaid(payment._id, {
        response_code: data.resultCode,
        response_message: data.message,
        raw: { ...data, transId: data.transId }, // keep transaction_ref = orderId for later queries
      });
    } else if (status === 'failed' || status === 'cancelled') {
      await failPayment(payment._id, momoService.getResultMessage(data.resultCode), status);
    }
    // MoMo expects HTTP 204/200 to stop retrying
    res.status(204).end();
  } catch (error) {
    console.error('MoMo Callback Error:', error);
    next(error);
  }
};

// @desc    Check MoMo payment status
// @route   GET /api/v1/payments/momo/:id/status
// @access  Private
exports.checkMomoPaymentStatus = async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }

    // Check authorization
    if (req.user.role !== 'admin') {
      const recruiter = await Recruiter.findOne({ user_id: req.user.id });
      if (!recruiter || String(payment.recruiter_id?._id || payment.recruiter_id) !== recruiter._id.toString()) {
        return res.status(401).json({
          success: false,
          message: 'Not authorized to access this payment'
        });
      }
    }

    if (payment.payment_method !== 'momo') {
      return res.status(400).json({
        success: false,
        message: 'This is not a MoMo payment'
      });
    }

    // goes through the same workflow as the IPN: money received -> waiting for admin approval
    const result = ['processing', 'completed'].includes(payment.payment_status)
      ? { ok: true, status: payment.payment_status }
      : await syncMomoPayment(payment);
    const fresh = await Payment.findById(payment._id);
    res.status(result.ok ? 200 : 502).json({
      success: result.ok,
      message: result.message,
      data: { payment_id: payment._id, status: fresh.payment_status },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Refund MoMo payment
// @route   POST /api/v1/payments/momo/:id/refund
// @access  Private/Admin
exports.refundMomoPayment = async (req, res, next) => {
  try {
    const { refund_amount, description } = req.body;
    
    const payment = await Payment.findById(req.params.id);
    
    if (!payment) {
      return res.status(404).json({
        success: false,
        message: 'Payment not found'
      });
    }

    if (payment.payment_method !== 'momo') {
      return res.status(400).json({
        success: false,
        message: 'This is not a MoMo payment'
      });
    }

    if (payment.payment_status !== 'completed') {
      return res.status(400).json({
        success: false,
        message: 'Can only refund completed payments'
      });
    }

    const orderId = payment.gateway_response?.transaction_ref;
    const transId = payment.gateway_response?.raw_response?.transId;

    if (!transId) {
      return res.status(400).json({
        success: false,
        message: 'Transaction ID not found'
      });
    }

    // Call MoMo refund API
    const refundResult = await momoService.refundTransaction({
      orderId: orderId,
      transId: transId,
      amount: refund_amount || payment.amount,
      description: description
    });

    if (!refundResult.success || refundResult.data.resultCode !== 0) {
      return res.status(400).json({
        success: false,
        message: 'Failed to process refund',
        error: refundResult.error || refundResult.data
      });
    }

    const updatedPayment = await refundPayment(payment._id, { amount: refund_amount, raw: refundResult.data });
    res.status(200).json({ success: true, data: updatedPayment, momo_response: refundResult.data });
  } catch (error) {
    sendCheckoutError(res, next, error);
  }
};

// @desc    Manually verify payment status (for testing/recovery)
// @route   POST /api/v1/payments/momo/:id/verify
// @access  Private
// @desc    Re-check a MoMo payment with MoMo and activate the plan if paid (owner or admin)
// @route   POST /api/v1/payments/momo/:id/verify
exports.verifyMomoPayment = async (req, res, next) => {
  try {
    const payment = await Payment.findById(req.params.id);
    if (!payment || payment.payment_method !== 'momo') {
      return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch MoMo' });
    }
    if (req.user.role !== 'admin') {
      const recruiter = await ownRecruiter(req);
      if (!recruiter || String(payment.recruiter_id?._id || payment.recruiter_id) !== recruiter._id.toString()) {
        return res.status(403).json({ success: false, message: 'Bạn không có quyền với giao dịch này' });
      }
    }
    const oldStatus = payment.payment_status;
    // already paid (waiting for admin, or approved): nothing to ask MoMo
    const result = ['processing', 'completed'].includes(payment.payment_status)
      ? { ok: true, status: payment.payment_status }
      : await syncMomoPayment(payment);
    if (result.status === 'completed' && oldStatus !== 'completed') {
      const fresh = await Payment.findById(payment._id);
      result.status = fresh.payment_status; // 'processing' when admin approval is required
    }

    res.status(result.ok ? 200 : 502).json({
      success: result.ok,
      message: result.message,
      data: { payment_id: payment._id, old_status: oldStatus, new_status: result.status },
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Verify by MoMo orderId (from the redirect URL ?orderId=...), owner only
// @route   POST /api/v1/payments/momo/verify-order   body: { orderId }
exports.verifyMomoByOrder = async (req, res, next) => {
  try {
    const recruiter = await ownRecruiter(req);
    const payment = recruiter && await Payment.findOne({
      'gateway_response.transaction_ref': req.body.orderId, payment_method: 'momo', recruiter_id: recruiter._id,
    });
    if (!payment) return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch MoMo' });
    req.params.id = payment._id.toString();
    return exports.verifyMomoPayment(req, res, next);
  } catch (error) {
    next(error);
  }
};

// @desc    Which payment methods are available right now
// @route   GET /api/v1/payments/methods
exports.getPaymentMethods = async (req, res) => {
  res.status(200).json({
    success: true,
    data: {
      momo: !!(process.env.MOMO_PARTNER_CODE && process.env.MOMO_SECRET_KEY),
      demo: demoEnabled(),
    },
  });
};

const QR_PAYMENT_TTL_MS = 15 * 60 * 1000; // QR transfer orders expire after 15 minutes

// ---------------------------------------------------------------------------
// Demo gateway: a simulated checkout page inside the app (PAYMENT_DEMO_ENABLED, default on).
// It goes through exactly the same order/activation logic as MoMo, only the "bank" is simulated.
// ---------------------------------------------------------------------------

// @route   POST /api/v1/payments/demo/create   body: { plan_id }
exports.createDemoPayment = async (req, res, next) => {
  try {
    if (!demoEnabled()) return res.status(403).json({ success: false, message: 'Phương thức chuyển khoản QR đang tạm ngưng' });
    const recruiter = await ownRecruiter(req);
    if (!recruiter) return res.status(400).json({ success: false, message: 'Tài khoản không phải nhà tuyển dụng' });
    // looks like a normal bank-transfer reference (also used as the transfer content)
    const orderId = `ITJ${Date.now().toString().slice(-8)}${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const { payment } = await createPendingOrder({ recruiterId: recruiter._id, planId: req.body.plan_id, method: 'demo', orderId });
    res.status(201).json({ success: true, data: { payment_id: payment._id, order_id: orderId, payUrl: `/payment/checkout/${payment._id}` } });
  } catch (error) {
    sendCheckoutError(res, next, error);
  }
};

const loadOwnDemoPayment = async (req) => {
  const recruiter = await ownRecruiter(req);
  if (!recruiter) return null;
  // subscription_id -> service_plan_id are populated by the Payment pre-find hook
  return Payment.findOne({ _id: req.params.id, recruiter_id: recruiter._id, payment_method: 'demo' });
};

// @route   GET /api/v1/payments/demo/:id   (checkout page data)
exports.getDemoPayment = async (req, res, next) => {
  try {
    const payment = await loadOwnDemoPayment(req);
    if (!payment) return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch' });
    const plan = payment.subscription_id?.service_plan_id;
    res.status(200).json({
      success: true,
      data: {
        payment_id: payment._id,
        order_id: payment.gateway_response?.transaction_ref,
        amount: payment.amount,
        status: payment.payment_status,
        created_at: payment.created_at,
        expires_at: new Date(new Date(payment.created_at).getTime() + QR_PAYMENT_TTL_MS),
        transfer_content: payment.gateway_response?.transaction_ref,
        plan: plan ? { name: plan.name, duration_days: plan.duration_days, features: plan.features } : null,
      },
    });
  } catch (error) {
    next(error);
  }
};

// @route   POST /api/v1/payments/demo/:id/complete   body: { result: 'success' | 'failed' | 'cancelled' }
exports.completeDemoPayment = async (req, res, next) => {
  try {
    if (!demoEnabled()) return res.status(403).json({ success: false, message: 'Phương thức chuyển khoản QR đang tạm ngưng' });
    const payment = await loadOwnDemoPayment(req);
    if (!payment) return res.status(404).json({ success: false, message: 'Không tìm thấy giao dịch' });
    if (payment.payment_status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Giao dịch đã được xử lý trước đó', data: { status: payment.payment_status } });
    }
    const result = req.body.result;
    if (result === 'success') {
      if (Date.now() > new Date(payment.created_at).getTime() + QR_PAYMENT_TTL_MS) {
        await failPayment(payment._id, 'Hết thời gian thanh toán', 'cancelled');
        return res.status(400).json({ success: false, message: 'Giao dịch đã hết hạn, vui lòng tạo giao dịch mới' });
      }
      await markGatewayPaid(payment._id, { response_code: 0, response_message: 'Khách hàng xác nhận đã chuyển khoản' });
    } else {
      const reason = result === 'expired' ? 'Hết thời gian thanh toán' : 'Khách hàng hủy giao dịch';
      await failPayment(payment._id, reason, 'cancelled');
    }
    const updated = await Payment.findById(payment._id);
    res.status(200).json({ success: true, data: { payment_id: updated._id, status: updated.payment_status } });
  } catch (error) {
    sendCheckoutError(res, next, error);
  }
};
