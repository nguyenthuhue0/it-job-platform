const FileUpload = require('../models/FileUpload');
const Job = require('../models/Job');
const Recruiter = require('../models/Recruiter');
const RecruiterBanner = require('../models/RecruiterBanner');
const { SLOTS } = require('../config/bannerSlots');
const { jobIdOf } = require('../services/bannerSchema');
const { getSlots, seatsOf, syncSeats } = require('../services/bannerSeats');
const { runningByPlace } = require('../services/homeBanners');
const BannerSlot = require('../models/BannerSlot');
const { getEntitlement, upgradeInfo } = require('../utils/planFeatures');
const { notifyAdmins, notifyUser } = require('../utils/notify');

const error400 = (res, message, status = 400) => res.status(status).json({ success: false, message });

const loadRecruiter = async (req, res) => {
  const recruiter = await Recruiter.findOne({ user_id: req.user.id }).select('company_name user_id logo_url cover_image_url industry');
  if (!recruiter) error400(res, 'Không tìm thấy hồ sơ nhà tuyển dụng', 404);
  return recruiter;
};

/** Everything the recruiter's banner section shows. */
const overview = async (recruiter) => {
  const [ent, banners, groups, jobs, slots] = await Promise.all([
    getEntitlement(recruiter._id),
    RecruiterBanner.find({ recruiter_id: recruiter._id }).lean(),
    runningByPlace(),
    Job.find({ recruiter_id: recruiter._id, status: 'approved', is_active: true }).select('title').sort('-created_at').limit(50).lean(),
    getSlots()
  ]);
  const seats = await seatsOf(recruiter._id, slots);
  return {
    plan: ent.plan.name,
    end_date: ent.sub?.end_date || null,
    jobs,
    company_link: `/jobs?company=${recruiter._id}`,
    company: {
      _id: recruiter._id, company_name: recruiter.company_name, logo_url: recruiter.logo_url || '',
      cover_image_url: recruiter.cover_image_url || '', industry: recruiter.industry || '',
      jobs: await Job.countDocuments({ recruiter_id: recruiter._id, status: 'approved', is_active: { $ne: false }, application_deadline: { $gt: new Date() } })
    },
    slots: Object.entries(SLOTS).map(([position, { feature, name, banner }]) => {
      const want = Number(ent.limits[feature] || 0); // what the plan includes
      const { place, queue } = seats[position]; // what is held now (0 = none), number in the waiting list (0 = not waiting)
      const group = groups[position]?.[place] || [];
      return {
        position,
        name,
        want,
        place,
        queue,
        capacity: slots.find((s) => s.position === position && s.place === want)?.capacity || 0,
        sharing: group.length, // companies taking turns on that place now
        // a brand needs nothing else than its seat; a banner also needs an approved picture
        is_showing: banner ? group.some((b) => String(b.recruiter_id._id) === String(recruiter._id)) : place > 0,
        has_banner: !!banner,
        banner: banners.find((b) => b.position === position) || null
      };
    })
  };
};

const reply = async (res, recruiter, message) => res.json({ success: true, message, data: await overview(recruiter) });

/** The recruiter and the position in the address, or null after answering the request. */
const loadSlot = async (req, res) => {
  const slot = Object.hasOwn(SLOTS, req.params.position) && SLOTS[req.params.position].banner ? SLOTS[req.params.position] : null;
  if (!slot) {
    error400(res, 'Không tìm thấy vị trí banner', 404);
    return null;
  }
  const recruiter = await loadRecruiter(req, res);
  return recruiter && { recruiter, slot, key: { recruiter_id: recruiter._id, position: req.params.position } };
};

exports.getMine = async (req, res, next) => {
  try {
    const recruiter = await loadRecruiter(req, res);
    if (recruiter) await reply(res, recruiter);
  } catch (e) {
    next(e);
  }
};

const FIELDS = ['title', 'subtitle', 'button_text', 'image_url', 'link_url'];

/** Create or change a banner: kept as a draft until an admin approves it. Needs a plan with that place. */
exports.submitMine = async (req, res, next) => {
  try {
    const found = await loadSlot(req, res);
    if (!found) return undefined;
    const { recruiter, slot, key } = found;
    const ent = await getEntitlement(recruiter._id);
    const place = Number(ent.limits[slot.feature] || 0);
    if (!place) {
      const info = await upgradeInfo(slot.feature);
      return res.status(403).json({
        success: false,
        code: 'PREMIUM_FEATURE_REQUIRED',
        message: `Gói ${ent.plan.name} không có ${slot.name}.${info.required_plans_text ? ` Nâng cấp: ${info.required_plans_text}.` : ''}`,
        data: { feature: slot.feature, ...info }
      });
    }

    const draft = Object.fromEntries(FIELDS.map((f) => [f, typeof req.body[f] === 'string' ? req.body[f].trim() : '']));
    if (!draft.image_url) return error400(res, 'Vui lòng chọn ảnh banner');
    // only an image this account uploaded: an outside address could be swapped after the approval
    const file = await FileUpload.findOne({ user_id: req.user.id, file_url: draft.image_url });
    if (!file || !/^image\/(jpe?g|png|webp|gif)$/.test(file.mime_type)) return error400(res, 'Chỉ dùng được ảnh bạn đã tải lên (JPG, PNG, WEBP hoặc GIF)');
    // a link to a job must be one of this company's own jobs
    const jobId = jobIdOf(draft.link_url);
    if (jobId && !(await Job.exists({ _id: jobId, recruiter_id: recruiter._id }))) return error400(res, 'Tin tuyển dụng này không thuộc công ty của bạn');

    const banner = (await RecruiterBanner.findOne(key)) || new RecruiterBanner(key);
    banner.draft = { ...draft, image_file_id: file._id, job_id: jobId, updated_at: new Date() };
    banner.review_status = 'pending';
    banner.reject_reason = '';
    await banner.save();
    await FileUpload.updateOne({ _id: file._id }, { $set: { related_entity_type: 'RecruiterBanner', related_entity_id: banner._id } });

    await notifyAdmins({
      title: `${slot.name} chờ duyệt`,
      message: `${recruiter.company_name || 'Nhà tuyển dụng'} đã gửi banner Top ${place} (gói ${ent.plan.name}).`,
      type: 'system', related_entity_type: 'User', related_entity_id: recruiter.user_id, action_url: '/admin/banners'
    });
    return await reply(res, recruiter, 'Đã gửi banner, vui lòng chờ Admin duyệt');
  } catch (e) {
    if (e.name === 'ValidationError') return error400(res, Object.values(e.errors)[0].message);
    if (e.code === 11000) return error400(res, 'Banner vừa được lưu, vui lòng thử lại', 409);
    return next(e);
  }
};

/** Show / hide the approved banner without deleting it. */
exports.pauseMine = async (req, res, next) => {
  try {
    const found = await loadSlot(req, res);
    if (!found) return undefined;
    const paused = req.body.is_paused === true;
    await RecruiterBanner.updateOne(found.key, { $set: { is_paused: paused } });
    return await reply(res, found.recruiter, paused ? 'Đã ẩn banner khỏi trang chủ' : 'Đã hiện banner trên trang chủ');
  } catch (e) {
    return next(e);
  }
};

/** Drop the change that is waiting / was rejected; the live banner stays. */
exports.discardDraft = async (req, res, next) => {
  try {
    const found = await loadSlot(req, res);
    if (!found) return undefined;
    await RecruiterBanner.updateOne(found.key, { $set: { draft: null, review_status: 'none', reject_reason: '' } });
    return await reply(res, found.recruiter, 'Đã hủy thay đổi');
  } catch (e) {
    return next(e);
  }
};

// ---- Admin ----
exports.listAll = async (req, res, next) => {
  try {
    const banners = await RecruiterBanner.find().populate('recruiter_id', 'company_name').sort('-updated_at').lean();
    const slots = await getSlots();
    const data = banners
      .filter((b) => b.recruiter_id)
      .map((b) => {
        const at = (list) => slots.find((s) => s.position === b.position && s[list].some((x) => String(x.recruiter_id._id) === String(b.recruiter_id._id)))?.place || 0;
        return { ...b, place: at('holding'), waiting: at('waiting') };
      })
      .sort((a, b) => (b.review_status === 'pending') - (a.review_status === 'pending') || (a.place || 9) - (b.place || 9));
    res.json({ success: true, data });
  } catch (e) {
    next(e);
  }
};

const nameOf = (banner) => SLOTS[banner.position].name;
const ownerOf = async (banner) => (await Recruiter.findById(banner.recruiter_id).select('user_id'))?.user_id;

/** body.updated_at = the draft the admin actually looked at: a newer one must be looked at first. */
const pendingDraft = async (req, res) => {
  const banner = await RecruiterBanner.findById(req.params.id);
  if (!banner) {
    error400(res, 'Không tìm thấy banner', 404);
    return null;
  }
  const seen = new Date(req.body.updated_at || 0).getTime();
  if (!banner.draft || banner.review_status !== 'pending' || banner.draft.updated_at.getTime() !== seen) {
    error400(res, 'Banner vừa thay đổi, vui lòng xem lại trước khi duyệt', 409);
    return null;
  }
  return banner;
};

exports.approve = async (req, res, next) => {
  try {
    const banner = await pendingDraft(req, res);
    if (!banner) return undefined;
    banner.live = banner.draft.toObject();
    banner.draft = null;
    banner.review_status = 'none';
    banner.reject_reason = '';
    banner.approved_by = req.user.id;
    banner.approved_at = new Date();
    await banner.save();
    await notifyUser(await ownerOf(banner), {
      title: `${nameOf(banner)} đã được duyệt`,
      message: 'Banner của bạn được hiển thị trên trang chủ trong thời gian gói còn hiệu lực.',
      type: 'system', priority: 'high', action_url: `/recruiter/subscription#${banner.position}`
    });
    return res.json({ success: true, message: 'Đã duyệt banner' });
  } catch (e) {
    return next(e);
  }
};

exports.reject = async (req, res, next) => {
  try {
    const banner = await pendingDraft(req, res);
    if (!banner) return undefined;
    const reason = String(req.body.reason || '').trim().slice(0, 300) || 'Nội dung banner chưa phù hợp';
    banner.review_status = 'rejected';
    banner.reject_reason = reason;
    await banner.save();
    await notifyUser(await ownerOf(banner), {
      title: `${nameOf(banner)} không được duyệt`,
      message: `Lý do: ${reason}. Bạn có thể sửa và gửi lại.`,
      type: 'system', priority: 'high', action_url: `/recruiter/subscription#${banner.position}`
    });
    return res.json({ success: true, message: 'Đã từ chối banner' });
  } catch (e) {
    return next(e);
  }
};

/** Take an approved banner off the home page (violation). */
exports.takeDown = async (req, res, next) => {
  try {
    const banner = await RecruiterBanner.findById(req.params.id);
    if (!banner) return error400(res, 'Không tìm thấy banner', 404);
    const reason = String(req.body.reason || '').trim().slice(0, 300) || 'Nội dung banner chưa phù hợp';
    if (!banner.draft) {
      banner.draft = banner.live; // kept, so the recruiter can correct it
      banner.review_status = 'rejected';
      banner.reject_reason = reason;
    }
    banner.live = null;
    await banner.save();
    await notifyUser(await ownerOf(banner), {
      title: `${nameOf(banner)} đã bị gỡ`,
      message: `Lý do: ${reason}. Bạn có thể sửa và gửi lại.`,
      type: 'warning', priority: 'high', action_url: `/recruiter/subscription#${banner.position}`
    });
    return res.json({ success: true, message: 'Đã gỡ banner' });
  } catch (e) {
    return next(e);
  }
};

// ---- Seats ----
const company = (s) => ({ company_name: s.recruiter_id.company_name, since: s.held_at, queued_at: s.queued_at, end_date: s.subscription_id?.end_date || null });

const slotList = async () =>
  (await getSlots()).map((s) => ({ ...s, name: SLOTS[s.position].name, holding: s.holding.map(company), waiting: s.waiting.map(company) }));

exports.listSlots = async (req, res, next) => {
  try {
    res.json({ success: true, data: await slotList() });
  } catch (e) {
    next(e);
  }
};

/** Change the number of seats of one place; seats already held cannot be taken away. */
exports.setCapacity = async (req, res, next) => {
  try {
    const { position, place } = req.params;
    const slot = (await getSlots()).find((s) => s.position === position && String(s.place) === place);
    if (!slot) return error400(res, 'Không tìm thấy vị trí banner', 404);
    const capacity = Number(req.body.capacity);
    if (!Number.isInteger(capacity)) return error400(res, 'Số suất phải là số nguyên');
    if (capacity < slot.holding.length) return error400(res, `Đang có ${slot.holding.length} công ty giữ suất này, không thể giảm xuống ${capacity}`, 409);
    await BannerSlot.findOneAndUpdate(
      { position, place: slot.place },
      { $set: { capacity, updated_by: req.user.id } },
      { upsert: true, runValidators: true }
    );
    await syncSeats(); // more seats: the waiting companies get them now
    return res.json({ success: true, message: 'Đã cập nhật số suất', data: await slotList() });
  } catch (e) {
    if (e.name === 'ValidationError') return error400(res, Object.values(e.errors)[0].message);
    return next(e);
  }
};
