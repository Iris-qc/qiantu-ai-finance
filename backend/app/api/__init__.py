"""API 路由层：按需求编号（SRS）分目录组织，统一在此重导出以保持 main.py 挂载不变。"""

from . import app_release, srs1_identity, srs2_3_bookkeeping, srs4_assets, srs5_budget, srs6_reports, srs8_goals, srs9_notifications
from .srs1_identity import auth
from .srs1_identity import profile
from .srs2_3_bookkeeping import ai
from .srs2_3_bookkeeping import bills
from .srs2_3_bookkeeping import categories
from .srs4_assets import accounts
from .srs5_budget import budgets
from .srs6_reports import analytics
from .srs6_reports import reports
from .srs8_goals import goals
from .srs9_notifications import notifications
