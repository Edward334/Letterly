# Sage 部署与本地测试指南

本文覆盖两种运行方式：

- 本地测试：使用演示数据和临时 SQLite，不连接真实 Cloud-Mail、QQ 或模型 provider。
- 生产部署：VPS 只运行 Sage Gateway 的 `8787` 端口，通过 Cloudflare Tunnel 对外提供 HTTPS 域名。

## 1. 本地测试

### 1.1 环境要求

- Node.js 24+
- pnpm

确认版本：

```bash
node --version
pnpm --version
```

### 1.2 安装并构建

在仓库根目录执行：

```bash
pnpm install
pnpm test
pnpm run build
pnpm run lint
```

### 1.3 启动单端口本地版本

下面的命令使用临时数据库和临时环境文件，不会修改项目中的 `.env` 或生产数据：

```bash
rm -f /tmp/sage-local.sqlite /tmp/sage-local.env
cat > /tmp/sage-local.env <<'EOF'
PORT=8901
SAGE_HOST=127.0.0.1
SAGE_WEB_ROOT=/absolute/path/to/Letterly/apps/web/dist
SAGE_DEMO=true
SAGE_DATA_FILE=/tmp/sage-local.sqlite
SAGE_ENV_FILE=/tmp/sage-local.env
SAGE_COOKIE_SECURE=false
SAGE_CORS_ORIGIN=http://127.0.0.1:8901
EOF

SAGE_ENV_FILE=/tmp/sage-local.env \
SAGE_DATA_FILE=/tmp/sage-local.sqlite \
SAGE_HOST=127.0.0.1 \
SAGE_WEB_ROOT="$PWD/apps/web/dist" \
PORT=8901 \
node apps/gateway/src/server.js
```

把 `/absolute/path/to/Letterly` 替换成仓库绝对路径。当前目录就在仓库根目录时，推荐直接使用上面的 `SAGE_WEB_ROOT="$PWD/apps/web/dist"` 启动方式。

打开：

```text
http://127.0.0.1:8901
```

本地演示包含：

- 收件箱演示邮件
- 待确认事项
- 确认 ID 查看邮件正文和草稿
- 补充信息、拒绝发送和批准发送界面
- 暂停/恢复自动回复
- 每日小结预览
- 设置页中的工作流设置
- 服务环境 `.env` 编辑界面
- QQ 绑定码界面

本地演示模式不会真正发送 Cloud-Mail 邮件或 QQ 消息，因为没有配置真实凭据。

### 1.4 本地 API 检查

另开终端执行：

```bash
curl -fsS http://127.0.0.1:8901/api/health
curl -fsS http://127.0.0.1:8901/api/mails
curl -fsS http://127.0.0.1:8901/api/summary
```

检查单端口静态文件：

```bash
curl -fsS http://127.0.0.1:8901/ | head
```

如果需要使用开发热更新模式：

```bash
pnpm dev
```

开发模式使用：

- Web UI：`http://localhost:5173`
- Gateway API：`http://localhost:8787`

正式验收单端口版本时，应使用前面的 `8901` 命令，因为它验证的是生产构建后的 Web UI 与 Gateway 合并运行方式。

## 2. 生产架构

推荐使用 Cloudflare Named Tunnel：

```text
浏览器 / QQ Bot
        |
https://sage.example.com
        |
Cloudflare Named Tunnel
        |
VPS 127.0.0.1:8787
        |
Sage Web UI + API + QQ Webhook
```

VPS 不需要绑定域名，不需要开放 `8787/tcp`，也不需要安装 Nginx。域名只需要托管在 Cloudflare。

## 3. VPS 安装

要求 Node.js 24+、pnpm、cloudflared。使用专用系统用户运行 Sage：

```bash
sudo useradd --system --home /opt/letterly --shell /usr/sbin/nologin sage
sudo install -d -o sage -g sage -m 750 /opt/letterly/data
sudo -u sage git clone https://github.com/Edward334/Letterly /opt/letterly
cd /opt/letterly
pnpm install --prod=false
pnpm run build
sudo cp .env.example /opt/letterly/.env
sudo chown sage:sage /opt/letterly/.env
sudo chmod 600 /opt/letterly/.env
```

`.env` 至少设置：

```env
PORT=8787
SAGE_HOST=127.0.0.1
SAGE_WEB_ROOT=/opt/letterly/apps/web/dist
SAGE_DATA_FILE=/opt/letterly/data/sage.sqlite
SAGE_ENV_FILE=/opt/letterly/.env
SAGE_DEMO=false
SAGE_COOKIE_SECURE=true
SAGE_CORS_ORIGIN=https://sage.example.com
SAGE_TIMEZONE=Asia/Shanghai
SAGE_SUMMARY_TIME=21:30
SAGE_POLL_INTERVAL_MS=60000
```

不要把真实 token、secret、密码或 provider API key 提交到 Git。

## 4. 启动 Sage

```bash
sudo cp /opt/letterly/deploy/sage-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-gateway
sudo systemctl status sage-gateway
curl -fsS http://127.0.0.1:8787/api/health
```

首次生产启动如果没有 `SAGE_ADMIN_PASSWORD_HASH`，日志中会打印一次 setup token：

```bash
sudo journalctl -u sage-gateway -n 100 --no-pager
```

打开公网 Web UI 后，输入 setup token 和至少 12 位管理员密码完成初始化。初始化成功后 setup token 会从 `.env` 清除。

## 5. 创建 Cloudflare Tunnel

在已经登录 Cloudflare 的环境执行：

```bash
cloudflared tunnel login
cloudflared tunnel create sage
cloudflared tunnel route dns sage sage.example.com
```

记录命令输出的 Tunnel ID，创建配置文件：

```bash
sudo install -d -m 700 /etc/cloudflared
sudo cp /opt/letterly/deploy/cloudflared.yml.example /etc/cloudflared/config.yml
```

编辑 `/etc/cloudflared/config.yml`：

```yaml
tunnel: YOUR_TUNNEL_ID
credentials-file: /etc/cloudflared/YOUR_TUNNEL_ID.json

ingress:
  - hostname: sage.example.com
    service: http://127.0.0.1:8787
  - service: http_status:404
```

复制 Tunnel 凭据并设置权限：

```bash
sudo cp ~/.cloudflared/YOUR_TUNNEL_ID.json /etc/cloudflared/YOUR_TUNNEL_ID.json
sudo chmod 600 /etc/cloudflared/YOUR_TUNNEL_ID.json
sudo cp /opt/letterly/deploy/cloudflared.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared
sudo systemctl status cloudflared
```

验证：

```bash
curl -I https://sage.example.com
```

公网地址：

```text
https://sage.example.com
```

## 6. Web UI 配置真实服务

首次登录后进入设置页，填写：

- Cloud-Mail 地址、token、account ID
- QQ App ID、App Secret、Webhook Secret、个人 QQ OpenID
- OpenAI-compatible provider JSON
- 邮件轮询间隔
- 每日小结时间和时区
- AI 身份、声明文案、说话风格和自动回复规则

设置页写入的是 VPS 上的 `/opt/letterly/.env`。敏感字段只显示“已设置”，留空不会覆盖原密钥；写入后会立即重载 Cloud-Mail、QQ 和 provider 连接器。

Provider 示例：

```json
[
  {
    "name": "primary",
    "baseUrl": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "apiKey": "primary-key",
    "priority": 1,
    "enabled": true,
    "timeoutMs": 45000
  },
  {
    "name": "backup",
    "baseUrl": "https://backup.example/v1",
    "model": "backup-model",
    "apiKey": "backup-key",
    "priority": 2,
    "enabled": true,
    "timeoutMs": 45000
  }
]
```

## 7. QQ Bot 配置

QQ 开放平台回调地址：

```text
https://sage.example.com/api/qq/events
```

订阅 `C2C_MESSAGE_CREATE`。设置页生成一次性绑定码后，使用个人 QQ 主动私聊 Bot：

```text
bind SAGE-绑定码
```

绑定后可以使用：

```text
view SAGE-XXXXXXXXXX
approve SAGE-XXXXXXXXXX
reject SAGE-XXXXXXXXXX 原因
info SAGE-XXXXXXXXXX 补充信息
pause
resume
status
```

QQ 回调握手使用 `op=13`，普通事件使用官方 Ed25519 签名校验。`QQ_EVENT_SECRET` 必须配置，否则生产回调会被拒绝。

## 8. 备份与恢复

安装每日 SQLite 备份：

```bash
sudo install -m 750 /opt/letterly/deploy/backup.sh /usr/local/sbin/sage-backup
sudo cp /opt/letterly/deploy/sage-backup.service /etc/systemd/system/
sudo cp /opt/letterly/deploy/sage-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-backup.timer
sudo systemctl list-timers sage-backup.timer
```

手动备份：

```bash
sudo -u sage APP_DIR=/opt/letterly BACKUP_DIR=/var/backups/sage /usr/local/sbin/sage-backup
```

恢复步骤：

1. `sudo systemctl stop sage-gateway`
2. 将选定的 SQLite 快照复制到 `/opt/letterly/data/sage.sqlite`
3. 设置文件所有者为 `sage:sage`，权限为 `640`
4. `sudo systemctl start sage-gateway`
5. 检查 `/api/health`、收件箱、确认项和审计记录

## 9. 防火墙

Cloudflare Tunnel 模式下建议：

- 允许 SSH `22/tcp`，仅限你的固定 IP
- 允许 VPS 出站 HTTPS `443/tcp`
- 不开放 `8787/tcp`
- 不开放 `5173/tcp`

只有临时绕过 Tunnel、直接用 IP 测试时，才将 `SAGE_HOST` 改为 `0.0.0.0` 并限制防火墙来源。直接 HTTP 不适合长期生产使用，因为管理员密码和服务密钥会以明文传输，且 QQ Webhook 仍然要求 HTTPS。

## 10. 运维命令

```bash
sudo systemctl restart sage-gateway
sudo journalctl -u sage-gateway -f
sudo systemctl restart cloudflared
sudo journalctl -u cloudflared -f
curl -fsS http://127.0.0.1:8787/api/health
```

发现异常时，先在 Web UI 使用“暂停自动回复”，再查看 Gateway、Cloudflare Tunnel 和审计日志。
