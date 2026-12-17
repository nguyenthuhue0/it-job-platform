const mongoose = require('mongoose');
const Banner = require('./Banner');

const { SLOTS } = require('../config/bannerSlots');

const { isSafeLink, isSafeImage } = Banner;

// What is shown. `live` is on the home page, `draft` waits for an admin; changing a banner never takes the live one down.
const content = {
  title: { type: String, required: [true, 'Vui lòng nhập tiêu đề banner'], trim: true, maxlength: [90, 'Tiêu đề tối đa 90 ký tự'] },
  subtitle: { type: String, trim: true, maxlength: [180, 'Mô tả tối đa 180 ký tự'], default: '' },
  button_text: { type: String, trim: true, maxlength: [30, 'Chữ trên nút tối đa 30 ký tự'], default: '' },
  image_url: { type: String, trim: true, required: [true, 'Vui lòng chọn ảnh banner'], validate: [isSafeImage, 'Đường dẫn ảnh không hợp lệ'] },
  image_file_id: { type: mongoose.Schema.Types.ObjectId, ref: 'FileUpload', default: null },
  job_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', default: null }, // set when the link is one of the company's jobs
  link_url: { type: String, trim: true, default: '', validate: [isSafeLink, 'Liên kết phải bắt đầu bằng / hoặc https://'] },
  updated_at: { type: Date, default: Date.now }
};
const part = () => new mongoose.Schema(content, { _id: false });

const recruiterBannerSchema = new mongoose.Schema(
  {
    recruiter_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Recruiter', required: true },
    position: { type: String, enum: Object.keys(SLOTS).filter((p) => SLOTS[p].banner), required: true, default: 'home_hero' },
    live: { type: part(), default: null },
    draft: { type: part(), default: null },
    // of the draft; 'none' = nothing waiting
    review_status: { type: String, enum: ['none', 'pending', 'rejected'], default: 'none' },
    reject_reason: { type: String, trim: true, maxlength: 300, default: '' },
    approved_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    approved_at: { type: Date, default: null },
    is_paused: { type: Boolean, default: false }, // switched off by the recruiter
    views: { type: Number, default: 0 },
    clicks: { type: Number, default: 0 }
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' } }
);

recruiterBannerSchema.index({ recruiter_id: 1, position: 1 }, { unique: true }); // one banner per company and position
recruiterBannerSchema.index({ review_status: 1 });

module.exports = mongoose.model('RecruiterBanner', recruiterBannerSchema);
