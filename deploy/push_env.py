"""
Pushes the files made by make_env.py to Render and Vercel, then redeploys every service.

  ai_service/.venv/bin/python deploy/push_env.py

Asks for a Render API key (Account Settings > API Keys) and a Vercel token
(Account Settings > Tokens); neither is stored anywhere.
"""
import getpass
import os
import sys
from pathlib import Path

import requests
from dotenv import dotenv_values

ENV_DIR = Path(__file__).resolve().parent / "env"
RENDER_SERVICES = {"itjob-backend": "backend.env", "itjob-ai": "ai_service.env", "itjob-recommend": "recommend.env"}
VERCEL_PROJECT = "it-job-platform"


def load(name):
    path = ENV_DIR / name
    if not path.exists():
        sys.exit(f"Thiếu {path}. Chạy deploy/make_env.py trước.")
    return {k: v or "" for k, v in dotenv_values(path).items()}


def render(key):
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {key}", "Accept": "application/json"})
    r = s.get("https://api.render.com/v1/services", params={"limit": 100}, timeout=30)
    r.raise_for_status()
    services = {x["service"]["name"]: x["service"]["id"] for x in r.json()}
    for name, file in RENDER_SERVICES.items():
        sid = services.get(name)
        if not sid:
            print(f"  ✘ Không thấy service {name} trên Render (có: {', '.join(services)})")
            continue
        env = load(file)
        r = s.put(f"https://api.render.com/v1/services/{sid}/env-vars",
                  json=[{"key": k, "value": v} for k, v in env.items()], timeout=30)
        r.raise_for_status()
        r = s.post(f"https://api.render.com/v1/services/{sid}/deploys", json={"clearCache": "do_not_clear"}, timeout=30)
        r.raise_for_status()
        print(f"  ✔ Render {name}: {len(env)} biến, đang deploy lại")


def vercel(token):
    s = requests.Session()
    s.headers.update({"Authorization": f"Bearer {token}"})
    # The project may live in the personal scope or in a team: find which one.
    scopes = [None] + [t["id"] for t in s.get("https://api.vercel.com/v2/teams", timeout=30).json().get("teams", [])]
    for team in scopes:
        q = {"teamId": team} if team else {}
        r = s.get(f"https://api.vercel.com/v9/projects/{VERCEL_PROJECT}", params=q, timeout=30)
        if r.ok:
            project = r.json()
            break
    else:
        sys.exit(f"  ✘ Không thấy project {VERCEL_PROJECT} trên Vercel.")

    env = load("frontend.env")
    body = [{"key": k, "value": v, "type": "plain", "target": ["production", "preview", "development"]} for k, v in env.items()]
    r = s.post(f"https://api.vercel.com/v10/projects/{project['id']}/env", params={**q, "upsert": "true"}, json=body, timeout=30)
    r.raise_for_status()

    r = s.get("https://api.vercel.com/v6/deployments", params={**q, "projectId": project["id"], "limit": 1, "target": "production"}, timeout=30)
    r.raise_for_status()
    latest = r.json()["deployments"]
    if not latest:
        print(f"  ✔ Vercel: {len(env)} biến (chưa có bản deploy nào để build lại: hãy git push)")
        return
    r = s.post("https://api.vercel.com/v13/deployments", params=q,
               json={"name": project["name"], "deploymentId": latest[0]["uid"], "target": "production"}, timeout=60)
    r.raise_for_status()
    print(f"  ✔ Vercel {project['name']}: {len(env)} biến, đang deploy lại")


def main():
    render_key = os.getenv("RENDER_API_KEY") or getpass.getpass("Render API key (dán vào, không hiện chữ): ").strip()
    vercel_token = os.getenv("VERCEL_TOKEN") or getpass.getpass("Vercel token (dán vào, không hiện chữ): ").strip()
    print()
    try:
        render(render_key)
        vercel(vercel_token)
    except requests.HTTPError as e:
        sys.exit(f"  ✘ Lỗi {e.response.status_code}: {e.response.text[:300]}")
    print("\nXong. Chờ khoảng 5 phút cho các service build xong.")


if __name__ == "__main__":
    main()
