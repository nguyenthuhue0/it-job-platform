/**
 * Who holds which banner place. Every place has a limited number of seats (BannerSlot.capacity).
 *
 * - A plan with a place takes a free seat when it is activated; none free -> waiting list, first come first served.
 * - A seat is kept as long as the company keeps a plan with that place (renewals included), nobody can push it out.
 * - Expiry, cancellation, refund or another plan frees the seat and the first company waiting gets it.
 *
 * syncSeats() compares seats with the active plans. It runs after every change of a subscription and, because time
 * also ends plans, whenever seats are read and the last run is older than MAX_AGE.
 */
const BannerSeat = require('../models/BannerSeat');
const BannerSlot = require('../models/BannerSlot');
const Payment = require('../models/Payment');
const Recruiter = require('../models/Recruiter');
const RecruiterSubscription = require('../models/RecruiterSubscription');
const { DEFAULT_CAPACITY, LIMITED_PLACES, NO_LIMIT_LEFT, PLACES, SLOTS, STANDARD_PLACE } = require('../config/bannerSlots');
const { bannerPlacesOf } = require('../utils/planFeatures');
const { notifyUser } = require('../utils/notify');
const { emitChange } = require('../utils/realtime');
const { seatsDirty } = require('../utils/seatsDirty');

const POSITIONS = Object.keys(SLOTS);
const MAX_AGE = 30000;
const idOf = (v) => String(v?._id || v);

/** recruiterId -> its active subscription */
const activeSubs = async (filter = {}) => {
  const subs = await RecruiterSubscription.find({
    ...filter,
    payment_status: 'paid',
    subscription_status: 'active',
    end_date: { $gt: new Date() }
  })
    .populate('service_plan_id')
    .sort({ end_date: 1 }); // the last one wins: same rule as getActiveSubscription
  return new Map(subs.map((s) => [String(s.recruiter_id), s]));
};

/** { home_hero: { 1: capacity, 2: …, 3: … }, top_brand: {…} } */
/** { home_hero: { 1: capacity, 2: Infinity }, top_brand: {…} }: only the special places have a limit. */
const getCapacity = async () => {
  const out = Object.fromEntries(POSITIONS.map((pos) => [pos, Object.fromEntries(PLACES.map((p) => [p, LIMITED_PLACES.includes(p) ? DEFAULT_CAPACITY[pos][p] : Infinity]))]));
  for (const s of await BannerSlot.find().lean()) {
    if (out[s.position] && LIMITED_PLACES.includes(s.place)) out[s.position][s.place] = s.capacity;
  }
  return out;
};

const isWaiting = (s) => s.place !== s.want;

const tell = async (changes) => {
  if (!changes.length) return;
  const owners = new Map((await Recruiter.find({ _id: { $in: changes.map((c) => c.recruiter_id) } }).select('user_id').lean()).map((r) => [String(r._id), r.user_id]));
  for (const c of changes) {
    const { name } = SLOTS[c.position];
    await notifyUser(owners.get(String(c.recruiter_id)), {
      title: c.held ? `${name}: bạn đã có suất Top ${c.want}` : `${name}: Top ${c.want} đang hết suất`,
      message: c.held
        ? SLOTS[c.position].banner ? 'Suất được giữ cho bạn đến khi gói hết hạn. Hãy thiết lập banner để bắt đầu hiển thị.' : 'Công ty bạn được hiển thị trong mục Thương hiệu lớn tiêu biểu trên trang chủ đến khi gói hết hạn.'
        : 'Công ty bạn đã được xếp vào hàng chờ và sẽ tự nhận suất khi có chỗ trống.',
      type: 'system', priority: 'high', action_url: `/recruiter/subscription#${c.position}`
    });
  }
};

const run = async ({ silent = false } = {}) => {
  seatsDirty.clear();
  const [subs, seats, capacity] = await Promise.all([activeSubs(), BannerSeat.find(), getCapacity()]);
  const exists = new Set((await Recruiter.find({ _id: { $in: [...subs.keys()] } }).select('_id').lean()).map((r) => String(r._id)));
  const byKey = new Map(seats.map((s) => [`${s.recruiter_id}|${s.position}`, s]));
  const before = new Map(seats.map((s) => [String(s._id), s.place]));
  const moved = new Set(); // seats whose plan now gives another place
  let changed = false;

  // 1. match the list with the plans in use
  const wanted = new Set();
  for (const [recruiterId, sub] of subs) {
    if (!exists.has(recruiterId)) continue;
    const places = bannerPlacesOf(sub);
    for (const position of POSITIONS) {
      const want = places[SLOTS[position].feature];
      if (!PLACES.includes(want)) continue;
      const key = `${recruiterId}|${position}`;
      wanted.add(key);
      const seat = byKey.get(key);
      const queuedAt = sub.activated_at || sub.start_date;
      if (!seat) {
        try {
          byKey.set(key, await BannerSeat.create({ recruiter_id: recruiterId, subscription_id: sub._id, position, want, queued_at: queuedAt }));
          changed = true;
        } catch (e) {
          if (e.code !== 11000) throw e; // created by another process
        }
      } else if (seat.want !== want || String(seat.subscription_id) !== String(sub._id)) {
        if (seat.want !== want) {
          moved.add(String(seat._id));
          seat.queued_at = queuedAt;
          if (seat.place && seat.place < want) Object.assign(seat, { place: null, seat: null, held_at: null }); // a lower plan now
          seat.want = want;
        }
        seat.subscription_id = sub._id; // a renewal keeps the seat
        await seat.save();
        changed = true;
      }
    }
  }
  for (const [key, seat] of byKey) {
    if (wanted.has(key)) continue;
    await BannerSeat.deleteOne({ _id: seat._id });
    byKey.delete(key);
    changed = true;
  }

  // 2. give free seats to the first ones waiting; the special place first, so that a company moving up frees its
  //    old seat. The standard place has no limit and also takes, meanwhile, the companies waiting for the special one.
  const all = [...byKey.values()];
  for (const position of POSITIONS) {
    for (const place of PLACES) {
      const queue = all
        .filter((s) => s.position === position && isWaiting(s) && (s.want === place || (place === STANDARD_PLACE && s.want < place && !s.place)))
        .sort((a, b) => a.queued_at - b.queued_at || (String(a._id) < String(b._id) ? -1 : 1));
      const taken = new Set(all.filter((s) => s.position === position && s.place === place).map((s) => s.seat));
      for (let n = 1; n <= capacity[position][place] && queue.length; n += 1) {
        if (taken.has(n)) continue;
        const next = queue.shift();
        try {
          const r = await BannerSeat.updateOne({ _id: next._id, want: next.want }, { $set: { place, seat: n, held_at: new Date() } });
          if (r.matchedCount) Object.assign(next, { place, seat: n });
          changed = true;
        } catch (e) {
          if (e.code !== 11000) throw e; // another process gave this seat away
        }
      }
    }
  }

  // 3. tell the companies whose situation is new
  const changes = all
    .map((s) => ({ id: String(s._id), recruiter_id: s.recruiter_id, position: s.position, want: s.want, held: !isWaiting(s) }))
    .filter((c) => !before.has(c.id) || moved.has(c.id) || (c.held && before.get(c.id) !== c.want));
  if (!silent) await tell(changes);
  if (changed) emitChange('/banners');
  syncedAt = Date.now();
};

let syncedAt = 0;
let tail = Promise.resolve();

/** One run at a time; a call made during a run gets a run of its own, so it always sees its own change. */
const syncSeats = (options) => {
  const next = tail.then(() => run(options)).catch((e) => {
    seatsDirty.set(); // try again at the next read
    throw e;
  });
  tail = next.catch(() => {});
  return next;
};

/** For reads: only when a plan changed or the last run is old. A failure never breaks the page. */
const freshSeats = async () => {
  if (!seatsDirty.is() && Date.now() - syncedAt < MAX_AGE) return tail;
  return syncSeats().catch((e) => console.error('syncSeats failed:', e.message));
};

/** Every place with its seats: capacity, companies holding and waiting (first in line first), orders not approved yet. */
const getSlots = async () => {
  await freshSeats();
  const [capacity, seats, waitingPayments] = await Promise.all([
    getCapacity(),
    BannerSeat.find().populate('recruiter_id', 'company_name').populate('subscription_id', 'end_date plan_name').sort('queued_at _id').lean(),
    Payment.find({ payment_status: 'processing' })
  ]);
  // paid, waiting for an admin: these orders will take a seat as soon as they are approved
  const orders = waitingPayments
    .filter((p) => p.recruiter_id && p.subscription_id)
    .map((p) => ({ recruiter: idOf(p.recruiter_id), places: bannerPlacesOf(p.subscription_id) }));
  return POSITIONS.flatMap((position) =>
    PLACES.map((place) => {
      const here = seats.filter((s) => s.position === position && s.recruiter_id);
      const holding = here.filter((s) => s.place === place);
      const waiting = here.filter((s) => s.want === place && isWaiting(s));
      const known = new Set([...holding, ...waiting].map((s) => idOf(s.recruiter_id)));
      const pending = orders.filter((o) => o.places[SLOTS[position].feature] === place && !known.has(o.recruiter)).length;
      const cap = capacity[position][place];
      if (cap === Infinity) {
        // standard place: no limit; listed by purchase date, which is also the order on the home page
        return { position, place, capacity: null, unlimited: true, holding: holding.sort((a, b) => a.queued_at - b.queued_at), waiting: [], pending, left: NO_LIMIT_LEFT };
      }
      return { position, place, capacity: cap, unlimited: false, holding, waiting, pending, left: Math.max(0, cap - holding.length - waiting.length - pending) };
    })
  );
};

/** One company: { home_hero: { want, place, queue }, … }; queue = its number in the waiting list, 0 = not waiting */
const seatsOf = async (recruiterId, slots) => {
  const list = slots || (await getSlots());
  const me = String(recruiterId);
  return Object.fromEntries(
    POSITIONS.map((position) => {
      const here = list.filter((s) => s.position === position);
      const held = here.find((s) => s.holding.some((x) => idOf(x.recruiter_id) === me));
      const line = here.find((s) => s.waiting.some((x) => idOf(x.recruiter_id) === me));
      const want = line?.place || held?.place || 0;
      return [position, { want, place: held?.place || 0, queue: line ? line.waiting.findIndex((x) => idOf(x.recruiter_id) === me) + 1 : 0 }];
    })
  );
};

seatsDirty.listen(syncSeats);

module.exports = { activeSubs, freshSeats, getSlots, seatsOf, syncSeats };
