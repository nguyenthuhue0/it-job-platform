const mongoose = require('mongoose');

// Where a banner is shown on the site
const POSITIONS = ['home_hero', 'home_strip', 'sidebar', 'list_top'];

// Internal path ("/jobs") or an http(s) address; anything else (javascript:, //host) is refused
const isSafeLink = (v) => !v || /^\/(?![/\\])/.test(v) || /^https?:\/\/[^\s]+$/i.test(v);
const isSafeImage = (v) => !v || /^\/uploads\/[\w./-]+$/.test(v) || /^https?:\/\/[^\s]+$/i.test(v);

const bannerSchema = new mongoose.Schema(
  {
    title: { type: String, required: [true, 'Vui lòng nhập tiêu đề banner'], trim: true, maxlength: [90, 'Tiêu đề tối đa 90 ký tự'] },
    subtitle: { type: String, trim: true, maxlength: [180, 'Mô tả tối đa 180 ký tự'], default: '' },
    button_text: { type: String, trim: true, maxlength: [30, 'Chữ trên nút tối đa 30 ký tự'], default: '' },
    advertiser: { type: String, trim: true, maxlength: [80, 'Tên đơn vị quảng cáo tối đa 80 ký tự'], default: '' },
    image_url: { type: String, trim: true, default: '', validate: [isSafeImage, 'Đường dẫn ảnh không hợp lệ'] },
    link_url: { type: String, trim: true, default: '', validate: [isSafeLink, 'Liên kết phải bắt đầu bằng / hoặc https://'] },
    position: { type: String, enum: POSITIONS, required: true, default: 'home_hero' },
    sort_order: { type: Number, default: 0 },
    is_active: { type: Boolean, default: true },
    start_at: { type: Date, default: null },
    end_at: {
      type: Date,
      default: null,
      validate: [function (v) { return !v || !this.start_at || v > this.start_at; }, 'Ngày kết thúc phải sau ngày bắt đầu']
    },
    views: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 },
    created_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

bannerSchema.index({ position: 1, is_active: 1, sort_order: 1 });

/** Filter of the banners that are running right now. */
bannerSchema.statics.running = (now = new Date()) => ({
  is_active: true,
  $and: [
    { $or: [{ start_at: null }, { start_at: { $lte: now } }] },
    { $or: [{ end_at: null }, { end_at: { $gt: now } }] }
  ]
});

module.exports = mongoose.model('Banner', bannerSchema);
module.exports.POSITIONS = POSITIONS;
module.exports.isSafeLink = isSafeLink;
module.exports.isSafeImage = isSafeImage;
