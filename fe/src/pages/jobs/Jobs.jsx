import { ListBanner, SideBanner } from '@/components/banners/BannerSlots';
import JobRecommendations from '@/components/common/JobRecommendations';
import JobCard, { JobCardSkeleton } from '@/components/jobs/JobCard';
import { categoryName, EXPERIENCES, JOB_TYPES, SALARIES, SORTS, WORK_PLACES } from '@/components/jobs/options';
import SearchBar from '@/components/jobs/SearchBar';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import useSavedJobs from '@/hooks/useSavedJobs';
import jobService from '@/services/jobService';
import recruiterService from '@/services/recruiterService';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FiChevronLeft, FiChevronRight, FiFilter, FiSearch, FiX } from 'react-icons/fi';
import { useSelector } from 'react-redux';
import { useSearchParams } from 'react-router';

const LIMIT = 12;
const KEYS = ['search', 'category', 'location', 'company', 'salary_min', 'salary_max', 'experience', 'job_type', 'work_location', 'sort'];

const Group = ({ title, name, value, options, onChange }) => (
  <fieldset className="filter-group">
    <legend>{title}</legend>
    {[{ value: '', label: 'Tất cả' }, ...options].map((o) => (
      <label key={o.value} className="radio">
        <input type="radio" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
        <span>{o.label}</span>
      </label>
    ))}
  </fieldset>
);

const pageNumbers = (page, pages) => {
  const start = Math.max(1, Math.min(page - 2, pages - 4));
  return Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
};

const Jobs = () => {
  // the address bar is the single source of truth: links, back/forward and sharing always work
  const [params, setParams] = useSearchParams();
  const { isAuthenticated, user } = useSelector((s) => s.auth);
  const { saved, toggle } = useSavedJobs();
  const [categories, setCategories] = useState([]);
  const [company, setCompany] = useState(null);
  const [openFilters, setOpenFilters] = useState(false);
  const [state, setState] = useState({ jobs: [], total: 0, pages: 0, loading: true, failed: false });
  const request = useRef(0);
  const top = useRef(null);

  const f = Object.fromEntries(KEYS.map((k) => [k, params.get(k) || '']));
  const page = Math.max(1, parseInt(params.get('page'), 10) || 1);
  const salary = SALARIES.findIndex((s) => String(s.min || '') === f.salary_min && String(s.max || '') === f.salary_max);
  const query = params.toString();

  const update = (changes) => {
    const next = new URLSearchParams(params);
    if (!('page' in changes)) next.delete('page');
    Object.entries(changes).forEach(([k, v]) => (v === '' || v === undefined || v === null ? next.delete(k) : next.set(k, v)));
    setParams(next);
  };

  const load = useCallback(
    async ({ silent = false } = {}) => {
      const mine = ++request.current;
      if (!silent) setState((s) => ({ ...s, loading: true }));
      try {
        const res = await jobService.getJobs({ sort: 'featured', ...Object.fromEntries(new URLSearchParams(query)), limit: LIMIT });
        if (mine !== request.current) return;
        setState({ jobs: Array.isArray(res.data) ? res.data : res.data?.data || [], total: res.total || 0, pages: res.pagination?.totalPages || 0, loading: false, failed: false });
      } catch {
        if (mine === request.current) setState((s) => (silent ? s : { jobs: [], total: 0, pages: 0, loading: false, failed: true }));
      }
    },
    [query]
  );

  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(['/jobs', '/admin/jobs'], () => load({ silent: true }));

  useEffect(() => {
    jobService
      .getJobCategories({ limit: 100 })
      .then((r) => setCategories((r.data || []).filter((c) => categoryName(c))))
      .catch(() => {});
  }, []);

  useEffect(() => {
    setCompany(null);
    if (!f.company) return undefined;
    let alive = true;
    recruiterService
      .getPublicRecruiters({ limit: 100 })
      .then((r) => alive && setCompany((r.data || []).find((c) => c._id === f.company) || null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [f.company]);

  const goPage = (p) => {
    update({ page: p === 1 ? '' : p });
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const companyName = company?.company_name || state.jobs[0]?.recruiter_id?.company_name || 'Công ty';
  const label = (options, v) => options.find((o) => o.value === v)?.label || v;
  const chips = [
    f.search && { text: `“${f.search}”`, raw: true, clear: { search: '' } },
    f.company && { text: companyName, raw: true, clear: { company: '' } },
    f.category && { text: categoryName(categories.find((c) => c._id === f.category)) || 'Danh mục', clear: { category: '' } },
    f.location && { text: f.location, clear: { location: '' } },
    salary >= 0 && { text: SALARIES[salary].label, clear: { salary_min: '', salary_max: '' } },
    f.experience && { text: label(EXPERIENCES, f.experience), clear: { experience: '' } },
    f.job_type && { text: label(JOB_TYPES, f.job_type), clear: { job_type: '' } },
    f.work_location && { text: label(WORK_PLACES, f.work_location), clear: { work_location: '' } }
  ].filter(Boolean);
  const clearAll = () => setParams(f.sort ? { sort: f.sort } : {});

  return (
    <div className="jobs-page">
      <section className="jobs-top">
        <div className="wrap">
          <h1>{f.company ? <>Việc làm tại <span data-no-i18n>{companyName}</span></> : 'Tìm việc làm IT'}</h1>
          <SearchBar key={`${f.search}|${f.category}|${f.location}`} categories={categories} initial={{ search: f.search, category: f.category, location: f.location }} onSearch={update} />
        </div>
      </section>

      <div className="wrap">
        <ListBanner />

        <div className="jobs-layout" ref={top}>
          <aside className={`filters ${openFilters ? 'open' : ''}`}>
            <div className="filter-panel bg-white">
              <div className="filter-head">
                <h2><FiFilter aria-hidden="true" /> Bộ lọc</h2>
                {chips.length > 0 && <button type="button" onClick={clearAll}>Xóa tất cả</button>}
              </div>
              <Group title="Mức lương" name="salary" value={salary >= 0 ? String(salary) : ''} options={SALARIES.map((s, i) => ({ value: String(i), label: s.label }))} onChange={(v) => update({ salary_min: SALARIES[v]?.min, salary_max: SALARIES[v]?.max })} />
              <Group title="Kinh nghiệm" name="experience" value={f.experience} options={EXPERIENCES} onChange={(v) => update({ experience: v })} />
              <Group title="Loại hình" name="job_type" value={f.job_type} options={JOB_TYPES} onChange={(v) => update({ job_type: v })} />
              <Group title="Nơi làm việc" name="work_location" value={f.work_location} options={WORK_PLACES} onChange={(v) => update({ work_location: v })} />
            </div>
            <SideBanner />
            {isAuthenticated && user?.role === 'candidate' && (
              <div className="rounded-2xl bg-white p-5 shadow-sm"><JobRecommendations limit={3} showTitle showReasons={false} /></div>
            )}
          </aside>

          <div className="min-w-0">
            <div className="result-bar">
              <p aria-live="polite">{state.loading ? 'Đang tìm việc làm...' : `Tìm thấy ${state.total} việc làm`}</p>
              <button type="button" className="filter-toggle" aria-expanded={openFilters} onClick={() => setOpenFilters(!openFilters)}><FiFilter aria-hidden="true" /> Bộ lọc</button>
              <label>
                <span>Sắp xếp:</span>
                <select className="border" value={f.sort || 'featured'} onChange={(e) => update({ sort: e.target.value })}>
                  {SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
            </div>

            {chips.length > 0 && (
              <div className="active-chips">
                {chips.map((c) => (
                  <button key={c.text} type="button" onClick={() => update(c.clear)}>
                    <span {...(c.raw ? { 'data-no-i18n': true } : {})}>{c.text}</span> <FiX aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            <div className={`job-list ${state.loading && state.jobs.length ? 'dim' : ''}`} aria-busy={state.loading}>
              {state.loading && !state.jobs.length
                ? Array.from({ length: 5 }, (_, i) => <JobCardSkeleton key={i} wide />)
                : state.jobs.map((job) => <JobCard key={job._id} job={job} wide saved={saved.has(job._id)} onSave={toggle} />)}
            </div>

            {!state.loading && !state.jobs.length && (
              <div className="empty bg-white">
                <FiSearch className="h-10 w-10 text-gray-400" aria-hidden="true" />
                <p>{state.failed ? 'Không tải được danh sách việc làm' : 'Không tìm thấy việc làm nào'}</p>
                <span>{state.failed ? 'Vui lòng kiểm tra kết nối rồi thử lại' : 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm của bạn'}</span>
                <button type="button" className="rounded-xl bg-blue-600 px-5 py-2.5 font-semibold text-white" onClick={state.failed ? () => load() : clearAll}>{state.failed ? 'Thử lại' : 'Xóa bộ lọc'}</button>
              </div>
            )}

            {state.pages > 1 && (
              <nav className="pager" aria-label="Phân trang">
                <button type="button" className="round" aria-label="Trang trước" disabled={page <= 1} onClick={() => goPage(page - 1)}><FiChevronLeft /></button>
                {pageNumbers(page, state.pages).map((p) => (
                  <button key={p} type="button" className={`num ${p === page ? 'on' : ''}`} aria-current={p === page ? 'page' : undefined} onClick={() => goPage(p)}>{p}</button>
                ))}
                <button type="button" className="round" aria-label="Trang sau" disabled={page >= state.pages} onClick={() => goPage(page + 1)}><FiChevronRight /></button>
              </nav>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Jobs;
