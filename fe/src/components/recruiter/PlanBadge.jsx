import usePlanUsage from '@/hooks/usePlanUsage';
import { FiClock, FiZap } from 'react-icons/fi';
import { Link } from 'react-router';

// Full class names so Tailwind keeps them
const TONES = {
  free: 'bg-gray-100 text-gray-700 border-gray-200 hover:bg-gray-200',
  basic: 'bg-teal-50 text-teal-700 border-teal-200 hover:bg-teal-100',
  premium: 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100',
  enterprise: 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100',
};

/**
 * Small "which plan am I on" badge, always visible in the recruiter header.
 * Updates by itself when an admin approves/refunds a plan or when a quota is used.
 */
const PlanBadge = () => {
  const { usage, feature } = usePlanUsage();
  if (!usage) return null;

  const jobs = feature('job_posts_limit');
  const waiting = usage.pending_approvals?.[0];
  const quota = jobs && (jobs.unlimited ? 'Không giới hạn tin' : `${jobs.used}/${jobs.limit} tin`);

  return (
    <Link
      to="/recruiter/subscription"
      title={waiting ? `Gói ${waiting.plan_name} đang chờ Admin duyệt` : 'Xem gói dịch vụ của bạn'}
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 sm:px-3 py-1.5 text-xs font-semibold transition-colors ${TONES[usage.plan.plan_type] || TONES.free}`}
    >
      <FiZap className="hidden h-3.5 w-3.5 shrink-0 sm:block" />
      <span className="max-w-[4.2rem] truncate sm:max-w-none"><span className="hidden sm:inline">Gói </span>{usage.plan.name}</span>
      {quota && (
        <span className={`hidden border-l border-current/20 pl-1.5 font-medium md:inline ${jobs.exceeded ? 'text-red-600' : ''}`}>{quota}</span>
      )}
      {waiting && (
        <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-1 sm:px-1.5 text-[10px] text-orange-700">
          <FiClock className="h-3 w-3" /> <span className="hidden sm:inline">Chờ duyệt</span>
        </span>
      )}
    </Link>
  );
};

export default PlanBadge;
