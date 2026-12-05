"""FastAPI dependency injection helpers (settings and optional internal service authentication)."""

from __future__ import annotations

import hmac

from fastapi import Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings


def get_app_settings() -> Settings:
    """Provide cached application settings."""
    return get_settings()


def verify_internal_api_key(
    x_internal_service_key: str | None = Header(default=None, alias="X-Internal-Service-Key"),
    settings: Settings = Depends(get_app_settings),
) -> None:
    """Enforce constant-time verification of X-Internal-Service-Key when AI_INTERNAL_API_KEY is configured.

    When AI_INTERNAL_API_KEY is empty (default for local development/testing), requests are allowed without a header.
    """
    expected = settings.ai_internal_api_key.strip()
    if not expected:
        return
    if not x_internal_service_key or not hmac.compare_digest(x_internal_service_key, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing or invalid internal service key.",
        )
