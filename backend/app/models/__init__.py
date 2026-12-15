"""ORM 模型集中导出（Alembic autogenerate 依赖此模块）。

按 SRS 模块分目录存放，此处集中导出并注册旧路径别名，保证 app.models.X 仍可用。
"""
import sys as _sys

from .srs1_identity.user import User
from .srs1_identity.profile import Profile
from .srs1_identity.password_reset import PasswordResetCode
from .srs2_3_bookkeeping.bill import Bill
from .srs2_3_bookkeeping.category import Category
from .srs4_assets.account import Account
from .srs4_assets.transfer import Transfer
from .srs5_budget.budget import Budget
from .srs6_reports.report import Report
from .srs7_ai.chat import AiChatMessage, AiChatSession
from .srs8_goals.goal import Goal
from .srs9_notifications.notification import Notification

_ALIAS = {
    "user": "app.models.srs1_identity.user",
    "profile": "app.models.srs1_identity.profile",
    "password_reset": "app.models.srs1_identity.password_reset",
    "bill": "app.models.srs2_3_bookkeeping.bill",
    "category": "app.models.srs2_3_bookkeeping.category",
    "budget": "app.models.srs5_budget.budget",
    "report": "app.models.srs6_reports.report",
    "ai_chat": "app.models.srs7_ai.chat",
    "goal": "app.models.srs8_goals.goal",
    "notification": "app.models.srs9_notifications.notification",
}
for _n, _full in _ALIAS.items():
    _sys.modules.setdefault(f"app.models.{_n}", _sys.modules[_full])

__all__ = [
    "User",
    "Profile",
    "PasswordResetCode",
    "Bill",
    "Category",
    "Account",
    "Transfer",
    "Budget",
    "Report",
    "AiChatSession",
    "AiChatMessage",
    "Goal",
    "Notification",
]
