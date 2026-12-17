"""Small fixed-window rate limiter backed by the Django cache (Redis in production)."""

from __future__ import annotations

import re

from django.core.cache import cache

from .exceptions import BusinessError

_UNITS = {"s": 1, "m": 60, "h": 3600}


def parse_rate(rate: str) -> tuple[int, int]:
    match = re.fullmatch(r"(\d+)/(\d*)([smh])", rate)
    if not match:
        raise ValueError(f"Bad rate {rate!r}")
    count, mult, unit = match.groups()
    return int(count), int(mult or 1) * _UNITS[unit]


class RateLimited(BusinessError):
    status_code = 429


def _key(scope: str, key: str) -> str:
    return f"rl:{scope}:{key}"


def check(scope: str, key: str, rate: str) -> None:
    """Refuse when this key already had too many failures in the window."""
    limit, window = parse_rate(rate)
    if int(cache.get(_key(scope, key)) or 0) >= limit:
        minutes = max(1, window // 60)
        raise RateLimited(
            f"Too many failed attempts. Wait {minutes} minute{'s' if minutes > 1 else ''} and try again.",
            code="rate_limited",
        )


def fail(scope: str, key: str, rate: str) -> None:
    """Count one failed attempt."""
    _, window = parse_rate(rate)
    if not cache.add(_key(scope, key), 1, timeout=window):
        try:
            cache.incr(_key(scope, key))
        except ValueError:
            cache.set(_key(scope, key), 1, timeout=window)


def reset(scope: str, key: str) -> None:
    cache.delete(_key(scope, key))
