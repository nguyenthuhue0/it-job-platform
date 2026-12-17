"""
Builds the environment settings for the deployed services from the local .env files.

  ai_service/.venv/bin/python deploy/make_env.py \
      --frontend  https://<project>.vercel.app \
      --backend   https://itjob-backend.onrender.com \
      --recommend https://itjob-recommend.onrender.com \
      --ai        https://itjob-ai.onrender.com \
      --cf-account <Cloudflare Account ID> --cf-token <Cloudflare API token>

Writes deploy/env/backend.env, recommend.env, ai_service.env and frontend.env (git-ignored,
they hold secrets): paste each into its service's Environment page ("Add from .env" on Render,
paste into Environment Variables on Vercel).
--cf-account / --cf-token: the deployed AI service gets its bge-m3 embeddings from
Cloudflare Workers AI (free daily allowance) instead of loading the 2GB model.
"""
import argparse
from pathlib import Path

from dotenv import dotenv_values

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "deploy" / "env"


def load(path):
    return {k: (v or "") for k, v in dotenv_values(ROOT / path).items()}


def localize(env, urls):
    """Point every localhost address at its deployed service."""
    swaps = {
        "http://localhost:4000": urls.frontend, "http://localhost:5173": urls.frontend,
        "http://localhost:5050": urls.backend, "http://localhost:5000": urls.backend,
        "http://localhost:8000": urls.ai, "http://localhost:5001": urls.ai,
        "http://localhost:8001": urls.recommend,
    }
    out = {}
    for k, v in env.items():
        for old, new in swaps.items():
            v = v.replace(old, new)
        out[k] = v
    return out


def write(name, env):
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    path.write_text("".join(f"{k}={v}\n" for k, v in env.items()), encoding="utf-8")
    left = [k for k, v in env.items() if "localhost" in v or "127.0.0.1" in v]
    print(f"  {path.relative_to(ROOT)}  ({len(env)} biến)" + (f"  ! còn localhost: {', '.join(left)}" if left else ""))


def main():
    p = argparse.ArgumentParser()
    for name in ("frontend", "backend", "recommend", "ai"):
        p.add_argument(f"--{name}", required=True)
    p.add_argument("--cf-account", required=True, help="Cloudflare Account ID")
    p.add_argument("--cf-token", required=True, help='Cloudflare API token with "Workers AI: Read"')
    urls = p.parse_args()
    for name in ("frontend", "backend", "recommend", "ai"):
        setattr(urls, name, getattr(urls, name).rstrip("/"))

    print("Đã tạo:")

    # Backend (Render sets PORT itself)
    be = localize(load("be/.env"), urls)
    be.pop("PORT", None)
    be.update(NODE_ENV="production", CLIENT_URL=urls.frontend, BASE_URL=urls.backend,
              AI_SERVICE_URL=urls.ai, AI_RECOMMEND_URL=urls.recommend, NODE_VERSION="22")
    write("backend.env", be)

    # Recommendation service
    rec = localize(load("ai_service_recommend/.env"), urls)
    for k in ("API_PORT", "API_HOST", "FLASK_APP"):
        rec.pop(k, None)
    rec.update(FLASK_ENV="production", FLASK_DEBUG="False", BACKEND_URL=urls.backend,
               PYTHON_VERSION="3.12.7")
    write("recommend.env", rec)

    # Frontend: only VITE_* values are read at build time
    fe = {k: v for k, v in localize(load("fe/.env"), urls).items() if k.startswith("VITE_")}
    fe.update(VITE_API_BASE_URL=f"{urls.backend}/api/v1", VITE_SOCKET_URL=urls.backend,
              VITE_API_URL=urls.backend, VITE_NODE_ENV="production")
    write("frontend.env", fe)

    # AI chatbot on Render: no Ollama there (an LLM needs a paid GPU, added later),
    # embeddings from Cloudflare Workers AI (same bge-m3 model as locally)
    ai = localize(load("ai_service/.env"), urls)
    for k in ("API_PORT", "API_HOST", "OLLAMA_URL", "OLLAMA_MODEL", "LLM_KEEP_ALIVE"):
        ai.pop(k, None)
    ai.update(FLASK_ENV="production", FLASK_DEBUG="false", LLM_ENABLED="false",
              BACKEND_URL=urls.backend, EMBEDDING_PROVIDER="cloudflare", EMBEDDING_MODEL="BAAI/bge-m3",
              CF_ACCOUNT_ID=urls.cf_account, CF_API_TOKEN=urls.cf_token, PYTHON_VERSION="3.12.7")
    write("ai_service.env", ai)


if __name__ == "__main__":
    main()
