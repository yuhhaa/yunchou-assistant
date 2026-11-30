"""Sanitized configuration checks; no resource creation, writes, or model calls."""

import argparse
import json
import re
import shutil
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import HTTPRedirectHandler, build_opener

from dotenv import dotenv_values


def check_configuration(values, *, require_ai=False, require_map=False):
    checks = []

    def add(name, valid, required=True):
        checks.append(
            {"check": name, "status": "PASS" if valid else "FAIL" if required else "WARN"}
        )

    secrets = [
        values.get(name) or ""
        for name in ("LOGIN_SIGNING_KEY", "TASK_TOKEN_SIGNING_KEY", "TOOL_SERVICE_KEY")
    ]
    add(
        "independent_signing_secrets", all(len(s) >= 32 for s in secrets) and len(set(secrets)) == 3
    )
    for name, schemes in (
        ("DATABASE_URL", {"postgresql+psycopg"}),
        ("REDIS_URL", {"redis", "rediss"}),
    ):
        try:
            value = urlparse(values.get(name) or "")
            valid = (
                value.scheme in schemes
                and bool(value.hostname and value.password)
                and value.port is not None
            )
        except ValueError:
            valid = False
        add(name.lower(), valid)
    try:
        origin = urlparse(values.get("PUBLIC_ORIGIN") or "")
        valid_origin = (
            origin.scheme == "https"
            and bool(origin.hostname)
            and not any(
                (
                    origin.username,
                    origin.password,
                    origin.query,
                    origin.fragment,
                    origin.path.strip("/"),
                )
            )
        )
    except ValueError:
        valid_origin = False
    add("public_https_origin", valid_origin)
    mode = values.get("AGENT_MODE") or "local"
    add("supported_agent_mode", mode in {"local", "deepseek"})
    try:
        model_url = urlparse(values.get("DEEPSEEK_BASE_URL") or "")
        valid_ai = (
            mode == "deepseek"
            and bool(values.get("DEEPSEEK_API_KEY"))
            and bool(values.get("DEEPSEEK_MODEL"))
            and model_url.scheme == "https"
            and bool(model_url.hostname)
            and not model_url.username
            and not model_url.password
        )
    except ValueError:
        valid_ai = False
    add("real_model_configuration", valid_ai, require_ai or mode == "deepseek")
    for name in ("VITE_AMAP_JS_KEY", "AMAP_SECURITY_JSCODE", "AMAP_WEB_SERVICE_KEY"):
        add(
            name.lower(),
            bool(re.fullmatch(r"[a-fA-F0-9]{32}", values.get(name) or "")),
            require_map,
        )
    add(
        "no_frontend_secret_variables",
        not any(
            name.startswith("VITE_")
            and re.search(r"SECURITY|JSCODE|WEB_SERVICE_KEY|API_KEY|PASSWORD|TOKEN", name)
            for name, value in values.items()
            if value
        ),
    )
    add(
        "private_web_binding",
        (values.get("WEB_HOST") or "127.0.0.1") in {"127.0.0.1", "::1"},
        False,
    )
    return checks


def runtime_checks(base_url, require_map=False):
    class NoRedirect(HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None

    opener = build_opener(NoRedirect())
    origin = urlparse(base_url)
    if (
        origin.scheme not in {"http", "https"}
        or not origin.hostname
        or origin.username
        or origin.password
        or origin.query
        or origin.fragment
        or origin.path.strip("/")
    ):
        return [{"check": "runtime_origin", "status": "FAIL"}]
    checks = []
    for path, field, expected in (
        ("/healthz", "status", "ALIVE"),
        ("/api/v1/ready", "status", "READY"),
        ("/_AMapService/_status", "configured", True),
    ):
        try:
            # Never follow a redirect to another host or silently accept a login page.
            with opener.open(base_url.rstrip("/") + path, timeout=5) as response:
                if response.geturl() != base_url.rstrip("/") + path:
                    raise ValueError("Unexpected redirect")
                body = json.loads(response.read(65536))
                data = body.get("data", body)
                valid = response.status == 200 and data.get(field) == expected
        except Exception:  # noqa: BLE001 - do not print dependency URLs or credentials
            valid = False
        checks.append(
            {
                "check": path,
                "status": "PASS"
                if valid
                else "WARN"
                if path.startswith("/_AMap") and not require_map
                else "FAIL",
            }
        )
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--env-file", type=Path, required=True)
    parser.add_argument("--url", help="Optional actual web origin; only health endpoints are read")
    parser.add_argument("--require-ai", action="store_true")
    parser.add_argument("--require-map", action="store_true")
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    if not args.env_file.is_file():
        checks = [{"check": "configuration_file", "status": "FAIL"}]
    else:
        checks = check_configuration(
            dotenv_values(args.env_file, interpolate=False),
            require_ai=args.require_ai,
            require_map=args.require_map,
        )
    runtime = runtime_checks(args.url, args.require_map) if args.url else []
    report = {
        "configuration_valid": not any(c["status"] == "FAIL" for c in checks),
        "checks": checks,
        "runtime": runtime,
        "runtime_status": "CHECKED" if args.url else "NOT_RUN",
        "docker_cli_available": bool(shutil.which("docker")),
        "not_verified": [
            "cloud resource creation",
            "container build",
            "Celery worker execution",
            "maintenance recovery",
            "real model request",
            "real road request",
        ],
    }
    output = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        args.report.write_text(output + "\n", encoding="utf-8")
    print(output)
    return 1 if any(c["status"] == "FAIL" for c in checks + runtime) else 0


if __name__ == "__main__":
    raise SystemExit(main())
