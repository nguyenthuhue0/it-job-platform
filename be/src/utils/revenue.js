/**
 * Single source of truth for admin revenue figures.
 * Revenue = payments an admin has APPROVED (payment_status 'completed'), counted in VND (exact, never rounded
 * to millions) on the day the money was confirmed (processed_at, falling back to created_at for old records).
 * Refunded payments are not revenue.
 */
const Payment = require('../models/Payment');

const REVENUE_DATE = { $ifNull: ['$processed_at', '$created_at'] };
const TZ = 'Asia/Ho_Chi_Minh'; // month boundaries in Vietnam time

const sumCompleted = async (from, to) => {
  const match = { payment_status: 'completed' };
  const pipeline = [{ $match: match }, { $addFields: { revenue_date: REVENUE_DATE } }];
  if (from || to) {
    const range = {};
    if (from) range.$gte = from;
    if (to) range.$lt = to;
    pipeline.push({ $match: { revenue_date: range } });
  }
  pipeline.push({ $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } });
  const [r] = await Payment.aggregate(pipeline);
  return { total: r?.total || 0, count: r?.count || 0 };
};

const startOfMonth = (d = new Date(), offset = 0) => new Date(d.getFullYear(), d.getMonth() + offset, 1);

/** Totals for dashboards: all time, this month, last month + the approval queue. */
const getRevenueSummary = async () => {
  const thisMonthStart = startOfMonth();
  const lastMonthStart = startOfMonth(new Date(), -1);
  const [all, thisMonth, lastMonth, byStatus] = await Promise.all([
    sumCompleted(),
    sumCompleted(thisMonthStart),
    sumCompleted(lastMonthStart, thisMonthStart),
    Payment.aggregate([{ $group: { _id: '$payment_status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
  ]);
  const status = Object.fromEntries(byStatus.map((s) => [s._id, { count: s.count, amount: s.amount }]));
  const growth = lastMonth.total > 0 ? ((thisMonth.total - lastMonth.total) / lastMonth.total) * 100 : thisMonth.total > 0 ? 100 : 0;
  return {
    total_revenue: all.total,
    completed_count: all.count,
    this_month_revenue: thisMonth.total,
    last_month_revenue: lastMonth.total,
    revenue_growth_percent: Math.round(growth * 10) / 10,
    awaiting_count: status.processing?.count || 0, // paid at the gateway, waiting for admin approval
    awaiting_amount: status.processing?.amount || 0,
    pending_count: status.pending?.count || 0, // order created, not paid yet
    failed_count: (status.failed?.count || 0) + (status.cancelled?.count || 0),
    refunded_count: status.refunded?.count || 0,
    total_payments: byStatus.reduce((n, s) => n + s.count, 0),
  };
};

/** Revenue per calendar month for the last `months` months (oldest first), exact VND. */
const getMonthlyRevenue = async (months = 6) => {
  const from = startOfMonth(new Date(), -(months - 1));
  const rows = await Payment.aggregate([
    { $match: { payment_status: 'completed' } },
    { $addFields: { revenue_date: REVENUE_DATE } },
    { $match: { revenue_date: { $gte: from } } },
    { $group: { _id: { y: { $year: { date: '$revenue_date', timezone: TZ } }, m: { $month: { date: '$revenue_date', timezone: TZ } } }, revenue: { $sum: '$amount' } } },
  ]);
  const out = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = startOfMonth(new Date(), -i);
    const hit = rows.find((r) => r._id.y === d.getFullYear() && r._id.m === d.getMonth() + 1);
    out.push({ year: d.getFullYear(), month: d.getMonth() + 1, revenue: hit?.revenue || 0 });
  }
  return out;
};

module.exports = { sumCompleted, getRevenueSummary, getMonthlyRevenue };
