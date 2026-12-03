# 代码结构（按需求模块SRS分类）

全系统按SRS-1~9九个模块纵向切片：每个模块的接口层（api）、业务服务（services）、数据模型（models）、数据契约（schemas）、前端页面（pages）使用同名目录。core、db、utils、components、auth、前端api封装属于跨模块共享基础设施，按技术分层保留，不归属单一需求。

## 目录对照

| 需求编号 | 功能 | 接口层api | 业务服务services | 数据模型models | 数据契约schemas | 前端页面pages |
|---|---|---|---|---|---|---|
| SRS-1.1/1.2/1.4 | 注册、密码/验证码登录、邮箱验证更换、重置密码 | srs1_identity/auth.py·profile.py | verification.py·providers/mail.py | srs1_identity/user.py·password_reset.py | srs1_identity/auth.py·profile.py | srs1_identity/Login·Register·ForgotPassword·Settings |
| SRS-1.3 | 初始化财务资料 | srs1_identity/profile.py | — | srs1_identity/profile.py | srs1_identity/profile.py | srs1_identity/Onboarding·Settings |
| SRS-2.1/3.1 | 手动记账、账单查询改删 | srs2_3_bookkeeping/bills.py | — | srs2_3_bookkeeping/bill.py | srs2_3_bookkeeping/bill.py | srs2_3_bookkeeping/Bills |
| SRS-2.2 | 自然语言记账 | srs2_3_bookkeeping/ai.py | srs2_entry/parsing.py·providers/llm.py | — | srs2_3_bookkeeping/ai.py | srs2_3_bookkeeping/AiAssistant |
| SRS-2.3 | 语音记账 | srs2_3_bookkeeping/ai.py | providers/speech.py | — | srs2_3_bookkeeping/ai.py | srs2_3_bookkeeping/AiAssistant |
| SRS-2.4 | 小票图片识别 | srs2_3_bookkeeping/ai.py | providers/ocr.py | — | srs2_3_bookkeeping/ai.py | srs2_3_bookkeeping/AiAssistant |
| SRS-3.1 | 分类管理 | srs2_3_bookkeeping/categories.py | — | srs2_3_bookkeeping/category.py | srs2_3_bookkeeping/category.py | srs1_identity/Settings |
| SRS-4.1/4.2 | 资产总额、生活费周期 | srs1_identity/profile.py | srs4_assets/assets.py | srs1_identity/profile.py | srs1_identity/profile.py | srs4_assets/Dashboard |
| SRS-5.1/5.2 | 预算设置、预警与超支预测 | srs5_budget/budgets.py | srs5_budget/budgets.py | srs5_budget/budget.py | srs5_budget/budget.py | srs5_budget/Budgets |
| SRS-6.1 | 消费数据分析 | srs6_reports/analytics.py | — | — | srs6_reports/analytics.py | srs6_reports/Analytics |
| SRS-6.2/6.3/6.4 | 报告、PDF导出、历史报告 | srs6_reports/reports.py | srs6_reports/reports.py | srs6_reports/report.py | srs6_reports/report.py | srs6_reports/Reports |
| SRS-7.1 | AI财务助手 | srs2_3_bookkeeping/ai.py | srs7_ai/ai_advice.py·providers/llm.py | srs7_ai/chat.py（会话与消息） | srs2_3_bookkeeping/ai.py | srs2_3_bookkeeping/AiAssistant·components/AdviceSidebar |
| SRS-8.1/8.2 | 储蓄目标与进度 | srs8_goals/goals.py | srs8_goals/goals.py | srs8_goals/goal.py | srs8_goals/goal.py | srs8_goals/Goals |
| SRS-9.1 | 异常消费提醒 | srs9_notifications/notifications.py | srs9_alerts/anomalies.py | srs9_notifications/notification.py | srs9_notifications/notification.py | srs9_notifications/Notifications |
| 通知中心 | 三类提醒统一入口 | srs9_notifications/notifications.py | services/notify.py | srs9_notifications/notification.py | srs9_notifications/notification.py | components/Layout |

## 21项功能需求落点核对

| 编号 | 功能项 | 类型 | 落点 | 状态 |
|---|---|---|---|---|
| SRS-1.1.0 | 用户注册 | 基础 | api/srs1_identity/auth.py·models/srs1_identity/user.py | 已实现 |
| SRS-1.2.0 | 用户登录与退出 | 基础 | api/srs1_identity/auth.py·core/security.py·services/verification.py | 已实现（含邮箱验证码登录） |
| SRS-1.3.0 | 初始化财务资料 | 基础 | api/srs1_identity/profile.py·pages/srs1_identity/Onboarding | 已实现 |
| SRS-1.4.0 | 重置密码、邮箱验证更换 | 扩展 | api/srs1_identity/auth.py·profile.py·services/verification.py·providers/mail.py | 已实现 |
| SRS-2.1.0 | 手动记账 | 基础 | api/srs2_3_bookkeeping/bills.py·pages/srs2_3_bookkeeping/Bills | 已实现 |
| SRS-2.2.0 | 自然语言记账 | 基础 | services/srs2_entry/parsing.py·providers/llm.py | 已实现（Qwen3-VL-8B 抽取，分类限用户已有分类） |
| SRS-2.3.0 | 语音记账 | 基础 | services/providers/speech.py | 已实现（硅基流动 SenseVoiceSmall） |
| SRS-2.4.0 | 小票/账单识别 | 基础 | services/providers/ocr.py | 已实现（Qwen3-VL-8B，取合计金额、只生成一条草稿） |
| SRS-3.1.0 | 账单查询改删与分类管理 | 基础 | api/srs2_3_bookkeeping/bills.py·categories.py | 已实现 |
| SRS-4.1.0 | 资产总额管理 | 基础 | services/srs4_assets/assets.py | 已实现 |
| SRS-4.2.0 | 生活费周期管理 | 基础 | services/srs4_assets/assets.py·api/srs1_identity/profile.py | 已实现 |
| SRS-5.1.0 | 预算设置 | 基础 | api/srs5_budget/budgets.py·models/srs5_budget/budget.py | 已实现 |
| SRS-5.2.0 | 预算预警与超支预测 | 基础 | services/srs5_budget/budgets.py·services/notify.py | 已实现 |
| SRS-6.1.0 | 消费数据分析 | 基础 | api/srs6_reports/analytics.py·pages/srs6_reports/Analytics | 已实现 |
| SRS-6.2.0 | 月度/学期报告 | 基础 | services/srs6_reports/reports.py | 已实现 |
| SRS-6.3.0 | 报告导出PDF | 扩展 | services/srs6_reports/reports.py（reportlab） | 已实现 |
| SRS-6.4.0 | 历史报告查看与下载 | 扩展 | api/srs6_reports/reports.py | 已实现 |
| SRS-7.1.0 | AI财务助手 | 基础 | services/srs7_ai/ai_advice.py·providers/llm.py·models/srs7_ai/chat.py | 已实现（GLM-5.3-Flash，关键依据与数字校验均用系统真实值；会话历史按账号存服务端，多设备同步） |
| SRS-8.1.0 | 储蓄目标管理 | 基础 | api/srs8_goals/goals.py·models/srs8_goals/goal.py | 已实现 |
| SRS-8.2.0 | 查看储蓄目标进度 | 基础 | services/srs8_goals/goals.py | 已实现 |
| SRS-9.1.0 | 异常消费提醒 | 基础 | services/srs9_alerts/anomalies.py·services/notify.py | 已实现 |

## 跨模块共享层

- 后端core：config配置、security令牌与密码、deps依赖注入、money金额换算、timeutil时间、errors错误、ratelimit限流，服务全部需求。
- 后端db：session数据库会话与Base，被全部models继承。
- 后端横切服务：services/notify.py通知中心、services/providers外部AI适配（llm/speech/ocr/mail/http_retry）。
- 前端通用：src/components通用组件、src/auth全局状态、src/api接口封装、src/utils工具，被全部页面复用。

## 兼容处理

api/__init__.py、services/__init__.py、models/__init__.py、schemas/__init__.py统一重导出所有模块，并把移动后的模块注册到旧路径别名（如app.models.user、app.schemas.auth），因此main.py的路由挂载、Alembic的models注册、测试与既有import均无需改动。

## 运维脚本

- scripts/backup.py：pg_dump逻辑备份，保留最近N天，配合cron每日执行。
