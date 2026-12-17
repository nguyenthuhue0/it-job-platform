/**
 * Paid banner places of the home page: the sliding banner (home_hero).
 *
 * - The plan in use gives the place (features.banner_top); a place has limited seats and only
 *   companies holding one are shown (services/bannerSeats).
 * - A banner is shown only while the plan is active, so expiry, cancellation and refunds take it down by themselves;
 *   the banner itself is kept and comes back when a plan with a place is active again.
 * - Every company holding a seat is shown in the slider: the special place first ("Banner đầu tiên"), then the
 *   standard place in the order the companies bought their plan.
 */
const RecruiterBanner = require('../models/RecruiterBanner');
const BannerSeat = require('../models/BannerSeat');
const { PLACES, SLOTS } = require('../config/bannerSlots');
const { activeSubs, freshSeats } = require('./bannerSeats');

const POSITIONS = Object.keys(SLOTS).filter((p) => SLOTS[p].banner);

/** Every banner that could run now: { home_hero: { 1: [special place], 2: [standard place, by purchase date] } } */
const runningByPlace = async () => {
  await freshSeats();
  const banners = await RecruiterBanner.find({ live: { $ne: null }, is_paused: false })
    .populate({ path: 'recruiter_id', select: 'company_name user_id', populate: { path: 'user_id', select: 'account_status' } })
    .populate('live.job_id', 'status is_active application_deadline')
    .sort('_id');
  const usable = banners.filter((b) => b.recruiter_id && b.recruiter_id.user_id?.account_status === 'approved');
  const ids = usable.map((b) => b.recruiter_id._id);
  // a plan that ended a moment ago is out at once, even before its seat is given to the next company
  const [subs, seats] = await Promise.all([activeSubs({ recruiter_id: { $in: ids } }), BannerSeat.find({ recruiter_id: { $in: ids }, seat: { $ne: null } }).lean()]);
  const held = new Map(seats.filter((s) => subs.has(String(s.recruiter_id))).map((s) => [`${s.recruiter_id}|${s.position}`, s]));
  const out = Object.fromEntries(POSITIONS.map((pos) => [pos, Object.fromEntries(PLACES.map((p) => [p, []]))]));
  const boughtAt = new Map(); // banner id -> when its company bought the plan (a mongoose document keeps no extra field)
  for (const b of usable) {
    const seat = held.get(`${b.recruiter_id._id}|${b.position}`);
    if (!seat || !out[b.position]?.[seat.place]) continue;
    boughtAt.set(String(b._id), new Date(seat.queued_at).getTime());
    out[b.position][seat.place].push(b);
  }
  // bought first, shown first
  const at = (b) => boughtAt.get(String(b._id));
  for (const pos of POSITIONS) for (const p of PLACES) out[pos][p].sort((a, b) => at(a) - at(b) || (String(a._id) < String(b._id) ? -1 : 1));
  return out;
};

const jobOpen = (job) => job?.status === 'approved' && job.is_active !== false && !(job.application_deadline < new Date());

/**
 * The paid banners of this moment: EVERY company holding a seat is shown (a paid banner never disappears),
 * the special place first, then the standard place by purchase date.
 */
const getPaidBanners = async () => {
  const groups = await runningByPlace();
  return POSITIONS.flatMap((position) =>
    PLACES.flatMap((p) => groups[position][p].map((b) => ({ b, p }))).map(({ b, p }) => {
      const { title, subtitle, button_text, image_url, link_url } = b.live;
      // a job that is closed or deleted: the company's page instead of a dead link
      const link = /^\/jobs\/[0-9a-f]{24}$/.test(link_url) && !jobOpen(b.live.job_id) ? '' : link_url;
      return {
        _id: b._id, title, subtitle, button_text, image_url,
        link_url: link || `/jobs?company=${b.recruiter_id._id}`,
        advertiser: b.recruiter_id.company_name,
        position,
        place: p
      };
    })
  );
};

module.exports = { getPaidBanners, runningByPlace };
