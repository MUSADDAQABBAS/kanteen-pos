"""Create the first owner account. The password is asked for interactively, never hardcoded."""

from __future__ import annotations

import getpass
from typing import Any

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError, CommandParser

from core.models import BusinessSettings, Role, User


class Command(BaseCommand):
    help = "Create an owner account (asks for the password)."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument("--username", help="Login name for the owner")
        parser.add_argument("--name", default="", help="Display name")

    def handle(self, *args: Any, **opts: Any) -> None:
        username = opts["username"] or input("Owner username: ").strip()
        if not username:
            raise CommandError("A username is required.")
        if User.objects.filter(username__iexact=username).exists():
            raise CommandError(f"User {username!r} already exists.")
        for _ in range(3):
            password = getpass.getpass("Password: ")
            if password != getpass.getpass("Password (again): "):
                self.stderr.write("Passwords do not match.")
                continue
            try:
                validate_password(password)
            except ValidationError as exc:
                self.stderr.write(" ".join(exc.messages))
                continue
            break
        else:
            raise CommandError("No valid password given.")
        user = User(username=username, display_name=opts["name"], role=Role.OWNER)
        user.set_password(password)
        user.save()
        BusinessSettings.load()
        self.stdout.write(self.style.SUCCESS(f"Owner {username!r} created. Set an approval PIN after signing in."))
