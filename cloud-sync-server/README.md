# Magic Download 阿里云 Cookie 私有云同步服务端

超轻量、零第三方依赖（仅需 Node.js 18+）的私人 Cookie 中转服务，供电脑端自动推送、手机端启动时静默拉取 `cookies.txt`。

- 身份校验：`X-Sync-Token` 常量时间比对
- 端到端加密：**AES-256-GCM**（密钥由 `Token` 派生，即使暂时用 HTTP 公网 IP 也不会明文传输 Cookies）
- 增量更新：支持 `ETag / If-None-Match`，无变更时直接返回 `304 Not Modified`

---

## 一、生成高强度同步密钥 (Token)

在服务器或本地终端生成随机密钥（不少于 12 位，建议 32 位以上）：

```bash
openssl rand -hex 24
```

---

## 二、部署到阿里云 ECS / 轻量应用服务器

### 方式 A：Docker Compose 一键部署（推荐）

1. 将本目录 `cloud-sync-server` 上传到服务器（例如 `/opt/magic-cookie-sync`）。
2. 复制环境变量并填入你生成的随机密钥：
   ```bash
   cd /opt/magic-cookie-sync
   cp .env.example .env
   nano .env   # 修改 SYNC_TOKEN=...
   ```
3. 启动容器：
   ```bash
   docker compose up -d --build
   ```

### 方式 B：直接 Node.js + systemd 常驻运行

1. 确保服务器已安装 Node.js 18+（`node -v`）。
2. 将文件放到 `/opt/magic-cookie-sync/`，修改 `magic-cookie-sync.service` 中的 `SYNC_TOKEN=...`。
3. 注册并启动服务：
   ```bash
   sudo cp /opt/magic-cookie-sync/magic-cookie-sync.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now magic-cookie-sync
   sudo systemctl status magic-cookie-sync
   ```

---

## 三、放行端口与验证

1. 在阿里云控制台 **安全组 / 防火墙** 放行 TCP `8787` 端口（若搭配 Nginx HTTPS 反代则只需放行 `443`）。
2. 本机验证服务健康状态：
   ```bash
   curl http://你的阿里云IP:8787/api/health
   # 返回 {"ok":true,"service":"magic-download-cookie-sync",...} 即表示部署成功
   ```
3. （推荐）如果有域名与 SSL 证书，可参考 [nginx-https.conf.example](nginx-https.conf.example) 配置 HTTPS 反代。

---

## 四、客户端配置

- **电脑桌面端**：设置 → **阿里云 Cookie 云同步** → 填入地址与密钥 → 开启「导入/同步后自动推送」。以后浏览器扩展更新 Cookie 后会自动加密推上阿里云。
- **安卓手机端**：设置 → **云端 Cookie 自动同步** → 填入相同地址与密钥 → 开启「启动时自动从云端同步」。每次打开 App 会自动对比版本号拉取最新 Cookies；也可通过 [cloud-sync.local.properties.example](../android/cloud-sync.local.properties.example) 在本地编译 APK 时直接把你的私有地址和密钥预置进安装包。
