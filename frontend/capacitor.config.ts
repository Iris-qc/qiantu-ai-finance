import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.csaifm.qiantu',
  appName: '钱途',
  webDir: 'dist'
  // 部署到公网后，打开下面这段并填入正式 HTTPS 地址，App 会直接加载线上页面，
  // 前端的 /api 相对路径就会指向同一台服务器。未填时 App 只能加载本地打包的页面，
  // 而本地页面请求的 /api 在手机上无效。
  // server: {
  //   url: 'https://你的域名',
  //   cleartext: false
  // }
};

export default config;
