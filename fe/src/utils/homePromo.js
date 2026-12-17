/**
 * "Quảng bá trên trang chủ": the two home-page benefits of a plan, named the same way for admins,
 * recruiters and visitors. Stored per plan as places (1 is best, 0 = not included):
 *   brand_top  -> the company's logo card in "Thương hiệu lớn tiêu biểu"
 *   banner_top -> the company's picture in the home-page slider
 *
 * Place 1 = special place of the highest plan, limited seats ("Banner đầu tiên": 1, "Logo nổi bật": 3);
 * place 2 = standard place, no limit, shown after the special one in the order companies bought their plan.
 * A plan picks ONE level; each level is a fixed pair of places:
 *   Không có                         brand 0, banner 0
 *   Logo công ty                     brand 2, banner 0   (e.g. Startup)
 *   Logo + Banner                    brand 2, banner 2   (e.g. Premium)
 *   Logo nổi bật + Banner đầu tiên   brand 1, banner 1   (e.g. Enterprise)
 * Older plans may hold 3: same as 2.
 */
export const PROMO_LABEL = 'Quảng bá trên trang chủ';
export const PROMO_KEYS = ['brand_top', 'banner_top'];

export const PROMO_LEVELS = [
  { key: 'none', brand_top: 0, banner_top: 0, label: 'Không có', hint: 'Công ty không xuất hiện trên trang chủ.' },
  { key: 'logo', brand_top: 2, banner_top: 0, label: 'Logo công ty', hint: 'Thẻ logo trong mục Thương hiệu tiêu biểu (sau các Logo nổi bật, theo thứ tự thời gian mua gói), lấy tự động từ hồ sơ công ty.' },
  { key: 'logo_banner', brand_top: 2, banner_top: 2, label: 'Logo + Banner',
    hint: 'Thẻ logo trong mục Thương hiệu tiêu biểu và ảnh banner trên thanh trượt trang chủ, xếp sau vị trí đặc biệt theo thứ tự thời gian mua gói (nhà tuyển dụng tự tải ảnh, Admin duyệt).' },
  { key: 'top', brand_top: 1, banner_top: 1, label: 'Logo nổi bật + Banner đầu tiên',
    hint: 'Vị trí đặc biệt, số suất có hạn: banner xuất hiện đầu tiên trên thanh trượt và thẻ logo lớn có ảnh bìa đứng đầu mục Thương hiệu tiêu biểu. Hết suất thì tạm hiển thị ở vị trí thường tới khi có suất.' },
];

const placeOf = (v) => (Number(v) >= 1 ? Math.min(Number(v), 2) : 0); // 3 (older plans) = standard place

/** The level a plan's features match, or null for an old, hand-made combination. */
export const promoLevelOf = (features = {}) =>
  PROMO_LEVELS.find((l) => l.brand_top === placeOf(features.brand_top) && l.banner_top === placeOf(features.banner_top)) || null;

/** "Logo + Banner" ... ('' when the plan has no home-page promotion). Works for any combination. */
export const homePromoText = (features = {}) => {
  const brand = Number(features.brand_top || 0);
  const banner = Number(features.banner_top || 0);
  const logo = brand === 1 ? 'Logo nổi bật' : brand > 0 ? (banner > 0 ? 'Logo' : 'Logo công ty') : '';
  const pic = banner === 1 ? 'Banner đầu tiên' : banner > 0 ? 'Banner' : '';
  return [logo, pic].filter(Boolean).join(' + ');
};

/** Where a place shows up, in the words recruiters see (seat manager, banner review, banner setup). */
export const POSITION_NAMES = {
  home_hero: 'Banner trên thanh trượt trang chủ',
  top_brand: 'Logo trong mục Thương hiệu tiêu biểu',
};
const PLACE_NAMES = {
  home_hero: { 1: 'Banner đầu tiên', 2: 'Banner' },
  top_brand: { 1: 'Logo nổi bật', 2: 'Logo' },
};
export const placeName = (position, place) => PLACE_NAMES[position]?.[placeOf(place)] || `Vị trí ${place}`;
