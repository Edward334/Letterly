# Letterly / Sage

Sage 是一个可部署在 VPS 上的邮件 AI 助手产品，使用 Cloud-Mail 收发邮件、QQ Bot 做通知和人工确认，并提供 Material 3 风格 Web UI。Gateway、SQLite 持久化、策略引擎、模型故障切换、定时任务和管理员控制台均包含在本仓库中。

## 本地运行

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:5173`。开发环境使用 Vite 5173 端口并代理 `/api` 到 Gateway 8787；生产环境不需要 5173，Gateway 会同时托管 Web UI 和 API，只使用一个本地端口 `127.0.0.1:8787`。

生产环境复制 `.env.example` 为 `.env`，设置 Cloud-Mail、QQ Bot 和至少一个 OpenAI-compatible provider 的凭据，并将 `SAGE_DEMO=false`。真实密钥只放在服务端环境变量或 VPS secret store，不要写入前端、Git 或日志。

## 业务规则

- 仅处理服务首次启动时间之后收到的 `sage@astryn.top` 新邮件。
- 普通小事可自动回复；回复必须明确 Sage 是苍宿影的 AI 助手，不能代表本人承诺或确认时间。
- 中等事项先通知用户，Sage 可以发送不构成承诺的临时回复；无法可靠处理时等待用户输入。
- 约时间、承诺、付款、账号安全、法律、隐私、争议、未知附件和大于 10 MB 的附件必须进入确认队列。
- 大于 10 MB 的附件不会下载、读取或解析；先回复对方需要苍宿影确认，并生成确认 ID。
- 每个待办都有不可猜测的 `SAGE-XXXXXXXXXX` ID。用户可用 ID 查看邮件内容、批准发送、拒绝并说明原因，或补充信息让 Sage 继续处理。
- 同一发件人同一线程保留完整邮件上下文，线程之间严格隔离。
- 每日小结时间及时区可在 Web UI 设置，默认 `21:30 Asia/Shanghai`；没有邮件也会发送零邮件小结。
- LLM provider 按优先级调用，仅在超时、限流、5xx 等可重试故障时切换；所有 provider 不可用时不会自动发信。

## Cloud-Mail 接入

Gateway 当前包含客户端包 `@letterly/cloud-mail-client`：

- 收件：`POST /api/public/emailList`，`type=0`，分页，`full=1`。
- 回复：`POST /api/email/send`，`sendType=reply`，携带原邮件 `emailId`。

实现真实轮询 worker 时必须保存启动时间、分页游标、`emailId` 去重键和邮件哈希；Cloud-Mail 转发只能作为触发信号，API 轮询作为事实源和补偿机制。

## QQ 接入

`@letterly/qq-bot-client` 封装了 access token 缓存刷新和 `POST https://api.sgroup.qq.com/v2/users/{user_openid}/messages` C2C 发送。用户首次必须主动私聊 Bot 完成好友关系和一次性绑定，服务端只接受白名单 `openid` 的控制命令。QQ 主动单聊有关系级频控和好友关系要求，因此 Web UI 待办队列是强制兜底。

## VPS 部署

要求 Node 24+、pnpm、Cloudflare Tunnel 和一个专用系统用户。Node 24 用于内置 `node:sqlite`，无需额外原生数据库依赖。生产环境不需要在国内 VPS 上绑定域名，也不需要安装 Nginx；Gateway 在同一个 8787 端口托管 Web UI、API 和 QQ 回调。

```bash
sudo useradd --system --home /opt/letterly --shell /usr/sbin/nologin sage
sudo install -d -o sage -g sage -m 750 /opt/letterly/data
sudo -u sage git clone https://github.com/Edward334/Letterly /opt/letterly
cd /opt/letterly
pnpm install --prod=false
pnpm build
sudo cp .env.example /opt/letterly/.env
sudo chown sage:sage /opt/letterly/.env
sudo chmod 600 /opt/letterly/.env
```

编辑 `.env` 设置 Cloud-Mail、QQ Bot 和 QQ Webhook Secret。生产启动时若没有 `SAGE_ADMIN_PASSWORD_HASH`，服务日志会只输出一次 setup token；打开 Web UI 完成初始化后，该 token 会从 `.env` 清除。模型服务商、API Key、优先级和超时在 Web UI 的“AI 服务商”表单中配置，不需要手工维护 provider 配置。默认系统提示词、正式回复提示词和临时回复提示词也可在 Web UI 设置，服务端始终追加不可关闭的安全策略。不要把 setup token、API key 或密码提交到 Git。

```bash
sudo cp deploy/sage-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-gateway
sudo journalctl -u sage-gateway -f
```

### 单端口 Cloudflare Tunnel 部署

生产环境只需要 Sage Gateway 的 `8787` 端口。Gateway 会从 `apps/web/dist` 托管 Web UI，并在同一个端口提供 `/api/*`，因此浏览器、API 和 QQ 回调共用一个公网 HTTPS 地址：

```text
浏览器 / QQ Bot -> https://sage.example.com
                 -> Cloudflare Tunnel
                 -> 127.0.0.1:8787
                 -> Sage Web UI + API + QQ Webhook
```

VPS 不需要绑定域名，也不需要把 8787 暴露到公网：

```bash
sudo apt-get update
sudo apt-get install -y curl ca-certificates
# 按 Cloudflare 官方方式安装 cloudflared
sudo install -d -m 700 /etc/cloudflared
cloudflared tunnel login
cloudflared tunnel create sage
cloudflared tunnel route dns sage sage.example.com
sudo cp deploy/cloudflared.yml.example /etc/cloudflared/config.yml
sudo sed -i "s/YOUR_TUNNEL_ID/实际 tunnel id/g; s/sage.example.com/实际域名/g" /etc/cloudflared/config.yml
sudo cp deploy/cloudflared.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared
```

`.env` 的关键生产配置：

```env
PORT=8787
SAGE_HOST=127.0.0.1
SAGE_WEB_ROOT=/opt/letterly/apps/web/dist
SAGE_CORS_ORIGIN=https://sage.example.com
SAGE_COOKIE_SECURE=true
```

启用 Sage：

```bash
sudo cp deploy/sage-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-gateway
curl -fsS http://127.0.0.1:8787/api/health
```

公网访问地址：`https://sage.example.com`。
QQ 开放平台回调地址：`https://sage.example.com/api/qq/events`。事件签名密钥填入 `QQ_EVENT_SECRET`，并订阅 `C2C_MESSAGE_CREATE`。QQ 回调握手使用 `op=13`，普通事件使用官方 Ed25519 签名校验。

`deploy/nginx.conf` 作为可选的传统反代方案保留，不使用 Tunnel 时才需要它。

首次进入 Web UI：

1. 从 `journalctl -u sage-gateway` 获取 setup token。
2. 输入 setup token 和至少 12 位管理员密码完成初始化。
3. 在设置页填写 Cloud-Mail、QQ 用户 OpenID，并在“AI 服务商”区域逐项添加 Base URL、模型、API Key、优先级和超时；提示词也在同页配置。
4. 在设置页生成 QQ 绑定码，用你的个人 QQ 主动私聊 Bot：`bind 绑定码`。
5. 先保持低风险自动回复关闭或使用小额度观察；确认 Cloud-Mail 发信、QQ 通知、定时小结和备份均正常后再开启。

`.env` 由已认证管理员在设置页服务端原子写入，敏感字段只显示“已设置”。修改管理员密码后重新登录。服务进程只监听本机，所有公网访问由 Cloudflare Tunnel HTTPS 终止。

## 备份与恢复

使用 `deploy/backup.sh` 对 SQLite 做一致性快照，建议配置每日 systemd timer：

```bash
sudo install -m 750 deploy/backup.sh /usr/local/sbin/sage-backup
sudo APP_DIR=/opt/letterly BACKUP_DIR=/var/backups/sage /usr/local/sbin/sage-backup
```

恢复前停止服务，将选定快照复制为 `/opt/letterly/data/sage.sqlite`，保留权限为 `sage:sage`、`640`，再启动服务并访问 `/api/health`、收件箱和审计页验证。恢复操作需要记录在运维审计中。
