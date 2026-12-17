#!/bin/bash
# Chạy toàn bộ website bằng một lệnh:   ./start-all.sh
# Dừng tất cả:                           nhấn Ctrl+C trong cửa sổ này
#
# Dịch vụ:  Backend :5050 · Frontend :4000 · AI chatbot :8000 · AI gợi ý :8001 (+ Ollama :11434)
# Log từng dịch vụ nằm trong thư mục ./logs

ROOT="$(cd "$(dirname "$0")" && pwd)"
LOGS="$ROOT/logs"
mkdir -p "$LOGS"
PORTS="5050 4000 8000 8001"
PIDS=()

green() { printf "\033[32m%s\033[0m\n" "$1"; }
red()   { printf "\033[31m%s\033[0m\n" "$1"; }
info()  { printf "\033[36m%s\033[0m\n" "$1"; }

stop_all() {
  echo
  info "Đang tắt toàn bộ dịch vụ..."
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null; done
  sleep 1
  for port in $PORTS; do lsof -ti tcp:"$port" | xargs kill 2>/dev/null; done
  green "Đã tắt xong."
  exit 0
}
trap stop_all INT TERM

# 1) Tắt các bản cũ còn chạy (tránh lỗi "app crashed" do tranh cổng)
for port in $PORTS; do
  if lsof -ti tcp:"$port" >/dev/null 2>&1; then
    info "Cổng $port đang bị chiếm -> tắt tiến trình cũ"
    lsof -ti tcp:"$port" | xargs kill 2>/dev/null
  fi
done
sleep 1

# 2) Ollama (LLM cho chatbot / phỏng vấn thử)
if ! curl -s -m 2 http://127.0.0.1:11434/api/version >/dev/null; then
  info "Bật Ollama..."
  brew services start ollama >/dev/null 2>&1 || (ollama serve >"$LOGS/ollama.log" 2>&1 &)
fi

# 3) Bật 4 dịch vụ
start() { # name dir command...
  local name="$1" dir="$2"; shift 2
  (cd "$dir" && "$@" >"$LOGS/$name.log" 2>&1) &
  PIDS+=($!)
}
info "Bật Backend, Frontend, AI chatbot, AI gợi ý..."
start backend   "$ROOT/be"                    npm run dev
start frontend  "$ROOT/fe"                    npm run dev
start ai        "$ROOT/ai_service"            env HF_HUB_OFFLINE=1 .venv/bin/python run.py
start recommend "$ROOT/ai_service_recommend"  .venv/bin/python run.py

# 4) Chờ sẵn sàng
check() { [ "$(curl -s -m 2 -o /dev/null -w '%{http_code}' "$1")" = "200" ]; }
declare -a NAMES=("Backend     http://localhost:5050/health" "Frontend    http://localhost:4000/" "AI chatbot  http://localhost:8000/health" "AI gợi ý    http://localhost:8001/health")
for i in $(seq 1 60); do
  ok=0
  for n in "${NAMES[@]}"; do check "${n##* }" && ok=$((ok+1)); done
  [ $ok -eq 4 ] && break
  sleep 2
done

echo
for n in "${NAMES[@]}"; do
  if check "${n##* }"; then green "  ✔ ${n% *}"; else red "  ✘ ${n% *}  (xem log: logs/)"; fi
done
if grep -q "Error connecting to MongoDB" "$LOGS/backend.log" 2>/dev/null; then
  red "  ! Backend chưa kết nối được MongoDB Atlas: kiểm tra Atlas > Network Access (IP của bạn)."
fi
echo
green "Website: http://localhost:4000"
info  "Nhấn Ctrl+C để tắt toàn bộ."

wait
