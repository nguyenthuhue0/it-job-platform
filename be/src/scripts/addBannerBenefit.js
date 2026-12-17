/**
 * Adds the place benefits (features.banner_top, features.brand_top) to the plans that do not have them:
 * a value of the removed vertical banner (features.banner_side) becomes the brand place, then it is deleted;
 * the most expensive paid plan gets Top 1, then Top 2, Top 3, every other plan none. Values already set are kept.
 *   node src/scripts/addBannerBenefit.js [--apply]
 */
require('dotenv').config();
const mongoose = require('mongoose');
const { SLOTS } = require('../config/bannerSlots');

(async () => {
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);
  const apply = process.argv.includes('--apply');
  const col = mongoose.connection.collection('serviceplans');
  const plans = await col.find({}).sort({ price: -1 }).toArray();
  const paid = plans.filter((p) => p.is_active !== false && Number(p.price) > 0);
  for (const p of plans) {
    const i = paid.indexOf(p);
    const top = i >= 0 && i < 3 ? i + 1 : 0;
    for (const { feature, name } of Object.values(SLOTS)) {
      const old = feature === 'brand_top' ? p.features?.banner_side : undefined;
      const has = p.features?.[feature] ?? old;
      console.log(`${p.name} (${p.price}đ) - ${name}: ${has !== undefined ? `đã có Top ${has}` : top ? `đặt Top ${top}` : "không có"}`);
      const value = p.features?.[feature] === undefined ? (old ?? (top || undefined)) : undefined;
      if (value !== undefined && apply) await col.updateOne({ _id: p._id, [`features.${feature}`]: { $exists: false } }, { $set: { [`features.${feature}`]: value } });
    }
    if (p.features?.banner_side !== undefined) {
      console.log(`${p.name}: xóa Banner dọc`);
      if (apply) await col.updateOne({ _id: p._id }, { $unset: { 'features.banner_side': 1 } });
    }
  }
  console.log(apply ? 'Đã ghi.' : 'Chạy thử, chưa ghi. Thêm --apply để ghi.');
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
