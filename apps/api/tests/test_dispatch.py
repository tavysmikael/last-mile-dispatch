import json
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from PIL import Image

from dispatch.db import engine, events, routes
from dispatch.main import app
from dispatch.optimizer import optimize

CLIENT = TestClient(app)
DRIVER = {"Authorization": "Bearer demo-curitiba"}
OTHER = {"Authorization": "Bearer demo-outra-conta"}
LABEL = {
    "tracking": "LMD-DEMO-104",
    "recipient": "Pessoa Demo",
    "street": "Rua Exemplo",
    "number": "12",
    "city": "Curitiba",
}
buffer = BytesIO()
Image.new("RGB", (32, 32), "teal").save(
    buffer, format="JPEG", comment=b"metadata to remove"
)
PHOTO = buffer.getvalue()


@pytest.fixture(autouse=True)
def database():
    command.upgrade(Config("alembic.ini"), "head")
    with engine.begin() as connection:
        connection.execute(events.delete())
        connection.execute(routes.delete())


def route(headers=DRIVER):
    response = CLIENT.get("/route", headers=headers)
    assert response.status_code == 200
    return response.json()


def submit(event, headers=DRIVER):
    return CLIENT.post(
        "/deliveries",
        headers=headers,
        data={"event": event},
        files={"photo": ("demo.jpg", PHOTO, "image/jpeg")},
    )


def test_recognized_label_requires_confirmation_and_groups():
    initial = route()
    assert len(initial["stops"][0]["parcels"]) == 2
    options = CLIENT.get(
        "/geocode", headers=DRIVER, params={"street": "Rua Exemplo", "city": "Curitiba"}
    ).json()
    assert len(options) == 2
    draft = CLIENT.post("/parcels", headers=DRIVER, json={"label": LABEL})
    assert draft.status_code == 201
    assert draft.json()["stops"] == initial["stops"]
    assert len(draft.json()["drafts"]) == 1
    bad = CLIENT.post(
        "/parcels", headers=DRIVER, json={"label": LABEL, "candidateId": "unknown"}
    )
    assert bad.status_code == 422
    confirmed = {"label": LABEL, "candidateId": options[0]["id"], "photoRequired": True}
    result = CLIENT.post("/parcels", headers=DRIVER, json=confirmed)
    assert result.status_code == 201
    assert not result.json()["drafts"]
    assert result.json()["stops"][-1]["point"] == options[0]["point"]
    assert CLIENT.post("/parcels", headers=DRIVER, json=confirmed).status_code == 409
    confirmed["label"] = {**LABEL, "tracking": "LMD-DEMO-106"}
    grouped = CLIENT.post("/parcels", headers=DRIVER, json=confirmed).json()
    assert len(grouped["stops"][-1]["parcels"]) == 2
    assert CLIENT.post("/loading/LMD-DEMO-106", headers=DRIVER).json()["stops"][-1][
        "parcels"
    ][1]["loaded"]


def test_photo_retry_conflict_and_account_isolation():
    from_revision = route()["planningRevision"]
    CLIENT.post(
        "/parcels", headers=DRIVER, json={"label": LABEL, "candidateId": "centro"}
    )
    event_id = str(uuid4())
    event = json.dumps(
        {
            "id": event_id,
            "parcelId": "demo-101",
            "revision": from_revision,
            "status": "delivered",
        }
    )
    missing = CLIENT.post("/deliveries", headers=DRIVER, data={"event": event})
    assert missing.status_code == 422
    partial = CLIENT.post(
        "/deliveries",
        headers={**DRIVER, "Content-Type": "multipart/form-data; boundary=truncated"},
        content=(
            b'--truncated\r\nContent-Disposition: form-data; name="event"\r\n\r\n'
            + event.encode()
            + b'\r\n--truncated\r\nContent-Disposition: form-data; name="photo"; filename="demo.jpg"\r\n\r\n'
            + PHOTO[:20]
        ),
    )
    assert partial.status_code in {400, 422}
    assert route()["stops"][0]["parcels"][0]["status"] == "pending"
    assert submit(event, OTHER).status_code == 404
    # The client may lose the first successful response and retry with the same ID.
    first = submit(event)
    assert first.status_code == 200
    assert first.json()["conflict"] is True
    assert submit(event).json() == first.json()
    assert submit(event.replace("delivered", "attempted")).status_code == 409
    confirmed = route()
    assert confirmed["stops"][0]["parcels"][0]["status"] == "delivered"
    assert confirmed["stops"][0]["parcels"][0]["proof"] is True
    assert confirmed["conflicts"] == [event_id]
    assert route(OTHER)["stops"] == []
    proof = CLIENT.get(f"/proofs/{event_id}", headers=DRIVER)
    assert Image.open(BytesIO(proof.content)).size == (32, 32)
    assert b"metadata to remove" not in proof.content
    assert proof.headers["cache-control"] == "private, no-store"
    assert CLIENT.get(f"/proofs/{event_id}", headers=OTHER).status_code == 404
    assert CLIENT.get(f"/proofs/{event_id}").status_code == 401


def test_optimizer_preserves_constraints_and_all_stops():
    stops = route()["stops"]
    plan = optimize(stops)
    assert plan["order"][1] == "central"
    assert set(plan["order"]) == {stop["id"] for stop in stops}
    assert plan["suggested"]["violations"] == []
    assert plan["suggested"]["minutes"] <= plan["original"]["minutes"]
    for parcel in stops[0]["parcels"]:
        parcel["status"] = "delivered"
    assert optimize(stops)["order"][0] == "norte"
    blocked = route()
    invalid = CLIENT.put(
        "/route/order",
        headers=DRIVER,
        json={
            "revision": blocked["revision"],
            "order": ["central", "norte", "oeste"],
        },
    )
    assert invalid.status_code == 422
    assert optimize(route()["stops"], departure=700)["suggested"]["violations"] == [
        "norte"
    ]


@pytest.mark.skipif(
    engine.dialect.name != "postgresql", reason="requires PostgreSQL row locking"
)
def test_concurrent_delivery_retries_return_one_receipt():
    current = route()
    event = json.dumps(
        {
            "id": str(uuid4()),
            "parcelId": "demo-101",
            "revision": current["planningRevision"],
            "status": "delivered",
        }
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        first, second = pool.map(submit, [event, event])
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    with engine.connect() as connection:
        assert len(connection.execute(events.select()).all()) == 1
