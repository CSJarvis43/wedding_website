"""R2 settings and the small client the photo import uses (#119). Nothing here reaches R2."""

import os

import pytest
from botocore.exceptions import ClientError
from botocore.stub import Stubber
from pg_helpers import BACKEND_DIR
from pydantic import ValidationError

from wedding.r2 import R2Settings, open_public_bucket
from wedding.settings import ENV_FILE, Settings

# Read at import, before the autouse fixture turns the env file off.
CONFIGURED_ENV_FILE = R2Settings.model_config["env_file"]

FAKE = {
    "R2_ACCOUNT_ID": "fakeaccount0001",
    "R2_ACCESS_KEY_ID": "fake-key-id-0001",
    "R2_SECRET_ACCESS_KEY": "fake-secret-0001",
    "R2_PUBLIC_BUCKET": "fake-bucket",
}


@pytest.fixture
def r2_env(monkeypatch):
    for name, value in FAKE.items():
        monkeypatch.setenv(name, value)


def test_settings_come_from_the_repo_env_file():
    assert CONFIGURED_ENV_FILE == ENV_FILE


def test_tests_never_see_the_developers_r2_settings():
    assert R2Settings.model_config["env_file"] is None
    assert not [name for name in os.environ if name.upper().startswith("R2_")]
    with pytest.raises(ValidationError) as error:
        R2Settings()
    assert {e["loc"][0].upper() for e in error.value.errors()} == set(FAKE)


@pytest.mark.parametrize("broken", list(FAKE))
@pytest.mark.parametrize("value", [None, ""], ids=["missing", "empty"])
def test_a_missing_or_empty_setting_fails_without_showing_values(
    r2_env, monkeypatch, broken, value
):
    if value is None:
        monkeypatch.delenv(broken)
    else:
        monkeypatch.setenv(broken, value)

    with pytest.raises(ValidationError) as error:
        R2Settings()

    assert [e["loc"][0].upper() for e in error.value.errors()] == [broken]
    assert not any(fake in str(error.value) for fake in FAKE.values())


@pytest.mark.parametrize("name", ["R2_ACCOUNT_ID", "R2_PUBLIC_BUCKET"])
def test_rejects_a_value_that_cant_be_part_of_an_address(r2_env, monkeypatch, name):
    monkeypatch.setenv(name, "pasted value/with junk")

    with pytest.raises(ValidationError) as error:
        R2Settings()

    assert "pasted value" not in str(error.value)


def test_repr_hides_the_credentials(r2_env):
    shown = repr(R2Settings())

    assert FAKE["R2_ACCESS_KEY_ID"] not in shown
    assert FAKE["R2_SECRET_ACCESS_KEY"] not in shown


def test_every_setting_is_in_env_example_and_none_is_needed_by_the_api():
    example = (BACKEND_DIR.parent / ".env.example").read_text().splitlines()
    keys = {line.split("=")[0] for line in example if "=" in line}

    assert {field.upper() for field in R2Settings.model_fields} == set(FAKE)
    assert set(FAKE) <= keys
    assert not set(R2Settings.model_fields) & set(Settings.model_fields)


def test_client_talks_to_the_accounts_r2_endpoint(r2_env):
    meta = open_public_bucket(R2Settings()).client.meta

    assert meta.endpoint_url == "https://fakeaccount0001.r2.cloudflarestorage.com"
    assert meta.region_name == "auto"
    assert meta.config.request_checksum_calculation == "when_required"
    assert meta.config.response_checksum_validation == "when_required"


@pytest.fixture
def bucket(r2_env):
    return open_public_bucket(R2Settings())


@pytest.fixture
def stubber(bucket):
    with Stubber(bucket.client) as stubber:
        yield stubber
        stubber.assert_no_pending_responses()


WHERE = {"Bucket": "fake-bucket", "Key": "collage/abc.webp"}


def test_exists_is_true_for_a_stored_object(bucket, stubber):
    stubber.add_response("head_object", {}, WHERE)

    assert bucket.exists("collage/abc.webp") is True


def test_exists_is_false_for_a_missing_object(bucket, stubber):
    stubber.add_client_error("head_object", "404", http_status_code=404, expected_params=WHERE)

    assert bucket.exists("collage/abc.webp") is False


def test_exists_raises_when_r2_refuses(bucket, stubber):
    stubber.add_client_error("head_object", "403", http_status_code=403, expected_params=WHERE)

    with pytest.raises(ClientError):
        bucket.exists("collage/abc.webp")


def test_put_sends_the_body_and_headers(bucket, stubber):
    stubber.add_response(
        "put_object",
        {},
        {
            **WHERE,
            "Body": b"webp bytes",
            "ContentType": "image/webp",
            "CacheControl": "public, max-age=60",
        },
    )

    bucket.put("collage/abc.webp", b"webp bytes", "image/webp", "public, max-age=60")
