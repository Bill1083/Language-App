"""video lines: version of the sentence-splitting rules

Revision ID: 0007
Revises: 0006
Create Date: 2026-11-30
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("videos", sa.Column("lines_version", sa.Integer(), nullable=False, server_default="0"))


def downgrade() -> None:
    op.drop_column("videos", "lines_version")
