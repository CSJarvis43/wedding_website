"""Cloudflare R2 (file storage) through its S3 API (#119).

Only local commands import this: boto3 is a dev dependency, and the deployed API holds no R2
settings. If the API ever needs it, move boto3 to the main dependencies.
"""

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from wedding.settings import ENV_FILE


class R2Settings(BaseSettings):
    # hide_input_in_errors: otherwise a missing field's error prints the other fields' values.
    model_config = SettingsConfigDict(env_file=ENV_FILE, extra="ignore", hide_input_in_errors=True)

    # The account id and bucket name go into the address. The patterns catch a bad paste here,
    # because boto3's own errors for one repeat the value.
    r2_account_id: str = Field(pattern=r"^[A-Za-z0-9-]+$")
    r2_access_key_id: SecretStr = Field(min_length=1)
    r2_secret_access_key: SecretStr = Field(min_length=1)
    r2_public_bucket: str = Field(pattern=r"^[a-z0-9][a-z0-9-]*$")


class R2Bucket:
    def __init__(self, client, name: str) -> None:
        self.client = client
        self.name = name

    def exists(self, key: str) -> bool:
        try:
            self.client.head_object(Bucket=self.name, Key=key)
        except ClientError as error:
            # Only "not found" means no. A refused or failed request must not look like one.
            if error.response["ResponseMetadata"]["HTTPStatusCode"] == 404:
                return False
            raise
        return True

    def put(self, key: str, body: bytes, content_type: str, cache_control: str) -> None:
        self.client.put_object(
            Bucket=self.name,
            Key=key,
            Body=body,
            ContentType=content_type,
            CacheControl=cache_control,
        )


def open_public_bucket(settings: R2Settings) -> R2Bucket:
    """The bucket for the site's own photos. Creating it contacts nothing."""
    client = boto3.client(
        "s3",
        endpoint_url=f"https://{settings.r2_account_id}.r2.cloudflarestorage.com",
        region_name="auto",
        aws_access_key_id=settings.r2_access_key_id.get_secret_value(),
        aws_secret_access_key=settings.r2_secret_access_key.get_secret_value(),
        # boto3's default checksums have broken uploads to R2 before.
        config=Config(
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )
    return R2Bucket(client, settings.r2_public_bucket)
