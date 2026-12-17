import { Link } from 'react-router';

const Footer = () => {
  return (
    <footer className="relative mt-16 overflow-hidden bg-gray-900 text-white">
      <div className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-blue-500 to-transparent" />
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
          {/* Company Info */}
          <div className="col-span-1 md:col-span-2">
            <div className="flex items-center mb-4">
              <span className="logo-mark mr-3">IT</span>
              <span className="text-2xl font-extrabold">ITJobs</span>
            </div>
            <p className="text-gray-300 mb-4">
              Nền tảng tuyển dụng hàng đầu cho ngành Công nghệ Thông tin tại Việt Nam.
              Kết nối ứng viên tài năng với các cơ hội việc làm IT tốt nhất.
            </p>
          </div>

          {/* Quick Links */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Liên kết nhanh</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/jobs" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Tìm việc làm
                </Link>
              </li>
              <li>
                <Link to="/companies" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Công ty
                </Link>
              </li>
              <li>
                <Link to="/find-candidates" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Tìm ứng viên
                </Link>
              </li>
              <li>
                <Link to="/blog" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Blog
                </Link>
              </li>
            </ul>
          </div>

          {/* Support */}
          <div>
            <h3 className="text-lg font-semibold mb-4">Hỗ trợ</h3>
            <ul className="space-y-2">
              <li>
                <Link to="/about" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Về chúng tôi
                </Link>
              </li>
              <li>
                <Link to="/register" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Đăng ký
                </Link>
              </li>
              <li>
                <Link to="/privacy" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Chính sách bảo mật
                </Link>
              </li>
              <li>
                <Link to="/terms" className="text-gray-300 hover:text-primary-300 transition-colors">
                  Điều khoản sử dụng
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="border-t border-gray-700 mt-8 pt-8 flex flex-col md:flex-row justify-between items-center">
          <p className="text-gray-300 text-sm">
            © 2026 ITJobs. Tất cả quyền được bảo lưu.
          </p>
          <div className="flex space-x-6 mt-4 md:mt-0">
            <Link to="/privacy" className="text-gray-300 hover:text-primary-300 text-sm transition-colors">
              Chính sách bảo mật
            </Link>
            <Link to="/terms" className="text-gray-300 hover:text-primary-300 text-sm transition-colors">
              Điều khoản dịch vụ
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
