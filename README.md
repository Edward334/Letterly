# Letterly / Sage

Sage 是一个可部署在 VPS 上的邮件 AI 助手产品，使用 Cloud-Mail 收发邮件、QQ Bot 做通知和人工确认，并提供 Material 3 风格 Web UI。Gateway、SQLite 持久化、策略引擎、模型故障切换、定时任务和管理员控制台均包含在本仓库中。

## 本地运行

```bash
pnpm install
pnpm dev
```

打开 `http://localhost:5173`。Gateway 默认运行在 `http://localhost:8787`，默认开启安全演示数据，不需要外部密钥即可体验收件箱、确认 ID、暂停自动回复和每日小结。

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

`@letterly/qq-bot-client` 封装了 access token 缓存刷新和 `POST /v2/users/{user_openid}/messages` C2C 发送。用户首次必须主动私聊 Bot 完成好友关系和一次性绑定，服务端只接受白名单 `openid` 的控制命令。QQ 主动单聊有关系级频控和好友关系要求，因此 Web UI 待办队列是强制兜底。

## VPS 部署

要求 Node 24+、pnpm、Nginx 和一个专用系统用户。Node 24 用于内置 `node:sqlite`，无需额外原生数据库依赖。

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

编辑 `.env` 设置 Cloud-Mail、QQ Bot、QQ Webhook Secret 和至少两个 OpenAI-compatible provider。生产启动时若没有 `SAGE_ADMIN_PASSWORD_HASH`，服务日志会只输出一次 setup token；打开 Web UI 完成初始化后，该 token 会从 `.env` 清除。不要把 setup token、API key 或密码提交到 Git。

```bash
sudo cp deploy/sage-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-gateway
sudo journalctl -u sage-gateway -f
```

Web 静态文件在 `apps/web/dist`。将 `deploy/nginx.conf` 中的域名和证书路径改成实际值后启用 Nginx。QQ 开放平台回调地址设置为 `https://你的域名/api/qq/events`，事件签名密钥填入 `QQ_EVENT_SECRET`，并订阅 `C2C_MESSAGE_CREATE`。QQ 回调握手使用 `op=13`，普通事件使用官方 Ed25519 签名校验。

首次进入 Web UI：

1. 从 `journalctl -u sage-gateway` 获取 setup token。
2. 输入 setup token 和至少 12 位管理员密码完成初始化。
3. 在设置页填写 Cloud-Mail、QQ Bot、QQ 用户 OpenID 和 provider JSON。
4. 在设置页生成 QQ 绑定码，用你的个人 QQ 主动私聊 Bot：`bind 绑定码`。
5. 先保持低风险自动回复关闭或使用小额度观察；确认 Cloud-Mail 发信、QQ 通知、定时小结和备份均正常后再开启。

`.env` 由已认证管理员在设置页服务端原子写入，敏感字段只显示“已设置”。修改管理员密码后重新登录。服务进程只监听本机，所有公网访问由 Nginx HTTPS 终止。

## 备份与恢复

使用 `deploy/backup.sh` 对 SQLite 做一致性快照，建议配置每日 systemd timer：

```bash
sudo install -m 750 deploy/backup.sh /usr/local/sbin/sage-backup
sudo APP_DIR=/opt/letterly BACKUP_DIR=/var/backups/sage /usr/local/sbin/sage-backup
```

恢复前停止服务，将选定快照复制为 `/opt/letterly/data/sage.sqlite`，保留权限为 `sage:sage`、`640`，再启动服务并访问 `/api/health`、收件箱和审计页验证。恢复操作需要记录在运维审计中。
