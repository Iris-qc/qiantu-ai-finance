// App 内更新：比对 versionCode、下载 APK、调起系统安装器。
// 只在原生 App 中生效，网页端由浏览器/PWA 自行更新，不做提示。
import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'

import { api } from '../api/client'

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

/** 检查更新：非 App 环境、接口失败或已是最新都返回 null（不打扰用户）。 */
export async function checkForUpdate(): Promise<UpdateCandidate | null> {
  if (!isNativeApp()) return null
  const latest = await api.get<LatestAppInfo>('/app/latest')
  if (!latest.download_url || latest.version_code <= 0) return null
  const current = await getCurrentVersion()
  if (latest.version_code <= current.code) return null
  return { latest, currentCode: current.code, currentName: current.name }
}

/** 通用检查：把错误也当成"无更新"，仅手动检查时才需要区分。 */
export async function checkForUpdateStrict(): Promise<UpdateCandidate | null> {
  if (!isNativeApp()) throw new Error('仅 App 内支持检查更新')
  const latest = await api.get<LatestAppInfo>('/app/latest')
  if (!latest.download_url || latest.version_code <= 0) return null
  const current = await getCurrentVersion()
  if (latest.version_code <= current.code) return null
  return { latest, currentCode: current.code, currentName: current.name }
}

/**
 * 下载并调起安装。onProgress 收到 0~1，服务端未返回长度时为 -1。
 * 未授予"安装未知应用"权限时抛出 NeedInstallPermissionError。
 */
export async function downloadAndInstall(
  latest: LatestAppInfo,
  onProgress?: (ratio: number) => void,
): Promise<void> {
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
