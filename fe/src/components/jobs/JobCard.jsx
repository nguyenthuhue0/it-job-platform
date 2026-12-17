import { formatJobType, formatWorkLocation } from '@/utils/formatters';
import { FiBriefcase, FiClock, FiHeart, FiMapPin } from 'react-icons/fi';
import { Link } from 'react-router';
import CompanyLogo from './CompanyLogo';
import { expText, postedText, salaryText } from './options';

/** Job in a list. wide = one per row (job list), otherwise a compact grid card (home). onSave hides the heart when absent. */
const JobCard = ({ job, wide = false, saved = false, onSave }) => {
  const company = job.recruiter_id;
  const name = company?.company_name || job.company_name;
  const skills = (job.skills_required || []).map((s) => s.skill_name).filter(Boolean);
  const city = job.location?.city || (typeof job.location === 'string' ? job.location : '');

  const badges = (
    <>
      {job.is_featured && <span className="badge gold">★ Nổi bật</span>}
      {job.is_urgent && <span className="badge red">Gấp</span>}
    </>
  );

  return (
    <article className={`job-card bg-white ${wide ? 'wide' : ''} ${job.is_featured ? 'featured' : ''}`}>
      <CompanyLogo company={company} className={wide ? 'h-18 w-18' : 'h-14 w-14'} />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <h3 className="job-title">
            <Link to={`/jobs/${job._id}`} data-no-i18n title={job.title}>{job.title}</Link>
          </h3>
          {wide && <span className="job-salary">{salaryText(job.salary_min, job.salary_max)}</span>}
        </div>
        <p className="job-company" data-no-i18n>{name}</p>

        <div className="job-tags">
          {!wide && <span className="tag strong">{salaryText(job.salary_min, job.salary_max)}</span>}
          {city && <span className="tag"><FiMapPin aria-hidden="true" /> {city}</span>}
          {wide && <span className="tag"><FiBriefcase aria-hidden="true" /> {expText(job.experience_required)}</span>}
          {wide && job.job_type && <span className="tag">{formatJobType(job.job_type)}</span>}
          {wide && job.work_location && <span className="tag">{formatWorkLocation(job.work_location)}</span>}
          {wide && badges}
        </div>

        {wide && (
          <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2">
            {skills.slice(0, 4).map((s) => <span key={s} className="skill" data-no-i18n>{s}</span>)}
            {skills.length > 4 && <span className="skill">+{skills.length - 4}</span>}
            <span className="ml-auto flex items-center gap-1.5 text-xs text-gray-500"><FiClock aria-hidden="true" /> {postedText(job.created_at)}</span>
          </div>
        )}
        {!wide && <div className="job-badges">{badges}</div>}
      </div>
      {onSave && (
        <button type="button" className={`save ${saved ? 'on' : ''}`} aria-pressed={saved} aria-label={saved ? 'Bỏ lưu' : 'Lưu việc làm'} title={saved ? 'Bỏ lưu' : 'Lưu việc làm'} onClick={() => onSave(job._id)}>
          <FiHeart aria-hidden="true" />
        </button>
      )}
    </article>
  );
};

export const JobCardSkeleton = ({ wide }) => (
  <div className={`job-card bg-white ${wide ? 'wide' : ''}`} aria-hidden="true">
    <span className="skeleton h-14 w-14 rounded-xl" />
    <div className="flex-1 space-y-3 py-1">
      <span className="skeleton block h-4 w-3/4 rounded" />
      <span className="skeleton block h-3 w-1/2 rounded" />
      <span className="skeleton block h-6 w-2/3 rounded" />
    </div>
  </div>
);

export default JobCard;
