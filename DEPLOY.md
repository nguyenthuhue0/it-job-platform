# Hướng dẫn deploy

Website gồm 4 phần, đều chạy miễn phí:

| Phần | Thư mục | Nơi chạy | Địa chỉ (ví dụ) |
|---|---|---|---|
| Giao diện | `fe/` | Vercel | `https://it-job-platform.vercel.app` |
| Backend | `be/` | Render | `https://itjob-backend.onrender.com` |
| AI chatbot, phỏng vấn thử | `ai_service/` | Render | `https://itjob-ai.onrender.com` |
| AI gợi ý việc làm | `ai_service_recommend/` | Render | `https://itjob-recommend.onrender.com` |

Database vẫn là MongoDB Atlas đang dùng.

**Sau khi cài xong lần đầu, mỗi lần sửa code chỉ cần `git push`.** Vercel và Render tự build lại và thay bản mới:
khoảng 1–2 phút (Vercel), 2–5 phút (Render).

### Bản online khác bản chạy ở máy ở đâu?

- **Không có LLM** (Ollama, Qwen3 phỏng vấn): cần GPU, tốn tiền. Chatbot và phỏng vấn dùng câu trả lời mẫu (template).
- **Model embedding bge-m3** không tải vào máy chủ (2GB, quá RAM gói free) mà gọi qua Cloudflare Workers AI (miễn phí mỗi ngày), vẫn là đúng model đó nên khớp dữ liệu đã có.
  Nếu API lỗi hoặc hết lượt miễn phí, tìm kiếm tự chuyển sang tìm theo từ khóa.
- Muốn demo đầy đủ (có Qwen3): xem phần **Ngày bảo vệ** ở cuối.

---

## Bước 0: MongoDB Atlas cho phép server trên cloud kết nối

Atlas > **Network Access** > **Add IP Address** > **Allow access from anywhere** (`0.0.0.0/0`) > Confirm.

## Bước 1: Tạo tài khoản

- https://vercel.com (đăng nhập bằng GitHub `nguyenthuhue0`)
- https://render.com (đăng nhập bằng GitHub `nguyenthuhue0`)
- https://dash.cloudflare.com/sign-up (cho embedding, không cần thẻ)

## Bước 2: Cloudflare Workers AI (cho embedding)

1. https://dash.cloudflare.com > menu trái **AI** > **Workers AI** > **Use REST API**.
2. Copy **Account ID**.
3. Bấm **Create a Workers AI API Token** > **Create API Token** > copy token.

## Bước 3: Render (backend + 2 dịch vụ AI)

1. Render > **New** > **Blueprint** > chọn repo `it-job-platform` > **Apply**.
   Render đọc `render.yaml` và tạo 3 service: `itjob-backend`, `itjob-ai`, `itjob-recommend`.
2. Ghi lại 3 địa chỉ `...onrender.com`.

(Lần build đầu có thể lỗi vì chưa có biến môi trường, sẽ chạy lại ở bước 5.)

## Bước 4: Vercel (giao diện)

Vercel > **Add New** > **Project** > chọn repo `it-job-platform` > **Root Directory** chọn `fe` > tạm **Deploy**.
Ghi lại địa chỉ `...vercel.app`.

## Bước 5: Biến môi trường (chạy 1 lệnh ở máy)

Ở thư mục `final/`, thay địa chỉ và token bằng giá trị thật:

```bash
ai_service/.venv/bin/python deploy/make_env.py \
  --frontend  https://<tên>.vercel.app \
  --backend   https://itjob-backend.onrender.com \
  --ai        https://itjob-ai.onrender.com \
  --recommend https://itjob-recommend.onrender.com \
  --cf-account <Account ID> \
  --cf-token   <API token>
```

Lệnh này đọc các file `.env` ở máy, đổi `localhost` thành địa chỉ thật, và tạo 4 file trong `deploy/env/`
(không bị đưa lên GitHub vì chứa mật khẩu). Dán từng file vào đúng chỗ:

| File | Dán vào |
|---|---|
| `deploy/env/backend.env` | Render > `itjob-backend` > **Environment** > **Add from .env** > Save |
| `deploy/env/ai_service.env` | Render > `itjob-ai` > **Environment** > **Add from .env** > Save |
| `deploy/env/recommend.env` | Render > `itjob-recommend` > **Environment** > **Add from .env** > Save |
| `deploy/env/frontend.env` | Vercel > Project > **Settings** > **Environment Variables** > dán vào ô nhập > Save, rồi **Deployments** > **Redeploy** |

Render tự deploy lại sau khi lưu biến.

## Bước 6: Kiểm tra

- `https://itjob-backend.onrender.com/health`
- `https://itjob-ai.onrender.com/health`
- `https://itjob-recommend.onrender.com/health`
- Mở địa chỉ Vercel: đăng ký, đăng nhập, xem việc làm, chat AI, gợi ý việc làm.

---

## Ngày bảo vệ: demo đầy đủ với Qwen3 chạy trên máy

Website vẫn ở trên Vercel/Render, chỉ phần AI chatbot chuyển sang máy của bạn (có Ollama + Qwen3):

1. Cài một lần: `brew install cloudflared`
2. Terminal 1: `./start-all.sh`
3. Terminal 2: `./deploy/tunnel-ai.sh` → in ra một địa chỉ `https://....trycloudflare.com`
4. Render > `itjob-backend` > **Environment** > sửa `AI_SERVICE_URL` thành địa chỉ đó > Save.
5. Xong demo: Ctrl+C ở terminal 2, đổi `AI_SERVICE_URL` về `https://itjob-ai.onrender.com`.

Lưu ý: tunnel miễn phí ngắt một yêu cầu sau 100 giây; câu trả lời quá dài của LLM có thể bị cắt.
Địa chỉ `trycloudflare.com` đổi mỗi lần chạy, nên lần nào cũng phải dán lại.

---

## Lưu ý khi dùng gói miễn phí

- **Render ngủ sau 15 phút không dùng.** Lần mở đầu tiên sau đó chờ khoảng 1 phút mỗi service. Trước khi demo, mở web và 3 trang `/health` trước vài phút.
- **Gửi email:** Render free có thể chặn Gmail SMTP. Nếu đăng ký / quên mật khẩu không gửi được mail, chuyển sang Brevo hoặc Resend.
- **Cloudflare Workers AI miễn phí 10.000 neuron mỗi ngày** (dư cho demo). Hết lượt thì tìm kiếm vẫn chạy, chỉ là theo từ khóa.
- Đổi biến môi trường ở máy (`.env`) thì chạy lại bước 5; còn sửa code thì chỉ cần `git push`.

## Phần tạm chưa bật (cần trả phí)

- **LLM cho chatbot / phỏng vấn trên bản online** (Qwen3-8B cần GPU; hoặc Claude API: thêm `ANTHROPIC_API_KEY` vào `itjob-ai`, tính tiền theo lượt dùng).
