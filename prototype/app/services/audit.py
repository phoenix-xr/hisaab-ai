from typing import Any

from sqlalchemy.orm import Session

from app.models.db_models import AuditLog


def record_audit(
    db: Session,
    *,
    merchant_id: str,
    actor_type: str,
    actor_id: str,
    action: str,
    entity_type: str,
    entity_id: str,
    summary: str,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    entry = AuditLog(
        merchant_id=merchant_id,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        entity_type=entity_type,
        entity_id=entity_id,
        summary=summary,
        details_json=details or {},
    )
    db.add(entry)
    db.flush()
    return entry
