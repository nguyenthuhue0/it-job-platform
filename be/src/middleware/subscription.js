const Recruiter = require('../models/Recruiter');
const { getActiveSubscription, getEntitlement, checkQuota, upgradeInfo } = require('../utils/planFeatures');

/**
 * Plan-based access control for recruiters.
 * Every 403 carries a machine-readable `code` plus `data.required_plans` (which plans unlock the feature),
 * so the frontend can tell the recruiter exactly which plan to buy.
 *
 * These middlewares only CHECK. The quota itself is spent atomically by consumeQuota() in the controller.
 */

const loadRecruiter = async (req, res) => {
  const recruiter = await Recruiter.findOne({ user_id: req.user.id });
  if (!recruiter) {
    res.status(404).json({ success: false, message: 'Không tìm thấy hồ sơ nhà tuyển dụng' });
    return null;
  }
  req.recruiter = recruiter;
  return recruiter;
};

const dateVN = (d) => new Date(d).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });

const QUOTA_TEXT = {
  job_posts_limit: { name: 'tin tuyển dụng', feature: 'Đăng tin tuyển dụng', required: 'PREMIUM_FEATURE_REQUIRED', exceeded: 'JOB_LIMIT_EXCEEDED' },
  featured_jobs: { name: 'tin nổi bật', feature: 'Tin nổi bật', required: 'PREMIUM_FEATURE_REQUIRED', exceeded: 'FEATURED_JOB_LIMIT_EXCEEDED' },
  cv_downloads: { name: 'lượt tải CV', feature: 'Tải CV ứng viên', required: 'CV_DOWNLOAD_REQUIRED', exceeded: 'CV_DOWNLOAD_LIMIT_EXCEEDED' },
};

/** 403 for a spent / not-included quota. `state` is the result of checkQuota()/consumeQuota(). */
const sendQuotaError = async (res, key, state) => {
  const { ent, limit, used } = state;
  const t = QUOTA_TEXT[key];
  const info = await upgradeInfo(key, limit + 1);
  const upgrade = info.required_plans.length ? ` Nâng cấp: ${info.required_plans_text}.` : '';
  const message =
    limit <= 0
      ? `${t.feature} không có trong gói ${ent.plan.name}.${upgrade}`
      : `Bạn đã dùng hết ${limit} ${t.name} của gói ${ent.plan.name} trong chu kỳ này. ` +
        `${ent.sub && ent.period_end >= ent.sub.end_date ? 'Gói hết hạn' : 'Hạn mức được làm mới'} ngày ${dateVN(ent.period_end)}.${upgrade}`;
  return res.status(403).json({
    success: false,
    message,
    code: limit <= 0 ? t.required : t.exceeded,
    data: { feature: key, used, limit, planName: ent.plan.name, resets_at: ent.period_end, ...info },
  });
};

/** Route guard: at least one unit of `key` must be left. */
const requireQuota = (key, when = () => true) => async (req, res, next) => {
  try {
    if (req.user.role !== 'recruiter' || !when(req)) return next();
    const recruiter = await loadRecruiter(req, res);
    if (!recruiter) return;
    const state = await checkQuota(recruiter._id, key);
    if (!state.ok) return sendQuotaError(res, key, state);
    req.subscription = state.ent.sub;
    next();
  } catch (error) {
    next(error);
  }
};

/** Route guard: an on/off feature must be included in the plan. */
const requireFeature = (key, label) => async (req, res, next) => {
  try {
    if (req.user.role !== 'recruiter') return next();
    const recruiter = await loadRecruiter(req, res);
    if (!recruiter) return;
    const ent = await getEntitlement(recruiter._id);
    if (!ent.limits[key]) {
      const info = await upgradeInfo(key);
      return res.status(403).json({
        success: false,
        message: `${label} không có trong gói ${ent.plan.name}. Cần một trong các gói: ${info.required_plans_text}.`,
        code: 'PREMIUM_FEATURE_REQUIRED',
        data: { feature: key, hasSubscription: !!ent.sub, planName: ent.plan.name, ...info },
      });
    }
    req.subscription = ent.sub;
    next();
  } catch (error) {
    next(error);
  }
};

// Check if recruiter has an active paid subscription
exports.checkActiveSubscription = async (req, res, next) => {
  try {
    if (req.user.role !== 'recruiter') return next();
    const recruiter = await loadRecruiter(req, res);
    if (!recruiter) return;
    req.subscription = await getActiveSubscription(recruiter._id);
    if (!req.subscription) {
      return res.status(403).json({
        success: false,
        message: 'Bạn chưa có gói dịch vụ đang hoạt động. Vui lòng đăng ký gói để tiếp tục.',
        code: 'SUBSCRIPTION_REQUIRED',
      });
    }
    next();
  } catch (error) {
    next(error);
  }
};

exports.checkJobPostingLimit = requireQuota('job_posts_limit');
exports.checkCVDownloadPermission = requireQuota('cv_downloads');
exports.checkCandidateSearchPermission = requireFeature('candidate_search', 'Tìm kiếm ứng viên');
exports.checkAnalyticsPermission = requireFeature('advanced_analytics', 'Thống kê nâng cao');
exports.sendQuotaError = sendQuotaError;

// Plan summary embedded in the recruiter dashboard
exports.getSubscriptionStatus = async (recruiterId) => {
  const ent = await getEntitlement(recruiterId);
  return {
    planType: ent.plan.plan_type,
    planName: ent.plan.name,
    isActive: !!ent.sub,
    features: ent.limits,
    daysRemaining: ent.sub ? Math.ceil((ent.sub.end_date - new Date()) / 86400000) : 0,
    endDate: ent.sub?.end_date,
  };
};
