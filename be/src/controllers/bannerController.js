const Banner = require('../models/Banner');
const RecruiterBanner = require('../models/RecruiterBanner');
const { getPaidBanners } = require('../services/homeBanners');
const { getTopBrands } = require('../services/topBrands');

const FIELDS = ['title', 'subtitle', 'button_text', 'advertiser', 'image_url', 'link_url', 'position', 'sort_order', 'is_active', 'start_at', 'end_at'];
const pick = (body = {}) =>
  Object.fromEntries(
    FIELDS.filter((f) => body[f] !== undefined).map((f) => [f, ['start_at', 'end_at'].includes(f) && !body[f] ? null : body[f]])
  );

const fail = (res, next, error) => {
  if (error.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: Object.values(error.errors)[0].message });
  }
  return next(error);
};
const notFound = (res) => res.status(404).json({ success: false, message: 'Không tìm thấy banner' });

// @route GET /banners   (public) banners running now, all positions
exports.getRunningBanners = async (req, res, next) => {
  try {
    const [paid, own] = await Promise.all([getPaidBanners(), Banner.find(Banner.running())
      .select('title subtitle button_text advertiser image_url link_url position sort_order')
      .sort('position sort_order -created_at')
      .limit(60)]);
    // recruiters' places first (Top 1, 2, 3), then the banners of the site
    res.json({ success: true, data: [...paid, ...own] });
  } catch (error) {
    next(error);
  }
};

// @route GET /banners/brands   (public) "Thương hiệu lớn tiêu biểu"
exports.getBrands = async (req, res, next) => {
  try {
    res.json({ success: true, data: await getTopBrands() });
  } catch (error) {
    next(error);
  }
};

// @route POST /banners/:id/view|click   (public) counters
const count = (field) => async (req, res, next) => {
  try {
    const inc = [{ $inc: { [field]: 1 } }, { timestamps: false }];
    const r = await Banner.updateOne({ _id: req.params.id, ...Banner.running() }, ...inc);
    if (!r.matchedCount) await RecruiterBanner.updateOne({ _id: req.params.id, live: { $ne: null }, is_paused: false }, ...inc);
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
exports.countView = count('views');
exports.countClick = count('clicks');

// ---- Admin ----
exports.listBanners = async (req, res, next) => {
  try {
    res.json({ success: true, data: await Banner.find().sort('position sort_order -created_at') });
  } catch (error) {
    next(error);
  }
};

exports.createBanner = async (req, res, next) => {
  try {
    const data = await Banner.create({ ...pick(req.body), created_by: req.user.id });
    res.status(201).json({ success: true, message: 'Đã thêm banner', data });
  } catch (error) {
    fail(res, next, error);
  }
};

exports.updateBanner = async (req, res, next) => {
  try {
    const banner = await Banner.findById(req.params.id);
    if (!banner) return notFound(res);
    banner.set(pick(req.body));
    await banner.save();
    res.json({ success: true, message: 'Đã cập nhật banner', data: banner });
  } catch (error) {
    fail(res, next, error);
  }
};

exports.deleteBanner = async (req, res, next) => {
  try {
    if (!(await Banner.findByIdAndDelete(req.params.id))) return notFound(res);
    res.json({ success: true, message: 'Đã xóa banner' });
  } catch (error) {
    next(error);
  }
};
