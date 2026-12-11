// 主题偏好：system 跟随系统，light / dark 手动指定；配色独立选择。
// 通过 <html data-theme> / <html data-palette> 驱动 CSS 变量；图表监听 csaifm:theme 事件重绘。
export type ThemeMode = 'system' | 'light' | 'dark'
export type ThemePalette = 'candy' | 'mint' | 'sky' | 'lavender' | 'peach'

export const THEME_STORAGE_KEY = 'csaifm-theme'
export const PALETTE_STORAGE_KEY = 'csaifm-palette'
export const THEME_EVENT = 'csaifm:theme'

export const THEME_PALETTES: { id: ThemePalette; label: string; color: string }[] = [
  { id: 'candy', label: '糖果粉', color: '#e8588f' },
  { id: 'mint', label: '薄荷绿', color: '#14a98a' },
  { id: 'sky', label: '晴空蓝', color: '#3b82f6' },
  { id: 'lavender', label: '薰衣草', color: '#8b5cf6' },
  { id: 'peach', label: '蜜桃橙', color: '#f97316' },
]

export function getStoredTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved
  } catch {
    /* 隐私模式下 localStorage 可能不可用 */
  }
  return 'system'
}

export function getStoredPalette(): ThemePalette {
  try {
    const saved = localStorage.getItem(PALETTE_STORAGE_KEY)
    if (THEME_PALETTES.some((p) => p.id === saved)) return saved as ThemePalette
  } catch {
    /* 隐私模式下 localStorage 可能不可用 */
  }
  return 'candy'
}

export function applyTheme(mode: ThemeMode) {
  const root = document.documentElement
  if (mode === 'light' || mode === 'dark') {
    root.dataset.theme = mode
  } else {
    delete root.dataset.theme
  }
  try {
    if (mode === 'system') localStorage.removeItem(THEME_STORAGE_KEY)
    else localStorage.setItem(THEME_STORAGE_KEY, mode)
  } catch {
    /* 存不下就只在本次会话生效 */
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: mode }))
}

export function applyPalette(palette: ThemePalette) {
  document.documentElement.dataset.palette = palette
  try {
    localStorage.setItem(PALETTE_STORAGE_KEY, palette)
  } catch {
    /* 存不下就只在本次会话生效 */
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: getStoredTheme() }))
}

/** 在 React 挂载前执行，避免首屏闪烁 */
export function initTheme() {
  const mode = getStoredTheme()
  if (mode === 'light' || mode === 'dark') {
    document.documentElement.dataset.theme = mode
  }
  document.documentElement.dataset.palette = getStoredPalette()
}
