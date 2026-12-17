"""Helpers for keeping GitHub Issue status labels mutually exclusive."""

from __future__ import annotations

from typing import Any


def without_status_labels(labels: list[Any]) -> list[str]:
    """Return all non-status labels, preserving order and removing duplicates."""
    result: list[str] = []
    for item in labels:
        if isinstance(item, str):
            name = item
        elif isinstance(item, dict):
            name = item.get("name")
        else:
            continue
        if not isinstance(name, str) or name.lower().startswith("status:"):
            continue
        if name not in result:
            result.append(name)
    return result
