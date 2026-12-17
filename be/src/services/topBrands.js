/**
 * "Thương hiệu lớn tiêu biểu" on the home page: every company holding a seat of the top_brand place,
 * "Logo nổi bật" first, then the other logos in the order the companies bought their plan. Shown from the company profile, so nothing has to be uploaded.
 */
const BannerSeat = require('../models/BannerSeat');
const Job = require('../models/Job');
const { activeSubs, freshSeats, getSlots } = require('./bannerSeats');

const getTopBrands = async () => {
  await freshSeats();
  const seats = await BannerSeat.find({ position: 'top_brand', seat: { $ne: null } })
    .populate({ path: 'recruiter_id', select: 'company_name logo_url cover_image_url industry company_size user_id', populate: { path: 'user_id', select: 'account_status' } })
    .sort('place queued_at _id') // special place first, then by purchase date
    .lean();
  const shown = seats.filter((s) => s.recruiter_id?.user_id?.account_status === 'approved');
  const ids = shown.map((s) => s.recruiter_id._id);
  // a plan that ended a moment ago is out at once, before its seat goes to the next company
  const [subs, counts, slots] = await Promise.all([
    activeSubs({ recruiter_id: { $in: ids } }),
    Job.aggregate([
      { $match: { recruiter_id: { $in: ids }, status: 'approved', is_active: { $ne: false }, application_deadline: { $gt: new Date() } } },
      { $group: { _id: '$recruiter_id', n: { $sum: 1 } } }
    ]),
    getSlots()
  ]);
  const jobs = new Map(counts.map((c) => [String(c._id), c.n]));
  const brands = shown
    .filter((s) => subs.has(String(s.recruiter_id._id)))
    .map(({ recruiter_id: r, place }) => ({
      _id: r._id, company_name: r.company_name, logo_url: r.logo_url || '', cover_image_url: r.cover_image_url || '',
      industry: r.industry || '', company_size: r.company_size || '', jobs: jobs.get(String(r._id)) || 0, place
    }));
  const free = slots.filter((s) => s.position === 'top_brand').reduce((n, s) => n + s.left, 0);
  return { brands, free };
};

module.exports = { getTopBrands };
