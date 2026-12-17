import { useEffect, useState } from 'react';
import { toast } from 'react-toastify';
import { useNavigate, useParams } from 'react-router';
import contentService from '@/services/contentService';
import uploadService from '@/services/uploadService';
import { FiSave, FiArrowLeft, FiImage, FiType, FiTag, FiLayout, FiUpload, FiX } from 'react-icons/fi';
import LoadingSpinner from '@/components/common/LoadingSpinner';

const ContentEdit = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const isEdit = !!id;

    const [loading, setLoading] = useState(isEdit);
    const [saving, setSaving] = useState(false);
    const [formData, setFormData] = useState({
        title: '',
        slug: '',
        content: '',
        excerpt: '',
        content_type: 'blog_post',
        category: 'career_tips',
        status: 'draft',
        featured_image_url: '',
        tags: '',
        is_featured: false,
        is_urgent: false,
        is_pinned: false
    });

    const [uploadingImage, setUploadingImage] = useState(false);

    const categories = {
        blog_post: [
            { id: 'career_tips', name: 'Lời khuyên nghề nghiệp' },
            { id: 'industry_insights', name: 'Phân tích ngành' },
            { id: 'company_spotlight', name: 'Tiêu điểm công ty' },
            { id: 'tech_trends', name: 'Xu hướng công nghệ' },
            { id: 'interview_tips', name: 'Mẹo phỏng vấn' },
            { id: 'salary_guide', name: 'Hướng dẫn lương' },
            { id: 'skill_development', name: 'Phát triển kỹ năng' }
        ],
        news_article: [
            { id: 'job_market', name: 'Thị trường việc làm' },
            { id: 'salary_trends', name: 'Xu hướng lương' },
            { id: 'company_news', name: 'Tin tức công ty' },
            { id: 'hiring_trends', name: 'Xu hướng tuyển dụng' }
        ],
        announcement: [
            { id: 'system_update', name: 'Cập nhật hệ thống' },
            { id: 'feature_release', name: 'Tính năng mới' },
            { id: 'maintenance', name: 'Bảo trì' }
        ],
        page: [
            { id: 'about', name: 'Về chúng tôi' },
            { id: 'contact', name: 'Liên hệ' },
            { id: 'terms', name: 'Điều khoản' },
            { id: 'privacy', name: 'Bảo mật' }
        ]
    };

    useEffect(() => {
        if (isEdit) {
            fetchItem();
        }
    }, [id]);

    const fetchItem = async () => {
        try {
            const response = await contentService.getContentById(id);
            if (response.success) {
                const item = response.data;
                setFormData({
                    title: item.title || '',
                    slug: item.slug || '',
                    content: item.content || '',
                    excerpt: item.excerpt || '',
                    content_type: item.content_type || 'blog_post',
                    category: item.category || '',
                    status: item.status || 'draft',
                    featured_image_url: item.featured_image_url || '',
                    tags: item.tags ? item.tags.join(', ') : '',
                    is_featured: item.is_featured || false,
                    is_urgent: item.is_urgent || false,
                    is_pinned: item.is_pinned || false
                });
            }
        } catch (error) {
            console.error('Error fetching content:', error);
            toast.error('Không thể tải thông tin nội dung');
        } finally {
            setLoading(false);
        }
    };

    const handleChange = (e) => {
        const { name, value, type, checked } = e.target;
        setFormData(prev => ({
            ...prev,
            [name]: type === 'checkbox' ? checked : value
        }));
    };

    const handleTypeChange = (e) => {
        const newType = e.target.value;
        setFormData(prev => ({
            ...prev,
            content_type: newType,
            category: categories[newType]?.[0]?.id || ''
        }));
    };

    const generateSlug = () => {
        const slug = formData.title
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd')
            .replace(/[^a-z0-9]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '');
        setFormData(prev => ({ ...prev, slug }));
    };

    const handleImageUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        try {
            setUploadingImage(true);
            const response = await uploadService.uploadContentImage(file);
            if (response.success) {
                setFormData(prev => ({
                    ...prev,
                    featured_image_url: response.data.url
                }));
                toast.success('Tải ảnh lên thành công');
            }
        } catch (error) {
            console.error('Error uploading image:', error);
            toast.error('Không thể tải ảnh lên');
        } finally {
            setUploadingImage(false);
        }
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        try {
            setSaving(true);
            const dataToSubmit = {
                ...formData,
                tags: formData.tags.split(',').map(tag => tag.trim()).filter(tag => tag !== '')
            };

            let response;
            if (isEdit) {
                response = await contentService.updateContent(id, dataToSubmit);
            } else {
                response = await contentService.createContent(dataToSubmit);
            }

            if (response.success) {
                toast.success(`${isEdit ? 'Cập nhật' : 'Tạo'} nội dung thành công`);
                navigate('/admin/content');
            }
        } catch (error) {
            console.error('Error saving content:', error);
            toast.error(error.response?.data?.message || 'Có lỗi xảy ra khi lưu nội dung');
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="p-6 flex justify-center">
                <LoadingSpinner />
            </div>
        );
    }

    return (
        <div className="p-6 max-w-5xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
                <div className="flex items-center space-x-4">
                    <button
                        onClick={() => navigate('/admin/content')}
                        className="p-2 hover:bg-gray-100 rounded-full transition-colors"
                    >
                        <FiArrowLeft className="text-xl text-gray-600" />
                    </button>
                    <h1 className="text-2xl font-bold text-gray-900">
                        {isEdit ? 'Chỉnh sửa nội dung' : 'Tạo nội dung mới'}
                    </h1>
                </div>
                <button
                    onClick={handleSubmit}
                    disabled={saving}
                    className="flex items-center px-6 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
                >
                    {saving ? <LoadingSpinner size="sm" className="mr-2" /> : <FiSave className="mr-2" />}
                    Lưu nội dung
                </button>
            </div>

            <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Main Editor */}
                <div className="lg:col-span-2 space-y-6">
                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Tiêu đề</label>
                            <input
                                type="text"
                                name="title"
                                required
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                                value={formData.title}
                                onChange={handleChange}
                                placeholder="Nhập tiêu đề bài viết..."
                                onBlur={!isEdit ? generateSlug : undefined}
                            />
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Đường dẫn bài viết (Slug)</label>
                            <div className="flex space-x-2">
                                <input
                                    type="text"
                                    name="slug"
                                    required
                                    className="flex-1 px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                                    value={formData.slug}
                                    onChange={handleChange}
                                />
                                {!isEdit && (
                                    <button
                                        type="button"
                                        onClick={generateSlug}
                                        className="px-3 py-2 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition-colors text-sm"
                                    >
                                        Tạo tự động
                                    </button>
                                )}
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Nội dung bài viết (HTML)</label>
                            <textarea
                                name="content"
                                required
                                rows={15}
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none font-mono text-sm"
                                value={formData.content}
                                onChange={handleChange}
                                placeholder="Hỗ trợ mã HTML..."
                            />
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Tóm tắt</label>
                            <textarea
                                name="excerpt"
                                rows={3}
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg focus:ring-2 focus:ring-blue-500 outline-none"
                                value={formData.excerpt}
                                onChange={handleChange}
                                placeholder="Tóm tắt ngắn gọn bài viết..."
                            />
                        </div>
                    </div>
                </div>

                {/* Sidebar Settings */}
                <div className="space-y-6">
                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                        <h3 className="font-semibold text-gray-900 border-b pb-2 flex items-center">
                            <FiLayout className="mr-2" /> Thiết lập chung
                        </h3>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Loại nội dung</label>
                            <select
                                name="content_type"
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg outline-none"
                                value={formData.content_type}
                                onChange={handleTypeChange}
                            >
                                <option value="blog_post">Blog</option>
                                <option value="news_article">Tin tức</option>
                                <option value="announcement">Thông báo</option>
                                <option value="page">Trang (About, v.v.)</option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Danh mục</label>
                            <select
                                name="category"
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg outline-none"
                                value={formData.category}
                                onChange={handleChange}
                            >
                                {categories[formData.content_type]?.map(cat => (
                                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Trạng thái</label>
                            <select
                                name="status"
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg outline-none"
                                value={formData.status}
                                onChange={handleChange}
                            >
                                <option value="draft">Bản nháp</option>
                                <option value="published">Xuất bản</option>
                                <option value="archived">Lưu trữ</option>
                            </select>
                        </div>
                    </div>

                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-4">
                        <h3 className="font-semibold text-gray-900 border-b pb-2 flex items-center">
                            <FiImage className="mr-2" /> Hình ảnh & Thẻ
                        </h3>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Hình ảnh nổi bật</label>
                            <div className="space-y-3">
                                <div className="flex space-x-2">
                                    <input
                                        type="text"
                                        name="featured_image_url"
                                        className="flex-1 px-4 py-2 border border-gray-200 rounded-lg outline-none text-sm"
                                        value={formData.featured_image_url}
                                        onChange={handleChange}
                                        placeholder="URL hoặc tải lên..."
                                    />
                                    <label className="cursor-pointer px-3 py-2 bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition-colors flex items-center shrink-0">
                                        {uploadingImage ? <LoadingSpinner size="sm" /> : <FiUpload className="mr-1" />}
                                        <span className="text-xs font-medium">Tải lên</span>
                                        <input type="file" className="hidden" accept="image/*" onChange={handleImageUpload} disabled={uploadingImage} />
                                    </label>
                                </div>

                                {formData.featured_image_url && (
                                    <div className="relative group rounded-lg overflow-hidden border border-gray-100">
                                        <img src={formData.featured_image_url} alt="Xem trước" className="w-full h-auto max-h-48 object-cover" />
                                        <button
                                            type="button"
                                            onClick={() => setFormData(prev => ({ ...prev, featured_image_url: '' }))}
                                            className="absolute top-2 right-2 p-1.5 bg-red-600 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                                        >
                                            <FiX size={14} />
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm font-semibold text-gray-700 mb-1">Thẻ</label>
                            <input
                                type="text"
                                name="tags"
                                className="w-full px-4 py-2 border border-gray-200 rounded-lg outline-none"
                                value={formData.tags}
                                onChange={handleChange}
                                placeholder="Phân cách bằng dấu phẩy..."
                            />
                        </div>
                    </div>

                    <div className="bg-white p-6 rounded-xl shadow-sm border border-gray-100 space-y-3">
                        <h3 className="font-semibold text-gray-900 border-b pb-2">Tùy chọn hiển thị</h3>

                        <label className="flex items-center space-x-3 cursor-pointer group">
                            <input
                                type="checkbox"
                                name="is_featured"
                                className="w-5 h-5 text-blue-600 rounded"
                                checked={formData.is_featured}
                                onChange={handleChange}
                            />
                            <span className="text-sm font-medium text-gray-700 group-hover:text-blue-600">Nổi bật</span>
                        </label>

                        <label className="flex items-center space-x-3 cursor-pointer group">
                            <input
                                type="checkbox"
                                name="is_pinned"
                                className="w-5 h-5 text-blue-600 rounded"
                                checked={formData.is_pinned}
                                onChange={handleChange}
                            />
                            <span className="text-sm font-medium text-gray-700 group-hover:text-blue-600">Ghim lên đầu</span>
                        </label>

                        <label className="flex items-center space-x-3 cursor-pointer group">
                            <input
                                type="checkbox"
                                name="is_urgent"
                                className="w-5 h-5 text-red-600 rounded"
                                checked={formData.is_urgent}
                                onChange={handleChange}
                            />
                            <span className="text-sm font-medium text-gray-700 group-hover:text-red-600">Khẩn cấp</span>
                        </label>
                    </div>
                </div>
            </form>
        </div>
    );
};

export default ContentEdit;
