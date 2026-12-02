"""业务服务层：按需求编号（SRS）分目录；共享的 notify 与 providers 保留根级。"""
from .srs2_entry import parsing
from .srs4_assets import assets
from .srs5_budget import budgets
from .srs6_reports import reports
from .srs7_ai import ai_advice
from .srs8_goals import goals
from .srs9_alerts import anomalies
from . import notify
from . import providers

# 兼容别名：历史代码通过 app.services.<module> 导入，这里注册到 sys.modules
import sys as _sys
for _name, _mod in (
    ("parsing", parsing), ("assets", assets), ("budgets", budgets),
    ("reports", reports), ("ai_advice", ai_advice), ("goals", goals),
    ("anomalies", anomalies),
):
    _sys.modules[f"{__name__}.{_name}"] = _mod
