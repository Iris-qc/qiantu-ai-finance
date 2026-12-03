// App 内更新：比对 versionCode、下载 APK、调起系统安装器。
// 只在原生 App 中生效，网页端由浏览器/PWA 自行更新，不做提示。
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

import { getToken } from '../api/client'

export interface LatestAppInfo {
  version_code: number
  version_name: string
  download_url: string
  notes: string
  force: boolean
}

export interface UpdateCandidate {
  latest: LatestAppInfo
  currentCode: number
  currentName: string
}

interface ApkInstallerPlugin {
  canInstall(): Promise<{ allowed: boolean }>
  openSettings(): Promise<void>
  install(options: { path: string }): Promise<void>
}

const ApkInstaller = registerPlugin<ApkInstallerPlugin>('ApkInstaller')

export class NeedInstallPermissionError extends Error {
  constructor() {
    super('需要允许安装应用')
    this.name = 'NeedInstallPermissionError'
  }
}

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform()
}

export async function getCurrentVersion(): Promise<{ code: number; name: string }> {
  const info = await App.getInfo()
  const code = Number.parseInt(info.build ?? '', 10)
  return { code: Number.isNaN(code) ? 0 : code, name: info.version ?? '' }
}

/**
 * 版本检查专用请求：不走统一 api 客户端。
 * 原因：/app/latest 是公开接口，带上失效 token 会被 401 拦截甚至触发自动登出，
 * 导致"检查更新失败"；这里用裸 fetch 并自带超时，错误能明确归类。
 */
async function fetchLatest(): Promise<LatestAppInfo> {
  const base = (import.meta.env.VITE_API_BASE || '/api').replace(/\/+$/, '')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const headers: Record<string, string> = {}
    const token = getToken()
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(`${base}/app/latest`, { signal: controller.signal, headers })
    if (!res.ok) throw new Error(`服务器返回 ${res.status}，请稍后重试`)
    const data = (await res.json()) as LatestAppInfo
    if (!data || typeof data.version_code !== 'number') throw new Error('版本信息格式错误，请稍后重试')
    return data
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new Error('检查更新超时，请检查网络后重试')
    }
    if (e instanceof TypeError) throw new Error('无法连接服务器，请检查网络后重试')
    throw e
  } finally {
    clearTimeout(timer)
  }
}

/** 检查更新：非 App 环境返回 null；网络/服务异常会抛出可展示的具体错误。 */
export async function checkForUpdate(): Promise<UpdateCandidate | null> {
  if (!isNativeApp()) return null
  const latest = await fetchLatest()
  if (!latest.download_url || latest.version_code <= 0) return null
  const current = await getCurrentVersion()
  if (latest.version_code <= current.code) return null
  return { latest, currentCode: current.code, currentName: current.name }
}

/** 手动检查：与自动检查同一套逻辑，错误一律向上抛给调用方展示。 */
export async function checkForUpdateStrict(): Promise<UpdateCandidate | null> {
  return checkForUpdate()
}

/**
 * 下载并调起安装。onProgress 收到 0~1，服务端未返回长度时为 -1。
 * 未授予"安装未知应用"权限时抛出 NeedInstallPermissionError。
 */
export async function downloadAndInstall(
  latest: LatestAppInfo,
  onProgress?: (ratio: number) => void,
): Promise<void> {
  if (!latest.download_url) throw new Error('下载地址无效，请稍后重试')
  const filename = `qiantu-${latest.version_name || latest.version_code}.apk`

  const permission = await ApkInstaller.canInstall()
  if (!permission.allowed) throw new NeedInstallPermissionError()

  try {
    await Filesystem.deleteFile({ path: filename, directory: Directory.Cache })
  } catch {
    // 首次下载时文件不存在，忽略
  }

  const progressListener = await Filesystem.addListener('progress', (status) => {
    if (!onProgress) return
    onProgress(status.contentLength > 0 ? Math.min(status.bytes / status.contentLength, 1) : -1)
  })

  let result
  try {
    result = await Filesystem.downloadFile({
      url: latest.download_url,
      path: filename,
      directory: Directory.Cache,
      progress: true,
    })
  } catch (e) {
    throw new Error(`下载失败（${e instanceof Error ? e.message : '网络错误'}），请检查网络后重试`)
  } finally {
    await progressListener.remove()
  }

  const uri =
    result.path ?? (await Filesystem.getUri({ path: filename, directory: Directory.Cache })).uri

  await ApkInstaller.install({ path: uri })
}

/** 跳转系统「安装未知应用」授权页。 */
export async function openInstallPermissionSettings(): Promise<void> {
  await ApkInstaller.openSettings()
}
