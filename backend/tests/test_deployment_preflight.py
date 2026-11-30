import json

from scripts.deployment_preflight import check_configuration


def config():
    return {
        "DATABASE_URL": "postgresql+psycopg://fleet:TEST_PASSWORD@rds.test:5432/fleet",
        "REDIS_URL": "rediss://:TEST_PASSWORD@redis.test:6379/0",
        "LOGIN_SIGNING_KEY": "a" * 40,
        "TASK_TOKEN_SIGNING_KEY": "b" * 40,
        "TOOL_SERVICE_KEY": "c" * 40,
        "PUBLIC_ORIGIN": "https://test.example",
        "AGENT_MODE": "deepseek",
        "DEEPSEEK_BASE_URL": "https://model.test/v1",
        "DEEPSEEK_MODEL": "test-model",
        "DEEPSEEK_API_KEY": "TEST_MODEL_KEY",
        "VITE_AMAP_JS_KEY": "d" * 32,
        "AMAP_SECURITY_JSCODE": "e" * 32,
        "AMAP_WEB_SERVICE_KEY": "f" * 32,
    }


def test_valid_configuration_does_not_include_values_in_report():
    values = config()
    checks = check_configuration(values, require_ai=True, require_map=True)
    assert all(item["status"] == "PASS" for item in checks)
    output = json.dumps(checks)
    for value in values.values():
        assert value not in output


def test_missing_credentials_block_required_capabilities():
    checks = check_configuration({}, require_ai=True, require_map=True)
    assert any(c["status"] == "FAIL" for c in checks)
    assert next(c for c in checks if c["check"] == "real_model_configuration")["status"] == "FAIL"


def test_signing_secrets_cannot_be_reused_and_frontend_secrets_rejected():
    values = config()
    values["LOGIN_SIGNING_KEY"] = values["TASK_TOKEN_SIGNING_KEY"]
    values["VITE_AMAP_SECURITY_JSCODE"] = "TEST_SECRET"
    checks = check_configuration(values)
    assert {c["check"] for c in checks if c["status"] == "FAIL"} == {
        "independent_signing_secrets",
        "no_frontend_secret_variables",
    }


def test_example_file_cannot_be_mistaken_for_ready_deployment():
    checks = check_configuration({"AGENT_MODE": "local", "PUBLIC_ORIGIN": "http://public.example"})
    assert next(c for c in checks if c["check"] == "public_https_origin")["status"] == "FAIL"
    assert next(c for c in checks if c["check"] == "real_model_configuration")["status"] == "WARN"
