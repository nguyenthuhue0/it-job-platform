import CompanyLogo from '@/components/jobs/CompanyLogo';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import bannerService from '@/services/bannerService';
import { assetUrl } from '@/utils/assetUrl';
import { useEffect, useState } from 'react';
import { FiArrowRight, FiAward, FiPlus } from 'react-icons/fi';
import { Link } from 'react-router';

/** Card of one brand. Top 1 is a wide card with the company's cover picture. */
export const BrandCard = ({ brand, preview = false }) => {
  const lead = brand.place === 1;
  const Tag = preview ? 'div' : Link;
  const cover = assetUrl(brand.cover_image_url);
  const info = (
    <>
      <strong data-no-i18n>{brand.company_name}</strong>
      <span className="meta">{brand.industry ? <span data-no-i18n>{brand.industry}</span> : 'Công nghệ thông tin'}</span>
      <span className="jobs">{`${brand.jobs} việc làm`}</span>
    </>
  );
  return (
    <Tag {...(preview ? {} : { to: `/jobs?company=${brand._id}` })} className={`brand bg-white ${lead ? 'lead' : ''}`}>
      {lead ? (
        <>
          <span className="cover" style={cover ? { backgroundImage: `url("${cover}")` } : undefined}><CompanyLogo company={brand} className="h-16 w-16" /></span>
          <span className="body">{info}</span>
          <span className="crown"><FiAward aria-hidden="true" /> Nổi bật</span>
        </>
      ) : (
        <>
          <CompanyLogo company={brand} className="h-16 w-16" />
          {info}
        </>
      )}
    </Tag>
  );
};

/** "Thương hiệu lớn tiêu biểu": companies whose plan includes a place here, Top 1 first. */
const TopBrands = () => {
  const [data, setData] = useState(null);
  const load = () => bannerService.brands().then((r) => setData(r.data)).catch(() => setData({ brands: [], free: 0 }));
  useEffect(() => {
    load();
  }, []);
  useLiveRefresh(['/banners', 'payment', 'subscription', '/recruiters'], load);

  if (!data?.brands.length) return null;
  return (
    <section className="brand-showcase" aria-label="Thương hiệu lớn tiêu biểu">
      <span className="ad-tag">Quảng cáo</span>
      <div className="section-head">
        <div>
          <h2><span className="head-icon"><FiAward aria-hidden="true" /></span>Thương hiệu lớn tiêu biểu</h2>
          <p>Những nhà tuyển dụng nổi bật đang tuyển dụng trên ITJobs</p>
        </div>
        <Link to="/companies" className="more">Xem tất cả công ty <FiArrowRight aria-hidden="true" /></Link>
      </div>
      <div className="brand-grid">
        {data.brands.map((b) => <BrandCard key={b._id} brand={b} />)}
        {data.free > 0 && (
          <Link to="/recruiter/service-plans" className="brand invite bg-white">
            <FiPlus aria-hidden="true" />
            <strong>Thương hiệu của bạn ở đây</strong>
            <span className="meta">Có trong gói dịch vụ</span>
          </Link>
        )}
      </div>
    </section>
  );
};

export default TopBrands;
