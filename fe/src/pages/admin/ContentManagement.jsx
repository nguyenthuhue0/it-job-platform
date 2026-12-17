import useLiveRefresh from '@/hooks/useLiveRefresh';
import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { confirmDialog } from '@/components/ui/confirm';
import { Link, useNavigate } from 'react-router';
import contentService from '@/services/contentService';
import { FiEdit2, FiTrash2, FiPlus, FiEye, FiCheckCircle, FiArchive, FiStar, FiSlash } from 'react-icons/fi';
import LoadingSpinner from '@/components/common/LoadingSpinner';

const ContentManagement = () => {
    const navigate = useNavigate();
    const [content, setContent] = useState([]);
    const [loading, setLoading] = useState(true);
    const [tableLoading, setTableLoading] = useState(false);
    const [filters, setFilters] = useState({
        search: '',
        content_type: '',
        status: '',
        page: 1,
        limit: 10,
    });
    const [pagination, setPagination] = useState({});
    const [stats, setStats] = useState(null);

    useLiveRefresh(['content'], () => fetchContent({ silent: true }));

    useEffect(() => {
        fetchContent();
    }, [filters]);

    useEffect(() => {
        fetchAnalytics();
    }, []);

    const fetchContent = async ({ silent = false } = {}) => {
        try {
            if (!silent) setTableLoading(true);
            const params = {
                ...filters,
                status: filters.status || undefined // If empty, backend might filter to 'published' by default, 
                // but we want all for admin if possible or specific one
            };

            const response = await contentService.getAllContent(params);
            if (response.success) {
                setContent(response.data);
                setPagination(response.pagination);
            }
        } catch (error) {
          if (silent) return; // keep what is on screen if a background refresh fails
            console.error('Error fetching content:', error);
            toast.error('Không thể tải danh sách nội dung');
        } finally {
            setLoading(false);
            setTableLoading(false);
        }
    };

    const fetchAnalytics = async () => {
        try {
            const response = await contentService.getContentAnalytics();
            if (response.success) {
                setStats(response.data.overview);
            }
        } catch (error) {
            console.error('Error fetching analytics:', error);
        }
    };

    const handleStatusUpdate = async (id, action) => {
        try {
            let response;
            switch (action) {
                case 'publish':
                    response = await contentService.publishContent(id);
                    break;
                case 'archive':
                    response = await contentService.archiveContent(id);
                    break;
                case 'featured':
                    response = await contentService.toggleFeatured(id);
                    break;
                case 'pinned':
                    response = await contentService.togglePinned(id);
                    break;
                default:
                    return;
            }

            if (response.success) {
                toast.success('Cập nhật trạng thái thành công');
                fetchContent();
                fetchAnalytics();
            }
        } catch (error) {
            console.error('Error updating status:', error);
            toast.error('Có lỗi xảy ra khi cập nhật');
        }
    };

    const handleDelete = async (id) => {
        if (!(await confirmDialog('Bạn có chắc chắn muốn xóa nội dung này?', { ok: 'Xóa', tone: 'danger' }))) return;

        try {
            const response = await contentService.deleteContent(id);
            if (response.success) {
                toast.success('Xóa nội dung thành công');
                fetchContent();
                fetchAnalytics();
            }
        } catch (error) {
            console.error('Error deleting content:', error);
            toast.error('Không thể xóa nội dung');
        }
    };

    const formatDate = (dateString) => {
        if (!dateString) return 'Chưa rõ';
        return new Date(dateString).toLocaleDateString('vi-VN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
    };

    const getStatusBadge = (status) => {
        const styles = {
            published: 'bg-green-100 text-green-800',
            draft: 'bg-gray-100 text-gray-800',
            archived: 'bg-red-100 text-red-800',
            scheduled: 'bg-blue-100 text-blue-800'
        };
        const labels = {
            published: 'Đã xuất bản',
            draft: 'Bản nháp',
            archived: 'Lưu trữ',
            scheduled: 'Lên lịch'
        };
        return (
            <span className={`px-2 py-1 text-xs font-medium rounded-full ${styles[status]}`}>
                {labels[status] || status}
            </span>
        );
    };

    if (loading && !content.length) {
        return (
            <div className="p-6 flex justify-center">
                <LoadingSpinner />
            </div>
        );
    }

    return (
        <div className="p-6 max-w-7xl mx-auto space-y-6">
            <div className="flex justify-between items-center">
                <div>
                    <h1 className="text-2xl font-bold text-gray-900">Quản lý nội dung</h1>
                    <p className="text-gray-600">Quản lý Blog, Tin tức và các trang tĩnh</p>
                </div>
                <Link
                    to="/admin/content/new"
                    className="flex items-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
                >
                    <FiPlus className="mr-2" />
                    Tạo nội dung mới
                </Link>
            </div>

            {/* Stats */}
            {stats && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                        <div className="text-sm text-gray-500 uppercase font-semibold">Tổng nội dung</div>
                        <div className="text-2xl font-bold text-gray-900">{stats.totalContent}</div>
                    </div>
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                        <div className="text-sm text-green-600 uppercase font-semibold">Đã xuất bản</div>
                        <div className="text-2xl font-bold text-green-700">{stats.publishedContent}</div>
                    </div>
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                        <div className="text-sm text-yellow-600 uppercase font-semibold">Bản nháp</div>
                        <div className="text-2xl font-bold text-yellow-700">{stats.draftContent}</div>
                    </div>
                    <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100">
                        <div className="text-sm text-blue-600 uppercase font-semibold">Tổng lượt xem</div>
                        <div className="text-2xl font-bold text-blue-700">{stats.totalViews.toLocaleString()}</div>
                    </div>
                </div>
            )}

            {/* Filters */}
            <div className="bg-white p-4 rounded-xl shadow-sm border border-gray-100 grid grid-cols-1 md:grid-cols-4 gap-4">
                <input
                    type="text"
                    placeholder="Tìm kiếm tiêu đề..."
                    className="px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                    value={filters.search}
                    onChange={(e) => setFilters({ ...filters, search: e.target.value, page: 1 })}
                />
                <select
                    className="px-4 py-2 border border-gray-200 rounded-lg outline-none"
                    value={filters.content_type}
                    onChange={(e) => setFilters({ ...filters, content_type: e.target.value, page: 1 })}
                >
                    <option value="">Tất cả loại hình</option>
                    <option value="blog_post">Blog</option>
                    <option value="news_article">Tin tức</option>
                    <option value="announcement">Thông báo</option>
                    <option value="page">Trang</option>
                </select>
                <select
                    className="px-4 py-2 border border-gray-200 rounded-lg outline-none"
                    value={filters.status}
                    onChange={(e) => setFilters({ ...filters, status: e.target.value, page: 1 })}
                >
                    <option value="">Tất cả trạng thái</option>
                    <option value="published">Đã xuất bản</option>
                    <option value="draft">Bản nháp</option>
                    <option value="archived">Lưu trữ</option>
                </select>
            </div>

            {/* Content Table */}
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden relative">
                {tableLoading && (
                    <div className="absolute inset-0 bg-white/50 z-10 flex items-center justify-center">
                        <LoadingSpinner />
                    </div>
                )}
                <table className="min-w-full divide-y divide-gray-200">
                    <thead className="bg-gray-50">
                        <tr>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tiêu đề</th>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Loại</th>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Tác giả</th>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Trạng thái</th>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Ngày đăng</th>
                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Lượt xem</th>
                            <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Thao tác</th>
                        </tr>
                    </thead>
                    <tbody className="bg-white divide-y divide-gray-200">
                        {content.length > 0 ? content.map((item) => (
                            <tr key={item._id} className="hover:bg-gray-50 transition-colors">
                                <td className="px-6 py-4">
                                    <div className="text-sm font-medium text-gray-900 line-clamp-1">{item.title}</div>
                                    <div className="text-xs text-gray-500">slug: {item.slug}</div>
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap">
                                    <span className="text-xs font-semibold px-2 py-1 bg-blue-50 text-blue-700 rounded-full capitalize">
                                        {item.content_type.replace('_', ' ')}
                                    </span>
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                    {item.author_id?.full_name || 'Hệ thống'}
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap">
                                    {getStatusBadge(item.status)}
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                    {formatDate(item.published_at || item.created_at)}
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                                    {item.views_count.toLocaleString()}
                                </td>
                                <td className="px-6 py-4 whitespace-nowrap text-right text-sm font-medium space-x-2">
                                    <button
                                        onClick={() => handleStatusUpdate(item._id, item.is_featured ? 'featured' : 'featured')}
                                        className={`p-1.5 rounded-lg border ${item.is_featured ? 'bg-yellow-50 text-yellow-600 border-yellow-200' : 'text-gray-400 border-gray-200'} hover:bg-yellow-100 hover:text-yellow-700`}
                                        title={item.is_featured ? 'Bỏ nổi bật' : 'Đưa lên nổi bật'}
                                    >
                                        <FiStar />
                                    </button>
                                    <button
                                        onClick={() => handleStatusUpdate(item._id, item.is_pinned ? 'pinned' : 'pinned')}
                                        className={`p-1.5 rounded-lg border ${item.is_pinned ? 'bg-blue-50 text-blue-600 border-blue-200' : 'text-gray-400 border-gray-200'} hover:bg-blue-100 hover:text-blue-700`}
                                        title={item.is_pinned ? 'Bỏ ghim' : 'Ghim bài viết'}
                                    >
                                        <FiStar className="rotate-45" />
                                    </button>
                                    <button
                                        onClick={() => navigate(`/admin/content/edit/${item._id}`)}
                                        className="p-1.5 text-blue-600 bg-blue-50 border border-blue-100 rounded-lg hover:bg-blue-100"
                                        title="Chỉnh sửa"
                                    >
                                        <FiEdit2 />
                                    </button>
                                    <button
                                        onClick={() => handleDelete(item._id)}
                                        className="p-1.5 text-red-600 bg-red-50 border border-red-100 rounded-lg hover:bg-red-100"
                                        title="Xóa"
                                    >
                                        <FiTrash2 />
                                    </button>
                                </td>
                            </tr>
                        )) : (
                            <tr>
                                <td colSpan="7" className="px-6 py-10 text-center text-gray-500 italic">
                                    Không tìm thấy nội dung nào.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>

            {/* Pagination */}
            {pagination.totalPages > 1 && (
                <div className="flex justify-center space-x-2">
                    {Array.from({ length: pagination.totalPages }, (_, i) => i + 1).map(page => (
                        <button
                            key={page}
                            onClick={() => setFilters({ ...filters, page })}
                            className={`px-3 py-1 rounded-md border ${filters.page === page ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'}`}
                        >
                            {page}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ContentManagement;
