# Import job từ CSV

Script: `be/src/scripts/importJobs.js`. Script này ghi job vào MongoDB (kiểm tra dữ liệu bằng model `Job`),
rồi gọi AI service (`/api/ai/sync/job`) để chatbot tìm được job ngay.

```bash
cd final/be
npm run import:jobs -- data/import/jobs_sample.csv --dry-run   # chỉ kiểm tra, không ghi
npm run import:jobs -- data/import/jobs_sample.csv             # import + đồng bộ AI
```

| Tuỳ chọn | Ý nghĩa |
|---|---|
| `--dry-run` | Chỉ kiểm tra từng dòng, không ghi gì |
| `--update` | Ghi đè job đã có (cùng nhà tuyển dụng + tiêu đề + thành phố). Mặc định: bỏ qua |
| `--status pending` | Trạng thái job (mặc định `approved`). Chatbot chỉ thấy job `approved` |
| `--recruiter-email <email>` | Nhà tuyển dụng mặc định cho các dòng không có `recruiter_email`/`company_name` |
| `--no-sync` | Không gọi AI service |

Nếu AI service chưa chạy, job vẫn được lưu. Bật AI service lên rồi chạy
`cd ../ai_service && .venv/bin/python scripts/sync_jobs_rag.py` để đồng bộ.

## Các cột

Dòng đầu là tên cột. Có thể dùng dấu phân cách `,` hoặc `;` (Excel tiếng Việt). Lưu file dạng **CSV UTF-8**.
Ô chứa danh sách thì ngăn cách các phần tử bằng `|`.

| Cột | Bắt buộc | Ví dụ / giá trị hợp lệ |
|---|---|---|
| `title` | ✔ | `Backend Developer (Node.js)` (tối đa 100 ký tự) |
| `description` | ✔ | Mô tả công việc (tối đa 5000 ký tự) |
| `requirements` | ✔ | `Thành thạo Node.js\|Kinh nghiệm MongoDB` |
| `job_type` | ✔ | `full_time`, `part_time`, `contract`, `internship`, `freelance` (chấp nhận cả `Full-time`) |
| `work_location` | ✔ | `onsite`, `remote`, `hybrid` (chấp nhận cả `On-site`) |
| `city` | ✔ | `Hồ Chí Minh`, `Hà Nội`, `Đà Nẵng`... |
| `recruiter_email` hoặc `company_name` | ✔ (một trong hai) | Email tài khoản nhà tuyển dụng, hoặc tên công ty đúng như trong hệ thống |
| `skills_required` | nên có | `Node.js:10\|MongoDB:8\|Docker` (số sau `:` là trọng số 1–10, mặc định 5) |
| `nice_to_have_skills` | | `Redis:5\|Kubernetes` (mặc định trọng số 3) |
| `salary_min`, `salary_max` | | `15000000` hoặc `15.000.000` |
| `seniority_level` | | `entry`, `junior`, `mid`, `senior`, `lead`, `executive` (mặc định `junior`) |
| `experience_min`, `experience_max` | | Số năm |
| `education_required` | | `high_school`, `associate`, `bachelor`, `master`, `doctorate`, `not_required` |
| `application_deadline` | | `2027-03-31` (phải ở tương lai; mặc định là hôm nay + 60 ngày) |
| `address`, `country` | | `Quận 1` / mặc định `Vietnam` |
| `positions_available` | | Số lượng tuyển, mặc định 1 |
| `benefits`, `tags`, `job_highlights` | | Danh sách, ngăn cách bằng `\|` |
| `categories` | | Tên danh mục có trong hệ thống, ví dụ `Backend Development\|DevOps` |
| `is_hot`, `is_urgent`, `is_featured` | | `true` / để trống |

**Mẹo để chatbot chấm điểm phù hợp tốt:** liệt kê rõ kỹ năng trong `skills_required`, dùng tên phổ biến
(Node.js, ReactJS, PostgreSQL...). Kỹ năng không có trong `ai_service/config/skills.json` sẽ không được tính điểm.

## Dữ liệu mẫu

`jobs_sample.csv` gồm 45 job demo thuộc 20 vị trí IT, 5 thành phố, đủ các cấp độ và hình thức làm việc,
gắn với 3 nhà tuyển dụng có sẵn trong hệ thống. Đây là dữ liệu minh hoạ, không phải tin tuyển dụng thật.
