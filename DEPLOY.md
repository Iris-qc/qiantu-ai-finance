# 部署到Railway(后端+数据库)+Vercel(前端)

30天课程演示方案:Railway用免费试用($5额度,30天)跑后端与PostgreSQL;Vercel永久免费跑前端静态站点。前端构建时把API地址指向后端域名,后端CORS放行前端域名。

## 一、Railway部署后端

1. 打开 railway.com,用GitHub账号登录,新建Project → Empty Project。
2. 项目内点New → Database → PostgreSQL,等待创建完成。
3. 点New → GitHub Repo,选择`Iris-qc/qiantu-ai-finance`,授权后添加。
4. 进入刚添加的后端服务 → Settings:
   - Root Directory填`backend`(仓库是前后端同仓,必须指定)
   - 已提供`backend/railway.json`,Start Command自动读取(迁移+种子数据+uvicorn,监听`$PORT`)
5. 后端服务 → Variables,添加:

| 变量 | 值 | 说明 |
|---|---|---|
| DATABASE_URL | 点`+ New Variable`→`Add Reference`→选PostgreSQL服务的`DATABASE_URL` | 自动注入,无需手填;代码已适配`postgresql://` |
| JWT_SECRET | 一串随机长字符串(≥32位) | 示例:`openssl rand -hex 32`生成 |
| CORS_ORIGINS | 第二步Vercel前端域名,如`https://qiantu.vercel.app` | 多个用逗号分隔 |
| AI_MODE | `auto` | 不配外部AI则自动走演示模式 |
| SPEECH_API_BASE_URL | `https://api.siliconflow.cn/v1` | 语音转写(可选) |
| SPEECH_API_KEY | 硅基流动Key | 可选,不配则语音接口返回未配置 |
| SPEECH_MODEL | `FunAudioLLM/SenseVoiceSmall` | 免费模型 |
| SMTP_HOST | `smtp.163.com` | 找回密码(可选) |
| SMTP_PORT | `465` | |
| SMTP_USER | `qiantu_ai2026@163.com` | |
| SMTP_PASSWORD | 163授权码 | 只填Railway后台,不进代码 |
| SMTP_FROM | `qiantu_ai2026@163.com` | |
| RATE_LIMIT_PER_MINUTE | `120` | 可留空用默认 |

6. Settings → Networking → Generate Domain,生成`https://xxx.up.railway.app`,复制备用(这就是后端域名)。
7. 确认部署成功:访问`https://xxx.up.railway.app/healthz`返回`{"status":"ok"...}`;访问`/docs`能看到接口文档。

注意:密钥只在Railway后台填,不要写进仓库。`.env`已被gitignore,不会上传。

## 二、Vercel部署前端

1. 打开 vercel.com,用GitHub账号登录,Import Project,选同一仓库。
2. 配置:
   - Root Directory填`frontend`
   - Framework Preset选Vite
   - Build Command `npm run build`,Output Directory `dist`(一般自动识别)
3. Environment Variables添加一条:
   - Name:`VITE_API_BASE`
   - Value:`https://xxx.up.railway.app/api`(第一步的后端域名+`/api`)
4. Deploy。完成后得到前端域名`https://xxx.vercel.app`。
5. 回到Railway后端Variables,把`CORS_ORIGINS`改成这个Vercel域名,保存触发重启。
6. 打开Vercel前端域名,用演示账号`demo`/`Demo123456`登录验证。

前端代码已支持:`client.ts`读取`VITE_API_BASE`,未设置时用`/api`(本地开发走vite代理)。

## 三、APK连接线上(可选)

部署完成后,编辑`frontend/capacitor.config.ts`,把server配置注释打开:

```
server: {
  url: 'https://xxx.vercel.app',
  cleartext: false
}
```

然后重新构建并打包:

```
cd frontend
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
```

新APK在`android/app/build/outputs/apk/debug/app-debug.apk`,手机联网即可访问线上数据。

## 四、费用与注意

- Railway 30天试用$5额度,按实际用量扣。后端+小数据库通常够用;额度用完服务会停,演示前确认余额。
- Vercel Hobby永久免费,仅个人非商用,课程演示符合。
- 每次`git push`到main,Railway和Vercel都会自动重新部署,改代码无需手动上传。
- PDF导出写在容器内`/app/exports`,容器重启会清空,演示够用;长期保存需挂持久化卷。
- 境外节点国内访问不稳定,答辩现场提前用现场网络实测,并保留本地`docker compose up`作为备用演示。
