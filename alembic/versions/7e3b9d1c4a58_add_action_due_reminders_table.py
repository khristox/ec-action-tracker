"""add action_due_reminders table

Revision ID: 7e3b9d1c4a58
Revises: 2c5f642e3d08
Create Date: 2026-11-30 10:00:00
"""
import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "7e3b9d1c4a58"
down_revision = "2c5f642e3d08"
branch_labels = None
depends_on = None

TABLE = "action_due_reminders"


def upgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(TABLE):
        return          # already created at start-up by ensure_table(); nothing to do

    op.create_table(
        TABLE,
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "action_id", postgresql.UUID(as_uuid=True),
            sa.ForeignKey("meeting_actions.id", ondelete="CASCADE"), nullable=False,
        ),
        sa.Column("recipient_email", sa.String(255), nullable=False),
        sa.Column("reminder_key", sa.String(60), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("attempts", sa.Integer, nullable=False),
        sa.Column("last_error", sa.String(500), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("action_id", "recipient_email", "reminder_key", name="uq_action_due_reminder"),
    )
    op.create_index("ix_action_due_reminders_action_id", TABLE, ["action_id"])


def downgrade() -> None:
    if sa.inspect(op.get_bind()).has_table(TABLE):
        op.drop_table(TABLE)        # drops its index too