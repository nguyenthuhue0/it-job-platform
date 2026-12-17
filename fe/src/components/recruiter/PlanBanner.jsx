import Banner from '@/components/banners/Banner';
import { confirmDialog } from '@/components/ui/confirm';
import useLiveRefresh from '@/hooks/useLiveRefresh';
import bannerService from '@/services/bannerService';
import uploadService from '@/services/uploadService';
import { BrandCard } from '@/components/home/TopBrands';
import { placeName } from '@/utils/homePromo';
import { forwardRef, useEffect, useRef, useState } from 'react';
import { FiClock, FiEye, FiImage, FiMousePointer } from 'react-icons/fi';
import { Link, useLocation } from 'react-router';
import { toast } from 'react-toastify';

const EMPTY = { title: '', subtitle: '', button_text: '', image_url: '', link_url: '' };
const FIELDS = Object.keys(EMPTY);
const pick = (b) => Object.fromEntries(FIELDS.map((k) => [k, b?.[k] || '']));
const day = (d) => new Date(d).toLocaleDateString('vi-VN');

const SLOTS = {
  home_hero: { tab: 'Banner trang chủ', text: 'Ảnh công ty chạy trên banner lớn ở đầu trang chủ ITJobs', variant: 'hero', size: '1200 × 420' }
};

/** One banner place: state, preview and form. */
const SlotEditor = ({ info, slot, onData, reload }) => {
  const { position, banner, want, place, queue } = slot;
  const { variant, size, text } = SLOTS[position];
  const stored = banner?.draft || banner?.live;
  const version = `${banner?._id || ''}|${stored?.updated_at || ''}`;
  const [form, setForm] = useState(() => pick(stored));
  const [busy, setBusy] = useState('');
  const dirty = useRef(false); // typing is never overwritten by a background refresh

  useEffect(() => {
    if (!dirty.current) setForm(pick(stored));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version]);

  const set = (k) => (e) => {
    dirty.current = true;
    const v = e.target.value;
    setForm((f) => ({ ...f, [k]: v }));
  };

  const run = async (name, call, reset) => {
    try {
      setBusy(name);
      const res = await call();
      if (reset) {
        dirty.current = false;
        const mine = res.data.slots.find((x) => x.position === position)?.banner;
        setForm(pick(mine?.draft || mine?.live));
      }
      onData(res.data);
      toast.success(res.message);
    } catch (error) {
      toast.error(error.message || 'Không thể lưu banner');
      if (error.status === 403) reload(); // the plan has just ended
    } finally {
      setBusy('');
    }
  };

  const upload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      toast.error('Chỉ nhận ảnh JPG, PNG, WEBP hoặc GIF');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Kích thước ảnh không được vượt quá 5MB');
      return;
    }
    try {
      setBusy('upload');
      const res = await uploadService.uploadFile(file, { upload_purpose: 'banner', is_public: true });
      dirty.current = true;
      setForm((f) => ({ ...f, image_url: res.data.file_url }));
    } catch (error) {
      toast.error(error.message || 'Không thể tải ảnh lên');
    } finally {
      setBusy('');
    }
  };

  const submit = (e) => {
    e.preventDefault();
    if (!form.image_url) {
      toast.warning('Vui lòng chọn ảnh banner');
      return;
    }
    run('submit', () => bannerService.submitMine(position, form), true);
  };

  const discard = async () => {
    if (!(await confirmDialog('Hủy thay đổi này? Banner đang chạy (nếu có) vẫn giữ nguyên.', { ok: 'Hủy thay đổi', tone: 'warning' }))) return;
    run('discard', () => bannerService.discardDraft(position), true);
  };

  const live = banner?.live;
  const pending = banner?.review_status === 'pending';
  const rejected = banner?.review_status === 'rejected';
  const input = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2.5';
  const links = [
    { value: '', label: 'Trang việc làm của công ty' },
    ...info.jobs.map((j) => ({ value: `/jobs/${j._id}`, label: j.title }))
  ];
  const isOther = form.link_url !== '' && !links.some((l) => l.value === form.link_url);

  return (
    <div className="space-y-5">
      <p className="text-sm text-gray-600">{text}</p>

      {want ? (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl bg-gray-50 p-4">
          <div><p className="text-sm text-gray-500">Vị trí của bạn</p><p className="text-2xl font-bold">{place ? placeName(position, place) : 'Chưa có suất'}</p></div>
          <div><p className="text-sm text-gray-500">Gói đang dùng</p><p className="font-bold text-gray-900" data-no-i18n>{info.plan}</p></div>
          {info.end_date && place > 0 && <div><p className="text-sm text-gray-500">Banner chạy đến</p><p className="font-bold text-gray-900">{day(info.end_date)}</p></div>}
          {banner && <div className="flex gap-5 text-gray-700"><span className="flex items-center gap-1.5" title="Lượt xem"><FiEye aria-hidden="true" /> {banner.views}</span><span className="flex items-center gap-1.5" title="Lượt bấm"><FiMousePointer aria-hidden="true" /> {banner.clicks}</span></div>}
          <span className={`ml-auto rounded-full px-3 py-1 text-sm font-semibold ${slot.is_showing ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
            {slot.is_showing ? 'Đang hiển thị trên trang chủ' : queue && !place ? 'Đang chờ suất' : live ? 'Đang ẩn' : 'Chưa có banner chạy'}
          </span>
          {slot.is_showing && slot.sharing > 1 && <p className="w-full text-sm text-gray-500">{`Vị trí này đang có ${slot.sharing} công ty luân phiên`}</p>}
        </div>
      ) : (
        <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-700">
          Gói hiện tại không có vị trí này. <span>Banner của bạn vẫn được lưu và tự chạy lại khi có gói phù hợp.</span>
        </p>
      )}

      {queue > 0 && (
        <div className="flex items-start gap-3 rounded-lg border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800">
          <FiClock className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            <b>{`${placeName(position, want)} đang hết suất (${slot.capacity} suất). Bạn đứng thứ ${queue} trong hàng chờ.`}</b>{' '}
            <span>{place ? `Trong lúc chờ, banner của bạn vẫn chạy ở mức ${placeName(position, place)}.` : 'Bạn có thể chuẩn bị banner trước, khi có suất trống banner sẽ tự chạy.'}</span>
          </span>
        </div>
      )}
      {pending && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800">
          <FiClock aria-hidden="true" /> <span className="flex-1">Banner đang chờ Admin duyệt.{live ? ' Trong lúc chờ, banner cũ vẫn chạy.' : ''}</span>
          <button type="button" disabled={!!busy} onClick={discard} className="font-semibold underline">Hủy thay đổi</button>
        </div>
      )}
      {rejected && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span className="flex-1">Banner không được duyệt. Lý do: <b data-no-i18n>{banner.reject_reason}</b></span>
          <button type="button" disabled={!!busy} onClick={discard} className="font-semibold underline">Hủy thay đổi</button>
        </div>
      )}

      {want > 0 && (
        <form onSubmit={submit}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-bold text-gray-900">{banner ? 'Thay đổi banner' : 'Tạo banner'}</h3>
            {live && (
              <button type="button" disabled={!!busy} onClick={() => run('pause', () => bannerService.pauseMine(position, !banner.is_paused))} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700">
                {banner.is_paused ? 'Hiện banner' : 'Tạm ẩn banner'}
              </button>
            )}
          </div>

          <div className={`banner-preview ${variant}`}><Banner key={form.image_url} variant={variant} banner={{ ...form, title: form.title || 'Tiêu đề banner', link_url: '', _id: 'preview' }} /></div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white">
                <FiImage aria-hidden="true" /> {busy === 'upload' ? 'Đang tải ảnh...' : form.image_url ? 'Đổi ảnh' : 'Chọn ảnh'}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" disabled={!!busy} onChange={upload} />
              </label>
              <span className="text-sm text-gray-500">Cỡ ảnh gợi ý: <span data-no-i18n>{size}</span> · <span>tối đa 5MB</span></span>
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
            <label className="text-sm font-medium text-gray-700">Khi bấm vào banner, mở
              <select className={input} value={isOther ? 'other' : form.link_url} onChange={(e) => { dirty.current = true; const v = e.target.value === 'other' ? 'https://' : e.target.value; setForm((f) => ({ ...f, link_url: v })); }}>
                {links.map((l) => <option key={l.value} value={l.value} {...(l.value ? { 'data-no-i18n': true } : {})}>{l.label}</option>)}
                <option value="other">Trang web khác</option>
              </select>
            </label>
            {isOther && (
              <label className="text-sm font-medium text-gray-700 sm:col-span-2">Địa chỉ trang web
                <input className={input} value={form.link_url} onChange={set('link_url')} placeholder="https://..." required />
              </label>
            )}
            <p className="text-sm text-gray-500 sm:col-span-2">Để trống mô tả và chữ trên nút nếu ảnh đã có sẵn chữ: trang chủ sẽ chỉ hiện ảnh. Mỗi lần thay đổi cần Admin duyệt.</p>
          </div>
          <div className="mt-4 flex justify-end">
            <button type="submit" disabled={!!busy} className="rounded-lg bg-blue-600 px-6 py-2.5 font-semibold text-white disabled:opacity-60">{busy === 'submit' ? 'Đang gửi...' : 'Gửi Admin duyệt'}</button>
          </div>
        </form>
      )}
    </div>
  );
};

/** Place in "Thương hiệu lớn tiêu biểu": shown from the company profile, nothing to upload. */
const BrandPlace = forwardRef(({ slot, info }, ref) => (
  <section ref={ref} id="top_brand" className="scroll-mt-6 space-y-5 rounded-lg bg-white p-6 shadow">
    <div>
      <h2 className="text-lg font-bold text-gray-900">Thương hiệu lớn tiêu biểu</h2>
      <p className="mt-1 text-sm text-gray-600">Công ty bạn xuất hiện trong mục Thương hiệu lớn tiêu biểu trên trang chủ, xếp theo mức quảng bá của gói</p>
    </div>
    <div className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-xl bg-gray-50 p-4">
      <div><p className="text-sm text-gray-500">Vị trí của bạn</p><p className="text-2xl font-bold">{slot.place ? placeName('top_brand', slot.place) : 'Chưa có suất'}</p></div>
      {info.end_date && slot.place > 0 && <div><p className="text-sm text-gray-500">Hiển thị đến</p><p className="font-bold text-gray-900">{day(info.end_date)}</p></div>}
      <span className={`ml-auto rounded-full px-3 py-1 text-sm font-semibold ${slot.is_showing ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-700'}`}>
        {slot.is_showing ? 'Đang hiển thị trên trang chủ' : 'Đang chờ suất'}
      </span>
    </div>
    {slot.queue > 0 && (
      <div className="flex items-start gap-3 rounded-lg border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-800">
        <FiClock className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          <b>{`${placeName('top_brand', slot.want)} đang hết suất (${slot.capacity} suất). Bạn đứng thứ ${slot.queue} trong hàng chờ.`}</b>{' '}
          <span>{slot.place ? `Trong lúc chờ, công ty bạn vẫn hiển thị ở mức ${placeName('top_brand', slot.place)}.` : 'Khi có suất trống, công ty bạn sẽ tự được hiển thị.'}</span>
        </span>
      </div>
    )}
    <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className={`brand-preview ${(slot.place || slot.want) === 1 ? 'lead' : ''}`}>
        <BrandCard preview brand={{ ...info.company, place: slot.place || slot.want }} />
      </div>
      <div className="space-y-3 text-sm text-gray-600">
        <p>Logo, ảnh bìa, tên và lĩnh vực được lấy từ hồ sơ công ty. Số việc làm tự cập nhật theo các tin đang tuyển.</p>
        <p>Mức Logo nổi bật hiển thị thẻ lớn có ảnh bìa và đứng đầu, sau đó đến các logo khác.</p>
        <Link to="/recruiter/profile" className="inline-flex rounded-lg border border-gray-300 px-4 py-2 font-semibold text-gray-700">Cập nhật hồ sơ công ty</Link>
      </div>
    </div>
  </section>
));
BrandPlace.displayName = 'BrandPlace';

/** Benefits of the plan in use: the company banners on the home page. Part of the "Gói của tôi" page. */
const PlanBanner = () => {
  const [info, setInfo] = useState(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState(null);
  const section = useRef(null);
  const brandSection = useRef(null);
  const { hash } = useLocation();

  const load = async ({ silent = false } = {}) => {
    try {
      setInfo((await bannerService.mine()).data);
      setFailed(false);
    } catch (error) {
      if (silent) return;
      setFailed(true);
      toast.error(error.message || 'Không thể tải banner của bạn');
    }
  };
  const reload = () => load({ silent: true });
  useEffect(() => {
    load();
  }, []);
  useLiveRefresh(['/banners', 'payment', 'subscription', 'service-plan'], reload);

  // #home_hero opens that banner, #banner scrolls here, #top_brand to the brand place
  const wanted = hash.slice(1);
  useEffect(() => {
    if (!info || !(wanted === 'banner' || wanted === 'top_brand' || SLOTS[wanted])) return;
    if (SLOTS[wanted]) setChosen(wanted);
    (wanted === 'top_brand' ? brandSection : section).current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!info, wanted]);

  if (!info) {
    return failed ? (
      <div className="rounded-lg bg-white p-6 text-center shadow">
        <p className="mb-3 text-gray-600">Không thể tải banner của bạn</p>
        <button type="button" onClick={() => load()} className="rounded-lg bg-blue-600 px-5 py-2.5 font-semibold text-white">Thử lại</button>
      </div>
    ) : null;
  }

  // the plan table already says which plans include a place
  const slots = info.slots.filter((s) => SLOTS[s.position] && (s.want || s.banner));
  const brand = info.slots.find((s) => s.position === 'top_brand');
  const current = slots.find((s) => s.position === chosen) || slots[0];

  return (
    <>
    {brand?.want > 0 && <BrandPlace ref={brandSection} slot={brand} info={info} />}
    {slots.length > 0 && (
    <section ref={section} id="banner" className="scroll-mt-6 space-y-5 rounded-lg bg-white p-6 shadow">
      <div>
        <h2 className="text-lg font-bold text-gray-900">Banner quảng cáo</h2>
        <p className="mt-1 text-sm text-gray-600">Quyền lợi trong gói của bạn</p>
      </div>
      {slots.length > 1 && (
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Banner quảng cáo">
        {slots.map((s) => (
          <button key={s.position} type="button" role="tab" aria-selected={s === current} onClick={() => setChosen(s.position)} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${s === current ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 text-gray-700'}`}>
            {SLOTS[s.position].tab}
          </button>
        ))}
      </div>
      )}
      {/* every editor stays mounted so switching tabs never loses what was typed */}
      {slots.map((s) => (
        <div key={s.position} {...(slots.length > 1 ? { role: 'tabpanel' } : {})} hidden={s !== current}>
          <SlotEditor info={info} slot={s} onData={setInfo} reload={reload} />
        </div>
      ))}
    </section>
    )}
    </>
  );
};

export default PlanBanner;
