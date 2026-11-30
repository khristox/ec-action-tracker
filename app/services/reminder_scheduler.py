# app/services/reminder_scheduler.py
import asyncio
import logging
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.core.config import settings
from app.core.time_utils import APP_TZ, to_aware, localize
from app.db.session import AsyncSessionLocal
from app.models.meetings.action_tracker import Meeting, MeetingParticipant
from app.models.notification import (
    Notification,
    NotificationStatus
)
from app.services.notification_service import NotificationService

logger = logging.getLogger(__name__)


class ReminderScheduler:
    """Background scheduler for meeting reminders."""

    def __init__(self):
        self.is_running = False
        self.check_interval = 30  # Check every 30 seconds

    async def start(self):
        """Start the reminder scheduler."""
        if self.is_running:
            logger.warning("Reminder scheduler is already running")
            return

        self.is_running = True
        logger.info("🚀 Starting meeting reminder scheduler")

        while self.is_running:
            try:
                await self._check_and_send_reminders()
            except Exception as e:
                logger.error(f"Error in reminder scheduler: {e}")
                import traceback
                logger.error(traceback.format_exc())

            await asyncio.sleep(self.check_interval)

    async def stop(self):
        """Stop the reminder scheduler."""
        self.is_running = False
        logger.info("🛑 Stopping meeting reminder scheduler")

    def _get_current_time(self):
        """Get current time as a timezone-aware UTC datetime."""
        return datetime.now(timezone.utc)

    def _build_meeting_link(self, meeting: Meeting) -> str:
        """
        Builds the direct link to a meeting's detail page in the frontend
        app, e.g. http://localhost:3000/meetings/{id}, using FRONTEND_URL
        from settings/.env. Falls back to a sane default if not configured.
        Distinct from base.html's `frontend_url` (the site root "Visit our
        website" link) - this one points at the specific meeting.
        """
        frontend_url = getattr(settings, "FRONTEND_URL", None) or "http://localhost:3000"
        return f"{frontend_url.rstrip('/')}/meetings/{meeting.id}"

    async def _check_and_send_reminders(self):
        """Check all meetings and send reminders if needed."""
        now = self._get_current_time()
        today = now.date()

        # ---- 1. Short-lived session: just fetch candidate meetings ----
        try:
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    select(Meeting)
                    .options(selectinload(Meeting.participants))
                    .where(
                        Meeting.is_active == True,
                        Meeting.meeting_date >= today
                    )
                )
                meetings = result.scalars().all()

        except Exception as e:
            logger.error(f"Error fetching meetings: {e}")
            import traceback
            logger.error(traceback.format_exc())
            return

        # Session released here.
        # Nothing below holds this database connection.

        sent_count = 0
        failed_count = 0

        for meeting in meetings:

            if not meeting.start_time:
                continue

            # ---------------------------------------------------------
            # Calculate time until meeting
            # ---------------------------------------------------------
            try:
                if isinstance(meeting.start_time, datetime):
                    meeting_datetime = meeting.start_time

                    # If the DB datetime is naive, interpret it according
                    # to the application's database timezone policy.
                    if meeting_datetime.tzinfo is None:
                        meeting_datetime = meeting_datetime.replace(
                            tzinfo=timezone.utc
                        )


                else:
                    # meeting_date + start_time represent Kampala local time.
                    meeting_datetime = datetime.combine(
                        meeting.meeting_date,
                        meeting.start_time
                    ).replace(tzinfo=APP_TZ)

                # Normalize to UTC before comparison.
                meeting_datetime = meeting_datetime.astimezone(timezone.utc)

                time_diff = meeting_datetime - now
                minutes_until = time_diff.total_seconds() / 60

            except Exception as e:
                logger.error(
                    f"Error calculating time for meeting "
                    f"{meeting.id}: {e}"
                )
                continue

            # ---------------------------------------------------------
            # Send reminders approximately 20 minutes before meeting
            #
            # Scheduler runs every 30 seconds, so the 15-25 minute
            # window gives it several opportunities to process the
            # meeting.
            # ---------------------------------------------------------
            if not (15 <= minutes_until <= 25):
                continue

            logger.info(
                f"⏰ Meeting '{meeting.title}' starts in "
                f"{int(minutes_until)} minutes"
            )

            meeting_sent_any = False

            # ---------------------------------------------------------
            # Process each participant independently
            # ---------------------------------------------------------
            for participant in meeting.participants:

                if not participant.email:
                    logger.debug(
                        f"Skipping reminder for "
                        f"{getattr(participant, 'name', 'Participant')}: "
                        f"no email address"
                    )
                    continue

                if not getattr(participant, "is_active", True):
                    logger.debug(
                        f"Skipping inactive participant "
                        f"{getattr(participant, 'name', 'Participant')}"
                    )
                    continue

                result = await self._send_reminder_to_participant(
                    meeting=meeting,
                    participant=participant,
                    minutes_until=int(minutes_until),
                )

                # True  = reminder sent
                # False = reminder failed
                # None  = reminder already sent, so skipped
                if result is True:
                    sent_count += 1
                    meeting_sent_any = True

                elif result is False:
                    failed_count += 1

            # ---------------------------------------------------------
            # Update meeting-level bookkeeping only if at least one
            # reminder was actually sent.
            # ---------------------------------------------------------
            if meeting_sent_any:
                try:
                    async with AsyncSessionLocal() as db:
                        db_meeting = await db.get(
                            Meeting,
                            meeting.id
                        )

                        if db_meeting:
                            db_meeting.reminder_sent_at = now

                            db_meeting.reminder_sent_count = (
                                getattr(
                                    db_meeting,
                                    "reminder_sent_count",
                                    0
                                ) or 0
                            ) + 1

                            await db.commit()

                except Exception as e:
                    logger.error(
                        f"Error updating reminder bookkeeping "
                        f"for meeting {meeting.id}: {e}"
                    )

        if sent_count > 0 or failed_count > 0:
            logger.info(
                f"📊 Reminders processed: "
                f"{sent_count} sent, "
                f"{failed_count} failed"
            )

    
    async def _send_reminder_to_participant(
        self,
        meeting: Meeting,
        participant: MeetingParticipant,
        minutes_until: int
    ) -> Optional[bool]:
        """
        Send a reminder to one participant.

        Returns:
            True  -> reminder successfully sent
            False -> sending failed
            None  -> reminder was already successfully sent
        """

        try:
            # ---------------------------------------------------------
            # Check whether THIS participant already received the
            # reminder successfully.
            # ---------------------------------------------------------
            async with AsyncSessionLocal() as db:
                result = await db.execute(
                    select(Notification.id).where(
                        Notification.meeting_id == meeting.id,
                        Notification.participant_id == participant.id,
                        Notification.template_name == "meeting_reminder",
                        Notification.status == NotificationStatus.SUCCESSFUL,
                    ).limit(1)
                )

                already_sent = result.scalar_one_or_none()

            if already_sent:
                logger.debug(
                    f"⏭️ Reminder already sent to "
                    f"{participant.email} for "
                    f"'{meeting.title}'"
                )
                return None

            # ---------------------------------------------------------
            # Send through NotificationService.
            #
            # NotificationService handles:
            #   - template rendering
            #   - notification DB record
            #   - PENDING status
            #   - EmailSender
            #   - SMTP
            #   - SUCCESSFUL / FAILED status
            # ---------------------------------------------------------
            async with AsyncSessionLocal() as db:
                result = await NotificationService.send_meeting_reminder(
                    db=db,
                    meeting=meeting,
                    participant=participant,
                    minutes_until=minutes_until,
                )

            if result.get("success", False):
                logger.info(
                    f"✅ Reminder sent to {participant.email} "
                    f"for '{meeting.title}'"
                )
                return True

            logger.warning(
                f"⚠️ Reminder failed for {participant.email}: "
                f"{result.get('error', 'Unknown error')}"
            )

            return False

        except Exception as e:
            logger.error(
                f"❌ Error sending reminder to "
                f"{getattr(participant, 'email', 'unknown recipient')}: "
                f"{e}",
                exc_info=True,
            )
            return False

    def _format_time(self, time_obj) -> str:
        """Safely format time object."""
        if isinstance(time_obj, datetime):
            return time_obj.strftime("%I:%M %p")
        elif time_obj:
            try:
                return time_obj.strftime("%I:%M %p")
            except:
                return str(time_obj)
        return "TBD"


# ==================== GLOBAL INSTANCE ====================
reminder_scheduler = ReminderScheduler()