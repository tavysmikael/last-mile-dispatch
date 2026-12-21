import sqlalchemy as sa
from alembic import op

revision = "0001"
down_revision = None


def upgrade():
    op.create_table(
        "routes",
        sa.Column("account", sa.String(80), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
    )
    op.create_table(
        "delivery_events",
        sa.Column("account", sa.String(80), primary_key=True),
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("payload", sa.JSON(), nullable=False),
        sa.Column("result", sa.JSON(), nullable=False),
        sa.Column("photo", sa.LargeBinary()),
        sa.Column("mime", sa.String(40)),
    )


def downgrade():
    op.drop_table("delivery_events")
    op.drop_table("routes")
