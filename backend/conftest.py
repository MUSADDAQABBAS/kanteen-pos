from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest
from rest_framework.test import APIClient

from core.models import BusinessSettings, Outlet, Role, Terminal, User


@pytest.fixture(autouse=True)
def _clear_cache() -> Any:
    from django.core.cache import cache

    cache.clear()
    yield
    cache.clear()


@pytest.fixture
def outlet(db: Any) -> Outlet:
    return Outlet.objects.create(code="MAIN", name="Main Block Outlet")


@pytest.fixture
def other_outlet(db: Any) -> Outlet:
    return Outlet.objects.create(code="SCI", name="Science Block Outlet")


@pytest.fixture
def terminal(outlet: Outlet) -> Terminal:
    return Terminal.objects.create(outlet=outlet, code="M1", name="Main counter")


@pytest.fixture
def terminal2(outlet: Outlet) -> Terminal:
    return Terminal.objects.create(outlet=outlet, code="M2", name="Second counter")


@pytest.fixture
def make_user(db: Any) -> Callable[..., User]:
    def _make(
        role: str = Role.CASHIER,
        outlets: list[Outlet] | None = None,
        username: str | None = None,
        pin: str | None = None,
    ) -> User:
        username = username or f"{role}{User.objects.count() + 1}"
        user = User(username=username, role=role, display_name=username.title())
        user.set_password("Str0ng-pass!")
        if pin:
            user.set_pin(pin)
        user.save()
        if outlets:
            user.outlets.set(outlets)
        return user

    return _make


@pytest.fixture
def owner(make_user: Callable[..., User]) -> User:
    return make_user(Role.OWNER, username="owner", pin="9999")


@pytest.fixture
def manager(make_user: Callable[..., User], outlet: Outlet) -> User:
    return make_user(Role.MANAGER, [outlet], username="manager", pin="1234")


@pytest.fixture
def cashier(make_user: Callable[..., User], outlet: Outlet) -> User:
    return make_user(Role.CASHIER, [outlet], username="cashier")


@pytest.fixture
def settings_obj(db: Any) -> BusinessSettings:
    return BusinessSettings.load()


def client_for(user: User | None) -> APIClient:
    client = APIClient()
    if user is not None:
        client.force_authenticate(user)
    return client


@pytest.fixture
def api() -> Callable[[User | None], APIClient]:
    return client_for
