import { ListBanner } from '@/components/banners/BannerSlots';
import CompanyLogo from '@/components/jobs/CompanyLogo';
import recruiterService from '@/services/recruiterService';
import { useEffect, useState } from 'react';
import { FiArrowRight, FiSearch, FiUsers } from 'react-icons/fi';
import { Link } from 'react-router';

const Companies = () => {
  const [companies, setCompanies] = useState(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    recruiterService.getPublicRecruiters({ limit: 100 }).then((r) => setCompanies(r.data || [])).catch(() => setCompanies([]));
  }, []);

  const q = search.trim().toLowerCase();
  const shown = (companies || []).filter((c) => !q || `${c.company_name} ${c.industry || ''}`.toLowerCase().includes(q));

  return (
    <div className="jobs-page">
      <section className="jobs-top">
        <div className="wrap">
          <h1>Danh sách công ty</h1>
          <form className="searchbar" role="search" onSubmit={(e) => e.preventDefault()}>
            <label className="cell grow">
              <FiSearch aria-hidden="true" />
              <input type="text" aria-label="Tìm công ty" placeholder="Tên công ty, lĩnh vực..." value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
          </form>
        </div>
      </section>
      <div className="wrap">
        <ListBanner />
        <div className="company-grid">
          {companies === null && Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton h-48 rounded-2xl" />)}
          {shown.map((c) => (
            <Link key={c._id} to={`/jobs?company=${c._id}`} className="company-card bg-white">
              <div className="flex items-center gap-4">
                <CompanyLogo company={c} className="h-16 w-16" />
                <div className="min-w-0">
                  <strong data-no-i18n>{c.company_name}</strong>
                  <span>{c.industry || 'Công nghệ thông tin'}</span>
                </div>
              </div>
              {c.company_description && <p data-no-i18n>{c.company_description}</p>}
              <div className="foot">
                {c.company_size && <span><FiUsers aria-hidden="true" /> {c.company_size}</span>}
                <b>Xem việc làm <FiArrowRight aria-hidden="true" /></b>
              </div>
            </Link>
          ))}
        </div>
        {companies !== null && !shown.length && <div className="empty bg-white"><p>Không tìm thấy công ty nào</p></div>}
      </div>
    </div>
  );
};

export default Companies;
