from __future__ import annotations

import pytest
from rest_framework.test import APIClient

from core.models import AccountRequest, AuditLog, Notification, User

pytestmark = pytest.mark.django_db

BODY = {"display_name": "Hina Tariq", "username": "hina", "phone": "0300-1112223",
        "message": "New cashier at Main Block", "password": "Counter-pass-77"}


def register(body=None, client=None):
    return (client or APIClient()).post("/api/auth/register/", body or BODY, format="json")


def test_request_grants_no_access_until_owner_approves(api, owner, manager, outlet):
    res = register()
    assert res.status_code == 201, res.content
    req = AccountRequest.objects.get()
    assert req.password_hash != BODY["password"] and not User.objects.filter(username="hina").exists()
    # Signing in before approval explains why it does not work.
    login = APIClient().post("/api/auth/login/", {"username": "hina", "password": BODY["password"]}, format="json")
    assert login.status_code == 400 and login.json()["code"] == "pending_approval"
    # Only the owner sees and handles requests and their alert.
    assert api(manager).get("/api/account-requests/").status_code == 403
    assert not api(manager).get("/api/notifications/").json()["results"]
    assert api(owner).get("/api/notifications/").json()["results"][0]["kind"] == "account_request"
    res = api(owner).post(f"/api/account-requests/{req.id}/approve/", {"role": "cashier", "outlets": [outlet.id]},
                          format="json")
    assert res.status_code == 200, res.content
    user = User.objects.get(username="hina")
    assert (user.role, user.display_name, list(user.outlets.all())) == ("cashier", "Hina Tariq", [outlet])
    login = APIClient().post("/api/auth/login/", {"username": "hina", "password": BODY["password"]}, format="json")
    assert login.status_code == 200 and login.json()["role"] == "cashier"
    assert AuditLog.objects.filter(action="user_created", entity_id=str(user.id)).exists()
    assert Notification.objects.get(kind="account_request").resolved_at is not None


def test_cannot_choose_own_role_or_take_existing_username(owner, cashier):
    res = register({**BODY, "role": "owner"})
    assert res.status_code == 201
    assert AccountRequest.objects.get().status == "pending"  # role ignored; nothing created
    assert register({**BODY, "username": "cashier"}).json()["code"] == "username_taken"
    assert register(BODY).json()["code"] == "username_taken"  # already pending
    assert register({**BODY, "username": "weak", "password": "12345678"}).status_code == 400


def test_reject_and_csrf_and_rate_limit(api, owner):
    client = APIClient(enforce_csrf_checks=True)
    assert register(client=client).status_code == 403  # CSRF required
    req_id = register().json() and AccountRequest.objects.get().id
    res = api(owner).post(f"/api/account-requests/{req_id}/reject/", {"note": "Unknown person"}, format="json")
    assert res.json()["status"] == "rejected"
    assert api(owner).post(f"/api/account-requests/{req_id}/approve/", {"role": "cashier"},
                           format="json").status_code == 400
    for i in range(4):
        register({**BODY, "username": f"spam{i}"})
    assert register({**BODY, "username": "spam9"}).status_code == 429
