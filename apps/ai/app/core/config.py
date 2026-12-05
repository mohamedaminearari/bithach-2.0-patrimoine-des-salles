"""Application configuration loaded from environment variables.

Defaults are aligned with Bithach 2.0 (`apps/api/src/config/env.ts`):
- Timezone: Africa/Algiers
- Opening hours: 08:00 - 19:00
- Closed weekdays: [5] (Friday; PostgreSQL dow convention: 0=Sunday .. 6=Saturday)
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    ai_env: Literal["development", "test", "production"] = Field(default="development", alias="AI_ENV")
    ai_host: str = Field(default="0.0.0.0", alias="AI_HOST")
    ai_port: int = Field(default=8000, ge=1, le=65535, alias="AI_PORT")
    ai_log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR", "CRITICAL"] = Field(
        default="INFO", alias="AI_LOG_LEVEL"
    )

    app_timezone: str = Field(default="Africa/Algiers", alias="APP_TIMEZONE")
    opening_hour: int = Field(default=8, ge=0, le=23, alias="OPENING_HOUR")
    closing_hour: int = Field(default=19, ge=1, le=24, alias="CLOSING_HOUR")
    closed_weekdays_raw: str = Field(default="5", alias="CLOSED_WEEKDAYS")

    ai_internal_api_key: str = Field(default="", alias="AI_INTERNAL_API_KEY")
    ai_cors_origins_raw: str = Field(
        default="http://localhost:4000,http://localhost:3000",
        alias="AI_CORS_ORIGINS",
    )

    lp_time_limit_seconds: int = Field(default=10, ge=1, le=60, alias="LP_TIME_LIMIT_SECONDS")
    ga_max_generations: int = Field(default=120, ge=5, le=1000, alias="GA_MAX_GENERATIONS")
    ga_max_population_size: int = Field(default=80, ge=6, le=300, alias="GA_MAX_POPULATION_SIZE")
    ga_time_limit_seconds: float = Field(default=10.0, ge=0.5, le=60.0, alias="GA_TIME_LIMIT_SECONDS")

    ai_artifacts_dir: str = Field(default="artifacts", alias="AI_ARTIFACTS_DIR")

    service_name: str = "bithach-r13-ai"
    service_version: str = "0.1.0"

    @field_validator("closing_hour")
    @classmethod
    def validate_hours(cls, v: int, info) -> int:
        opening = info.data.get("opening_hour", 8)
        if v <= opening:
            raise ValueError("CLOSING_HOUR must be strictly greater than OPENING_HOUR")
        return v

    @property
    def closed_weekdays(self) -> list[int]:
        """PostgreSQL `dow` weekday integers (0=Sunday .. 6=Saturday)."""
        result: list[int] = []
        for token in self.closed_weekdays_raw.split(","):
            token = token.strip()
            if not token:
                continue
            day = int(token)
            if 0 <= day <= 6:
                result.append(day)
        return sorted(set(result))

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.ai_cors_origins_raw.split(",") if o.strip()]

    @property
    def artifacts_path(self) -> Path:
        base = Path(__file__).resolve().parents[2]
        candidate = (base / self.ai_artifacts_dir).resolve()
        # Confinement check: keep artifacts strictly inside apps/ai/
        if base != candidate and base not in candidate.parents:
            raise ValueError("AI_ARTIFACTS_DIR must resolve inside the apps/ai directory")
        return candidate


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
