# app/services/notification_service.py

import base64
import logging
from pathlib import Path
from typing import Any, Dict, Optional, List
from datetime import datetime
import uuid
from jinja2 import Environment, FileSystemLoader, select_autoescape
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.services.email_service import email_service
from app.services.logo_service import LogoService
from app.services.notification_senders import CHANNEL_SENDERS
from app.models.notification import (
    Notification, 
    NotificationChannel, 
    NotificationStatus, 
    NotificationCategory
)
from app.models.meetings.action_tracker import Meeting, MeetingParticipant
from app.core.time_utils import to_local, fmt_date
from app.core.config import settings

logger = logging.getLogger(__name__)


class NotificationService:
    """Service for sending notifications with database logging."""
    
    @staticmethod
    def get_organization_name() -> str:
        """Get organization name from settings."""
        return getattr(settings, 'ORGANIZATION_NAME', 'Your Organization')
    
    @staticmethod
    def get_organization_short() -> str:
        """Get short organization name."""
        org_name = NotificationService.get_organization_name()
        return org_name[:10] if len(org_name) > 10 else org_name
    
    @staticmethod
    def get_logo_for_email() -> Optional[Dict[str, Any]]:
        return LogoService.get_logo_info()

    @staticmethod
    def get_frontend_url() -> str:
        return (getattr(settings, "FRONTEND_URL", None) or "http://localhost:3000").rstrip("/")

    @staticmethod
    def meeting_url(meeting_id) -> str:
        return f"{NotificationService.get_frontend_url()}/meetings/{meeting_id}"

    @staticmethod
    def action_url(action_id) -> str:
        return f"{NotificationService.get_frontend_url()}/actions/{action_id}"

    @staticmethod
    def get_support_email() -> str:
        """Get support email from settings."""
        return getattr(settings, 'SUPPORT_EMAIL', 'support@example.com')
    
    @staticmethod
    def _find_logo_file() -> Optional[Path]:
        """Centralized logo discovery."""
        base_dir = Path(__file__).resolve().parent.parent
        candidates = [
            base_dir / "static" / "images.jpeg",
            base_dir / "static" / "images.jpg",
            base_dir / "static" / "logo.jpeg",
            base_dir / "static" / "logo.jpg",
            base_dir / "static" / "images" / "logo.jpg",
            base_dir / "static" / "images" / "logo.jpeg",
            base_dir / "static" / "images" / "images.jpg",
            base_dir / "static" / "images" / "images.jpeg",
            Path("app/static/images.jpeg"),
            Path("app/static/images.jpg"),
            Path("static/images.jpeg"),
            Path("static/images.jpg"),
        ]
        for p in candidates:
            if p.exists():
                return p
        return None
    
        
    @staticmethod
    def convert_to_serializable(obj):
        """Convert asyncpg UUID and other non-serializable objects to strings."""
        if hasattr(obj, '__class__') and obj.__class__.__module__ == 'asyncpg.pgproto.pgproto':
            return str(obj)
        elif hasattr(obj, 'isoformat') and callable(getattr(obj, 'isoformat')):
            return obj.isoformat()
        elif isinstance(obj, dict):
            return {k: NotificationService.convert_to_serializable(v) for k, v in obj.items()}
        elif isinstance(obj, (list, tuple)):
            return [NotificationService.convert_to_serializable(item) for item in obj]
        else:
            return obj
    
    @staticmethod
    def safe_get_attr(obj, attr, default=None):
        """Safely get attribute, handling UUID conversion."""
        try:
            value = getattr(obj, attr, default)
            return NotificationService.convert_to_serializable(value)
        except Exception:
            return default
    
    @staticmethod
    async def create_notification_record(
        db: AsyncSession,
        channel: NotificationChannel,
        recipient: str,
        recipient_name: Optional[str],
        content: str,
        subject: Optional[str] = None,
        category: NotificationCategory = NotificationCategory.MEETING_NOTIFICATION,
        template_name: str = "meeting_invitation",
        meeting_id: Optional[uuid.UUID] = None,
        participant_id: Optional[uuid.UUID] = None,
        user_id: Optional[uuid.UUID] = None,
        status: NotificationStatus = NotificationStatus.PENDING,
        error_message: Optional[str] = None,
        provider_message_id: Optional[str] = None,
        extra_data: Optional[Dict] = None,
    ) -> Notification:
        """Create a notification record in the database."""
        notification = Notification(
            id=uuid.uuid4(),
            channel=channel,
            recipient=recipient,
            recipient_name=recipient_name,
            content=content,
            subject=subject,
            template_name=template_name,
            category=category,
            meeting_id=meeting_id,
            participant_id=participant_id,
            user_id=user_id,
            status=status,
            error_message=error_message,
            provider_message_id=provider_message_id,
            extra_data=extra_data or {},
            created_at=datetime.now(),
            updated_at=datetime.now(),
        )
        
        db.add(notification)
        await db.commit()
        await db.refresh(notification)
        
        logger.info(f"📝 Created notification record: {notification.id} ({channel.value} to {recipient})")
        return notification
    
    @staticmethod
    async def update_notification_status(
        db: AsyncSession,
        notification_id: uuid.UUID,
        status: NotificationStatus,
        error_message: Optional[str] = None,
        provider_message_id: Optional[str] = None,
        sent_at: Optional[datetime] = None,
    ) -> Optional[Notification]:
        """Update the status of a notification."""
        result = await db.execute(
            select(Notification).where(Notification.id == notification_id)
        )
        notification = result.scalar_one_or_none()
        
        if not notification:
            logger.warning(f"Notification {notification_id} not found")
            return None
        
        notification.status = status
        notification.updated_at = datetime.now()
        
        if error_message:
            notification.error_message = error_message
        
        if provider_message_id:
            notification.provider_message_id = provider_message_id
        
        if sent_at:
            notification.sent_at = sent_at
        elif status == NotificationStatus.SUCCESSFUL:
            notification.sent_at = datetime.now()
        
        await db.commit()
        await db.refresh(notification)
        
        logger.info(f"📝 Updated notification {notification_id} status to {status.value}")
        return notification
    
    @staticmethod
    async def send_meeting_invitation(
        db: AsyncSession,
        meeting: Meeting,
        participant: MeetingParticipant,
        custom_message: Optional[str] = None,
        channel: NotificationChannel = NotificationChannel.EMAIL,
        user_id: Optional[uuid.UUID] = None,
    ) -> Dict[str, Any]:
        """Send a meeting invitation with logo and log to database."""
        notification_record = None
        
        try:
            # Get the absolute path to the templates directory
            current_dir = Path(__file__).resolve().parent.parent
            template_dir = current_dir / "templates" / "meetings"
            
            if not template_dir.exists():
                template_dir = Path("app/templates/meetings")
            
            logger.info(f"Looking for templates in: {template_dir}")
            
            # Get organization info from settings
            organization_name = NotificationService.get_organization_name()
            organization_short = NotificationService.get_organization_short()
            support_email = NotificationService.get_support_email()
            
            # ==================== LOGO HANDLING ====================
            logo_info = NotificationService.get_logo_for_email()

            # Safe logging - check if logo_info is a dict
            logger.info("=" * 80)
            if logo_info and isinstance(logo_info, dict):
                logo_type = logo_info.get('type', 'unknown')
                if logo_type == 'url':
                    logger.info(f"✅ Using logo URL: {logo_info.get('value', '')[:60]}...")
                elif logo_type == 'cid':
                    logger.info(f"✅ Using embedded logo (CID): {logo_info.get('cid', 'unknown')}")
                else:
                    logger.info(f"✅ Logo type: {logo_type}")
            else:
                logger.warning("⚠️ No logo found or invalid format")
            logger.info("=" * 80)
            
            # Prepare meeting data
            meeting_id_str = NotificationService.convert_to_serializable(meeting.id)
            
            meeting_date = fmt_date(getattr(meeting, "meeting_date", None))

            start_local = to_local(getattr(meeting, "start_time", None))
            end_local = to_local(getattr(meeting, "end_time", None))
            meeting_time = "Time TBD"
            if start_local:
                meeting_time = start_local.strftime("%I:%M %p")
                if end_local:
                    meeting_time += f" - {end_local.strftime('%I:%M %p')}"
                tz_name = start_local.tzname()
                if tz_name:
                    meeting_time += f" {tz_name}"        # "03:00 PM - 04:30 PM EAT"
            
            participants_count = 0
            chairpersons_count = 0
            secretaries_count = 0
            
            if hasattr(meeting, 'participants') and meeting.participants:
                participants_count = len(meeting.participants)
                chairpersons_count = sum(1 for p in meeting.participants if getattr(p, 'is_chairperson', False))
                secretaries_count = sum(1 for p in meeting.participants if getattr(p, 'is_secretary', False))
            
            meeting_link = None
            if hasattr(meeting, 'meeting_link'):
                meeting_link = getattr(meeting, 'meeting_link', None)
            if not meeting_link and hasattr(meeting, 'virtual_link'):
                meeting_link = getattr(meeting, 'virtual_link', None)
            
            title = NotificationService.safe_get_attr(meeting, 'title', 'Meeting')
            description = NotificationService.safe_get_attr(meeting, 'description', '')
            location_text = NotificationService.safe_get_attr(meeting, 'location_text', 'Location TBD')
            passcode = NotificationService.safe_get_attr(meeting, 'passcode', None)
            platform = NotificationService.safe_get_attr(meeting, "platform", None) or "physical"
            is_virtual = platform != "physical" or bool(meeting_link)
            meeting_agenda = NotificationService.safe_get_attr(meeting, "agenda", "") or ""
            
            created_by_name = "System"
            if hasattr(meeting, 'created_by') and meeting.created_by:
                if hasattr(meeting.created_by, 'full_name') and meeting.created_by.full_name:
                    created_by_name = meeting.created_by.full_name
                elif hasattr(meeting.created_by, 'username'):
                    created_by_name = meeting.created_by.username
            
            status_name = "Scheduled"
            if hasattr(meeting, 'status') and meeting.status:
                if hasattr(meeting.status, 'name') and meeting.status.name:
                    status_name = meeting.status.name
                elif hasattr(meeting.status, 'short_name'):
                    status_name = meeting.status.short_name

            # ==================== TEMPLATE DATA ====================
            template_data = {
                "meeting": meeting,
                "meeting_id": meeting_id_str[:8] if meeting_id_str else "N/A",
                "meeting_title": title,
                "meeting_description": description,
                "meeting_date": meeting_date,
                "meeting_time": meeting_time,
                "location_text": location_text,
                "participant_name": participant.name if hasattr(participant, 'name') else "Participant",
                "participant_email": NotificationService.safe_get_attr(participant, 'email', ''),
                "participants_count": participants_count,
                "chairpersons_count": chairpersons_count,
                "secretaries_count": secretaries_count,
                "agenda_items": [],
                "custom_message": custom_message or "",
                "is_virtual": is_virtual,
                "meeting_link": meeting_link,
                "passcode": passcode,
                "organization_name": organization_name,
                "organization_short": organization_short,
                "support_email": support_email,
                "created_by_name": created_by_name,
                "status_name": status_name,
                "year": datetime.now().year,
                "frontend_url": NotificationService.get_frontend_url(),
                "meeting_detail_link": NotificationService.meeting_url(meeting.id),
                # Logo handling for template - extract the URL from logo_info
                **LogoService.template_vars(logo_info),                
            }
            
            # ==================== RENDER ====================
            detail_link = NotificationService.meeting_url(meeting.id)

            try:
                if channel == NotificationChannel.EMAIL:
                    template_name = "meeting_invitation"
                    content = email_service.render_template(
                        "meeting_invitation.html",
                        {
                            "title": "Meeting Invitation",
                            "header_title": "📅 Meeting Invitation",
                            "header_subtitle": title,
                            "primary_color": "#1e40af",
                            "primary_color_dark": "#1e3a8a",
                            **LogoService.template_vars(logo_info),
                            "project_name": organization_name,
                            "organization_name": organization_name,
                            "support_email": support_email,
                            "participant_name": getattr(participant, "name", None) or "Participant",
                            "meeting_title": title,
                            "meeting_description": description,
                            "meeting_date": meeting_date,
                            "meeting_time": meeting_time,
                            "location": location_text,
                            "platform": platform,
                            "is_virtual": is_virtual,
                            "meeting_link": meeting_link,
                            "passcode": passcode,
                            "agenda": meeting_agenda,
                            "participants_count": participants_count,
                            "created_by_name": created_by_name,
                            "custom_message": custom_message or "",
                            "meeting_detail_link": detail_link,
                        },
                    )
                    if not content:
                        raise RuntimeError("meeting_invitation.html rendered empty (missing or invalid template)")
                else:
                    env = Environment(
                        loader=FileSystemLoader(str(template_dir)),
                        autoescape=select_autoescape(['html', 'xml']),
                    )
                    template_name = (
                        'sms/meeting_invitation.txt'
                        if channel == NotificationChannel.SMS
                        else 'whatsapp/meeting_invitation.txt'
                    )
                    content = env.get_template(template_name).render(**template_data)
            except Exception as e:
                logger.error(f"Failed to render invitation template: {e}", exc_info=True)
                content = (
                    f"<p>Dear {participant.name},</p><p>You are invited to: <strong>{title}</strong></p>"
                    f"<p>Date: {meeting_date}<br>Time: {meeting_time}<br>Location: {location_text}</p>"
                    f'<p><a href="{detail_link}">View meeting details</a></p>'
                )
            
            # Get recipient
            if channel == NotificationChannel.EMAIL:
                recipient = participant.email if hasattr(participant, 'email') and participant.email else None
            else:
                recipient = participant.telephone if hasattr(participant, 'telephone') and participant.telephone else None
            
            if not recipient:
                logger.warning(f"No {channel.value} contact found for participant: {participant.name}")
                return {
                    "success": False,
                    "error": f"No {channel.value} contact found for participant",
                    "content": content
                }
            
            # ===== CREATE NOTIFICATION RECORD =====
            notification_record = await NotificationService.create_notification_record(
                db=db,
                channel=channel,
                recipient=recipient,
                recipient_name=participant.name if hasattr(participant, 'name') else None,
                content=content,
                subject=f"📅 Meeting Invitation: {title}" if channel == NotificationChannel.EMAIL else None,
                category=NotificationCategory.MEETING_NOTIFICATION,
                template_name=template_name,
                meeting_id=meeting.id,
                participant_id=participant.id,
                user_id=user_id,
                status=NotificationStatus.PENDING,
                extra_data={
                    "meeting_title": title,
                    "meeting_date": meeting_date,
                    "custom_message": custom_message,
                    "logo_used": logo_info is not None,
                    "organization": organization_name,
                }
            )
            
            # ===== SEND THE NOTIFICATION =====
            try:
                sender = CHANNEL_SENDERS.get(channel)

                if not sender:
                    error_message = f"Unsupported notification channel: {channel}"

                    await NotificationService.update_notification_status(
                        db=db,
                        notification_id=notification_record.id,
                        status=NotificationStatus.FAILED,
                        error_message=error_message
                    )

                    return {
                        "success": False,
                        "error": error_message,
                        "notification_id": str(notification_record.id)
                    }

                subject = (
                    f"📅 Meeting Invitation: {title}"
                    if channel == NotificationChannel.EMAIL
                    else None
                )

                logo_info=logo_info
                send_result = await sender.send(
                    recipient=recipient,
                    subject=subject,
                    content=content,
                    logo_info=logo_info
                )

                if send_result.success:
                    await NotificationService.update_notification_status(
                        db=db,
                        notification_id=notification_record.id,
                        status=NotificationStatus.SUCCESSFUL,
                        provider_message_id=send_result.provider_message_id,
                        sent_at=datetime.now()
                    )

                    logger.info(
                        f"✅ {channel.value} notification sent successfully "
                        f"to {recipient}"
                    )

                    return {
                        "success": True,
                        "content": content,
                        "recipient": recipient,
                        "subject": subject,
                        "notification_id": str(notification_record.id),
                        "logo_used": logo_info is not None,
                        "email_sent": channel == NotificationChannel.EMAIL,
                    }

                error_message = send_result.error or (
                    f"{channel.value} sender returned failure"
                )

                await NotificationService.update_notification_status(
                    db=db,
                    notification_id=notification_record.id,
                    status=NotificationStatus.FAILED,
                    error_message=error_message,
                    provider_message_id=send_result.provider_message_id,
                )

                logger.warning(
                    f"⚠️ {channel.value} notification failed for {recipient}: "
                    f"{error_message}"
                )

                return {
                    "success": False,
                    "error": error_message,
                    "notification_id": str(notification_record.id)
                }

            except Exception as send_error:
                logger.error(
                    f"Failed to send {channel.value} notification: {send_error}",
                    exc_info=True
                )

                if notification_record:
                    try:
                        await NotificationService.update_notification_status(
                            db=db,
                            notification_id=notification_record.id,
                            status=NotificationStatus.FAILED,
                            error_message=str(send_error)
                        )
                    except Exception:
                        logger.error(
                            "Failed to update notification failure status",
                            exc_info=True
                        )

                return {
                    "success": False,
                    "error": f"Failed to send {channel.value}: {str(send_error)}",
                    "notification_id": (
                        str(notification_record.id)
                        if notification_record
                        else None
                    )
                }
            
        except Exception as e:
            logger.error(f"Error sending invitation: {e}")
            import traceback
            logger.error(traceback.format_exc())
            
            if notification_record:
                try:
                    await NotificationService.update_notification_status(
                        db=db,
                        notification_id=notification_record.id,
                        status=NotificationStatus.FAILED,
                        error_message=str(e)
                    )
                except:
                    pass
            
            return {"success": False, "error": str(e)}

    @staticmethod
    async def send_meeting_reminder(
        db: AsyncSession,
        meeting: Meeting,
        participant: MeetingParticipant,
        minutes_until: int,
    ) -> Dict[str, Any]:
        """
        Send a pre-meeting reminder email and record the notification.

        The reminder uses the same notification pipeline as meeting
        invitations:

            NotificationService
                -> CHANNEL_SENDERS
                -> EmailSender
                -> EmailService
                -> SMTP

        This method deliberately does not send email directly through
        email_service so that notification history and delivery status
        remain consistent across all notification types.
        """
        notification_record = None

        try:
            # ---------------------------------------------------------
            # Validate recipient
            # ---------------------------------------------------------
            recipient = NotificationService.safe_get_attr(
                participant,
                "email",
                None,
            )

            if not recipient or not str(recipient).strip():
                logger.warning(
                    f"⚠️ Cannot send meeting reminder to "
                    f"{getattr(participant, 'name', 'Participant')}: "
                    f"no email address"
                )

                return {
                    "success": False,
                    "error": "Participant has no email address",
                }

            recipient = str(recipient).strip()

            # ---------------------------------------------------------
            # Organization / logo information
            # ---------------------------------------------------------
            organization_name = NotificationService.get_organization_name()
            organization_short = NotificationService.get_organization_short()
            support_email = NotificationService.get_support_email()
            logo_info = NotificationService.get_logo_for_email()

            
            # ---------------------------------------------------------
            # Meeting information
            # ---------------------------------------------------------
            title = NotificationService.safe_get_attr(
                meeting,
                "title",
                "Meeting",
            )

            description = NotificationService.safe_get_attr(
                meeting,
                "description",
                "",
            )

            location_text = NotificationService.safe_get_attr(
                meeting,
                "location_text",
                "Location TBD",
            )

            platform = NotificationService.safe_get_attr(
                meeting,
                "platform",
                None,
            ) or "physical"

            meeting_link = NotificationService.safe_get_attr(
                meeting,
                "meeting_link",
                None,
            )

            if not meeting_link:
                meeting_link = NotificationService.safe_get_attr(
                    meeting,
                    "virtual_link",
                    None,
                )

            
            meeting_date = fmt_date(getattr(meeting, "meeting_date", None))

            start_local = to_local(getattr(meeting, "start_time", None))
            end_local = to_local(getattr(meeting, "end_time", None))
            formatted_start_time = start_local.strftime("%I:%M %p") if start_local else "TBD"
            formatted_end_time = end_local.strftime("%I:%M %p") if end_local else "TBD"

            meeting_datetime = f"{meeting_date} at {formatted_start_time}"
            if end_local:
                meeting_datetime += f" - {formatted_end_time}"
            tz_name = start_local.tzname() if start_local else None
            if tz_name:
                meeting_datetime += f" {tz_name}"

            # ---------------------------------------------------------
            # Subject
            # ---------------------------------------------------------
            subject = (
                f"⏰ Reminder: {title} starts "
                f"in {minutes_until} minutes"
            )

            # ---------------------------------------------------------
            # Render reminder template
            # ---------------------------------------------------------
            content = email_service.render_template(
                "meeting_reminder.html",
                {
                    "title": "Meeting Reminder",
                    "header_title": (
                        f"⏰ {minutes_until} Minute Reminder"
                    ),
                    "header_subtitle": title,
                    "primary_color": "#1e40af",
                    "primary_color_dark": "#1e3a8a",

                    **LogoService.template_vars(logo_info),

                    "project_name": organization_name,
                    "organization_name": organization_name,
                    "organization_short": organization_short,
                    "support_email": support_email,

                    "participant_name": (
                        getattr(
                            participant,
                            "name",
                            "Participant",
                        )
                        or "Participant"
                    ),

                    "meeting_title": title,
                    "meeting_description": description,

                    "time_until": (
                        f"{minutes_until} minutes"
                    ),

                    "meeting_datetime": meeting_datetime,

                    "meeting_date": meeting_date,
                    "start_time": formatted_start_time,
                    "end_time": formatted_end_time,

                    "platform": platform,
                    "location": location_text,

                    "meeting_link": meeting_link,
                    "meeting_detail_link": NotificationService.meeting_url(meeting.id),

                    "year": datetime.now().year,
                },
            )

            if not content:
                raise RuntimeError(
                    "Meeting reminder template rendered empty content"
                )

            # ---------------------------------------------------------
            # Create PENDING notification record
            # ---------------------------------------------------------
            notification_record = (
                await NotificationService.create_notification_record(
                    db=db,
                    channel=NotificationChannel.EMAIL,
                    recipient=recipient,
                    recipient_name=(
                        getattr(
                            participant,
                            "name",
                            None,
                        )
                    ),
                    content=content,
                    subject=subject,
                    category=(
                        NotificationCategory.MEETING_NOTIFICATION
                    ),
                    template_name="meeting_reminder",
                    meeting_id=meeting.id,
                    participant_id=participant.id,
                    user_id=getattr(meeting, "created_by_id", None),
                    status=NotificationStatus.PENDING,
                    extra_data={
                        "meeting_title": title,
                        "meeting_date": meeting_date,
                        "minutes_until": minutes_until,
                        "organization": organization_name,
                        "logo_used": logo_info is not None,
                    },
                )
            )

            # ---------------------------------------------------------
            # Send through the notification sender abstraction
            # ---------------------------------------------------------
            sender = CHANNEL_SENDERS.get(
                NotificationChannel.EMAIL
            )

            if not sender:
                error_message = (
                    "Email notification sender is not configured"
                )

                await NotificationService.update_notification_status(
                    db=db,
                    notification_id=notification_record.id,
                    status=NotificationStatus.FAILED,
                    error_message=error_message,
                )

                return {
                    "success": False,
                    "error": error_message,
                    "notification_id": str(
                        notification_record.id
                    ),
                }

            send_result = await sender.send(
                recipient=recipient,
                subject=subject,
                content=content,
                logo_info=logo_info,
            )

            # ---------------------------------------------------------
            # Successful delivery
            # ---------------------------------------------------------
            if send_result.success:
                await NotificationService.update_notification_status(
                    db=db,
                    notification_id=notification_record.id,
                    status=NotificationStatus.SUCCESSFUL,
                    provider_message_id=(
                        send_result.provider_message_id
                    ),
                    sent_at=datetime.now(),
                )

                logger.info(
                    f"✅ Meeting reminder sent to "
                    f"{recipient} for '{title}' "
                    f"({minutes_until} minutes before meeting)"
                )

                return {
                    "success": True,
                    "recipient": recipient,
                    "subject": subject,
                    "notification_id": str(
                        notification_record.id
                    ),
                    "minutes_until": minutes_until,
                }

            # ---------------------------------------------------------
            # Failed delivery
            # ---------------------------------------------------------
            error_message = (
                send_result.error
                or "Email sender returned failure"
            )

            await NotificationService.update_notification_status(
                db=db,
                notification_id=notification_record.id,
                status=NotificationStatus.FAILED,
                error_message=error_message,
                provider_message_id=(
                    send_result.provider_message_id
                ),
            )

            logger.warning(
                f"⚠️ Meeting reminder failed for "
                f"{recipient}: {error_message}"
            )

            return {
                "success": False,
                "error": error_message,
                "notification_id": str(
                    notification_record.id
                ),
            }

        except Exception as e:
            logger.error(
                f"❌ Error sending meeting reminder: {e}",
                exc_info=True,
            )

            if notification_record:
                try:
                    await NotificationService.update_notification_status(
                        db=db,
                        notification_id=notification_record.id,
                        status=NotificationStatus.FAILED,
                        error_message=str(e),
                    )
                except Exception:
                    logger.error(
                        "❌ Failed to update reminder "
                        "notification failure status",
                        exc_info=True,
                    )

            return {
                "success": False,
                "error": str(e),
                "notification_id": (
                    str(notification_record.id)
                    if notification_record
                    else None
                ),
            }        