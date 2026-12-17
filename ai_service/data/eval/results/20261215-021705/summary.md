# Đánh giá Phỏng vấn thử với AI (20261215-021705)

Nhiệt độ 0.3, num_ctx 8192, lặp 1 lần. Ngân hàng: 141 câu đã duyệt.

## follow_up

| Lượt chạy | n | ack_ok | decision_ok | first_words_s | forbid_ok | format_ok | guard_reject | han | latency_s | model_decision_ok | think_leak |
|---|---|---|---|---|---|---|---|---|---|---|---|
| llama3.2:3b | RAG on | 3 | 0% | 50% | 8.08 | 100% | 0% | 100% | 0% | 8.08 | 50% | 0% |
| llama3.2:3b | RAG off | 3 | 33% | 0% | 5.15 | 100% | 0% | 33% | 0% | 6.27 | 100% | 0% |

## grading

| Lượt chạy | n | depth_ok | han | in_range | latency_s | llm_ok | pair_order | score_mae_to_range |
|---|---|---|---|---|---|---|---|---|
| llama3.2:3b | RAG on | 2 | 100% | 0% | 50% | 17.05 | 100% | 100% | 0.15 |
| llama3.2:3b | RAG off | 2 | 0% | 0% | 50% | 12.91 | 100% | 100% | 0.65 |

## question_plan

| Lượt chạy | n | bank_used | hallucinated | han | latency_s | mix | model_share | not_fallback | skill_cover |
|---|---|---|---|---|---|---|---|---|---|
| llama3.2:3b | RAG on | 1 | 2.00 | 0% | 0% | 23.86 | 0% | 0% | 0% | 100% |
| llama3.2:3b | RAG off | 1 | 0.00 | 0% | 0% | 20.44 | 0% | 80% | 100% | 67% |

## closing

| Lượt chạy | n | han | latency_s | no_invent | says_no_info | think_leak |
|---|---|---|---|---|---|---|
| llama3.2:3b | RAG on | 1 | 0% | 4.41 | 100% | 100% | 0% |
