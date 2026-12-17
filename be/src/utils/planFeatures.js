/**
 * Single source of truth for recruiter plans: features, limits, live usage and what may be bought.
 *
 * - Free tier: every recruiter without a paid plan. Limits come from the active plan with price 0
 *   (editable by the admin), falling back to FREE_LIMITS.
 * - Quotas are PER PERIOD and are stored in the PlanUsage ledger:
 *     free -> calendar month (Vietnam time); paid -> 30-day cycles from the activation date.
 * - consumeQuota(): the only way to spend a quota. Atomic, so two simultaneous requests cannot exceed the limit.
 */
const RecruiterSubscription = require('../models/RecruiterSubscription');
const ServicePlan = require('../models/ServicePlan');
const PlanUsage = require('../models/PlanUsage');
const Job = require('../models/Job');
const Payment = require('../models/Payment');
const { SLOTS, STANDARD_PLACE } = require('../config/bannerSlots');

const FREE_LIMITS = {
  job_posts_limit: 3,
  featured_jobs: 0,
  candidate_search: false,
  cv_downloads: 0,
  banner_top: 0,
  brand_top: 0,
  advanced_analytics: false,
  priority_support: false,
};

const UNLIMITED = 999; // a quota of 999 or more means "no limit"
const isUnlimited = (limit) => Number(limit) >= UNLIMITED;

/** type: 'limit' = quota per period, 'flag' = on/off, 'rank' = place (1 is best, 0 = none). */
const FEATURES = [
  { key: 'job_posts_limit', label: 'Đăng tin tuyển dụng', type: 'limit', unit: 'tin',
    description: 'Số tin được đăng trong mỗi chu kỳ. Xóa hoặc ẩn tin không được hoàn lại lượt.' },
  { key: 'featured_jobs', label: 'Tin nổi bật', type: 'limit', unit: 'tin',
    description: 'Số lần đánh dấu tin nổi bật trong mỗi chu kỳ.' },
  { key: 'cv_downloads', label: 'Tải CV ứng viên', type: 'limit', unit: 'lượt',
    description: 'Số lượt tải CV từ trang tìm kiếm ứng viên trong mỗi chu kỳ.' },
  { key: 'banner_top', label: 'Banner trang chủ', type: 'rank',
    description: 'Vị trí banner của công ty trên trang chủ.' },
  { key: 'brand_top', label: 'Thương hiệu tiêu biểu', type: 'rank',
    description: 'Vị trí của công ty trong mục Thương hiệu lớn tiêu biểu trên trang chủ.' },
  { key: 'candidate_search', label: 'Tìm kiếm & xem hồ sơ ứng viên', type: 'flag',
    description: 'Tìm ứng viên trong toàn hệ thống và xem hồ sơ chi tiết.' },
  { key: 'advanced_analytics', label: 'Thống kê nâng cao', type: 'flag',
    description: 'Báo cáo, biểu đồ phân tích chi tiết.' },
  { key: 'priority_support', label: 'Hỗ trợ ưu tiên', type: 'flag',
    description: 'Được hỗ trợ ưu tiên khi cần.' },
];

const USAGE_FIELD = {
  job_posts_limit: 'job_posts_used',
  featured_jobs: 'featured_jobs_used',
  cv_downloads: 'cv_downloads_used',
};

const DAY = 86400000;
const CYCLE_MS = 30 * DAY;
const VN_OFFSET = 7 * 3600000;

const plain = (v) => (v?.toObject ? v.toObject() : v || {});

/** Banner places of a subscription. Plans bought before a benefit existed get what the plan offers today. */
const bannerPlacesOf = (sub) => {
  const own = plain(sub?.features);
  const now = sub?.service_plan_id?.features;
  // 1 = special place, anything above = the standard place (older plans used 2 and 3)
  const place = (v) => (v >= 1 ? Math.min(v, STANDARD_PLACE) : 0);
  return Object.fromEntries(Object.values(SLOTS).map(({ feature }) => [feature, place(Number(own[feature] ?? now?.[feature] ?? 0))]));
};

const getActiveSubscription = (recruiterId) =>
  RecruiterSubscription.findOne({
    recruiter_id: recruiterId,
    payment_status: 'paid',
    subscription_status: 'active',
    end_date: { $gt: new Date() },
  })
    .populate('service_plan_id')
    .sort({ end_date: -1 });

/** The free tier's plan document (active, price 0). */
const getFreePlan = () => ServicePlan.findOne({ is_active: true, price: 0 }).sort({ sort_order: 1, created_at: 1 }).lean();

const freeMonth = (now) => {
  const vn = new Date(now.getTime() + VN_OFFSET);
  const at = (m) => new Date(Date.UTC(vn.getUTCFullYear(), m, 1) - VN_OFFSET);
  return { period_start: at(vn.getUTCMonth()), period_end: at(vn.getUTCMonth() + 1) };
};

const paidCycle = (sub, now) => {
  const anchor = new Date(sub.quota_anchor || sub.start_date).getTime();
  const n = Math.max(0, Math.floor((now.getTime() - anchor) / CYCLE_MS));
  return {
    period_start: new Date(anchor + n * CYCLE_MS),
    period_end: new Date(Math.min(anchor + (n + 1) * CYCLE_MS, sub.end_date.getTime())),
  };
};

/** What a recruiter is entitled to right now: plan, limits and quota period. */
const getEntitlement = async (recruiterId, now = new Date()) => {
  const sub = await getActiveSubscription(recruiterId);
  if (sub) {
    const plan = sub.service_plan_id;
    return {
      sub,
      plan: {
        id: plan?._id || null,
        name: sub.plan_name || plan?.name || 'Gói dịch vụ',
        price: sub.price ?? plan?.price ?? 0,
        plan_type: sub.plan_type || plan?.plan_type || 'basic',
        color: plan?.color,
        is_free: false,
      },
      limits: { ...FREE_LIMITS, ...plain(sub.features || plan?.features), ...bannerPlacesOf(sub) },
      scope: sub.quota_scope || String(sub._id),
      ...paidCycle(sub, now),
    };
  }
  const free = await getFreePlan();
  return {
    sub: null,
    plan: { id: free?._id || null, name: free?.name || 'Miễn phí', price: 0, plan_type: 'free', color: free?.color, is_free: true },
    limits: { ...FREE_LIMITS, ...(free?.features || {}) },
    scope: 'free',
    ...freeMonth(now),
  };
};

/** Current ledger document (created on first use). */
const getLedger = async (recruiterId, ent) => {
  const key = { recruiter_id: recruiterId, scope: ent.scope, period_start: ent.period_start };
  const existing = await PlanUsage.findOne(key);
  if (existing) return existing;
  // First touch of this period: count posts that already exist in it, so nobody restarts from 0
  const posted = await Job.countDocuments({ recruiter_id: recruiterId, created_at: { $gte: ent.period_start } });
  const legacy = ent.sub && !ent.sub.quota_scope ? ent.sub.features_used : null;
  try {
    return await PlanUsage.create({
      ...key,
      period_end: ent.period_end,
      job_posts_used: posted,
      featured_jobs_used: legacy?.featured_jobs_used || 0,
      cv_downloads_used: legacy?.cv_downloads_used || 0,
    });
  } catch (e) {
    if (e.code === 11000) return PlanUsage.findOne(key); // created by a concurrent request
    throw e;
  }
};

/** Is there at least one unit left? (read only) */
const checkQuota = async (recruiterId, key) => {
  const ent = await getEntitlement(recruiterId);
  const limit = Number(ent.limits[key] || 0);
  const ledger = await getLedger(recruiterId, ent);
  const used = ledger[USAGE_FIELD[key]] || 0;
  return { ok: isUnlimited(limit) || used < limit, ent, ledger, limit, used };
};

/** Spend one unit atomically. @returns {{ ok, ent, limit, used, ledger }} */
const consumeQuota = async (recruiterId, key) => {
  const state = await checkQuota(recruiterId, key);
  if (!state.ok) return state;
  const field = USAGE_FIELD[key];
  const filter = { _id: state.ledger._id };
  if (!isUnlimited(state.limit)) filter[field] = { $lt: state.limit };
  const ledger = await PlanUsage.findOneAndUpdate(filter, { $inc: { [field]: 1 } }, { new: true });
  if (!ledger) return { ...state, ok: false, used: state.limit };
  return { ...state, ledger, used: ledger[field] };
};

/** Give a unit back ONLY when the action itself failed (e.g. the job could not be saved). */
const releaseQuota = (state, key) =>
  PlanUsage.updateOne({ _id: state.ledger._id, [USAGE_FIELD[key]]: { $gt: 0 } }, { $inc: { [USAGE_FIELD[key]]: -1 } });

const sellablePlans = () => ServicePlan.find({ is_active: true }).sort({ price: 1, sort_order: 1 }).lean();

/** Active plans that include `key` (flag on, or a quota above `minimum`), cheapest first. */
const plansUnlocking = async (key, minimum = 1) =>
  (await sellablePlans())
    .filter((p) => {
      const v = p.features?.[key];
      return typeof v === 'boolean' ? v : Number(v || 0) >= minimum;
    })
    .map((p) => ({ id: p._id, name: p.name, price: p.price, value: p.features?.[key] }));

/** Extra data attached to 403 responses so the UI can say which plans unlock the feature. */
const upgradeInfo = async (key, minimum = 1) => {
  const plans = (await plansUnlocking(key, minimum)).filter((p) => p.price > 0);
  const names = plans.map((p) => `${p.name} (${Number(p.price).toLocaleString('vi-VN')}đ)`);
  return { required_plans: plans, required_plans_text: names.join(', ') };
};

/**
 * What the recruiter may do with `plan` given the current entitlement.
 * current (free tier in use) | renew (same plan) | upgrade | buy | downgrade (blocked) | included (free plan while on a paid one)
 */
const planAction = (plan, ent) => {
  const price = Number(plan.price || 0);
  if (price <= 0) return ent.plan.is_free ? 'current' : 'included';
  if (ent.plan.is_free) return 'buy';
  if (String(ent.plan.id) === String(plan._id)) return 'renew';
  return price > Number(ent.plan.price || 0) ? 'upgrade' : 'downgrade';
};

/** Current plan, limits, live usage and the ordered plan list for one recruiter. */
const getPlanUsage = async (recruiterId) => {
  const ent = await getEntitlement(recruiterId);
  const { sub, limits } = ent;
  const { getSlots, seatsOf } = require('../services/bannerSeats'); // here: it needs this file too
  const slots = await getSlots();
  const seats = await seatsOf(recruiterId, slots);
  const positionOf = Object.fromEntries(Object.entries(SLOTS).map(([position, { feature }]) => [feature, position]));
  // seats of the banner places each plan includes
  const seatsIn = (p) =>
    Object.fromEntries(
      Object.entries(positionOf).map(([feature, position]) => {
        const place = Number(p.features?.[feature] || 0);
        const slot = slots.find((s) => s.position === position && s.place === place);
        const mine = !!place && seats[position].place === place;
        return [feature, slot ? { place, capacity: slot.capacity, left: slot.left, mine } : null];
      })
    );
  const [ledger, allPlans, waiting] = await Promise.all([
    getLedger(recruiterId, ent),
    sellablePlans(),
    Payment.find({ recruiter_id: recruiterId, payment_status: 'processing' }).sort({ created_at: -1 }),
  ]);

  const features = FEATURES.map((f) => {
    const isLimit = f.type === 'limit';
    const isRank = f.type === 'rank';
    const limit = isLimit || isRank ? Number(limits[f.key] || 0) : !!limits[f.key];
    const unlimited = isLimit && isUnlimited(limit);
    const used = isLimit ? ledger[USAGE_FIELD[f.key]] || 0 : null;
    const enabled = isLimit || isRank ? limit > 0 : limit;
    // a plan is an upgrade if it gives the feature (flag) or a larger quota
    const betterRank = (v) => v > 0 && (!limit || v < limit);
    const better = (p) =>
      p.price > 0 && (isRank ? betterRank(Number(p.features?.[f.key] || 0)) : isLimit ? !unlimited && Number(p.features?.[f.key] || 0) > limit : !enabled && !!p.features?.[f.key]);
    return {
      ...f,
      ...(isRank ? { held: seats[positionOf[f.key]].place, queue: seats[positionOf[f.key]].queue } : {}),
      enabled,
      limit,
      unlimited,
      used,
      remaining: isLimit && !unlimited ? Math.max(0, limit - used) : null,
      exceeded: isLimit && enabled && !unlimited && used >= limit, // quota 0 = "not included", not "exceeded"
      upgrade_plans: allPlans.filter(better).map((p) => ({ id: p._id, name: p.name, price: p.price, value: p.features?.[f.key] })),
    };
  });

  return {
    has_subscription: !!sub,
    plan: ent.plan,
    subscription: sub
      ? {
          id: sub._id,
          start_date: sub.start_date,
          end_date: sub.end_date,
          days_remaining: Math.max(0, Math.ceil((sub.end_date - new Date()) / DAY)),
        }
      : null,
    period: { start: ent.period_start, end: ent.period_end },
    features,
    plans: allPlans.map((p) => ({ ...p, action: planAction(p, ent), banner_seats: seatsIn(p) })), // cheapest first
    // paid at the gateway but not approved by an admin yet (subscription_id is populated by the Payment pre-find hook)
    pending_approvals: waiting.map((p) => ({
      payment_id: p._id,
      amount: p.amount,
      method: p.payment_method,
      created_at: p.created_at,
      plan_id: p.subscription_id?.service_plan_id?._id || null,
      plan_name: p.subscription_id?.service_plan_id?.name || null,
    })),
  };
};

module.exports = {
  FREE_LIMITS, FEATURES, UNLIMITED, isUnlimited,
  bannerPlacesOf, getActiveSubscription, getEntitlement, getFreePlan,
  checkQuota, consumeQuota, releaseQuota,
  plansUnlocking, upgradeInfo, planAction, getPlanUsage,
};
