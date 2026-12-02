import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { initTheme } from './utils/theme'
import './styles/global.css'

initTheme()

// 仅生产环境注册 PWA Service Worker，开发环境不启用缓存
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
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
