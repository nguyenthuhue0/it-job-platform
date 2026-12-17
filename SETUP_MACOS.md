# Chạy dự án trên macOS

## Luồng hoạt động

```text
Trình duyệt (Vite :5173)
       |
       v
Node/Express API :5000  <---- Socket.IO
       |                         |
       +---- MongoDB :27017 -----+
       |
       +---- AI chat Flask :5001
       |
       +---- AI recommendation Flask :8001
```

Frontend gọi API tại `/api/v1` và mở Socket.IO đến backend. Backend là nơi xử
lý đăng nhập, tuyển dụng, hồ sơ, chat/thông báo và lưu dữ liệu MongoDB. AI chat
và AI recommendation là hai dịch vụ Python riêng; chúng dùng cùng database với
backend. Các model gợi ý `.pkl` đã có trong thư mục `models/`, nhưng dữ liệu ứng
dụng nằm trong MongoDB chứ không nằm trong các file model.

## Dữ liệu hiện có và những điểm cần lưu ý

- Có seeders JavaScript tạo dữ liệu mẫu, nhưng không thấy file dump/backup
  MongoDB trong gói mã nguồn.
- `be/src/seeders/index.js` xóa một số collection trước khi seed. Chỉ chạy
  `npm run seed` khi `MONGO_URI` chắc chắn trỏ tới database local rỗng; không
  chạy với Atlas/database đang dùng chung hoặc có dữ liệu cần giữ.
- Nếu cần dữ liệu từ máy cũ, cần lấy bản backup từ máy đó rồi restore vào MongoDB
  local; model `.pkl` không thể thay thế database.
- AI chat cần cấu hình MongoDB và dữ liệu RAG/embedding; nếu bật LLM thì còn cần
  Ollama và model ngôn ngữ. AI recommendation cần collection jobs/candidates
  (và applications cho huấn luyện). Có thể chạy frontend/backend trước, rồi bật
  từng AI service sau.
- Không dùng các thư mục `venv/` đính kèm: đó là virtualenv Windows, không chạy
  được trên macOS. Tạo virtualenv mới trên Mac.

## 1. Cài công cụ

Cần Node.js, npm, Python và MongoDB Community. Ví dụ nếu dùng Homebrew:

```bash
brew install node python@3.11
brew install python@3.12
brew tap mongodb/brew
brew install mongodb-community@8.0
brew services start mongodb-community@8.0
```

Kiểm tra MongoDB local đang chạy:

```bash
mongosh "mongodb://127.0.0.1:27017/job_portal" --eval 'db.runCommand({ ping: 1 })'
```

Nếu dùng MongoDB Atlas thay vì local, thay URI trong cả ba file `.env` bằng
connection string của database bạn có quyền sử dụng; giữ nguyên tên database
`job_portal` nhất quán. Không đưa URI có mật khẩu vào source code hoặc chia sẻ
trong log/chat.

## 2. Cấu hình và chạy backend

```bash
cd final/be
[ -f .env ] || cp .env.example .env
npm install
npm run dev
```

Nếu `.env` đã có sẵn, giữ lại và chỉ chỉnh các biến cần thiết; lệnh trên không
ghi đè file hiện có.

Trong `be/.env`, ít nhất cần:

```dotenv
PORT=5000
API_VERSION=v1
MONGO_URI=mongodb://127.0.0.1:27017/job_portal
JWT_SECRET=thay-bang-chuoi-ngau-nhien-dai-rieng-cua-ban
CLIENT_URL=http://localhost:5173
AI_SERVICE_URL=http://localhost:5001
AI_RECOMMEND_URL=http://localhost:8001
```

Kiểm tra backend tại <http://localhost:5000/health>. `SMTP_*`, Cloudinary và
MoMo là tích hợp tùy chọn; các chức năng gửi email, upload đám mây và thanh toán
cần credentials tương ứng.

### Tạo dữ liệu demo (chỉ database local rỗng)

Mở terminal mới:

```bash
cd final/be
npm run seed
```

Seeder xóa dữ liệu trong các collection mà nó quản lý rồi mới tạo mẫu. Hãy xác
nhận `MONGO_URI` trỏ đến `127.0.0.1` trước khi chạy. Seeder có user mẫu; xem
`src/seeders/userSeeder.js` để biết tài khoản demo. Không dùng các tài khoản
mẫu trong môi trường thật.

## 3. Chạy frontend

Terminal mới:

```bash
cd final/fe
cp .env.example .env.local
npm install
npm run dev
```

Mở URL Vite hiển thị trong terminal (thường là <http://localhost:5173>).

## 4. Chạy AI (tùy chọn)

Mỗi AI service cần terminal và virtualenv riêng. Cấu hình URI/database trong
file `.env` của service phải giống backend.

AI chat:

```bash
cd final/ai_service
[ -f .env ] || cp .env.example .env
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
python run.py
```

Dịch vụ này chạy ở `http://localhost:5001/health`. Để bật chatbot dùng LLM, cài
Ollama, tải model `llama3.2:3b`, rồi đổi `LLM_ENABLED=true` trong
`ai_service/.env`. Câu hỏi RAG còn cần dữ liệu/index tương ứng trong MongoDB.

AI recommendation:

```bash
cd final/ai_service_recommend
[ -f .env ] || cp .env.example .env
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
pip install -r requirements.txt
python run.py
```

Dịch vụ chạy ở `http://localhost:8001/health`. Nếu model `.pkl` có lỗi không
tương thích phiên bản thư viện, cần huấn luyện lại sau khi đã có dữ liệu phù
hợp; không cần huấn luyện để thử health check.

## 5. Nếu có backup MongoDB từ máy cũ

Yêu cầu người cung cấp dự án tạo backup bằng `mongodump`, sau đó restore vào
database local bằng `mongorestore`. Không chạy seeder lên database vừa restore,
vì seeder có thể xóa collections hiện hữu.

## Lỗi thường gặp

- **MongoDB connection refused**: khởi động MongoDB local và kiểm tra `MONGO_URI`
  (Node) cùng `MONGODB_URI` (Python).
- **Frontend báo 404 API**: kiểm tra `API_VERSION=v1` và URL frontend là
  `http://localhost:5000/api/v1`.
- **Address already in use**: các cổng dự kiến là backend `5000`, AI chat `5001`,
  AI recommendation `8001`, frontend `5173`.
- **Không có dữ liệu hoặc AI trả danh sách rỗng**: kiểm tra database/collection;
  seed chỉ tạo dữ liệu demo, còn chatbot RAG cần thêm nội dung/index riêng.
- **pip cài lỗi**: bảo đảm đang ở virtualenv mới tạo trên macOS và dùng đúng
  Python phiên bản ghi trong `requirements.txt`; không tái sử dụng `venv/` của
  Windows.
