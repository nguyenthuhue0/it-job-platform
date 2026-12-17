/**
 * Plan purchase workflow. Order states (Payment.payment_status):
 *
 *   pending ──gateway confirms──> processing ──admin approves──> completed ──admin refunds──> refunded
 *      └─ user cancels / expires ─> cancelled      └─ admin rejects ──> failed
 *
 * - The plan is ONLY usable after an admin approves. Until then the recruiter keeps the current plan.
 * - Prices and features always come from the server-side plan, and are snapshotted into the subscription.
 * - One order may wait for approval at a time; buying a lower plan while a higher one is active is refused.
 * - Upgrade: replaces the current plan immediately. Renewal (same plan): days are added to the current end date.
 */
const Payment = require('../models/Payment');
const RecruiterSubscription = require('../models/RecruiterSubscription');
const ServicePlan = require('../models/ServicePlan');

const Recruiter = require('../models/Recruiter');
const { notifyAdmins, notifyUser } = require('../utils/notify');
const { getEntitlement, planAction } = require('../utils/planFeatures');

const MIN_GATEWAY_AMOUNT = 1000; // MoMo rejects amounts below 1,000 VND

/** Gateway success does not grant the plan until an admin confirms the money arrived (default on). */
const requiresAdminApproval = () => String(process.env.PAYMENT_REQUIRE_ADMIN_APPROVAL ?? 'true').toLowerCase() !== 'false';

// Payment has a pre-find hook that populates subscription_id / recruiter_id; always work with the raw id.
const idOf = (v) => (v && v._id ? v._id : v);

class CheckoutError extends Error {
  constructor(message, status = 400, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const addDays = (date, days) => new Date(new Date(date).getTime() + days * 86400000);

const assertCanBuy = async (recruiterId, plan) => {
  const ent = await getEntitlement(recruiterId);
  if (planAction(plan, ent) === 'downgrade') {
    throw new CheckoutError(
      `Bạn đang dùng gói ${ent.plan.name} (cao hơn). Gói ${plan.name} chỉ có thể mua sau khi gói hiện tại hết hạn ngày ` +
        `${ent.sub.end_date.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}.`,
      409, 'DOWNGRADE_NOT_ALLOWED'
    );
  }
  return ent;
};

const closeSubscription = (subscriptionId, reason) =>
  RecruiterSubscription.updateOne(
    { _id: subscriptionId, subscription_status: 'pending' },
    { $set: { payment_status: 'failed', subscription_status: 'cancelled', cancelled_at: new Date(), cancellation_reason: reason } }
  );

const createPendingOrder = async ({ recruiterId, planId, method, orderId }) => {
  const plan = await ServicePlan.findById(planId);
  if (!plan || !plan.is_active) throw new CheckoutError('Gói dịch vụ không tồn tại hoặc đã ngừng bán', 404);
  const amount = Number(plan.price || 0);
  if (amount <= 0) throw new CheckoutError('Gói miễn phí được áp dụng sẵn, không cần mua');
  if (amount < MIN_GATEWAY_AMOUNT) throw new CheckoutError(`Số tiền tối thiểu là ${MIN_GATEWAY_AMOUNT.toLocaleString('vi-VN')}đ`);

  const waiting = await Payment.findOne({ recruiter_id: recruiterId, payment_status: 'processing' });
  if (waiting) {
    throw new CheckoutError(
      `Bạn đã thanh toán gói ${waiting.subscription_id?.service_plan_id?.name || ''} và đang chờ Admin duyệt. Vui lòng chờ kết quả trước khi mua gói khác.`,
      409, 'PENDING_APPROVAL'
    );
  }
  await assertCanBuy(recruiterId, plan);

  // a new order replaces older ones that were never paid
  const stale = await Payment.find({ recruiter_id: recruiterId, payment_status: 'pending' });
  for (const p of stale) await failPayment(p._id, 'Được thay bằng đơn hàng mới', 'cancelled');

  const now = new Date();
  const days = plan.duration_days || 30;
  const subscription = await RecruiterSubscription.create({
    recruiter_id: recruiterId,
    service_plan_id: plan._id,
    subscription_status: 'pending',
    payment_status: 'pending',
    start_date: now, // start/end are set for real on approval
    end_date: addDays(now, days),
    price: amount,
    plan_name: plan.name,
    plan_type: plan.plan_type,
    features: plan.features?.toObject ? plan.features.toObject() : plan.features,
    duration_days: days,
  });

  const payment = await Payment.create({
    recruiter_id: recruiterId,
    subscription_id: subscription._id,
    amount,
    payment_method: method,
    payment_status: 'pending',
    gateway_response: { gateway: method, transaction_ref: orderId },
  });

  subscription.payment_id = payment._id;
  await subscription.save();
  return { plan, subscription, payment, amount };
};

/** Turn a paid subscription on. Upgrade = replace now; same plan still active = add the days. Idempotent. */
const activateSubscription = async (subscriptionId) => {
  const subscription = await RecruiterSubscription.findById(subscriptionId).populate('service_plan_id');
  if (!subscription) throw new CheckoutError('Không tìm thấy gói đăng ký của giao dịch', 404);
  if (subscription.subscription_status === 'active' && subscription.payment_status === 'paid') return subscription;

  const now = new Date();
  const days = subscription.duration_days || subscription.service_plan_id?.duration_days || 30;
  const current = await RecruiterSubscription.findOne({
    recruiter_id: subscription.recruiter_id,
    _id: { $ne: subscription._id },
    subscription_status: 'active',
    payment_status: 'paid',
    end_date: { $gt: now },
  }).sort({ end_date: -1 });
  const renew = !!current && String(current.service_plan_id) === String(idOf(subscription.service_plan_id));

  subscription.kind = renew ? 'renew' : 'new';
  subscription.replaced_subscription_id = current?._id || null;
  subscription.start_date = now;
  subscription.end_date = addDays(renew ? current.end_date : now, days);
  subscription.quota_scope = renew ? current.quota_scope || String(current._id) : String(subscription._id);
  subscription.quota_anchor = renew ? current.quota_anchor || current.start_date : now;
  subscription.subscription_status = 'active';
  subscription.payment_status = 'paid';
  subscription.activated_at = now;
  subscription.cancelled_at = undefined;
  subscription.cancellation_reason = undefined;
  await subscription.save();

  await RecruiterSubscription.updateMany(
    { recruiter_id: subscription.recruiter_id, _id: { $ne: subscription._id }, subscription_status: 'active' },
    {
      $set: {
        subscription_status: 'cancelled', cancelled_at: now,
        cancellation_reason: renew ? 'Đã gia hạn' : `Được thay bằng gói ${subscription.plan_name || ''}`.trim(),
      },
    }
  );
  return subscription;
};

/** Confirm the payment and activate its plan. Safe to call twice / concurrently. */
const completePayment = async (paymentId, gatewayData = {}) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new CheckoutError('Không tìm thấy giao dịch', 404);
  if (payment.payment_status === 'completed') {
    return { payment, subscription: await RecruiterSubscription.findById(idOf(payment.subscription_id)), changed: false };
  }
  if (!['pending', 'processing'].includes(payment.payment_status)) {
    throw new CheckoutError('Giao dịch đã đóng (bị từ chối, hủy hoặc hoàn tiền) nên không thể duyệt', 409);
  }

  const subscriptionId = idOf(payment.subscription_id);
  const pendingSub = await RecruiterSubscription.findById(subscriptionId).populate('service_plan_id');
  if (!pendingSub) throw new CheckoutError('Không tìm thấy gói đăng ký của giao dịch', 404);
  if (pendingSub.service_plan_id) {
    await assertCanBuy(pendingSub.recruiter_id, {
      _id: pendingSub.service_plan_id._id, name: pendingSub.plan_name || pendingSub.service_plan_id.name, price: pendingSub.price,
    });
  }

  // claim: only one request can move the payment to completed
  const set = { payment_status: 'completed', processed_at: new Date() };
  if (gatewayData.response_code !== undefined) set['gateway_response.response_code'] = String(gatewayData.response_code);
  if (gatewayData.response_message) set['gateway_response.response_message'] = gatewayData.response_message;
  if (gatewayData.raw) set['gateway_response.raw_response'] = gatewayData.raw;
  const claimed = await Payment.findOneAndUpdate({ _id: paymentId, payment_status: payment.payment_status }, { $set: set }, { new: true });
  if (!claimed) throw new CheckoutError('Giao dịch vừa được xử lý bởi người khác, vui lòng tải lại danh sách', 409);

  try {
    const subscription = await activateSubscription(subscriptionId);
    return { payment: claimed, subscription, changed: true };
  } catch (e) {
    await Payment.updateOne({ _id: paymentId }, { $set: { payment_status: payment.payment_status, processed_at: null } });
    throw e;
  }
};

/** User cancelled / order expired / gateway refused. A payment already received by the gateway is never touched. */
const failPayment = async (paymentId, reason = 'Thanh toán không thành công', status = 'failed') => {
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, payment_status: 'pending' },
    { $set: { payment_status: status, failed_reason: reason } }, // failed | cancelled
    { new: true }
  );
  if (!payment) return Payment.findById(paymentId);
  await closeSubscription(idOf(payment.subscription_id), reason);
  return payment;
};


const vnd = (n) => `${Number(n || 0).toLocaleString('vi-VN')}đ`;

/** Who to notify about a payment: the recruiter's user + company/plan names for the message. */
const paymentContext = async (payment) => {
  const recruiter = await Recruiter.findById(idOf(payment.recruiter_id)).select('user_id company_name').lean();
  const sub = await RecruiterSubscription.findById(idOf(payment.subscription_id)).populate('service_plan_id', 'name').lean();
  return {
    recruiterUserId: recruiter?.user_id,
    company: recruiter?.company_name || 'Nhà tuyển dụng',
    planName: sub?.service_plan_id?.name || 'gói dịch vụ',
  };
};

/**
 * The gateway (MoMo / demo) reports the money as paid.
 * With admin approval (default): payment -> 'processing' ("chờ Admin duyệt"), subscription stays pending,
 * admins and the recruiter are notified. Without approval: activate immediately.
 */
const markGatewayPaid = async (paymentId, gatewayData = {}) => {
  if (!requiresAdminApproval()) return completePayment(paymentId, gatewayData);

  const set = { payment_status: 'processing' };
  if (gatewayData.response_code !== undefined) set['gateway_response.response_code'] = String(gatewayData.response_code);
  if (gatewayData.response_message) set['gateway_response.response_message'] = gatewayData.response_message;
  if (gatewayData.raw) set['gateway_response.raw_response'] = gatewayData.raw;
  // 'cancelled' is accepted too: MoMo may report the money after the order was replaced on our side
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, payment_status: { $in: ['pending', 'cancelled'] } },
    { $set: set, $unset: { failed_reason: 1 } },
    { new: true }
  );
  if (!payment) {
    const existing = await Payment.findById(paymentId);
    if (!existing) throw new CheckoutError('Không tìm thấy giao dịch', 404);
    return { payment: existing }; // already processing / closed: idempotent
  }
  await RecruiterSubscription.updateOne(
    { _id: idOf(payment.subscription_id), subscription_status: 'cancelled', activated_at: null },
    { $set: { subscription_status: 'pending', payment_status: 'pending' }, $unset: { cancelled_at: 1, cancellation_reason: 1 } }
  );
  // the subscription stays pending/unpaid until an admin approves (so it is not counted as revenue or access)

  const ctx = await paymentContext(payment);
  const gateway = payment.payment_method === 'demo' ? 'chuyển khoản QR' : 'MoMo';
  await notifyAdmins({
    title: 'Yêu cầu duyệt thanh toán mới',
    message: `${ctx.company} đã thanh toán ${vnd(payment.amount)} qua ${gateway} cho gói ${ctx.planName}. Vui lòng kiểm tra và duyệt để kích hoạt gói.`,
    type: 'payment_reminder',
    priority: 'high',
    related_entity_type: 'Payment',
    related_entity_id: payment._id,
    action_url: '/admin/payments?status=processing',
  });
  await notifyUser(ctx.recruiterUserId, {
    title: 'Đã nhận thanh toán, đang chờ duyệt',
    message: `Chúng tôi đã nhận ${vnd(payment.amount)} cho gói ${ctx.planName}. Gói sẽ được kích hoạt ngay khi Admin xác nhận.`,
    type: 'payment_reminder',
    related_entity_type: 'Payment',
    related_entity_id: payment._id,
    action_url: '/recruiter/subscription',
  });
  return { payment };
};

/** Admin confirms the money arrived -> activate the plan and tell the recruiter. */
const approvePayment = async (paymentId) => {
  const result = await completePayment(paymentId);
  if (result.changed) {
    const ctx = await paymentContext(result.payment);
    await notifyUser(ctx.recruiterUserId, {
      title: `Gói ${ctx.planName} đã được kích hoạt`,
      message: `Admin đã xác nhận thanh toán ${vnd(result.payment.amount)}. Gói ${ctx.planName} có hiệu lực đến ${new Date(result.subscription?.end_date).toLocaleDateString('vi-VN')}.`,
      type: 'payment_reminder',
      priority: 'high',
      related_entity_type: 'Payment',
      related_entity_id: result.payment._id,
      action_url: '/recruiter/subscription',
    });
  }
  return result;
};

/** Admin rejects (money not received / invalid) -> no plan, tell the recruiter why. */
const rejectPayment = async (paymentId, reason = 'Admin không xác nhận được khoản thanh toán') => {
  const payment = await Payment.findOneAndUpdate(
    { _id: paymentId, payment_status: { $in: ['pending', 'processing'] } },
    { $set: { payment_status: 'failed', failed_reason: reason } },
    { new: true }
  );
  if (!payment) {
    const existing = await Payment.findById(paymentId);
    if (!existing) throw new CheckoutError('Không tìm thấy giao dịch', 404);
    if (existing.payment_status === 'completed') throw new CheckoutError('Giao dịch đã được duyệt, hãy dùng chức năng hoàn tiền');
    throw new CheckoutError('Giao dịch đã được xử lý trước đó', 409);
  }
  await closeSubscription(idOf(payment.subscription_id), reason);
  const ctx = await paymentContext(payment);
  await notifyUser(ctx.recruiterUserId, {
    title: 'Thanh toán không được duyệt',
    message: `Yêu cầu nâng cấp gói ${ctx.planName} (${vnd(payment.amount)}) bị từ chối. Lý do: ${reason}. Gói hiện tại của bạn (nếu có) vẫn giữ nguyên.`,
    type: 'payment_reminder',
    priority: 'high',
    related_entity_type: 'Payment',
    related_entity_id: payment._id,
    action_url: '/recruiter/payments',
  });
  return payment;
};

/**
 * Take back the plan of a refunded payment.
 * - the refunded plan is the one in use: turn it off; the plan it replaced comes back if it still has days left
 * - it was extended by a later renewal: remove its days from that renewal
 */
const revokeSubscription = async (subscriptionId, reason) => {
  const sub = await RecruiterSubscription.findById(subscriptionId);
  if (!sub) return null;
  const now = new Date();
  const wasActive = sub.subscription_status === 'active';
  sub.payment_status = 'refunded';
  sub.subscription_status = 'cancelled';
  sub.cancelled_at = now;
  sub.cancellation_reason = reason;
  await sub.save();

  if (wasActive && sub.replaced_subscription_id) {
    await RecruiterSubscription.updateOne(
      { _id: sub.replaced_subscription_id, payment_status: 'paid', end_date: { $gt: now } },
      { $set: { subscription_status: 'active' }, $unset: { cancelled_at: 1, cancellation_reason: 1 } }
    );
  } else if (!wasActive) {
    const next = await RecruiterSubscription.findOne({ replaced_subscription_id: sub._id, kind: 'renew', subscription_status: 'active' });
    if (next) {
      next.end_date = new Date(Math.max(now.getTime(), addDays(next.end_date, -(sub.duration_days || 30)).getTime()));
      await next.save();
    }
  }
  return sub;
};

/** Admin refunds an approved payment (money already sent back): the plan is revoked and the recruiter is told. */
const refundPayment = async (paymentId, { amount, raw } = {}) => {
  const payment = await Payment.findById(paymentId);
  if (!payment) throw new CheckoutError('Không tìm thấy giao dịch', 404);
  if (payment.payment_status !== 'completed') throw new CheckoutError('Chỉ hoàn tiền được giao dịch đã duyệt');
  const refundAmount = Number(amount) || payment.amount;
  if (refundAmount <= 0 || refundAmount > payment.amount) throw new CheckoutError('Số tiền hoàn không hợp lệ');

  const set = { payment_status: 'refunded', refund_amount: refundAmount, refunded_at: new Date() };
  if (raw) set['gateway_response.raw_response.refund'] = raw;
  const updated = await Payment.findOneAndUpdate({ _id: paymentId, payment_status: 'completed' }, { $set: set }, { new: true });
  if (!updated) throw new CheckoutError('Giao dịch vừa được xử lý bởi người khác', 409);

  await revokeSubscription(idOf(updated.subscription_id), 'Hoàn tiền');
  const ctx = await paymentContext(updated);
  await notifyUser(ctx.recruiterUserId, {
    title: `Đã hoàn tiền gói ${ctx.planName}`,
    message: `Admin đã hoàn ${vnd(refundAmount)} cho gói ${ctx.planName}. Gói này không còn hiệu lực.`,
    type: 'payment_reminder',
    priority: 'high',
    related_entity_type: 'Payment',
    related_entity_id: updated._id,
    action_url: '/recruiter/subscription',
  });
  return updated;
};

module.exports = {
  CheckoutError,
  refundPayment,
  createPendingOrder,
  completePayment,
  failPayment,
  markGatewayPaid,
  approvePayment,
  rejectPayment,
  requiresAdminApproval,
  MIN_GATEWAY_AMOUNT,
};
