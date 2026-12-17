import PlanGrid from '@/components/recruiter/PlanGrid';
import PlanUsageCard from '@/components/recruiter/PlanUsageCard';
import { Link } from 'react-router';

const STEPS = ['Chọn gói và thanh toán', 'Admin xác nhận đã nhận tiền', 'Gói được kích hoạt ngay'];

const ServicePlans = () => (
  <div className="mx-auto max-w-7xl space-y-6 p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-3xl font-bold text-gray-900">Gói dịch vụ</h1>
        <p className="mt-2 text-gray-600">Các gói xếp từ thấp đến cao. Gói chỉ được sử dụng sau khi Admin duyệt thanh toán.</p>
      </div>
      <Link to="/recruiter/subscription" className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
        Gói của tôi
      </Link>
    </div>

    <ol className="flex flex-wrap gap-x-6 gap-y-2 rounded-lg bg-blue-50 px-4 py-3 text-sm text-blue-900">
      {STEPS.map((s, i) => (
        <li key={s} className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">{i + 1}</span>
          {s}
        </li>
      ))}
    </ol>

    <PlanGrid />
    <PlanUsageCard />

    <p className="text-sm text-gray-500">
      Hạn mức của gói trả phí được làm mới sau mỗi 30 ngày kể từ ngày kích hoạt; gói Miễn phí làm mới vào ngày 1 hằng tháng.
      Xóa hoặc ẩn tin không được hoàn lại lượt đăng. Gia hạn sớm cùng gói: số ngày còn lại được cộng dồn. Nâng cấp: gói mới thay gói cũ ngay khi được duyệt.
    </p>
  </div>
);

export default ServicePlans;
