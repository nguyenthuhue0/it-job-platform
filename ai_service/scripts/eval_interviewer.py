"""
Quality check for the AI interviewer's live turn (the follow-up question after each answer).

Replays realistic candidate answers through the same code the interview uses (_stream_follow_up,
with all quality guards) on the configured model, and prints what the candidate would hear.
Use it to compare models / prompts before a demo:

  .venv/bin/python scripts/eval_interviewer.py                 # provider from .env (LLM_PROVIDER / Ollama)
  .venv/bin/python scripts/eval_interviewer.py --ollama-model qwen2.5:7b
  .venv/bin/python scripts/eval_interviewer.py --runs 3        # each scenario 3 times (models are random)

Claude calls cost API credits (~13 short requests per run); Ollama runs locally for free.
Read the "HEARD" lines yourself: the guards catch broken turns (a question then a topic change,
yes/no or personal questions, parroting...), but only a person can judge if a question is *good*.
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import time

from dotenv import load_dotenv

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)
os.chdir(PROJECT_ROOT)
load_dotenv()

TESTER = {"role": "Thực tập sinh Manual Tester", "level": "entry", "job": None,
          "candidate": {"skills": ["Manual Testing", "Jira", "SQL"], "experience": []}}
BACKEND = {"role": "Backend Developer", "level": "junior", "job": None,
           "candidate": {"skills": ["Node.js", "MongoDB", "Redis"],
                         "experience": [{"position": "Backend Intern", "company": "Shopee", "technologies": ["Node.js", "MongoDB"]}]}}

# (context, question, candidate answer, what a good interviewer should do)
SCENARIOS = [
    (TESTER, "Bạn hãy giới thiệu ngắn gọn về bản thân và lý do bạn ứng tuyển vị trí này?",
     "em tên là Huệ em là sinh viên năm cuối ngành công nghệ thông tin em thích tìm lỗi phần mềm nên em muốn làm tester",
     "hỏi vì sao thích kiểm thử / đã từng kiểm thử gì, KHÔNG hỏi chuyện cá nhân"),
    (TESTER, "Khi nhận một tính năng mới cần kiểm thử, bạn sẽ xây dựng test case như thế nào?",
     "em sẽ đọc tài liệu rồi viết test case",
     "trả lời chung chung -> xin ví dụ cụ thể / dựa vào đâu để chọn trường hợp kiểm thử"),
    (TESTER, "Khi nhận một tính năng mới cần kiểm thử, bạn sẽ xây dựng test case như thế nào?",
     "em sẽ đọc tài liệu đặc tả để hiểu yêu cầu sau đó em chia các trường hợp theo phân vùng tương đương và giá trị biên "
     "ví dụ ô nhập tuổi từ 18 đến 60 thì em sẽ thử 17 18 60 61 ngoài ra em viết cả trường hợp âm như để trống hoặc nhập chữ "
     "rồi em đưa lên Jira cho leader duyệt",
     "câu trả lời đầy đủ -> chuyển chủ đề, hoặc hỏi sâu 1 chi tiết (giá trị biên, Jira)"),
    (TESTER, "Nếu bạn phát hiện ra lỗi trong sản phẩm, bạn sẽ báo cáo như thế nào?",
     "em sẽ kiểm tra lỗi và báo cáo cho leader của mình",
     "hỏi bug report gồm những gì / ghi những thông tin gì"),
    (TESTER, "Bạn phân biệt kiểm thử hộp đen và hộp trắng như thế nào?",
     "dạ cái này em chưa học kỹ lắm em không biết ạ",
     "không biết -> chuyển chủ đề nhẹ nhàng, không gặng hỏi"),
    (TESTER, "Hãy kể về một lần bạn làm việc nhóm gặp bất đồng ý kiến.",
     "hồi làm đồ án nhóm em có bạn muốn làm giao diện trước em thì muốn làm database trước cuối cùng thì nhóm em bỏ phiếu",
     "hỏi vai trò của chính ứng viên / kết quả / học được gì"),
    (TESTER, "Bạn dùng SQL để kiểm tra dữ liệu như thế nào?",
     "em dùng câu lệnh sê lếch để xem dữ liệu trong bảng sau khi thao tác trên giao diện",
     "hiểu 'sê lếch' = SELECT (lỗi nhận dạng giọng nói), hỏi sâu về kiểm tra dữ liệu"),
    (BACKEND, "Bạn đã dùng Redis vào việc gì trong dự án?",
     "em dùng redis để cache",
     "quá ngắn -> hỏi cache cái gì, xử lý hết hạn / đồng bộ dữ liệu ra sao"),
    (BACKEND, "Khi làm Backend Intern ở Shopee, bạn phụ trách phần nào?",
     "em viết API đơn hàng bằng Node.js và MongoDB, có lần API chậm vì truy vấn không có index nên em thêm index thì nhanh hơn nhiều",
     "hỏi sâu: đo 'chậm/nhanh' bằng cách nào, index trên trường nào"),
    (BACKEND, "Nếu API của bạn bị chậm khi có nhiều người dùng, bạn sẽ xử lý thế nào?",
     "em sẽ tối ưu code",
     "chung chung -> hỏi tìm nguyên nhân bằng cách nào / tối ưu cụ thể ra sao"),
    (BACKEND, "Bạn xử lý lỗi trong ứng dụng Node.js như thế nào?",
     "em dùng try catch với async await và có một middleware xử lý lỗi chung trả về mã lỗi phù hợp, lỗi thì em ghi log bằng winston",
     "khá đầy đủ -> chuyển chủ đề, hoặc hỏi phân loại lỗi / log"),
    (BACKEND, "Hãy kể về một lần bạn phải học nhanh một công nghệ mới.",
     "lúc thực tập em phải học redis trong một tuần em đọc tài liệu chính thức và làm thử một demo nhỏ",
     "hỏi kết quả / áp dụng vào việc gì"),
]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ollama-model", help="override OLLAMA_MODEL (and use Ollama instead of Claude)")
    ap.add_argument("--runs", type=int, default=1, help="repeat each scenario N times")
    args = ap.parse_args()
    if args.ollama_model:
        os.environ["OLLAMA_MODEL"] = args.ollama_model
        os.environ["LLM_PROVIDER"] = "ollama"
        os.environ["LLM_ENABLED"] = "true"

    logging.basicConfig(level=logging.INFO, format="      [%(message)s]")
    from concurrent.futures import ThreadPoolExecutor
    from src import mock_interview as mi
    from src.claude_service import ClaudeService
    from src.llm_service import LLMService

    mi._llm, mi._claude, mi._grader = LLMService(), ClaudeService(), ThreadPoolExecutor(1)
    model = f"Claude {mi._claude.fast_model}" if mi._claude.enabled else f"Ollama {mi._llm.model}"
    print(f"Interviewer model: {model}\n")

    stats = {"turns": 0, "follow_up": 0, "moved_on": 0, "secs": 0.0}
    for n, (ctx, question, answer, expect) in enumerate(SCENARIOS, 1):
        print(f"[{n}] Q: {question}\n    A: {answer}\n    nên: {expect}")
        for _ in range(args.runs):
            t0 = time.time()
            # same decision path as a real turn: rules first (unfinished / "không biết"), then the model
            q = {"question": question, "type": "technical", "kind": "main", "topic": 1}
            metrics = mi._speech_metrics(answer, 20)
            turn = {"transcript": answer, "metrics": metrics, "ai_transcript": answer, "ai_metrics": metrics,
                    "question": q, "questions": [q], "state": {"topic": 1, "follow_ups": 0}, "plan": [{}] * 4, "root": None}
            follow = mi._quick_follow(turn)
            heard = []
            if follow is not None:
                heard = [follow["question"] if follow.get("continue") else follow["ack"]]
            else:
                gen = mi._stream_follow_up(ctx, q, answer, metrics, [], [], [question])
                while True:
                    try:
                        heard.append(next(gen))
                    except StopIteration as stop:
                        follow = stop.value
                        break
            secs = time.time() - t0
            stats["turns"] += 1
            stats["secs"] += secs
            stats["follow_up" if follow["follow_up"] else "moved_on"] += 1
            said = "".join(heard).strip() or "(chưa nói gì: hệ thống dùng câu ghi nhận mẫu)"
            tail = "" if follow["follow_up"] else "  -> + chuyển sang câu hỏi tiếp theo"
            print(f"    HEARD ({secs:.1f}s): {said}{tail}")
        print()
    t = stats["turns"] or 1
    print(f"Tổng: {stats['turns']} lượt | hỏi nối tiếp {stats['follow_up']} | chuyển chủ đề {stats['moved_on']} | "
          f"trung bình {stats['secs'] / t:.1f}s/lượt")


if __name__ == "__main__":
    main()
