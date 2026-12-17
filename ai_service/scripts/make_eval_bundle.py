"""
Pack what finetune/eval_colab.ipynb needs into finetune/eval_bundle.zip (upload it to Colab).

Only code, the skill config, the reviewed question bank and the evaluation scenarios.
Never .env, keys, the database or any user data.

Usage (from ai_service/):  .venv/bin/python -m scripts.make_eval_bundle
"""
from __future__ import annotations

import glob
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "finetune", "eval_bundle.zip")
FILES = ["config.py", "scripts/eval_scenarios.py",
         "data/eval/scenarios.json", "data/question_bank/bank.json"]
PATTERNS = ["src/*.py", "config/*.json"]


def main() -> None:
    paths = list(FILES)
    for p in PATTERNS:
        paths += sorted(os.path.relpath(f, ROOT) for f in glob.glob(os.path.join(ROOT, p)))
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
        for rel in paths:
            if os.path.basename(rel).startswith(".env"):
                continue
            z.write(os.path.join(ROOT, rel), os.path.join("ai_service", rel))
        # the project's scripts/__init__.py imports the RAG sync (loads an embedding model): not needed here
        z.writestr("ai_service/scripts/__init__.py", "")
    print(f"{OUT}  ({len(paths)} files, {os.path.getsize(OUT) // 1024} KB)")


if __name__ == "__main__":
    main()
