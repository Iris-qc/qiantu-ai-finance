"""提醒服务：按 (user_id, dedup_key) 去重，条件持续满足只更新、条件解除即删除。

本类是预算、异常、储蓄、生活费四类提醒的唯一写入出口（设计 6.5）：
- 同一用户同一 dedup_key 至多一条；重复触发只更新，不新增。
- 级别或正文变化时重新置为未读。
- 条件解除时物理删除，撤而不读，避免用户误认为问题仍存在。
- 用户主动删除走软删除留墓碑，避免下次同步又生成同一条；超过上限时清理最旧的。
"""
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core import timeutil
from ..models import Notification

NOTIFICATION_KINDS = {"budget", "anomaly", "goal", "allowance"}
NOTIFICATION_LEVELS = {"info", "warning", "danger"}
MAX_DEDUP_KEY_LENGTH = 80
MAX_NOTIFICATIONS_PER_USER = 50


def _validate(kind: str, level: str, dedup_key: str) -> None:
    """写入前的合法性校验；非法属调用方编程错误，不做降级。"""
    if kind not in NOTIFICATION_KINDS:
        raise ValueError(f"非法提醒类别：{kind}")
    if level not in NOTIFICATION_LEVELS:
        raise ValueError(f"非法提醒级别：{level}")
    if not dedup_key or len(dedup_key) > MAX_DEDUP_KEY_LENGTH:
        raise ValueError(f"去重键长度须为 1~{MAX_DEDUP_KEY_LENGTH} 个字符")


def upsert_notification(
    db: Session,
    user_id: int,
    *,
    kind: str,
    level: str,
    dedup_key: str,
    title: str,
    content: str,
    bill_id: int | None = None,
    as_read: bool = False,
) -> Notification | None:
    """写入/更新提醒。

    as_read=True 时把该提醒标记为已读（不占未读数），用于"状态提示"类提醒，
    例如生活费已记账或历史周期的旧提醒。
    用户已软删除的同键不会复活，返回 None 表示本次没有可用提醒。
    """
    _validate(kind, level, dedup_key)
    n = db.execute(
        select(Notification).where(
            Notification.user_id == user_id, Notification.dedup_key == dedup_key
        )
    ).scalar_one_or_none()
    if n is not None and n.deleted_at is not None:
        return None  # 用户删过这条，不再复活
    created = n is None
    if created:
        n = Notification(
            user_id=user_id, kind=kind, level=level, dedup_key=dedup_key,
            title=title, content=content, bill_id=bill_id,
            read_at=timeutil.now() if as_read else None,
        )
        db.add(n)
    else:
        changed = n.level != level or n.title != title or n.content != content
        n.level = level
        n.title = title
        n.content = content
        n.bill_id = bill_id
        if as_read:
            if n.read_at is None:
                n.read_at = timeutil.now()
        elif changed:
            n.read_at = None  # 仅内容/级别变化时重新变为未读
    db.flush()
    if created:
        enforce_notification_limit(db, user_id)
    return n


def clear_notification(db: Session, user_id: int, dedup_key: str) -> None:
    """条件解除时物理删除。用户软删的记录不动，保留墓碑。"""
    n = db.execute(
        select(Notification).where(
            Notification.user_id == user_id, Notification.dedup_key == dedup_key
        )
    ).scalar_one_or_none()
    if n is not None and n.deleted_at is None:
        db.delete(n)


def soft_delete_notification(db: Session, user_id: int, notification_id: int) -> bool:
    """用户单条删除，软删除留墓碑，返回是否删除了记录。"""
    n = db.get(Notification, notification_id)
    if n is None or n.user_id != user_id or n.deleted_at is not None:
        return False
    n.deleted_at = timeutil.now()
    db.flush()
    return True


def enforce_notification_limit(db: Session, user_id: int) -> int:
    """每用户最多保留 MAX_NOTIFICATIONS_PER_USER 条，超出按创建时间从旧到新清理。

    清理的是真正删除（不留墓碑），因为超过上限的旧提醒无需再防复活。
    返回本次清理条数。
    """
    rows = db.execute(
        select(Notification).where(
            Notification.user_id == user_id,
            Notification.deleted_at.is_(None),
        ).order_by(Notification.created_at.asc(), Notification.id.asc())
    ).scalars().all()
    excess = len(rows) - MAX_NOTIFICATIONS_PER_USER
    if excess <= 0:
        return 0
    for n in rows[:excess]:
        db.delete(n)
    db.flush()
    return excess
