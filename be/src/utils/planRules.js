const ServicePlan = require('../models/ServicePlan');

/** The free tier is ONE plan (price 0). A second active free plan would make the free limits ambiguous. */
const assertSingleFreePlan = async (changes, id = null) => {
  const existing = id ? await ServicePlan.findById(id).lean() : null;
  const next = { is_active: true, ...(existing || {}), ...changes };
  if (next.is_active === false || Number(next.price) > 0) return;
  const other = await ServicePlan.findOne({ is_active: true, price: 0, _id: { $ne: id } }).lean();
  if (other) {
    const e = new Error(`Đã có gói miễn phí "${other.name}". Chỉ được có một gói giá 0đ đang hoạt động.`);
    e.statusCode = 400;
    throw e;
  }
};

module.exports = { assertSingleFreePlan };
