from __future__ import annotations

import io
from unittest import mock

import pytest
from django.core.management import call_command
from rest_framework.test import APIClient

from core.models import AuditLog, Role, User

pytestmark = pytest.mark.django_db


def test_health(api):
    res = api(None).get("/api/health/")
    assert res.status_code == 200
    assert res.json()["checks"] == {"database": "ok", "cache": "ok"}


def test_login_logout_with_csrf(cashier):
    client = APIClient(enforce_csrf_checks=True)
    client.get("/api/auth/csrf/")
    token = client.cookies["cm_csrftoken"].value
    res = client.post(
        "/api/auth/login/", {"username": "cashier", "password": "Str0ng-pass!"}, format="json", HTTP_X_CSRFTOKEN=token
    )
    assert res.status_code == 200, res.content
    assert res.json()["role"] == "cashier"
    assert res.cookies["cm_session"]["httponly"]
    assert client.get("/api/auth/me/").status_code == 200
    assert AuditLog.objects.filter(action="login", username="cashier").exists()


def test_login_requires_csrf(cashier):
    client = APIClient(enforce_csrf_checks=True)
    res = client.post("/api/auth/login/", {"username": "cashier", "password": "Str0ng-pass!"}, format="json")
    assert res.status_code == 403


def test_wrong_password_is_rejected_and_rate_limited(cashier):
    client = APIClient()
    for _ in range(10):
        res = client.post("/api/auth/login/", {"username": "cashier", "password": "nope"}, format="json")
        assert res.status_code == 400
        assert res.json()["detail"] == "Wrong username or password."
    res = client.post("/api/auth/login/", {"username": "cashier", "password": "Str0ng-pass!"}, format="json")
    assert res.status_code == 429
    assert AuditLog.objects.filter(action="login_failed").count() == 10


def test_successful_logins_never_lock_a_shared_counter(make_user, outlet):
    client = APIClient()
    for i in range(25):
        make_user("cashier", [outlet], username=f"c{i}")
        res = client.post("/api/auth/login/", {"username": f"c{i}", "password": "Str0ng-pass!"}, format="json")
        assert res.status_code == 200


def test_unauthenticated_api_is_blocked(db):
    assert APIClient().get("/api/outlets/").status_code == 403
    res = APIClient().get("/api/auth/me/")
    assert res.status_code == 200 and res.json() is None


def test_me_permissions_by_role(api, owner, manager, cashier):
    assert api(owner).get("/api/auth/me/").json()["permissions"]["manage_users"] is True
    perms = api(cashier).get("/api/auth/me/").json()["permissions"]
    assert perms["see_cost"] is False and perms["back_office"] is False
    assert api(manager).get("/api/auth/me/").json()["permissions"]["see_cost"] is True


def test_outlet_isolation(api, manager, cashier, outlet, other_outlet):
    for user in (manager, cashier):
        client = api(user)
        ids = [o["id"] for o in client.get("/api/outlets/").json()]
        assert ids == [outlet.id]
        assert client.get(f"/api/outlets/{other_outlet.id}/").status_code == 404


def test_owner_sees_all_outlets(api, owner, outlet, other_outlet):
    assert len(api(owner).get("/api/outlets/").json()) == 2


def test_only_owner_manages_users_outlets_terminals(api, owner, manager, cashier, outlet):
    for user in (manager, cashier):
        client = api(user)
        assert client.get("/api/users/").status_code == 403
        assert client.post("/api/outlets/", {"code": "X", "name": "X"}, format="json").status_code == 403
        assert (
            client.post("/api/terminals/", {"code": "X1", "name": "X", "outlet": outlet.id}, format="json").status_code
            == 403
        )
        assert client.patch("/api/settings/", {"tax_rate": "5"}, format="json").status_code == 403
        assert client.get("/api/audit-log/").status_code == 403
    client = api(owner)
    res = client.post(
        "/api/users/",
        {"username": "ali", "password": "Very-secure-1", "role": "cashier", "outlets": [outlet.id], "pin": "4321"},
        format="json",
    )
    assert res.status_code == 201, res.content
    ali = User.objects.get(username="ali")
    assert ali.check_password("Very-secure-1") and ali.check_pin("4321")
    assert ali.pin_hash != "4321"
    assert "password" not in res.json() and "pin" not in res.json()
    assert AuditLog.objects.filter(action="user_created", entity_id=str(ali.id)).exists()


def test_owner_cannot_demote_self(api, owner):
    res = api(owner).patch(f"/api/users/{owner.id}/", {"role": "cashier"}, format="json")
    assert res.status_code == 400


def test_new_non_owner_user_needs_outlet(api, owner):
    res = api(owner).post(
        "/api/users/", {"username": "x", "password": "Very-secure-1", "role": "manager"}, format="json"
    )
    assert res.status_code == 400
    assert "outlet" in res.json()["detail"].lower()


def test_terminal_code_validation(api, owner, outlet):
    res = api(owner).post("/api/terminals/", {"code": "a 1", "name": "x", "outlet": outlet.id}, format="json")
    assert res.status_code == 400


def test_cashier_sees_public_settings_only(api, owner, cashier, settings_obj):
    data = api(cashier).get("/api/settings/").json()
    assert "manager_can_see_cost" not in data
    assert data["currency_symbol"] == "Rs"
    res = api(owner).patch("/api/settings/", {"tax_rate": "5.00"}, format="json")
    assert res.status_code == 200
    log = AuditLog.objects.get(action="settings_changed")
    assert log.old_values == {"tax_rate": "0.00"} and log.new_values == {"tax_rate": "5.00"}


def test_manager_cost_visibility_is_configurable(api, manager, settings_obj):
    settings_obj.manager_can_see_cost = False
    settings_obj.save()
    assert api(manager).get("/api/auth/me/").json()["permissions"]["see_cost"] is False


def test_set_pin_requires_password(api, cashier):
    client = api(cashier)
    assert client.post("/api/auth/me/pin/", {"password": "bad", "pin": "1111"}, format="json").status_code == 400
    assert (
        client.post("/api/auth/me/pin/", {"password": "Str0ng-pass!", "pin": "11a1"}, format="json").status_code == 400
    )
    assert (
        client.post("/api/auth/me/pin/", {"password": "Str0ng-pass!", "pin": "1111"}, format="json").status_code == 204
    )
    cashier.refresh_from_db()
    assert cashier.check_pin("1111")


def test_approval_pin_rate_limited(manager, outlet):
    from core.exceptions import BusinessError
    from core.ratelimit import RateLimited
    from core.services import verify_approval

    for _ in range(5):
        with pytest.raises(BusinessError):
            verify_approval(approver_username="manager", pin="0000", outlet=outlet, action="void")
    with pytest.raises(RateLimited):
        verify_approval(approver_username="manager", pin="1234", outlet=outlet, action="void")


def test_approval_requires_access_to_outlet(make_user, other_outlet, outlet):
    from core.exceptions import BusinessError
    from core.services import verify_approval

    make_user(Role.MANAGER, [other_outlet], username="m2", pin="5555")
    with pytest.raises(BusinessError):
        verify_approval(approver_username="m2", pin="5555", outlet=outlet, action="void")
    assert verify_approval(approver_username="m2", pin="5555", outlet=other_outlet, action="void").username == "m2"


def test_create_owner_command_asks_for_password(db):
    with mock.patch("getpass.getpass", side_effect=["Tr1cky-Passw0rd", "Tr1cky-Passw0rd"]):
        call_command("create_owner", "--username", "boss", stdout=io.StringIO())
    boss = User.objects.get(username="boss")
    assert boss.role == Role.OWNER and boss.check_password("Tr1cky-Passw0rd")


def test_terminal_code_and_outlet_are_fixed(api, owner, terminal, other_outlet):
    client = api(owner)
    assert client.patch(f"/api/terminals/{terminal.id}/", {"code": "ZZ"}, format="json").status_code == 400
    assert client.patch(f"/api/terminals/{terminal.id}/", {"outlet": other_outlet.id}, format="json").status_code == 400
    assert client.patch(f"/api/terminals/{terminal.id}/", {"name": "Front"}, format="json").status_code == 200
