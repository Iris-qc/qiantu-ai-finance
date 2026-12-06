// 统一 API 客户端：携带 token、错误格式归一化、401 自动登出
import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import type { ApiErrorBody } from './types'

const API_BASE = import.meta.env.VITE_API_BASE || '/api'
const TOKEN_KEY = 'csaifm_token'

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export class ApiError extends Error {
  code: string
  status: number
  fields?: Record<string, unknown>

  constructor(code: string, message: string, status: number, fields?: Record<string, unknown>) {
    super(message)
    this.code = code
    this.status = status
    this.fields = fields
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

type Query = Record<string, string | number | boolean | null | undefined>

function buildUrl(path: string, query?: Query): string {
  const url = `${API_BASE}${path}`
  if (!query) return url
  const qs = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v !== null && v !== undefined && v !== '') qs.set(k, String(v))
  }
  const s = qs.toString()
  return s ? `${url}?${s}` : url
}

async function parseError(res: Response): Promise<ApiError> {
  let body: ApiErrorBody | null = null
  try {
    body = (await res.json()) as ApiErrorBody
  } catch {
    // 非 JSON 响应
  }
  const code = body?.detail?.code || `HTTP_${res.status}`
  const message = body?.detail?.message || `请求失败（${res.status}）`
  return new ApiError(code, message, res.status, body?.detail?.fields)
}

/** 写操作成功后广播数据变更，资产/统计/通知等模块据此刷新，避免必须退出重进。 */
function notifyDataChanged(path: string, options: RequestInit): void {
  const method = (options.method || 'GET').toUpperCase()
  if (method === 'GET' || method === 'HEAD') return
  // 认证类接口不触发业务数据刷新（登录时会由 token 变化统一触发）
  if (path.startsWith('/auth/')) return
  window.dispatchEvent(new CustomEvent('csaifm:data-changed'))
}

export async function request<T>(path: string, options: RequestInit = {}, query?: Query): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) }
  if (!(options.body instanceof FormData)) headers['Content-Type'] = 'application/json'
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(buildUrl(path, query), { ...options, headers })
  if (res.status === 204) {
    notifyDataChanged(path, options)
    return undefined as T
  }
  if (!res.ok) {
    if (res.status === 401) {
      // token 失效/过期：清除并回到登录页
      setToken(null)
      window.dispatchEvent(new CustomEvent('csaifm:unauthorized'))
    }
    throw await parseError(res)
  }
  const data = (await res.json()) as T
  notifyDataChanged(path, options)
  return data
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>(path, { method: 'GET' }, query),
  post: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  put: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) =>
    request<T>(path, { method: 'PATCH', body: body === undefined ? undefined : JSON.stringify(body) }),
  delete: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
  upload: <T>(path: string, file: File, field = 'file') => {
    const fd = new FormData()
    fd.append(field, file)
    return request<T>(path, { method: 'POST', body: fd })
  },
}

/**
 * 下载 PDF（携带 token）。
 * saveOnly=true：原生端先写入手机「文档」目录（已落盘），再弹出分享面板；取消分享文件也已保存。网页端等同普通下载。
 * saveOnly=false：原生端只写缓存并调起系统分享面板，方便转发。
 */
export async function downloadPdf(path: string, filename: string, saveOnly = false): Promise<string> {
  const token = getToken()
  const res = await fetch(`${API_BASE}${path}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw await parseError(res)
  const blob = await res.blob()

  // Android WebView 不实现 a.download，走原生文件系统
  if (Capacitor.isNativePlatform()) {
    const base64 = await blobToBase64(blob)
    if (saveOnly) {
      // 先落到「文档」目录，再弹分享面板：即使用户取消分享，文件也已保存。
      const saved = await Filesystem.writeFile({
        path: filename,
        data: base64,
        directory: Directory.Documents,
        recursive: true,
      })
      try {
        await Share.share({
          title: filename,
          text: filename,
          url: saved.uri,
          dialogTitle: '已保存到文档，可继续分享',
        })
      } catch {
        // 用户取消分享会抛错，文件已保存，忽略即可。
      }
      return `文档/${filename}`
    }
    const saved = await Filesystem.writeFile({
      path: filename,
      data: base64,
      directory: Directory.Cache,
      recursive: true,
    })
    await Share.share({
      title: filename,
      text: filename,
      url: saved.uri,
      dialogTitle: '保存或分享 PDF',
    })
    return ''
  }

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
  return filename
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.onload = () => {
      const result = String(reader.result || '')
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.readAsDataURL(blob)
  })
}

