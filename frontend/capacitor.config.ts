import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.csaifm.qiantu',
  appName: '钱途',
  webDir: 'dist',
  // 线上环境：App 直接加载阿里云 ECS 上的页面，前端 /api 相对路径随之指向同一台服务器。
  // 服务器为公网 IP 且暂未配置域名与 HTTPS，因此允许明文 HTTP。
  server: {
    url: 'http://8.156.42.82:5173',
    cleartext: true
  }
};

export default config;
