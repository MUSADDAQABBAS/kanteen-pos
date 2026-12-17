from __future__ import annotations

import io

import pytest
from django.core.management import CommandError, call_command

from inventory.services import verify_stock
from sales.models import Sale

pytestmark = pytest.mark.django_db


def test_seed_demo_builds_consistent_data(owner):
    call_command("seed_demo", "--days", "3", stdout=io.StringIO())
    assert Sale.objects.exists()
    assert verify_stock() == []
    with pytest.raises(CommandError, match="already has"):
        call_command("seed_demo", "--days", "1", stdout=io.StringIO())


def test_seed_demo_and_e2e_setup_refuse_production(settings):
    settings.IS_PRODUCTION = True
    for cmd in ("seed_demo", "e2e_setup"):
        with pytest.raises(CommandError, match="production"):
            call_command(cmd, stdout=io.StringIO())
