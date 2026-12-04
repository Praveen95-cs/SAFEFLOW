"""Application settings loaded strictly from environment variables."""

import json
import secrets
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_EPHEMERAL_AUDIO_SIGNING_SECRET = secrets.token_hex(32)


class Settings(BaseSettings):
    """Runtime configuration for SAFEFLOW."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = Field(default="SAFEFLOW", alias="APP_NAME")
    app_env: str = Field(default="development", alias="APP_ENV")
    log_level: str = Field(default="INFO", alias="LOG_LEVEL")
    api_prefix: str = Field(default="/api/v1", alias="API_PREFIX")
    cors_origins: str = Field(
        default="http://localhost:5173,http://127.0.0.1:5173",
        alias="CORS_ORIGINS",
    )

    database_url: str = Field(default="sqlite:///./safeflow.db", alias="DATABASE_URL")

    llm_provider: Literal["gemini", "mock", "local_ml"] = Field(
        default="gemini",
        alias="LLM_PROVIDER",
    )
    gemini_api_key: str = Field(default="", alias="GEMINI_API_KEY")
    gemini_api_key_1: str = Field(default="", alias="GEMINI_API_KEY_1")
    gemini_api_key_2: str = Field(default="", alias="GEMINI_API_KEY_2")
    gemini_api_keys: str = Field(default="", alias="GEMINI_API_KEYS")
    gemini_model: str = Field(default="gemini-3.5-flash", alias="GEMINI_MODEL")
    gemini_provider_mode: Literal["PRIMARY_FALLBACK", "ROUND_ROBIN"] = Field(
        default="PRIMARY_FALLBACK",
        alias="GEMINI_PROVIDER_MODE",
    )
    llm_timeout_seconds: float = Field(default=20.0, gt=0.0, alias="LLM_TIMEOUT_SECONDS")
    llm_temperature: float = Field(default=0.0, ge=0.0, le=2.0, alias="LLM_TEMPERATURE")

    realtime_llm_enabled: bool = Field(default=False, alias="REALTIME_LLM_ENABLED")
    auto_analyze_on_call_end: bool = Field(default=False, alias="AUTO_ANALYZE_ON_CALL_END")

    local_ml_enabled: bool = Field(default=True, alias="LOCAL_ML_ENABLED")
    local_ml_required: bool = Field(default=False, alias="LOCAL_ML_REQUIRED")
    local_ml_artifacts_dir: str = Field(default="", alias="LOCAL_ML_ARTIFACTS_DIR")

    # Voice Evidence Storage & Local Speech Recognition (Phase 6C)
    audio_storage_dir: str = Field(default="./audio_vault", alias="AUDIO_STORAGE_DIR")
    max_audio_upload_bytes: int = Field(
        default=25 * 1024 * 1024,
        gt=0,
        alias="MAX_AUDIO_UPLOAD_BYTES",
    )
    audio_retention_days: int = Field(default=30, ge=1, le=3650, alias="AUDIO_RETENTION_DAYS")
    audio_access_token: str = Field(default="", alias="AUDIO_ACCESS_TOKEN")
    audio_access_secret: str = Field(default="", alias="AUDIO_ACCESS_SECRET")
    audio_grant_ttl_seconds: int = Field(default=300, ge=30, le=3600, alias="AUDIO_GRANT_TTL_SECONDS")
    asr_enabled: bool = Field(default=True, alias="ASR_ENABLED")
    asr_model_name: str = Field(default="tiny.en", alias="ASR_MODEL_NAME")
    asr_local_files_only: bool = Field(default=False, alias="ASR_LOCAL_FILES_ONLY")
    asr_cache_dir: str = Field(default="", alias="ASR_CACHE_DIR")
    asr_supported_languages: str = Field(default="en", alias="ASR_SUPPORTED_LANGUAGES")

    @field_validator("llm_provider", mode="before")
    @classmethod
    def _normalize_provider(cls, value: str) -> str:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("gemini_provider_mode", mode="before")
    @classmethod
    def _normalize_provider_mode(cls, value: str) -> str:
        return value.strip().upper() if isinstance(value, str) else value

    @property
    def cors_origin_list(self) -> list[str]:
        """Return parsed list of allowed CORS origins."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def configured_gemini_keys(self) -> list[tuple[str, str]]:
        """Return deduplicated (key_id, secret) pairs preserving slot ordering."""
        candidates: list[tuple[str, str]] = []
        primary = self.gemini_api_key_1.strip() or self.gemini_api_key.strip()
        if primary:
            candidates.append(("key_1", primary))

        secondary = self.gemini_api_key_2.strip()
        if secondary:
            candidates.append(("key_2", secondary))

        extra_raw = self.gemini_api_keys.strip()
        extra_values: list[str] = []
        if extra_raw:
            if extra_raw.startswith("["):
                try:
                    parsed = json.loads(extra_raw)
                    if isinstance(parsed, list):
                        extra_values = [str(item).strip() for item in parsed if str(item).strip()]
                except json.JSONDecodeError:
                    extra_values = [part.strip() for part in extra_raw.split(",") if part.strip()]
            else:
                extra_values = [part.strip() for part in extra_raw.split(",") if part.strip()]

        used_ids = {k_id for k_id, _ in candidates}
        next_idx = 3 if "key_2" in used_ids else (2 if "key_1" in used_ids else 1)
        for val in extra_values:
            while f"key_{next_idx}" in used_ids:
                next_idx += 1
            key_id = f"key_{next_idx}"
            used_ids.add(key_id)
            candidates.append((key_id, val))
            next_idx += 1

        # Deduplicate identical secrets while preserving earliest slot label
        deduped: list[tuple[str, str]] = []
        seen_secrets: set[str] = set()
        for key_id, secret in candidates:
            if secret not in seen_secrets:
                seen_secrets.add(secret)
                deduped.append((key_id, secret))
        return deduped

    @property
    def has_gemini_credentials(self) -> bool:
        """Return True if at least one Gemini API credential is configured."""
        return len(self.configured_gemini_keys) > 0

    @property
    def resolved_ml_artifacts_dir(self) -> Path:
        """Return configured local ML artifact directory or repository default."""
        raw = self.local_ml_artifacts_dir.strip()
        if raw:
            return Path(raw)
        return Path(__file__).resolve().parents[2] / "ml" / "artifacts"

    @property
    def resolved_ml_bundle_path(self) -> Path:
        """Return resolved path to serialized local ML joblib bundle."""
        return self.resolved_ml_artifacts_dir / "safeflow_ml_bundle.joblib"

    @property
    def resolved_ml_manifest_path(self) -> Path:
        """Return resolved path to local ML manifest JSON."""
        return self.resolved_ml_artifacts_dir / "manifest.json"

    @property
    def resolved_audio_storage_dir(self) -> Path:
        """Return absolute path to the private voice recording storage vault."""
        raw = self.audio_storage_dir.strip() or "./audio_vault"
        p = Path(raw)
        if not p.is_absolute():
            p = Path(__file__).resolve().parents[2] / p
        return p.resolve()

    @property
    def resolved_audio_signing_secret(self) -> str:
        """Return configured or process-scoped HMAC signing secret for audio playback grants."""
        return (
            self.audio_access_secret.strip()
            or self.audio_access_token.strip()
            or _EPHEMERAL_AUDIO_SIGNING_SECRET
        )

    @property
    def resolved_asr_cache_dir(self) -> Path:
        """Return local directory where ASR model weights are cached."""
        raw = self.asr_cache_dir.strip()
        if raw:
            p = Path(raw)
            return p.resolve() if not p.is_absolute() else p
        return (Path(__file__).resolve().parents[2] / "ml" / "whisper_cache").resolve()

    @property
    def asr_supported_language_set(self) -> set[str]:
        """Return lowercase ISO language codes accepted by the transcription pipeline."""
        return {
            lang.strip().lower()
            for lang in self.asr_supported_languages.split(",")
            if lang.strip()
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
