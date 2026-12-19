from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    IST = ZoneInfo("Asia/Kolkata")
except ZoneInfoNotFoundError:
    IST = timezone(timedelta(hours=5, minutes=30), name="Asia/Kolkata")

WEEKDAY_NAMES = {
    "monday": 0,
    "mon": 0,
    "somwar": 0,
    "tuesday": 1,
    "tue": 1,
    "mangalwar": 1,
    "wednesday": 2,
    "wed": 2,
    "budhwar": 2,
    "thursday": 3,
    "thu": 3,
    "guruwar": 3,
    "friday": 4,
    "fri": 4,
    "shukrawar": 4,
    "saturday": 5,
    "sat": 5,
    "shaniwar": 5,
    "sunday": 6,
    "sun": 6,
    "itwar": 6,
    "ravivar": 6,
}


def now_ist() -> datetime:
    return datetime.now(IST)


def today_ist() -> date:
    return now_ist().date()


def next_weekday(target_weekday: int, from_date: date | None = None, allow_same_day: bool = True) -> date:
    base = from_date or today_ist()
    days_ahead = (target_weekday - base.weekday()) % 7
    if days_ahead == 0 and not allow_same_day:
        days_ahead = 7
    return base + timedelta(days=days_ahead)


def resolve_relative_date(text: str, reference_date: date | None = None) -> date | None:
    """Resolve English/Hinglish relative dates using Asia/Kolkata calendar."""
    ref = reference_date or today_ist()
    lowered = text.lower()

    if any(tok in lowered for tok in ["parso", "day after tomorrow"]):
        return ref + timedelta(days=2)
    if any(tok in lowered for tok in ["kal", "tomorrow"]):
        return ref + timedelta(days=1)
    if any(tok in lowered for tok in ["aaj", "today"]):
        return ref

    for name, idx in WEEKDAY_NAMES.items():
        if name in lowered:
            return next_weekday(idx, from_date=ref, allow_same_day=True)

    return None


def parse_hhmm(value: str) -> time:
    parts = value.strip().split(":")
    return time(hour=int(parts[0]), minute=int(parts[1]))


def format_inr(paise: int) -> str:
    rupees = paise / 100
    if paise % 100 == 0:
        return f"₹{int(rupees):,}"
    return f"₹{rupees:,.2f}"
