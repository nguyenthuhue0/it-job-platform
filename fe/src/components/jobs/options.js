// Filter values shared by the home page and the job list (the server understands exactly these)
export const LOCATIONS = ['Hà Nội', 'Hồ Chí Minh', 'Đà Nẵng', 'Cần Thơ', 'Hải Phòng', 'Bình Dương'];
export const SALARIES = [
  { label: 'Dưới 15 triệu', max: 15000000 },
  { label: '15 - 25 triệu', min: 15000000, max: 25000000 },
  { label: '25 - 40 triệu', min: 25000000, max: 40000000 },
  { label: '40 - 60 triệu', min: 40000000, max: 60000000 },
  { label: 'Trên 60 triệu', min: 60000000 }
];
export const EXPERIENCES = [
  { value: '0', label: 'Chưa có kinh nghiệm' },
  { value: '1', label: 'Đến 1 năm' },
  { value: '3', label: 'Đến 3 năm' },
  { value: '5', label: 'Đến 5 năm' }
];
export const JOB_TYPES = [
  { value: 'full_time', label: 'Toàn thời gian' },
  { value: 'part_time', label: 'Bán thời gian' },
  { value: 'contract', label: 'Hợp đồng' },
  { value: 'internship', label: 'Thực tập' },
  { value: 'freelance', label: 'Freelance' }
];
export const WORK_PLACES = [
  { value: 'onsite', label: 'Tại văn phòng' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'remote', label: 'Làm việc từ xa' }
];
export const SORTS = [
  { value: '-created_at', label: 'Mới nhất' },
  { value: 'featured', label: 'Nổi bật trước' },
  { value: '-salary_max', label: 'Lương cao nhất' },
  { value: '-views_count', label: 'Xem nhiều nhất' }
];

const m = (n) => Math.round(n / 1000000);
export const salaryText = (min, max) => {
  if (!min && !max) return 'Thỏa thuận';
  if (min && max) return `${m(min)} - ${m(max)} triệu`;
  return min ? `Từ ${m(min)} triệu` : `Đến ${m(max)} triệu`;
};
export const postedText = (date) => {
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86400000);
  if (!(days >= 0)) return '';
  if (days === 0) return 'Hôm nay';
  if (days === 1) return 'Hôm qua';
  if (days < 30) return `${days} ngày trước`;
  return new Date(date).toLocaleDateString('vi-VN');
};
export const expText = (exp) => {
  const { min, max } = exp || {};
  if (min && max && max !== min) return `${min} - ${max} năm`;
  if (min) return `${min} năm`;
  return max ? `Đến ${max} năm` : 'Không yêu cầu kinh nghiệm';
};
export const categoryName = (c) => c?.name || c?.category_name || '';
