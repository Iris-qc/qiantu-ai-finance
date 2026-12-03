import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.csaifm.qiantu',
  appName: '钱途',
  webDir: 'dist',
  // App 内嵌前端包，页面由 WebView 以 https://localhost 提供，属于安全上下文，
  // 麦克风（navigator.mediaDevices）、剪贴板等 Web API 才可用。
  // 如果改成远程加载 http:// 页面，这些 API 会被 WebView 直接禁用。
  server: {
    androidScheme: 'https'
  },
  android: {
    // 页面是 https://localhost，接口是公网 http://，需显式放行混合内容
    allowMixedContent: true
  }
};

export default config;
