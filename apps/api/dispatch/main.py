import os
from datetime import datetime
from hmac import compare_digest
from io import BytesIO
from typing import Literal
from uuid import UUID, uuid4

import httpx
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import and_, select
from sqlalchemy.exc import IntegrityError

from dispatch.db import engine, events, routes
from dispatch.demo import CANDIDATES, new_route
from dispatch.optimizer import optimize

app = FastAPI(title="Last Mile Dispatch", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv(
        "WEB_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    ).split(","),
    allow_methods=["GET", "POST", "PUT"],
    allow_headers=["Authorization", "Content-Type"],
)
bearer = HTTPBearer(auto_error=False)
DEMO = os.getenv("DISPATCH_DEMO") == "1"


def account(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
    supplied = credentials.credentials.encode() if credentials else b""
    for name, variable, demo in [
        ("dispatch", "DISPATCH_TOKEN", "demo-curitiba"),
        ("other", "OTHER_ACCOUNT_TOKEN", "demo-outra-conta"),
    ]:
        token = os.getenv(variable) or (demo if DEMO else "")
        if token and compare_digest(supplied, token.encode()):
            return name
    raise HTTPException(
        401, "Credencial inválida.", headers={"WWW-Authenticate": "Bearer"}
    )


class Label(BaseModel):
    tracking: str = Field(max_length=100)
    recipient: str = Field(default="", max_length=150)
    street: str = Field(default="", max_length=200)
    number: str = Field(default="", max_length=20)
    district: str = Field(default="", max_length=100)
    city: str = Field(default="", max_length=100)
    postalCode: str = Field(default="", max_length=12)
    extra: str = Field(default="", max_length=150)


class ParcelInput(BaseModel):
    label: Label
    candidateId: str | None = None
    point: tuple[float, float] | None = None
    photoRequired: bool = False


class Order(BaseModel):
    revision: int
    order: list[str]


class Planning(BaseModel):
    origin: tuple[float, float] | None = None
    destination: tuple[float, float] | None = None
    departure: int = Field(default=480, ge=0, lt=1440)


class StopSettings(BaseModel):
    revision: int
    fixed: bool
    window: tuple[int, int] | None = None
    service: int = Field(ge=0, le=180)


class Delivery(BaseModel):
    id: UUID
    parcelId: str = Field(max_length=100)
    revision: int = Field(ge=0)
    status: Literal["delivered", "attempted"]
    note: str = Field(default="", max_length=500)
    occurredAt: datetime | None = None


class Candidate(BaseModel):
    id: str
    label: str
    point: tuple[float, float]


class ParcelState(Label):
    id: str
    status: Literal["pending", "delivered", "attempted"]
    loaded: bool
    proof: bool
    photoRequired: bool
    eventId: str | None = None
    lastNote: str | None = None


class StopState(BaseModel):
    id: str
    address: str
    point: tuple[float, float]
    parcels: list[ParcelState]
    fixed: bool
    window: tuple[int, int] | None
    service: int


class RouteState(BaseModel):
    revision: int
    planningRevision: int
    date: str
    stops: list[StopState]
    drafts: list[Label]
    conflicts: list[str]


class Estimate(BaseModel):
    minutes: float
    kilometers: float
    violations: list[str]
    elapsed: float


class Plan(BaseModel):
    revision: int
    order: list[str]
    original: Estimate
    suggested: Estimate
    source: str


class Receipt(BaseModel):
    id: UUID
    conflict: bool
    revision: int
    parcelStatus: Literal["delivered", "attempted"] | None = None
    parcelProof: bool | None = None


def route_for(connection, owner, lock=False):
    query = select(routes).where(routes.c.account == owner)
    if lock:
        query = query.with_for_update()
    result = connection.execute(query).mappings().first()
    if result is None:
        try:
            with connection.begin_nested():
                connection.execute(
                    routes.insert().values(
                        account=owner,
                        revision=0,
                        data=new_route(DEMO and owner == "dispatch"),
                    )
                )
        except IntegrityError:
            pass
        result = connection.execute(query).mappings().one()
    return {"revision": result["revision"], **result["data"]}


def save(connection, owner, route):
    revision = route.pop("revision")
    result = connection.execute(
        routes.update()
        .where(and_(routes.c.account == owner, routes.c.revision == revision))
        .values(revision=revision + 1, data=route)
    )
    if result.rowcount != 1:
        raise HTTPException(409, "A rota mudou. Atualize e tente novamente.")
    return {"revision": revision + 1, **route}


def find_parcel(route, parcel_id):
    for stop in route["stops"]:
        for parcel in stop["parcels"]:
            if parcel["id"] == parcel_id:
                return parcel
    raise HTTPException(404, "Pacote não encontrado.")


def point_is_valid(point):
    return -180 <= point[0] <= 180 and -90 <= point[1] <= 90


def clean_photo(photo):
    if photo is None:
        return None
    image = photo.file.read(8 * 1024 * 1024 + 1)
    if len(image) > 8 * 1024 * 1024:
        raise HTTPException(413, "Foto excede 8 MB.")
    try:
        with Image.open(BytesIO(image), formats=["JPEG"]) as source:
            if source.width * source.height > 20_000_000:
                raise HTTPException(413, "Foto excede 20 megapixels.")
            upright = ImageOps.exif_transpose(source).convert("RGB")
            upright.thumbnail((1920, 1920))
            upright.info.clear()
            output = BytesIO()
            upright.save(output, format="JPEG", quality=82)
            return output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Envie uma foto JPEG válida.") from error


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/route", response_model=RouteState)
def get_route(owner: str = Depends(account)):
    with engine.begin() as connection:
        return route_for(connection, owner)


def address_candidates(street: str, city: str, number: str = "", postal_code: str = ""):
    if (
        DEMO
        and city.strip().casefold() == "curitiba"
        and street.strip().casefold() == "rua exemplo"
    ):
        return CANDIDATES
    url = os.getenv("NOMINATIM_URL")
    if not url or not street.strip() or not city.strip():
        return []
    try:
        result = httpx.get(
            url.rstrip("/") + "/search",
            params={
                "street": f"{number} {street}".strip(),
                "city": city,
                "postalcode": postal_code,
                "countrycodes": "br",
                "format": "jsonv2",
                "limit": 5,
            },
            headers={"User-Agent": "LastMileDispatch/0.1"},
            timeout=6,
        )
        result.raise_for_status()
        return [
            {
                "id": f"{item['osm_type']}:{item['osm_id']}",
                "label": item["display_name"],
                "point": [float(item["lon"]), float(item["lat"])],
            }
            for item in result.json()
        ]
    except (httpx.HTTPError, TypeError, KeyError, ValueError) as error:
        raise HTTPException(
            502, "Busca de endereço indisponível. Edite ou guarde um rascunho."
        ) from error


@app.get("/geocode", response_model=list[Candidate])
def geocode(
    street: str,
    city: str,
    number: str = "",
    postalCode: str = "",
    owner: str = Depends(account),
):
    return address_candidates(street[:200], city[:100], number[:20], postalCode[:12])


@app.post("/parcels", status_code=201, response_model=RouteState)
def add_parcel(body: ParcelInput, owner: str = Depends(account)):
    label = {key: value.strip() for key, value in body.label.model_dump().items()}
    label["tracking"] = label["tracking"].upper()
    if not label["tracking"]:
        raise HTTPException(422, "Informe o código de rastreio.")
    candidate = None
    if body.candidateId:
        choices = address_candidates(
            label["street"], label["city"], label["number"], label["postalCode"]
        )
        candidate = next(
            (item for item in choices if item["id"] == body.candidateId), None
        )
        if not candidate:
            raise HTTPException(
                422, "Escolha um resultado válido para o endereço atual."
            )
    point = body.point or (candidate["point"] if candidate else None)
    if point is not None and (
        not point_is_valid(point)
        or not all(label[k] for k in ("street", "number", "city"))
    ):
        raise HTTPException(422, "Confirme endereço e coordenadas válidas.")
    tracking = label["tracking"]
    with engine.begin() as connection:
        route = route_for(connection, owner)
        if any(
            p["tracking"] == tracking
            for stop in route["stops"]
            for p in stop["parcels"]
        ):
            raise HTTPException(409, "Rastreio já associado à rota.")
        route["drafts"] = [
            draft for draft in route["drafts"] if draft["tracking"] != tracking
        ]
        if point is None:
            route["drafts"].append(label)
            return save(connection, owner, route)
        if sum(len(stop["parcels"]) for stop in route["stops"]) >= 250:
            raise HTTPException(422, "Limite de 250 pacotes na rota.")
        address = ", ".join(
            filter(
                None,
                [label["street"], label["number"], label["district"], label["city"]],
            )
        )
        if candidate:
            address = f"{address} · {candidate['label']}"
        stop = next(
            (
                s
                for s in route["stops"]
                if s["address"].casefold() == address.casefold()
                and s["point"] == list(point)
            ),
            None,
        )
        if stop is None:
            if len(route["stops"]) >= 60:
                raise HTTPException(422, "Limite de 60 paradas na rota.")
            stop = {
                "id": str(uuid4()),
                "address": address,
                "point": list(point),
                "fixed": False,
                "window": None,
                "service": 5,
                "parcels": [],
            }
            route["stops"].append(stop)
        stop["parcels"].append(
            {
                **label,
                "id": str(uuid4()),
                "status": "pending",
                "loaded": False,
                "photoRequired": body.photoRequired,
                "proof": False,
            }
        )
        route["planningRevision"] += 1
        return save(connection, owner, route)


@app.post("/loading/{tracking}", response_model=RouteState)
def load(tracking: str, owner: str = Depends(account)):
    with engine.begin() as connection:
        route = route_for(connection, owner)
        for stop in route["stops"]:
            for parcel in stop["parcels"]:
                if parcel["tracking"] == tracking.strip().upper():
                    if parcel["loaded"]:
                        return route
                    parcel["loaded"] = True
                    return save(connection, owner, route)
    raise HTTPException(404, "Pacote não consta na rota.")


@app.post("/route/plan", response_model=Plan)
def plan(body: Planning, owner: str = Depends(account)):
    if any(
        point is not None and not point_is_valid(point)
        for point in [body.origin, body.destination]
    ):
        raise HTTPException(422, "Coordenadas inválidas.")
    route = get_route(owner)
    try:
        return {
            "revision": route["revision"],
            **optimize(route["stops"], body.origin, body.destination, body.departure),
        }
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(502, "Matriz viária indisponível.") from error


@app.put("/route/stops/{stop_id}", response_model=RouteState)
def edit_stop(stop_id: str, body: StopSettings, owner: str = Depends(account)):
    if body.window is not None and not 0 <= body.window[0] <= body.window[1] < 1440:
        raise HTTPException(422, "Informe uma janela válida dentro do turno.")
    with engine.begin() as connection:
        route = route_for(connection, owner)
        if route["revision"] != body.revision:
            raise HTTPException(409, "A rota mudou. Atualize e tente novamente.")
        stop = next((item for item in route["stops"] if item["id"] == stop_id), None)
        if not stop:
            raise HTTPException(404, "Parada não encontrada.")
        if all(parcel["status"] != "pending" for parcel in stop["parcels"]):
            raise HTTPException(422, "Paradas concluídas não podem ser editadas.")
        stop.update(fixed=body.fixed, window=body.window, service=body.service)
        route["planningRevision"] += 1
        return save(connection, owner, route)


@app.put("/route/order", response_model=RouteState)
def reorder(body: Order, owner: str = Depends(account)):
    with engine.begin() as connection:
        route = route_for(connection, owner)
        if route["revision"] != body.revision:
            raise HTTPException(409, "A rota mudou. Gere uma nova sugestão.")
        stops = route["stops"]
        by_id = {stop["id"]: stop for stop in stops}
        if len(body.order) != len(stops) or set(body.order) != set(by_id):
            raise HTTPException(422, "Informe todas as paradas, sem repetição.")
        for index, stop in enumerate(stops):
            if stop["fixed"] or all(p["status"] != "pending" for p in stop["parcels"]):
                if stop["id"] != body.order[index]:
                    raise HTTPException(
                        422, "Paradas fixadas e concluídas não podem ser movidas."
                    )
        route["stops"] = [by_id[item] for item in body.order]
        route["planningRevision"] += 1
        return save(connection, owner, route)


@app.post("/deliveries", response_model=Receipt)
def deliver(
    event: str = Form(
        ...,
        description="Objeto Delivery serializado como JSON; mantenha id e campos ao reenviar.",
    ),
    photo: UploadFile | None = File(None),
    owner: str = Depends(account),
):
    try:
        payload = Delivery.model_validate_json(event)
    except ValidationError as error:
        raise HTTPException(422, "Registro de entrega inválido.") from error
    event_id = str(payload.id)
    key = and_(events.c.account == owner, events.c.id == event_id)
    data = payload.model_dump(mode="json")
    with engine.begin() as connection:
        route = route_for(connection, owner, lock=True)
        existing = (
            connection.execute(select(events.c.payload, events.c.result).where(key))
            .mappings()
            .first()
        )
        if existing:
            if (
                Delivery.model_validate(existing["payload"]).model_dump(mode="json")
                != data
            ):
                raise HTTPException(
                    409, "O identificador já pertence a outro registro."
                )
            return existing["result"]

        parcel = find_parcel(route, payload.parcelId)
        if payload.status == "attempted" and not payload.note.strip():
            raise HTTPException(422, "Informe o motivo da tentativa.")
        image = clean_photo(photo)
        if parcel["photoRequired"] and not image:
            raise HTTPException(422, "Este pacote exige fotografia.")
        conflict = (
            route["planningRevision"] != payload.revision
            or parcel["status"] == "delivered"
        )
        if parcel["status"] != "delivered":
            parcel.update(
                status=payload.status,
                proof=bool(image),
                eventId=event_id,
                lastNote=payload.note,
            )
        if conflict:
            route["conflicts"].append(event_id)
        saved = save(connection, owner, route)
        result = {
            "id": event_id,
            "conflict": conflict,
            "revision": saved["revision"],
            "parcelStatus": parcel["status"],
            "parcelProof": parcel["proof"],
        }
        connection.execute(
            events.insert().values(
                account=owner,
                id=event_id,
                payload=data,
                result=result,
                photo=image,
                mime="image/jpeg" if image else None,
            )
        )
        return result


@app.get("/proofs/{event_id}", response_class=Response)
def proof(event_id: UUID, owner: str = Depends(account)):
    with engine.connect() as connection:
        record = connection.execute(
            select(events.c.photo, events.c.mime).where(
                and_(events.c.account == owner, events.c.id == str(event_id))
            )
        ).first()
    if record is None or record.photo is None:
        raise HTTPException(404, "Comprovante não encontrado.")
    return Response(
        record.photo,
        media_type=record.mime,
        headers={"Cache-Control": "private, no-store"},
    )
