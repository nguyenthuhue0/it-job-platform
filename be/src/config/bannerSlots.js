/**
 * Home-page places sold inside the plans ("Quảng bá trên trang chủ"). position -> benefit of the plan
 * (ServicePlan.features). banner: true = the company shows a picture it uploads (RecruiterBanner); otherwise its
 * profile (logo card) is shown.
 *
 * Two places per position:
 *   1 = the special place of the highest plan, LIMITED seats set by the admin:
 *       "Banner đầu tiên" (1 seat) and "Logo nổi bật" (3 seats);
 *   2 = the standard place, NO limit: every company with the benefit is shown after the special place,
 *       in the order they bought their plan. A company waiting for a special place is shown here meanwhile.
 * Older plans may still say 3: it means the standard place (see bannerPlacesOf).
 */
module.exports = {
  PLACES: [1, 2],
  LIMITED_PLACES: [1],
  STANDARD_PLACE: 2,
  SLOTS: {
    home_hero: { feature: 'banner_top', name: 'Banner trang chủ', banner: true },
    top_brand: { feature: 'brand_top', name: 'Thương hiệu tiêu biểu' }
  },
  // seats of the special places; the admin changes them in "Quản lý gói dịch vụ" / "Banner quảng cáo" (BannerSlot)
  DEFAULT_CAPACITY: {
    home_hero: { 1: 1 },
    top_brand: { 1: 3 }
  },
  MAX_CAPACITY: 20,
  // what the API says is left on a place without a limit (JSON has no Infinity)
  NO_LIMIT_LEFT: 9999
};
