#!/bin/bash
# Ngày bảo vệ / demo đầy đủ: cho website online dùng AI chatbot đang chạy trên máy này
# (có Ollama + Qwen3 phỏng vấn), thay cho bản trên Render (không có LLM).
#
#   1) ./start-all.sh                 (cửa sổ terminal 1)
#   2) ./deploy/tunnel-ai.sh          (cửa sổ terminal 2)
#   3) Dán địa chỉ in ra vào Render > itjob-backend > Environment > AI_SERVICE_URL > Save
#   Xong demo: Ctrl+C ở đây, rồi đổi AI_SERVICE_URL về https://itjob-ai.onrender.com
#
# Cần cài một lần: brew install cloudflared   (miễn phí, không cần tài khoản)

PORT="${1:-8000}"

if ! command -v cloudflared >/dev/null; then
  echo "Chưa có cloudflared. Cài bằng:  brew install cloudflared"
  exit 1
fi
if [ "$(curl -s -m 3 -o /dev/null -w '%{http_code}' "http://localhost:$PORT/health")" != "200" ]; then
  echo "AI chatbot chưa chạy ở cổng $PORT. Chạy ./start-all.sh trước."
  exit 1
fi

LOG="$(mktemp)"
cloudflared tunnel --no-autoupdate --url "http://localhost:$PORT" >"$LOG" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null; rm -f "$LOG"; echo; echo "Đã tắt tunnel. Nhớ đổi AI_SERVICE_URL trên Render về https://itjob-ai.onrender.com"; exit 0' INT TERM

URL=""
for _ in $(seq 1 30); do
  URL="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" | head -1)"
  [ -n "$URL" ] && break
  sleep 1
done
if [ -z "$URL" ]; then
  echo "Không lấy được địa chỉ tunnel:"; cat "$LOG"; kill $PID; exit 1
fi

echo
echo "AI chatbot trên máy này đang mở tại:"
echo
echo "    $URL"
echo
echo "Dán vào Render > itjob-backend > Environment > AI_SERVICE_URL > Save (Render khởi động lại ~1 phút)."
echo "Giữ cửa sổ này mở trong lúc demo. Nhấn Ctrl+C để tắt."
wait $PID
