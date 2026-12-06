"""Publica apenas métricas agregadas. Nunca grava credenciais no site."""
import json
import os
from datetime import datetime, timezone
from pathlib import Path

import google.auth
from google.auth.transport.requests import AuthorizedSession

PROPERTY = os.environ.get("GA4_PROPERTY_ID", "16492796333")
OUT = Path("analytics-stats.json")
scopes = ["https://www.googleapis.com/auth/analytics.readonly"]
credentials, _ = google.auth.default(scopes=scopes)
session = AuthorizedSession(credentials)
url = f"https://analyticsdata.googleapis.com/v1beta/properties/{PROPERTY}:runReport"
payload = {
    "dateRanges": [{"startDate": "2020-01-01", "endDate": "today"}],
    "metrics": [{"name": "screenPageViews"}, {"name": "totalUsers"}],
}
response = session.post(url, json=payload, timeout=45)
response.raise_for_status()
result = response.json()
values = result.get("rows", [{}])[0].get("metricValues", [])
if len(values) != 2:
    raise RuntimeError("Resposta GA4 sem ambas as métricas; não publicar números incorretos")
views = int(values[0]["value"])
users = int(values[1]["value"])
if views < 0 or users < 0:
    raise ValueError("Métricas inválidas")
OUT.write_text(json.dumps({
    "pageViews": views,
    "totalUsers": users,
    "updatedAt": datetime.now(timezone.utc).isoformat(),
}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print("Métricas agregadas atualizadas; credenciais não foram exportadas.")
