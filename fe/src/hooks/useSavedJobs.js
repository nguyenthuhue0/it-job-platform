import candidateService from '@/services/candidateService';
import { useEffect, useState } from 'react';
import { useSelector } from 'react-redux';
import { useLocation, useNavigate } from 'react-router';
import { toast } from 'react-toastify';

/** Saved jobs of the signed-in candidate: { saved: Set of ids, toggle(id) }. */
export default function useSavedJobs() {
  const { isAuthenticated, user } = useSelector((s) => s.auth);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const [saved, setSaved] = useState(() => new Set());
  const isCandidate = isAuthenticated && user?.role === 'candidate';

  useEffect(() => {
    if (!isCandidate) return undefined;
    let alive = true;
    candidateService
      .getSavedJobs()
      .then((res) => {
        const rows = res.data?.data || res.data || [];
        if (alive) setSaved(new Set(rows.map((j) => j._id)));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isCandidate]);

  const toggle = async (id) => {
    if (!isAuthenticated) {
      toast.info('Vui lòng đăng nhập để lưu việc làm');
      navigate('/login', { state: { from: { pathname: pathname + search } } });
      return;
    }
    if (!isCandidate) {
      toast.warning('Chỉ ứng viên mới có thể lưu việc làm');
      return;
    }
    const was = saved.has(id);
    const mark = (on) =>
      setSaved((prev) => {
        const next = new Set(prev);
        if (on) next.add(id);
        else next.delete(id);
        return next;
      });
    mark(!was); // shown at once, undone if the server refuses
    try {
      await (was ? candidateService.unsaveJob(id) : candidateService.saveJob(id));
      toast.success(was ? 'Đã bỏ lưu công việc' : 'Đã lưu công việc');
    } catch (error) {
      mark(was);
      toast.error(error.message || 'Không thể thực hiện thao tác');
    }
  };

  return { saved, toggle };
}
