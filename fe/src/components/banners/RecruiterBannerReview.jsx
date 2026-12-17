import Banner from '@/components/banners/Banner';
import { confirmDialog, promptDialog } from '@/components/ui/confirm';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import bannerService from '@/services/bannerService';
import { placeName } from '@/utils/homePromo';
import { useEffect, useState } from 'react';
import { FiEye, FiMousePointer } from 'react-icons/fi';
import { toast } from 'react-toastify';

const Preview = ({ content, label }) => (
  <div>
    <p className="mb-1 text-xs font-semibold text-gray-500">{label}</p>
    <div className="admin-banner"><Banner variant="strip" banner={{ ...content, link_url: '', _id: 'preview' }} /></div>
    {content.link_url && (
      <a href={content.link_url} target="_blank" rel="noopener noreferrer" className="mt-1 block truncate text-xs text-blue-600" data-no-i18n>{content.link_url}</a>
    )}
  </div>
);

/** Admin: banners recruiters bought with their plan. */
const RecruiterBannerReview = () => {
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState('');

  const load = () => bannerService.recruiters().then((r) => setRows(r.data || [])).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  useLiveRefresh(['/banners', 'payment', 'subscription'], load);

  const act = async (id, call) => {
    try {
      setBusy(id);
      const res = await call();
      toast.success(res.message);
    } catch (error) {
      toast.error(error.message || 'Không thể lưu banner');
    } finally {
      setBusy('');
      load();
    }
  };
  const approve = async (b) => {
    if (!(await confirmDialog('Duyệt banner này? Banner sẽ chạy trên trang chủ khi gói của nhà tuyển dụng còn hiệu lực.', { ok: 'Duyệt', tone: 'success' }))) return;
    act(b._id, () => bannerService.approve(b._id, b.draft.updated_at));
  };
  const reject = async (b) => {
    const reason = await promptDialog('Lý do từ chối (sẽ gửi cho nhà tuyển dụng):', { ok: 'Từ chối', tone: 'danger', value: 'Nội dung banner chưa phù hợp' });
    if (reason !== null) act(b._id, () => bannerService.reject(b._id, b.draft.updated_at, reason));
  };
  const takeDown = async (b) => {
    const reason = await promptDialog('Lý do gỡ banner (sẽ gửi cho nhà tuyển dụng):', { ok: 'Gỡ banner', tone: 'danger', value: 'Nội dung banner chưa phù hợp' });
    if (reason !== null) act(b._id, () => bannerService.takeDown(b._id, reason));
  };

  const waiting = rows.filter((b) => b.review_status === 'pending').length;
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-bold text-gray-900">Banner của nhà tuyển dụng</h2>
        {waiting > 0 && <span className="rounded-full bg-yellow-100 px-2.5 py-1 text-xs font-bold text-yellow-800">{`${waiting} banner chờ duyệt`}</span>}
      </div>
      {!rows.length && <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500">Chưa có nhà tuyển dụng nào gửi banner</p>}
      <div className="grid gap-5 lg:grid-cols-2">
        {rows.map((b) => {
          const pending = b.review_status === 'pending';
          const showing = b.live && b.place && !b.is_paused;
          return (
            <div key={b._id} className="space-y-3 rounded-xl border border-gray-200 p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b className="text-gray-900" data-no-i18n>{b.recruiter_id.company_name}</b>
                <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-700">{b.place ? placeName('home_hero', b.place) : b.waiting ? `Chờ suất ${placeName('home_hero', b.waiting)}` : 'Gói không có banner'}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${showing ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>{showing ? 'Đang chạy' : b.is_paused ? 'Nhà tuyển dụng tạm ẩn' : 'Chưa chạy'}</span>
                <span className="ml-auto flex items-center gap-3 text-gray-600"><span className="flex items-center gap-1" title="Lượt xem"><FiEye aria-hidden="true" /> {b.views}</span><span className="flex items-center gap-1" title="Lượt bấm"><FiMousePointer aria-hidden="true" /> {b.clicks}</span></span>
              </div>
              {b.live && <Preview content={b.live} label="Banner đang dùng" />}
              {pending && <Preview content={b.draft} label="Bản mới chờ duyệt" />}
              {b.review_status === 'rejected' && <p className="text-sm text-red-600">Đã từ chối: <span data-no-i18n>{b.reject_reason}</span></p>}
              <div className="flex flex-wrap justify-end gap-2">
                {b.live && <button type="button" disabled={busy === b._id} onClick={() => takeDown(b)} className="rounded-lg border border-red-300 px-4 py-2 text-sm font-semibold text-red-700">Gỡ banner</button>}
                {pending && <button type="button" disabled={busy === b._id} onClick={() => reject(b)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">Từ chối</button>}
                {pending && <button type="button" disabled={busy === b._id} onClick={() => approve(b)} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white">Duyệt</button>}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default RecruiterBannerReview;
