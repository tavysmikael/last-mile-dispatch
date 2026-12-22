import os

from sqlalchemy import (
    JSON,
    Column,
    Integer,
    LargeBinary,
    MetaData,
    String,
    Table,
    create_engine,
)

metadata = MetaData()
routes = Table(
    "routes",
    metadata,
    Column("account", String(80), primary_key=True),
    Column("revision", Integer, nullable=False),
    Column("data", JSON, nullable=False),
)
events = Table(
    "delivery_events",
    metadata,
    Column("account", String(80), primary_key=True),
    Column("id", String(36), primary_key=True),
    Column("payload", JSON, nullable=False),
    Column("result", JSON, nullable=False),
    Column("photo", LargeBinary),
    Column("mime", String(40)),
)
database_url = os.getenv("DATABASE_URL", "sqlite:///dispatch.db")
engine = create_engine(database_url)
