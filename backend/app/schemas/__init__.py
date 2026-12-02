"""Pydantic 模型集中导出。

按 SRS 模块分目录存放，此处注册旧路径别名，保证 app.schemas.X 仍可用。
"""
import sys as _sys

from .srs1_identity import auth as _srs1_identity_auth
from .srs1_identity import profile as _srs1_identity_profile
from .srs1_identity import common as _srs1_identity_common
from .srs2_3_bookkeeping import ai as _srs2_3_bookkeeping_ai
from .srs2_3_bookkeeping import bill as _srs2_3_bookkeeping_bill
from .srs2_3_bookkeeping import category as _srs2_3_bookkeeping_category
from .srs5_budget import budget as _srs5_budget_budget
from .srs6_reports import analytics as _srs6_reports_analytics
from .srs6_reports import report as _srs6_reports_report
from .srs8_goals import goal as _srs8_goals_goal
from .srs9_notifications import notification as _srs9_notifications_notification

_ALIAS = {
    "auth": "app.schemas.srs1_identity.auth",
    "profile": "app.schemas.srs1_identity.profile",
    "common": "app.schemas.srs1_identity.common",
    "ai": "app.schemas.srs2_3_bookkeeping.ai",
    "bill": "app.schemas.srs2_3_bookkeeping.bill",
    "category": "app.schemas.srs2_3_bookkeeping.category",
    "budget": "app.schemas.srs5_budget.budget",
    "analytics": "app.schemas.srs6_reports.analytics",
    "report": "app.schemas.srs6_reports.report",
    "goal": "app.schemas.srs8_goals.goal",
    "notification": "app.schemas.srs9_notifications.notification",
}
for _n, _full in _ALIAS.items():
    _sys.modules.setdefault(f"app.schemas.{_n}", _sys.modules[_full])

