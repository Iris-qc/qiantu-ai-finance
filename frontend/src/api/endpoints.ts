// 后端接口的一一映射（见 backend/app/api/）
import { api } from './client'
import type {
  AccountKind, AccountOut, AdviceOut, BillListOut, BillOut, BudgetOverviewOut, CategoryOut, CategoryStatsOut,
  ChatSessionDetail, ChatSessionSummary,
  DraftConfirmOut, GoalListOut, GoalOut, NlParseOut, NotificationListOut, NotificationOut,
  OcrParseOut, ProfileOut, ReportListOut, ReportOut, ReportPeriodsOut, SpeechParseOut,
  SummaryOut, TokenOut, TransferOut, TrendOut, UserOut,
} from './types'

// —— 认证 ——
export const authApi = {
  register: (body: { username: string; password: string; email: string; code: string }) =>
    api.post<TokenOut>('/auth/register', body),
  checkAvailability: (query: { username?: string; email?: string }) =>
    api.get<{ username_available: boolean | null; email_available: boolean | null }>(
      '/auth/availability', query),
  login: (body: { username: string; password: string }) =>
    api.post<TokenOut>('/auth/login', body),
  sendCode: (email: string, purpose: 'register' | 'login' | 'bind') =>
    api.post<{ message: string; dev_mode?: boolean; dev_code?: string }>(
      '/auth/email-code/request', { email, purpose }),
  loginByCode: (body: { email: string; code: string }) =>
    api.post<TokenOut>('/auth/email-code/login', body),
  me: () => api.get<UserOut>('/auth/me'),
  requestReset: (email: string) =>
    api.post<{ message: string; dev_mode?: boolean; dev_code?: string }>(
      '/auth/password-reset/request', { email }),
  confirmReset: (body: { email: string; code: string; new_password: string }) =>
    api.post<{ message: string }>('/auth/password-reset/confirm', body),
}

// —— 资产账户 ——
export const accountApi = {
  list: () => api.get<AccountOut[]>('/accounts'),
  create: (body: { name: string; kind: AccountKind; initial_cents: number; target_cents?: number | null; deadline?: string | null; note?: string | null }) =>
    api.post<AccountOut>('/accounts', body),
  update: (id: number, body: Partial<{ name: string; kind: AccountKind; initial_cents: number; target_cents: number | null; deadline: string | null; note: string | null; sort_order: number }>) =>
    api.patch<AccountOut>(`/accounts/${id}`, body),
  remove: (id: number) => api.delete(`/accounts/${id}`),
  transfer: (body: { from_account_id: number; to_account_id: number; amount_cents: number; occurred_at?: string; note?: string }) =>
    api.post<TransferOut>('/accounts/transfer', body),
  transfers: () => api.get<TransferOut[]>('/accounts/transfers'),
}

// —— 档案 ——
export const profileApi = {
  get: () => api.get<ProfileOut>('/profile'),
  init: (body: { initial_assets_cents: number; allowance_cents: number; allowance_day: number }) =>
    api.put<ProfileOut>('/profile/init', body),
  update: (body: { allowance_cents: number; allowance_day: number }) =>
    api.put<ProfileOut>('/profile', body),
  calibrate: (body: { actual_assets_cents: number }) =>
    api.post<ProfileOut>('/profile/calibrate', body),
  bindEmail: (body: { email: string; code: string }) =>
    api.put<{ message: string }>('/profile/email', body),
  updateAvatar: (avatarUrl: string | null) =>
    api.put<UserOut>('/profile/avatar', { avatar_url: avatarUrl }),
}

// —— 分类 ——
export const categoryApi = {
  list: () => api.get<CategoryOut[]>('/categories'),
  create: (body: { name: string; kind: 'income' | 'expense' }) =>
    api.post<CategoryOut>('/categories', body),
  rename: (id: number, body: { name: string; kind: 'income' | 'expense' }) =>
    api.patch<CategoryOut>(`/categories/${id}`, body),
  remove: (id: number) => api.delete<void>(`/categories/${id}`),
}

// —— 账单 ——
export interface BillQuery {
  bill_type?: string
  category_id?: number
  start?: string
  end?: string
  keyword?: string
  page?: number
  page_size?: number
  sort?: 'asc' | 'desc'
}

export const billApi = {
  list: (q?: BillQuery) => api.get<BillListOut>('/bills', q as Record<string, string | number | undefined>),
  get: (id: number) => api.get<BillOut>(`/bills/${id}`),
  create: (body: {
    bill_type: 'income' | 'expense'; amount_cents: number; category_id: number
    occurred_at?: string | null; note?: string | null
  }) => api.post<BillOut>('/bills', body),
  update: (id: number, body: {
    bill_type?: string; amount_cents?: number; category_id?: number
    occurred_at?: string | null; note?: string | null
  }) => api.patch<BillOut>(`/bills/${id}`, body),
  remove: (id: number) => api.delete<void>(`/bills/${id}`),
}

// —— 预算 ——
export const budgetApi = {
  overview: (month?: string) => api.get<BudgetOverviewOut>('/budgets', { month }),
  upsert: (body: {
    month: string; scope: 'total' | 'category'; category_id?: number | null
    amount_cents: number; threshold_percent?: number
  }) => api.put<BudgetOverviewOut>('/budgets', body),
  remove: (id: number) => api.delete<void>(`/budgets/${id}`),
}

// —— 分析 ——
export const analyticsApi = {
  trend: (granularity: 'day' | 'week' | 'month', start?: string, end?: string) =>
    api.get<TrendOut>('/analytics/trend', { granularity, start, end }),
  categories: (start?: string, end?: string) =>
    api.get<CategoryStatsOut>('/analytics/categories', { start, end }),
  summary: (start?: string, end?: string) =>
    api.get<SummaryOut>('/analytics/summary', { start, end }),
}

// —— 目标 ——
export const goalApi = {
  list: () => api.get<GoalListOut>('/goals'),
  create: (body: {
    name: string; target_cents: number; current_cents?: number; deadline: string; note?: string
  }) => api.post<GoalOut>('/goals', body),
  update: (id: number, body: {
    name?: string; target_cents?: number; current_cents?: number; deadline?: string; note?: string | null
  }) => api.patch<GoalOut>(`/goals/${id}`, body),
  remove: (id: number) => api.delete<void>(`/goals/${id}`),
}

// —— 提醒 ——
export interface NotificationQuery {
  unread_only?: boolean
  kind?: string
  page?: number
  page_size?: number
}

export const notificationApi = {
  list: (q?: NotificationQuery) =>
    api.get<NotificationListOut>('/notifications', q as Record<string, string | number | boolean | undefined>),
  unreadCount: () => api.get<{ count: number }>('/notifications/unread-count'),
  markRead: (id: number) => api.post<NotificationOut>(`/notifications/${id}/read`),
  markAllRead: () => api.post<{ updated: number; message: string }>('/notifications/read-all'),
  remove: (id: number) => api.delete<{ deleted: number; message: string }>(`/notifications/${id}`),
  removeBatch: (ids: number[]) =>
    api.post<{ deleted: number; message: string }>('/notifications/delete-batch', { ids }),
}

// —— 报告 ——
export const reportApi = {
  periods: () => api.get<ReportPeriodsOut>('/reports/periods'),
  generate: (body: { report_type: 'monthly' | 'semester' | 'annual' | 'custom'; period_start?: string; period_end?: string }) =>
    api.post<ReportOut>('/reports/generate', body),
  list: () => api.get<ReportListOut>('/reports'),
  get: (id: number) => api.get<ReportOut>(`/reports/${id}`),
  remove: (id: number) => api.delete<void>(`/reports/${id}`),
}

// —— AI ——
export const aiApi = {
  parseNl: (text: string) => api.post<NlParseOut>('/ai/drafts/nl', { text }),
  parseSpeech: (file: File) => api.upload<SpeechParseOut>('/ai/drafts/speech', file),
  parseImage: (file: File) => api.upload<OcrParseOut>('/ai/drafts/image', file),
  confirm: (body: { source: 'nlp' | 'voice' | 'ocr'; items: unknown[] }) =>
    api.post<DraftConfirmOut>('/ai/drafts/confirm', body),
  advice: (question: string, sessionId?: number) =>
    api.post<AdviceOut>('/ai/advice', { question, session_id: sessionId ?? null }),
  // 消费建议历史（服务端按账号存，换设备同步）
  adviceSessions: () => api.get<ChatSessionSummary[]>('/ai/advice/sessions'),
  adviceSession: (id: number) => api.get<ChatSessionDetail>(`/ai/advice/sessions/${id}`),
  createAdviceSession: () => api.post<ChatSessionSummary>('/ai/advice/sessions', {}),
  deleteAdviceSession: (id: number) => api.delete<void>(`/ai/advice/sessions/${id}`),
  importAdviceSession: (body: {
    title?: string | null
    messages: {
      role: 'user' | 'bot'; text: string
      basis?: { label: string; value: string }[] | null
      warnings?: string[] | null; disclaimer?: string | null; mode?: string | null
    }[]
  }) => api.post<ChatSessionSummary>('/ai/advice/sessions/import', body),
}
