"""Tiny immutable backend used only as discovery evidence in offline graph tests."""

ROUTES = {
    ("POST", "/users"): "create_user",
    ("POST", "/accounts"): "create_account",
}


def create_user(payload: dict[str, str]) -> dict[str, str]:
    return {"id": "user-fixture", "name": payload["name"]}


def create_account(payload: dict[str, str]) -> dict[str, str]:
    return {"id": "account-fixture", "name": payload["name"]}
