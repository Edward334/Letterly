# Letterly / Sage

Sage 是一个部署在 VPS 上的邮件 AI 助手 MVP，使用 Cloud-Mail 收发邮件、QQ Bot 做通知和人工确认，并提供 Material 3 风格 Web UI。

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

安装 Node 20+ 和 pnpm 后：

```bash
pnpm install --prod=false
pnpm build
sudo cp deploy/sage-gateway.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now sage-gateway
```

Web 静态文件在 `apps/web/dist`，建议由 Nginx 通过 HTTPS 提供；Gateway 只监听本机。生产部署必须配置备份、日志轮转、健康检查和一键暂停自动回复。
