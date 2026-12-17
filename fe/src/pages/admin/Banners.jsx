import Banner from '@/components/banners/Banner';
import RecruiterBannerReview from '@/components/banners/RecruiterBannerReview';
import SeatManager from '@/components/banners/SeatManager';
import { confirmDialog } from '@/components/ui/confirm';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import bannerService from '@/services/bannerService';
import uploadService from '@/services/uploadService';
import { useEffect, useState } from 'react';
import { FiEdit2, FiEye, FiImage, FiMousePointer, FiPlus, FiTrash2 } from 'react-icons/fi';
import { toast } from 'react-toastify';

const POSITIONS = [
  { value: 'home_hero', label: 'Trang chủ: banner chạy lớn (sau banner của nhà tuyển dụng)', size: '1200 × 420', variant: 'hero' },
  { value: 'home_strip', label: 'Trang chủ: dải ngang giữa trang', size: '800 × 200', variant: 'strip' },
  { value: 'sidebar', label: 'Cột bên: trang việc làm, chi tiết việc', size: '600 × 700', variant: 'side' },
  { value: 'list_top', label: 'Đầu danh sách: việc làm, công ty, blog', size: '1600 × 260', variant: 'list' }
];
const EMPTY = { title: '', subtitle: '', button_text: '', advertiser: '', image_url: '', link_url: '', position: 'home_hero', sort_order: 0, is_active: true, start_at: '', end_at: '' };

// <input type="datetime-local"> works in local time
const toLocal = (d) => {
  if (!d) return '';
  const x = new Date(d);
  return new Date(x.getTime() - x.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const statusOf = (b) => {
  const now = Date.now();
  if (!b.is_active) return ['Đang tắt', 'bg-gray-100 text-gray-700'];
  if (b.start_at && new Date(b.start_at) > now) return ['Chưa đến ngày', 'bg-yellow-100 text-yellow-800'];
  if (b.end_at && new Date(b.end_at) <= now) return ['Đã hết hạn', 'bg-red-100 text-red-800'];
  return ['Đang chạy', 'bg-green-100 text-green-800'];
};
const date = (d) => new Date(d).toLocaleDateString('vi-VN');

const Banners = () => {
  const [banners, setBanners] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(null); // null = closed
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);

  const load = async ({ silent = false } = {}) => {
    try {
      const res = await bannerService.list();
      setBanners(res.data || []);
    } catch (error) {
      if (!silent) toast.error(error.message || 'Không thể tải danh sách banner');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);
  useLiveRefresh(['/banners'], () => load({ silent: true }));

  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) return toast.error('Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF');
    if (file.size > 5 * 1024 * 1024) return toast.error('Kích thước ảnh không được vượt quá 5MB');
    try {
      setUploading(true);
      const res = await uploadService.uploadFile(file, { upload_purpose: 'banner', is_public: true });
      setForm((f) => f && { ...f, image_url: res.data.file_url });
    } catch (error) {
      toast.error(error.message || 'Không thể tải ảnh lên');
    } finally {
      setUploading(false);
    }
    return undefined;
  };

  const save = async (e) => {
    e.preventDefault();
    const iso = (v) => (v ? new Date(v).toISOString() : null);
    const data = { ...form, sort_order: Number(form.sort_order) || 0, start_at: iso(form.start_at), end_at: iso(form.end_at) };
    try {
      setSaving(true);
      const res = form._id ? await bannerService.update(form._id, data) : await bannerService.create(data);
      setBanners((prev) => (form._id ? prev.map((b) => (b._id === form._id ? res.data : b)) : [...prev, res.data]));
      setForm(null);
      toast.success(form._id ? 'Đã cập nhật banner' : 'Đã thêm banner');
    } catch (error) {
      toast.error(error.message || 'Không thể lưu banner');
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (b) => {
    try {
      const res = await bannerService.update(b._id, { is_active: !b.is_active });
      setBanners((prev) => prev.map((x) => (x._id === b._id ? res.data : x)));
      toast.success(b.is_active ? 'Đã tắt banner' : 'Đã bật banner');
    } catch (error) {
      toast.error(error.message || 'Không thể lưu banner');
    }
  };

  const remove = async (b) => {
    if (!(await confirmDialog('Xóa banner này? Banner sẽ biến mất khỏi website ngay lập tức.', { ok: 'Xóa', tone: 'danger' }))) return;
    try {
      await bannerService.remove(b._id);
      setBanners((prev) => prev.filter((x) => x._id !== b._id));
      toast.success('Đã xóa banner');
    } catch (error) {
      toast.error(error.message || 'Không thể xóa banner');
    }
  };

  const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5';
  const pos = POSITIONS.find((p) => p.value === form?.position);

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Banner quảng cáo</h1>
          <p className="mt-1 text-gray-600">Vị trí chưa có banner nào đang chạy sẽ hiển thị banner mặc định của ITJobs</p>
        </div>
        <button type="button" onClick={() => setForm(EMPTY)} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 font-semibold text-white"><FiPlus /> Thêm banner</button>
      </div>

      <SeatManager />
      <RecruiterBannerReview />

      {loading ? (
        <div className="skeleton h-40 rounded-2xl" />
      ) : (
        POSITIONS.map((p) => {
          const mine = banners.filter((b) => b.position === p.value).sort((a, b) => a.sort_order - b.sort_order);
          return (
            <section key={p.value} className="rounded-2xl bg-white p-5 shadow-sm">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-gray-900">{p.label}</h2>
                <span className="text-sm text-gray-500">Cỡ ảnh gợi ý: <span data-no-i18n>{p.size}</span></span>
              </div>
              {!mine.length && <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-500">Chưa có banner, đang dùng banner mặc định</p>}
              <div className="grid gap-4 lg:grid-cols-2">
                {mine.map((b) => {
                  const [text, cls] = statusOf(b);
                  return (
                    <div key={b._id} className="admin-banner">
                      <div className="preview"><Banner banner={{ ...b, _id: 'preview', link_url: '' }} variant="strip" /></div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>{text}</span>
                        <span className="flex items-center gap-1 text-gray-600" title="Lượt xem"><FiEye aria-hidden="true" /> {b.views}</span>
                        <span className="flex items-center gap-1 text-gray-600" title="Lượt bấm"><FiMousePointer aria-hidden="true" /> {b.clicks}</span>
                        {(b.start_at || b.end_at) && <span className="text-gray-500">{b.start_at ? date(b.start_at) : '…'} → {b.end_at ? date(b.end_at) : '…'}</span>}
                        <span className="ml-auto flex items-center gap-1">
                          <button type="button" onClick={() => toggle(b)} className="rounded-lg border border-gray-300 px-3 py-1.5 text-gray-700">{b.is_active ? 'Tắt' : 'Bật'}</button>
                          <button type="button" aria-label="Sửa" title="Sửa" onClick={() => setForm({ ...EMPTY, ...b, start_at: toLocal(b.start_at), end_at: toLocal(b.end_at) })} className="rounded-lg p-2 text-blue-600 hover:bg-blue-50"><FiEdit2 /></button>
                          <button type="button" aria-label="Xóa" title="Xóa" onClick={() => remove(b)} className="rounded-lg p-2 text-red-600 hover:bg-red-50"><FiTrash2 /></button>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-xl" role="dialog" aria-modal="true" aria-label="Banner quảng cáo">
            <h2 className="text-xl font-bold text-gray-900">{form._id ? 'Sửa banner' : 'Thêm banner'}</h2>
            <div className="admin-banner mt-4"><div className="preview"><Banner banner={{ ...form, title: form.title || 'Tiêu đề banner', _id: 'preview', link_url: '' }} variant="strip" key={form.image_url} /></div></div>
            <form onSubmit={save} className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className="text-sm font-medium text-gray-700 sm:col-span-2">Vị trí hiển thị
                <select className={input} value={form.position} onChange={set('position')}>{POSITIONS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
              </label>
              <div className="sm:col-span-2">
                <span className="text-sm font-medium text-gray-700">Ảnh banner (không bắt buộc)</span>
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700">
                    <FiImage aria-hidden="true" /> {uploading ? 'Đang tải ảnh...' : 'Chọn ảnh'}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" onChange={upload} disabled={uploading} />
                  </label>
                  {form.image_url && <button type="button" className="text-sm text-red-600" onClick={() => setForm((f) => ({ ...f, image_url: '' }))}>Bỏ ảnh</button>}
                  <span className="text-sm text-gray-500">Cỡ ảnh gợi ý: <span data-no-i18n>{pos?.size}</span></span>
                </div>
              </div>
              <label className="text-sm font-medium text-gray-700 sm:col-span-2">Tiêu đề *
                <input className={input} value={form.title} onChange={set('title')} maxLength={90} required />
              </label>
              <label className="text-sm font-medium text-gray-700 sm:col-span-2">Mô tả ngắn
                <input className={input} value={form.subtitle} onChange={set('subtitle')} maxLength={180} />
              </label>
              <label className="text-sm font-medium text-gray-700">Chữ trên nút
                <input className={input} value={form.button_text} onChange={set('button_text')} maxLength={30} />
              </label>
              <label className="text-sm font-medium text-gray-700">Liên kết khi bấm
                <input className={input} value={form.link_url} onChange={set('link_url')} placeholder="/jobs, https://..." />
              </label>
              <label className="text-sm font-medium text-gray-700">Đơn vị quảng cáo
                <input className={input} value={form.advertiser} onChange={set('advertiser')} maxLength={80} />
              </label>
              <label className="text-sm font-medium text-gray-700">Thứ tự hiển thị
                <input type="number" className={input} value={form.sort_order} onChange={set('sort_order')} />
              </label>
              <label className="text-sm font-medium text-gray-700">Bắt đầu chạy
                <input type="datetime-local" className={input} value={form.start_at} onChange={set('start_at')} />
              </label>
              <label className="text-sm font-medium text-gray-700">Kết thúc
                <input type="datetime-local" className={input} value={form.end_at} onChange={set('end_at')} />
              </label>
              <label className="flex items-center gap-2 text-sm font-medium text-gray-700 sm:col-span-2">
                <input type="checkbox" checked={form.is_active} onChange={set('is_active')} /> Bật banner này
              </label>
              <p className="text-sm text-gray-500 sm:col-span-2">Nếu có ảnh mà để trống mô tả và chữ trên nút, website chỉ hiện ảnh.</p>
              <div className="flex justify-end gap-3 sm:col-span-2">
                <button type="button" onClick={() => setForm(null)} className="rounded-lg border border-gray-300 px-5 py-2.5 font-semibold text-gray-700">Đóng</button>
                <button type="submit" disabled={saving || uploading} className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white disabled:opacity-60">{saving ? 'Đang lưu...' : 'Lưu banner'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default Banners;
