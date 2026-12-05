"""Health check response schema."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class ComponentCapability(BaseModel):
    status: Literal["operational", "baseline_only", "optional_dependency_missing"]
    detail: str


class HealthResponse(BaseModel):
    status: Literal["ok"]
    service: str
    version: str
    environment: str
    python_version: str
    timestamp: datetime
    capabilities: dict[str, ComponentCapability]
