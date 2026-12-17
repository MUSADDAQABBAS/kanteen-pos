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


def hit(scope: str, key: str, rate: str) -> None:
    """Count one attempt; raise RateLimited when the window's limit is exceeded."""
    limit, window = parse_rate(rate)
    cache_key = f"rl:{scope}:{key}"
    added = cache.add(cache_key, 1, timeout=window)
    count = 1 if added else cache.incr(cache_key)
    if count > limit:
        minutes = max(1, window // 60)
        raise RateLimited(
            f"Too many attempts. Wait {minutes} minute{'s' if minutes > 1 else ''} and try again.",
            code="rate_limited",
        )


def reset(scope: str, key: str) -> None:
    cache.delete(f"rl:{scope}:{key}")
