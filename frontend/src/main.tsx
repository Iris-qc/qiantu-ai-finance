import React from 'react'
import ReactDOM from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import App from './App'
import { initTheme } from './utils/theme'
import './styles/global.css'

initTheme()

// 仅浏览器环境注册 PWA Service Worker：
// App 内资源本身已随安装包更新，注册 SW 反而会缓存旧页面，导致重装后仍显示旧版本。
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      console.warn('Service Worker 注册失败：', err)
    })
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
