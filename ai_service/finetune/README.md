# Fine-tune model cho "Phỏng vấn thử với AI"

Mục tiêu: một model mở chạy trên máy (Qwen3-8B qua Ollama) làm người phỏng vấn gần bằng Claude, không cần gọi API trả phí khi chạy thật.

Cách làm là **chưng cất kiến thức (distillation)**: Claude (giáo viên) chạy nhiều buổi phỏng vấn giả lập qua đúng API của website. Mọi câu trả lời của Claude được ghi lại làm ví dụ mẫu, rồi dùng QLoRA dạy model nhỏ (học trò) bắt chước.

```
Claude (giáo viên) ──► ft_generate.py ──► data/finetune/raw/*.jsonl
                                           │ ft_build_dataset.py (lọc, chia theo buổi)
                                           ▼
                              train.jsonl / val.jsonl / test.jsonl
                                           │ train_qlora_colab.ipynb (GPU Colab)
                                           ▼
                              interview-qwen3-8b.Q4_K_M.gguf ──► ollama create
                                           │ ft_eval.py (so với Llama 3.2 và Qwen3 gốc)
                                           ▼
                              INTERVIEW_OLLAMA_MODEL=interview-qwen3 (website dùng)
```

## Model học 4 nhiệm vụ

| Nhiệm vụ (`task`) | Khi nào | Đầu ra |
|---|---|---|
| `question plan` | bắt đầu buổi | JSON danh sách câu hỏi bám JD/CV |
| `follow-up-stream` | sau mỗi câu trả lời | `HOI_TIEP`/`CHUYEN` + câu ghi nhận + câu hỏi nối tiếp |
| `grading` | chấm từng câu (chạy nền) | JSON điểm 4 tiêu chí + nhận xét + câu trả lời mẫu |
| `report summary` | cuối buổi | JSON nhận xét tổng kết |

Chỉ giữ lại các lượt nói của Claude **qua được bộ kiểm tra chất lượng** mà website đang dùng (`_good_ack`, `_good_follow_up`). Vì vậy model chỉ học từ mẫu tốt.

## Các bước

```bash
cd ai_service
# 0) .env cần: LLM_PROVIDER=claude, ANTHROPIC_API_KEY=...  (Claude là giáo viên)
# 1) Sinh dữ liệu: chạy thử 2 buổi, xem chi phí rồi mới chạy nhiều
.venv/bin/python -m scripts.ft_generate --sessions 2 --max-usd 2
.venv/bin/python -m scripts.ft_generate --sessions 150 --max-usd 60
# 2) Lọc + chia tập (theo buổi phỏng vấn, test là các buổi model chưa từng thấy)
.venv/bin/python -m scripts.ft_build_dataset
# 3) Huấn luyện: mở finetune/train_qlora_colab.ipynb trên Google Colab (T4 GPU), làm theo hướng dẫn trong notebook
# 4) Nạp vào Ollama (cần ~12 GB trống trên ổ đĩa lúc tạo)
cd finetune && ollama create interview-qwen3 -f Modelfile && cd ..
ollama pull qwen3:8b            # model gốc để so sánh "trước / sau fine-tune"
# 5) Đánh giá trên tập test
.venv/bin/python -m scripts.ft_eval --models llama3.2:3b,qwen3:8b,interview-qwen3 --limit 40
# 6) Bật cho website: thêm vào .env rồi khởi động lại ai_service
#    INTERVIEW_OLLAMA_MODEL=interview-qwen3
#    INTERVIEW_NUM_CTX=8192
#    (bỏ LLM_PROVIDER=claude nếu muốn chạy hoàn toàn bằng model của mình)
```

Chatbot vẫn dùng `OLLAMA_MODEL` như cũ. Chỉ phần phỏng vấn dùng `INTERVIEW_OLLAMA_MODEL`.

## Chi phí và thời gian (ước tính)

- Một buổi giả lập gồm khoảng 10 lượt và khoảng 20 lần gọi Claude, tốn khoảng **0,3–0,6 USD** với Opus 5.5. 150 buổi tạo được khoảng 2.500–3.000 ví dụ, tốn khoảng **50–80 USD**. Muốn rẻ hơn, đặt `CLAUDE_MODEL=claude-sonnet-5-5` (rẻ khoảng một nửa nhưng mẫu kém hơn một chút). Script tự dừng khi chạm `--max-usd`.
- Huấn luyện trên Colab T4 miễn phí mất khoảng 1,5–3 giờ cho 2 epoch. Checkpoint lưu trên Drive nên bị ngắt có thể chạy tiếp.

## Số liệu cho báo cáo

- `data/finetune/stats.json`: số ví dụ theo nhiệm vụ, số buổi, số mẫu bị loại.
- `loss.png` (trên Drive): đường loss train/val.
- `data/finetune/eval/*.md`: bảng so sánh các model. Chỉ số chính:
  - **usable_turn**: tỉ lệ lượt nói dùng được ngay (đúng định dạng, qua bộ kiểm tra).
  - **same_decision**: tỉ lệ quyết định hỏi tiếp hay chuyển chủ đề giống Claude.
  - **mae**: sai số điểm chấm so với Claude (thang 10).
  - **latency_s**: thời gian mỗi lần gọi.
