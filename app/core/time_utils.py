from datetime import datetime, timezone
from zoneinfo import ZoneInfo

APP_TZ = ZoneInfo("Africa/Kampala")      # UTC+3, no DST

# How to read datetimes that come back from the database WITHOUT tzinfo.
# Pick it with the check above: timezone.utc, or APP_TZ.
NAIVE_DB_TZ = timezone.utc


def to_aware(dt):
    """Attach a timezone to naive datetimes. Dates, times and None pass through."""
    if not isinstance(dt, datetime):
        return dt
    return dt if dt.tzinfo else dt.replace(tzinfo=NAIVE_DB_TZ)


def to_local(dt):
    """Convert to Kampala time for display."""
    dt = to_aware(dt)
    return dt.astimezone(APP_TZ) if isinstance(dt, datetime) else dt

def localize(dt):
    """Interpret a naive datetime as Kampala local time."""
    if not isinstance(dt, datetime):
        return dt

    return dt if dt.tzinfo else dt.replace(tzinfo=APP_TZ)

def fmt_date(dt, fmt="%A, %B %d, %Y", default="Date TBD") -> str:
    local = to_local(dt)
    return local.strftime(fmt) if local else default