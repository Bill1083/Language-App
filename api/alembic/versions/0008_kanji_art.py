"""kanji: animated memory-hook pictures

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-17
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0008"
down_revision: str | None = "0007"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("kanji", sa.Column("art_svg", sa.Text(), nullable=True))
    op.add_column("kanji", sa.Column("art_status", sa.String(12), nullable=False, server_default="none"))
    op.add_column("kanji", sa.Column("art_version", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("kanji", sa.Column("art_score", sa.Integer(), nullable=True))
    op.add_column("kanji", sa.Column("art_note", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("kanji", "art_note")
    op.drop_column("kanji", "art_score")
    op.drop_column("kanji", "art_version")
    op.drop_column("kanji", "art_status")
    op.drop_column("kanji", "art_svg")
