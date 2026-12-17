import JobRecommendations from '@/components/common/JobRecommendations';
import { HeroBanner, StripBanner } from '@/components/banners/BannerSlots';
import CompanyLogo from '@/components/jobs/CompanyLogo';
import TopBrands from '@/components/home/TopBrands';
import JobCard, { JobCardSkeleton } from '@/components/jobs/JobCard';
import { categoryName, EXPERIENCES, LOCATIONS, SALARIES } from '@/components/jobs/options';
import SearchBar from '@/components/jobs/SearchBar';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import useSavedJobs from '@/hooks/useSavedJobs';
import contentService from '@/services/contentService';
import jobService from '@/services/jobService';
import recruiterService from '@/services/recruiterService';
import { assetUrl } from '@/utils/assetUrl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BsFire } from 'react-icons/bs';
import { FiArrowRight, FiBriefcase, FiChevronLeft, FiChevronRight, FiClock, FiCpu, FiFileText, FiFilter, FiGrid, FiMessageCircle, FiMic, FiUsers } from 'react-icons/fi';
import { useSelector } from 'react-redux';
import { Link, useNavigate } from 'react-router';

const PER_PAGE = 9;
const FALLBACK_CATEGORIES = ['Frontend Developer', 'Backend Developer', 'Fullstack Developer', 'Mobile Developer', 'DevOps Engineer', 'Data Scientist'];
const POPULAR = ['React', 'Node.js', 'Java', 'Python', 'DevOps', 'Tester'];
const rows = (res) => {
  const data = res?.data?.data || res?.data || [];
  return Array.isArray(data) ? data : [];
};
const clean = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== '' && v !== undefined && v !== null));
const jobsLink = (params) => `/jobs?${new URLSearchParams(clean(params))}`;

const Heading = ({ icon: Icon, title, sub, to, more }) => (
  <div className="section-head">
    <div>
      <h2>{Icon && <span className="head-icon"><Icon aria-hidden="true" /></span>}{title}</h2>
      {sub && <p>{sub}</p>}
    </div>
    {to && <Link to={to} className="more">{more} <FiArrowRight aria-hidden="true" /></Link>}
  </div>
);

/** Jobs of the home page: pick what to filter by, then one value; pages change in place. */
const JobBoard = ({ categories }) => {
  const groups = [
    { key: 'location', label: 'Địa điểm', values: [...LOCATIONS, 'Remote'].map((l) => ({ label: l, params: { location: l } })) },
    { key: 'salary', label: 'Mức lương', values: SALARIES.map((s) => ({ label: s.label, params: { salary_min: s.min, salary_max: s.max } })) },
    { key: 'experience', label: 'Kinh nghiệm', values: EXPERIENCES.map((e) => ({ label: e.label, params: { experience: e.value } })) },
    { key: 'category', label: 'Danh mục', values: categories.slice(0, 14).map((c) => ({ label: categoryName(c), raw: true, params: { category: c._id } })) }
  ].filter((g) => g.values.length);

  const [group, setGroup] = useState('location');
  const [pick, setPick] = useState(-1); // -1 = all
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ jobs: [], total: 0, pages: 0, loading: true });
  const chips = useRef(null);
  const request = useRef(0);
  const { saved, toggle } = useSavedJobs();

  const current = groups.find((g) => g.key === group) || groups[0];
  const paramsKey = JSON.stringify(clean(current.values[pick]?.params || {}));

  const load = useCallback(
    async ({ silent = false } = {}) => {
      const mine = ++request.current;
      if (!silent) setState((s) => ({ ...s, loading: true }));
      try {
        const res = await jobService.getJobs({ limit: PER_PAGE, page, sort: 'featured', ...JSON.parse(paramsKey) });
        if (mine !== request.current) return; // an older answer must not replace a newer filter
        setState({ jobs: rows(res), total: res.total ?? res.pagination?.total ?? 0, pages: res.pagination?.totalPages || 0, loading: false });
      } catch {
        if (mine === request.current) setState((s) => (silent ? s : { jobs: [], total: 0, pages: 0, loading: false }));
      }
    },
    [page, paramsKey]
  );

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['/jobs', '/admin/jobs'], () => load({ silent: true }));

  const choose = (i) => {
    setPick(i);
    setPage(1);
  };
  const scroll = (d) => chips.current?.scrollBy({ left: d * 260, behavior: 'smooth' });

  return (
    <section className="min-w-0">
      <Heading icon={BsFire} title="Việc làm tốt nhất" sub="Tin nổi bật hiển thị trước, sau đó là tin mới nhất" to={jobsLink(JSON.parse(paramsKey))} more="Xem tất cả" />

      <div className="filterbar bg-white">
        <label className="by">
          <FiFilter aria-hidden="true" />
          <span>Lọc theo:</span>
          <select value={group} onChange={(e) => { setGroup(e.target.value); choose(-1); }}>
            {groups.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          </select>
        </label>
        <button type="button" className="round" aria-label="Cuộn sang trái" onClick={() => scroll(-1)}><FiChevronLeft /></button>
        <div className="chips" ref={chips}>
          <button type="button" className={pick === -1 ? 'on' : ''} aria-pressed={pick === -1} onClick={() => choose(-1)}>Tất cả</button>
          {current.values.map((v, i) => (
            <button key={v.label} type="button" className={pick === i ? 'on' : ''} aria-pressed={pick === i} onClick={() => choose(i)}>{v.label}</button>
          ))}
        </div>
        <button type="button" className="round" aria-label="Cuộn sang phải" onClick={() => scroll(1)}><FiChevronRight /></button>
      </div>

      <div className={`job-grid ${state.loading && state.jobs.length ? 'dim' : ''}`} aria-busy={state.loading}>
        {state.loading && !state.jobs.length
          ? Array.from({ length: 6 }, (_, i) => <JobCardSkeleton key={i} />)
          : state.jobs.map((job) => <JobCard key={job._id} job={job} saved={saved.has(job._id)} onSave={toggle} />)}
      </div>
      {!state.loading && !state.jobs.length && (
        <div className="empty bg-white">
          <p>Chưa có việc làm nào phù hợp với bộ lọc này</p>
          {pick !== -1 && <button type="button" className="rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white" onClick={() => choose(-1)}>Xem tất cả việc làm</button>}
        </div>
      )}
      {state.pages > 1 && (
        <div className="pager">
          <button type="button" className="round" aria-label="Trang trước" disabled={page <= 1} onClick={() => setPage(page - 1)}><FiChevronLeft /></button>
          <span>{`${page} / ${state.pages} trang`}</span>
          <button type="button" className="round" aria-label="Trang sau" disabled={page >= state.pages} onClick={() => setPage(page + 1)}><FiChevronRight /></button>
        </div>
      )}
    </section>
  );
};

const TOOLS = [
  { icon: FiCpu, title: 'Gợi ý việc làm bằng AI', text: 'Tìm tin phù hợp với kỹ năng trong hồ sơ của bạn.', to: '/candidate/recommended-jobs' },
  { icon: FiMic, title: 'Phỏng vấn thử AI', text: 'Luyện trả lời bằng giọng nói và nhận góp ý.', to: '/candidate/mock-interview' },
  { icon: FiMessageCircle, title: 'Trợ lý AI', text: 'Hỏi đáp về nghề nghiệp, CV và kỹ năng.', to: '/candidate/ai-chat' },
  { icon: FiUsers, title: 'Tìm ứng viên', text: 'Dành cho nhà tuyển dụng cần tìm người giỏi.', to: '/find-candidates' }
];

const Home = () => {
  const { user, isAuthenticated } = useSelector((state) => state.auth);
  const navigate = useNavigate();
  const [categories, setCategories] = useState([]);
  const [posts, setPosts] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [stats, setStats] = useState({});
  const [allCategories, setAllCategories] = useState(false);
  const companyRow = useRef(null);

  const load = useCallback(() => {
    // each block loads on its own: one failing request never empties the whole page
    jobService.getJobCategories({ is_active: true, limit: 100 })
      .then((r) => setCategories(rows(r).filter((c) => categoryName(c)).sort((a, b) => (b.jobs_count || 0) - (a.jobs_count || 0))))
      .catch(() => {});
    recruiterService.getPublicRecruiters({ limit: 16 }).then((r) => setCompanies(rows(r))).catch(() => {});
    jobService.getJobGlobalStats().then((r) => setStats(r.data || {})).catch(() => {});
    contentService.getContentByType('blog', { limit: 3, sort: '-published_at' }).then((r) => setPosts(rows(r))).catch(() => {});
  }, []);

  useEffect(load, [load]);
  useLiveRefresh(['job-categories', '/admin/jobs', '/content'], load);

  const menu = categories.length
    ? categories.map((c) => ({ key: c._id, name: categoryName(c), count: c.jobs_count || 0, text: c.description, to: jobsLink({ category: c._id }) }))
    : FALLBACK_CATEGORIES.map((name) => ({ key: name, name, to: jobsLink({ search: name }) }));
  const scrollCompanies = (d) => companyRow.current?.scrollBy({ left: d * companyRow.current.clientWidth * 0.8, behavior: 'smooth' });

  return (
    <div className="home">
      {/* 1. Search */}
      <section className="home-top">
        <div className="wrap">
          <h1>Tìm công việc IT <span className="text-aurora">phù hợp nhất</span> với bạn</h1>
          <p className="lead">Tin tuyển dụng công nghệ cập nhật mỗi ngày, kết nối thẳng với nhà tuyển dụng.</p>
          <SearchBar categories={categories} onSearch={(v) => navigate(jobsLink(v))} />
          <div className="popular">
            <span>Tìm kiếm phổ biến:</span>
            {POPULAR.map((term) => <Link key={term} to={jobsLink({ search: term })}>{term}</Link>)}
          </div>
        </div>
      </section>

      <div className="wrap stack">
        {/* 2. Categories next to the sliding banner */}
        <section className="showcase">
          <nav className="cat-menu bg-white" aria-label="Danh mục nghề nghiệp">
            <p className="cat-title"><FiGrid aria-hidden="true" /> Danh mục nghề nghiệp</p>
            <ul>
              {menu.slice(0, 7).map((c) => (
                <li key={c.key}>
                  <Link to={c.to}>
                    <span className="truncate">{c.name}</span>
                    {c.count !== undefined && <em>{c.count}</em>}
                    <FiChevronRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
            <a href="#danh-muc" className="cat-all">Xem tất cả danh mục <FiArrowRight aria-hidden="true" /></a>
          </nav>
          <div className="showcase-main">
            <HeroBanner />
            <dl className="facts bg-white">
              {[[FiBriefcase, stats.totalJobs, 'Việc làm'], [FiGrid, stats.totalCompanies, 'Công ty'], [FiUsers, stats.totalCandidates, 'Ứng viên']].map(([Icon, n, label]) => (
                <div key={label}>
                  <span className="head-icon"><Icon aria-hidden="true" /></span>
                  <div>
                    <dd>{n ?? '–'}</dd>
                    <dt>{label}</dt>
                  </div>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* 3. Personal suggestions */}
        {isAuthenticated && user?.role === 'candidate' && (
          <section>
            <Heading icon={FiCpu} title="Gợi ý cho riêng bạn" sub="Dựa trên kỹ năng và mục tiêu nghề nghiệp của bạn" to="/candidate/recommended-jobs" more="Xem tất cả" />
            <div className="rounded-2xl bg-white p-5 shadow-sm"><JobRecommendations limit={4} showTitle={false} showReasons /></div>
          </section>
        )}

        {/* 4. Jobs */}
        <JobBoard categories={categories} />

        {/* 5. Big brands: places sold in the plans */}
        <TopBrands />

        {/* 6. Advertising strip */}
        <StripBanner />

        {/* 6. Companies */}
        {companies.length > 0 && (
          <section>
            <Heading icon={FiUsers} title="Nhà tuyển dụng" sub="Các công ty đã được xác minh trên hệ thống" to="/companies" more="Xem tất cả công ty" />
            <div className="company-row-wrap">
              <button type="button" className="round prev" aria-label="Cuộn sang trái" onClick={() => scrollCompanies(-1)}><FiChevronLeft /></button>
              <div className="company-row" ref={companyRow}>
                {companies.map((c) => (
                  <Link key={c._id} to={`/jobs?company=${c._id}`} className="company-tile bg-white">
                    <CompanyLogo company={c} className="h-16 w-16" />
                    <strong data-no-i18n>{c.company_name}</strong>
                    <span>{c.industry || 'Công nghệ thông tin'}</span>
                  </Link>
                ))}
              </div>
              <button type="button" className="round next" aria-label="Cuộn sang phải" onClick={() => scrollCompanies(1)}><FiChevronRight /></button>
            </div>
          </section>
        )}

        {/* 7. Categories */}
        <section id="danh-muc" className="scroll-mt-28">
          <Heading icon={FiGrid} title="Việc làm theo danh mục" sub="Tìm cơ hội phù hợp với chuyên môn của bạn" />
          <div className="cat-grid">
            {(allCategories ? menu : menu.slice(0, 8)).map((c) => (
              <Link key={c.key} to={c.to} className="cat-tile bg-white">
                <span className="head-icon"><FiBriefcase aria-hidden="true" /></span>
                <strong>{c.name}</strong>
                {c.count !== undefined && <span>{c.count} việc làm</span>}
              </Link>
            ))}
          </div>
          {menu.length > 8 && (
            <div className="mt-6 text-center">
              <button type="button" className="rounded-xl border border-gray-300 bg-white px-6 py-2.5 font-semibold text-gray-700" onClick={() => setAllCategories(!allCategories)}>
                {allCategories ? 'Thu gọn bớt' : `Xem tất cả ${menu.length} danh mục`}
              </button>
            </div>
          )}
        </section>

        {/* 8. Tools */}
        <section>
          <Heading icon={FiCpu} title="Công cụ hỗ trợ" sub="Chuẩn bị tốt hơn cho công việc tiếp theo" />
          <div className="tool-grid">
            {TOOLS.map((tool) => (
              <Link key={tool.to} to={tool.to} className="tool bg-white">
                <span className="tool-icon"><tool.icon aria-hidden="true" /></span>
                <strong>{tool.title}</strong>
                <span>{tool.text}</span>
              </Link>
            ))}
          </div>
        </section>

        {/* 9. Blog */}
        {posts.length > 0 && (
          <section>
            <Heading icon={FiFileText} title="Bài viết mới nhất" sub="Cập nhật xu hướng và kiến thức ngành IT" to="/blog" more="Xem tất cả bài viết" />
            <div className="post-grid">
              {posts.map((post) => (
                <Link key={post._id} to={`/blog/${post.slug || post._id}`} className="post bg-white">
                  {post.featured_image_url && <img src={assetUrl(post.featured_image_url)} alt="" loading="lazy" onError={(e) => e.currentTarget.remove()} />}
                  <div>
                    <span className="date"><FiClock aria-hidden="true" /> {new Date(post.published_at || post.created_at).toLocaleDateString('vi-VN')}</span>
                    <strong data-no-i18n>{post.title}</strong>
                    <p data-no-i18n>{post.excerpt || String(post.content || '').replace(/<[^>]*>/g, ' ').slice(0, 140)}</p>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* 10. Call to action */}
        {!isAuthenticated && (
          <section className="cta">
            <div>
              <h2>Sẵn sàng bắt đầu hành trình mới?</h2>
              <p>Tạo hồ sơ miễn phí để nhận gợi ý việc làm và ứng tuyển nhanh hơn.</p>
            </div>
            <div className="cta-actions">
              <Link to="/register" className="solid">Đăng ký miễn phí</Link>
              <Link to="/about" className="ghost">Tìm hiểu thêm</Link>
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default Home;
