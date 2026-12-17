/** Official plan ladder, cheapest first. Used by the seeder and by scripts/migratePlans.js. */
module.exports = [
  {
    legacy_name: 'Basic',
    name: 'Miễn phí', price: 0, duration_days: 30, plan_type: 'basic', sort_order: 1, is_popular: false, color: '#6c757d',
    description: 'Áp dụng sẵn cho mọi nhà tuyển dụng',
    features: { job_posts_limit: 3, featured_jobs: 0, candidate_search: false, advanced_analytics: false, priority_support: false, cv_downloads: 0, banner_top: 0, brand_top: 0 },
  },
  {
    legacy_name: 'Startup Special',
    name: 'Startup', price: 250000, duration_days: 30, plan_type: 'premium', sort_order: 2, is_popular: false, color: '#17a2b8',
    description: 'Dành cho doanh nghiệp nhỏ mới bắt đầu tuyển dụng',
    features: { job_posts_limit: 8, featured_jobs: 1, candidate_search: true, advanced_analytics: true, priority_support: true, cv_downloads: 100, banner_top: 3, brand_top: 3 },
  },
  {
    legacy_name: 'Premium',
    name: 'Premium', price: 500000, duration_days: 30, plan_type: 'premium', sort_order: 3, is_popular: true, color: '#007bff',
    description: 'Dành cho doanh nghiệp tuyển dụng thường xuyên',
    features: { job_posts_limit: 15, featured_jobs: 3, candidate_search: true, advanced_analytics: true, priority_support: true, cv_downloads: 200, banner_top: 2, brand_top: 2 },
  },
  {
    legacy_name: 'Enterprise',
    name: 'Enterprise', price: 1500000, duration_days: 30, plan_type: 'enterprise', sort_order: 4, is_popular: false, color: '#28a745',
    description: 'Dành cho doanh nghiệp lớn, không giới hạn',
    features: { job_posts_limit: 999, featured_jobs: 999, candidate_search: true, advanced_analytics: true, priority_support: true, cv_downloads: 999, banner_top: 1, brand_top: 1 },
  },
];
