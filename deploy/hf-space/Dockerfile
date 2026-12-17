# Hugging Face Space (Docker, free CPU tier) for ai_service: chatbot, RAG search, mock interview.
# The Space holds only this folder; the code comes from the GitHub repo at the commit in LAST_COMMIT.txt.
# .github/workflows/deploy-hf-space.yml uploads these files on every push that touches ai_service/.
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1000 user
USER user
ENV HOME=/home/user \
    PATH=/home/user/.local/bin:$PATH \
    HF_HOME=/home/user/.cache/huggingface \
    PYTHONUNBUFFERED=1
WORKDIR /home/user

ARG REPO=https://github.com/nguyenthuhue0/it-job-platform

# 1) Dependencies: rebuilt only when requirements-deploy.txt changes.
ADD --chown=user https://raw.githubusercontent.com/nguyenthuhue0/it-job-platform/main/ai_service/requirements-deploy.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --user \
    --extra-index-url https://download.pytorch.org/whl/cpu \
    -r /tmp/requirements.txt

# 2) Embedding model (bge-m3, ~2.3GB) baked into the image so start-up needs no download.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('BAAI/bge-m3', device='cpu')"

# 3) Code at the pushed commit.
COPY --chown=user LAST_COMMIT.txt /tmp/LAST_COMMIT.txt
RUN git init -q repo && cd repo \
    && git remote add origin ${REPO}.git \
    && git fetch -q --depth 1 origin "$(cat /tmp/LAST_COMMIT.txt)" \
    && git checkout -q FETCH_HEAD \
    && mkdir -p ai_service/logs

WORKDIR /home/user/repo/ai_service
ENV EMBEDDING_MODEL=BAAI/bge-m3 \
    HF_HUB_OFFLINE=1 \
    API_PORT=7860

EXPOSE 7860
CMD ["gunicorn", "src.app:app", "--bind", "0.0.0.0:7860", "--workers", "1", "--threads", "8", "--timeout", "300"]
