"""验证 2.6 线上接口：登录、账户、资产、账单、转账。"""
import json
import os
import urllib.error
import urllib.request

BASE = "http://8.156.42.82:5173/api"


def call(method, path, body=None, token=None):
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:300]


status, r = call("POST", "/auth/login", {"username": "demo", "password": os.environ["DEMO_PASS"]})
print("login", status, "token", "ok" if isinstance(r, dict) and r.get("access_token") else r)
tok = r["access_token"] if isinstance(r, dict) else ""

for path in ("/accounts", "/profile", "/bills?page=1&page_size=2", "/goals", "/accounts/transfers"):
    s, d = call("GET", path, token=tok)
    if path == "/accounts":
        print("accounts", s, [(a["name"], a["kind"], a["balance_cents"]) for a in d] if isinstance(d, list) else d)
    elif path == "/profile":
        print("profile", s, {k: d[k] for k in ("current_assets_cents", "initial_assets_cents", "total_income_cents", "total_expense_cents")} if isinstance(d, dict) else d)
    elif path.startswith("/bills"):
        print("bills", s, [(i["category_name"], i.get("account_name")) for i in d["items"]] if isinstance(d, dict) else d)
    elif path == "/goals":
        print("goals", s, [(g["name"], g.get("account_id"), g["current_cents"]) for g in d["items"]] if isinstance(d, dict) else d)
    else:
        print("transfers", s, len(d) if isinstance(d, list) else d)
