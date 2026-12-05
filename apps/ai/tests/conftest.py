"""Pytest fixtures for FastAPI integration and unit tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import get_settings
from app.main import app


@pytest.fixture()
def client() -> TestClient:
    """FastAPI TestClient with clean settings cache per test."""
    get_settings.cache_clear()
    with TestClient(app) as test_client:
        yield test_client
    get_settings.cache_clear()
