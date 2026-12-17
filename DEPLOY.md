# Hướng dẫn deploy

Website gồm 4 phần, mỗi phần chạy ở một nơi (đều miễn phí):

| Phần | Thư mục | Nơi chạy | Địa chỉ (ví dụ) |
|---|---|---|---|
| Giao diện | `fe/` | Vercel | `https://it-job-platform.vercel.app` |
| Backend | `be/` | Render | `https://itjob-backend.onrender.com` |
| AI gợi ý việc làm | `ai_service_recommend/` | Render | `https://itjob-recommend.onrender.com` |
| AI chatbot, phỏng vấn thử | `ai_service/` | Hugging Face Space | `https://nguyenthuhue0-itjob-ai.hf.space` |

Database vẫn là MongoDB Atlas đang dùng.

**Sau khi cài xong lần đầu, mỗi lần sửa code chỉ cần `git push`.** Cả 3 nơi tự build lại và thay bản mới:
khoảng 1–2 phút (Vercel), 2–5 phút (Render), 5–15 phút (Hugging Face).

---

## Bước 0: MongoDB Atlas cho phép server trên cloud kết nối

Atlas > **Network Access** > **Add IP Address** > **Allow access from anywhere** (`0.0.0.0/0`) > Confirm.

## Bước 1: Tạo 3 tài khoản (đăng nhập bằng GitHub `nguyenthuhue0`)

- https://vercel.com
- https://render.com
- https://huggingface.co (tạo tài khoản riêng, tên nên là `nguyenthuhue0`)

## Bước 2: Render (backend + AI gợi ý)

1. Render > **New** > **Blueprint** > chọn repo `it-job-platform` > **Apply**.
   Render đọc `render.yaml` và tạo 2 service `itjob-backend`, `itjob-recommend`.
2. Ghi lại 2 địa chỉ `...onrender.com` của chúng.

(Lần build đầu có thể lỗi vì chưa có biến môi trường, sẽ chạy lại ở bước 5.)

## Bước 3: Hugging Face (AI chatbot)

1. https://huggingface.co/new-space > tên `itjob-ai` > SDK **Docker** > **Blank** > Hardware **CPU basic (free)** > Public > Create.
2. https://huggingface.co/settings/tokens > **Create new token** > loại **Write** > copy token.
3. GitHub repo > **Settings** > **Secrets and variables** > **Actions**:
   - tab **Secrets** > New: tên `HF_TOKEN`, giá trị là token vừa copy.
   - tab **Variables** > New: tên `HF_SPACE`, giá trị `nguyenthuhue0/itjob-ai`.
4. GitHub repo > **Actions** > **Deploy AI service to Hugging Face** > **Run workflow**.
   Space bắt đầu build (lần đầu khoảng 15–20 phút vì tải torch và model bge-m3).

## Bước 4: Vercel (giao diện)

Vercel > **Add New** > **Project** > chọn repo `it-job-platform` > **Root Directory** chọn `fe` > tạm **Deploy**.
Ghi lại địa chỉ `...vercel.app`.

## Bước 5: Biến môi trường (chạy 1 lệnh ở máy)

Ở thư mục `final/`, thay 4 địa chỉ bằng địa chỉ thật:

```bash
export HF_TOKEN=<token Hugging Face ở bước 3>
ai_service/.venv/bin/python deploy/make_env.py \
  --frontend  https://<tên>.vercel.app \
  --backend   https://itjob-backend.onrender.com \
  --recommend https://itjob-recommend.onrender.com \
  --ai        https://nguyenthuhue0-itjob-ai.hf.space \
  --push-hf   nguyenthuhue0/itjob-ai
```

Lệnh này đọc các file `.env` ở máy, đổi `localhost` thành địa chỉ thật, rồi:
- đẩy thẳng biến của AI chatbot lên Hugging Face;
- tạo 3 file trong `deploy/env/` (không bị đưa lên GitHub vì chứa mật khẩu).

Dán từng file vào đúng chỗ:

| File | Dán vào |
|---|---|
| `deploy/env/backend.env` | Render > `itjob-backend` > **Environment** > **Add from .env** > Save |
| `deploy/env/recommend.env` | Render > `itjob-recommend` > **Environment** > **Add from .env** > Save |
| `deploy/env/frontend.env` | Vercel > Project > **Settings** > **Environment Variables** > dán vào ô nhập > Save, rồi **Deployments** > **Redeploy** |

Render tự deploy lại sau khi lưu biến.

## Bước 6: Kiểm tra

- `https://itjob-backend.onrender.com/health`
- `https://itjob-recommend.onrender.com/health`
- `https://nguyenthuhue0-itjob-ai.hf.space/health`
- Mở địa chỉ Vercel: đăng ký, đăng nhập, xem việc làm, chat AI.

---

## Lưu ý khi dùng gói miễn phí

- **Render ngủ sau 15 phút không dùng.** Lần mở đầu tiên sau đó chờ khoảng 1 phút. Trước khi demo, mở web trước vài phút.
- **Hugging Face Space ngủ sau 48 giờ không dùng.** Vào trang Space bấm **Restart** nếu cần.
- **Gửi email:** Render free có thể chặn Gmail SMTP. Nếu đăng ký/quên mật khẩu không gửi được mail, chuyển sang Brevo hoặc Resend.
- Đổi biến môi trường ở máy (`.env`) thì chạy lại bước 5; còn sửa code thì chỉ cần `git push`.

## Phần tạm chưa bật (cần trả phí)

- **Phỏng vấn thử bằng Qwen3-8B fine-tune / Ollama:** cần GPU. Hiện tại `LLM_ENABLED=false`, phỏng vấn và chatbot dùng câu trả lời mẫu (template).
- **Claude API cho phỏng vấn:** thêm `ANTHROPIC_API_KEY` vào Space khi muốn bật (tính tiền theo lượt dùng).
