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

### 5.1 推荐：Dashboard Token 模式

这是最适合没有办法在国内 VPS 上绑定域名的方式。域名只需要添加到 Cloudflare，VPS 不需要安装证书，也不需要开放 `8787/tcp`。

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
2. 确认你的域名已经添加到 Cloudflare，并且域名的 DNS nameserver 已经按照 Cloudflare 提示完成托管。域名不需要解析到 VPS 公网 IP。
3. 进入 **Zero Trust / Networks / Tunnels**（不同账户界面可能显示为 **Networking / Tunnels**）。
4. 点击 **Create a tunnel**，选择 **Cloudflared**，填写 Tunnel 名称，例如 `sage`。
5. 创建后选择 VPS 的操作系统和架构。
6. Cloudflare 会显示一条包含真实 Tunnel Token 的安装命令，形式通常类似：

```bash
sudo cloudflared service install eyJhIjoi真实的TunnelToken...
```

只在 VPS 上执行 Cloudflare 页面生成的真实命令，不要把 Token 发到聊天、提交 Git 或放进 Web UI。这个命令会安装并注册 `cloudflared` systemd 服务。

如果 Dashboard 显示的是 Token 而不是完整安装命令，可以使用仓库提供的 service 模板：

```bash
sudo install -d -m 700 /etc/cloudflared
sudoedit /etc/cloudflared/tunnel-token.env
```

文件内容只有一行，替换成 Dashboard 复制的真实 Token：

```dotenv
TUNNEL_TOKEN=eyJhIjoi真实的TunnelToken...
```

保存后执行：

```bash
sudo chmod 600 /etc/cloudflared/tunnel-token.env
sudo cp /opt/letterly/deploy/cloudflared-token.service.example /etc/systemd/system/cloudflared.service
sudo systemctl daemon-reload
sudo systemctl enable --now cloudflared
sudo systemctl status cloudflared
```

Token service 使用 `/etc/cloudflared/tunnel-token.env`，这个文件只能由 root 读取。不要同时安装 Dashboard 生成的 service 和这个模板 service。

7. 回到 Tunnel 的 **Routes / Published application / Public Hostnames**，添加：

```text
Hostname: sage.你的域名
Service type: HTTP
URL: 127.0.0.1:8787
```

也可以使用 `http://127.0.0.1:8787`。保存后，Cloudflare 会把 `https://sage.你的域名` 转发到 VPS 本机的 Sage Gateway。

8. 在 VPS 验证 Tunnel：

```bash
sudo systemctl status cloudflared
sudo journalctl -u cloudflared -n 100 --no-pager
curl -fsS http://127.0.0.1:8787/api/health
curl -I https://sage.你的域名
```

如果 Cloudflare 显示 `Healthy`，并且最后一个命令返回 `200` 或 `304`，Tunnel 已经连通。Dashboard Token 模式不需要复制 Tunnel UUID、JSON credentials，也不要同时启动仓库中的 `deploy/cloudflared.service`。

### 5.2 可选：本地管理配置文件模式

如果你不想使用 Dashboard 生成的安装命令，也可以在已经登录 Cloudflare 的环境执行：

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

配置文件中最后必须保留 `http_status:404` catch-all 规则。执行配置校验：

```bash
cloudflared tunnel ingress validate
```

配置文件模式的 Token/credentials 文件同样属于敏感凭据，权限应保持为 `600`。两种模式只选一种，不要同时启用。

验证：

```bash
curl -I https://sage.example.com
```

公网地址：

```text
https://sage.example.com
```

## 6. 获取和配置凭据

> 注意：文档中的示例域名 `sage.example.com`、账号、ID 和 key 都是占位符，必须替换成你自己的值。Cloud-Mail 管理员密码、QQ AppSecret、QQ Webhook Secret 和 LLM API key 不要发给我，也不要粘贴到公开聊天。

以下所有密钥只填入服务端 Web UI 或 `/opt/letterly/.env`，不要放进前端代码、Cloudflare Worker 日志、截图或 Git。Web UI 会对已保存的敏感字段显示“已设置”，不会回显明文。

#### 直接回复与确认规则

- 普通低风险邮件：agent 根据当前邮件和同线程上下文生成回复，策略允许时直接通过 Cloud-Mail 发送。
- 约时间、确认时间或参加活动：agent 可以根据实际邮件内容生成一封临时、非承诺回复并直接发送。它可以说明已收到、正在整理、需要苍宿影本人确认或稍后回复，但不能确认日期、时间、参加、付款、价格、合同或其他承诺。
- 这封临时回复会作为出站邮件记录在同一线程中，不会作为等待批准的草稿，也不会再次点击 `approve` 发送。
- 同时系统会创建确认 ID。你可以使用 `info ID 苍宿影的具体决定或可用时间`，让 agent 基于你的指示生成正式草稿；正式草稿仍需要 `approve ID` 才能发出。
- 付款、法律、隐私、账号安全等高风险事项仍然必须人工确认。QQ Bot 的告警、绑定结果和控制命令回复是即时 QQ 消息，会直接发送，不经过邮件草稿。

### 6.1 Cloud-Mail token 和 account ID

Cloud-Mail 的管理员账号、邮箱密码和 Sage 管理员密码是三套不同的凭据：

- Cloud-Mail 管理员邮箱/密码：用于登录 `skymail.ink` 和获取 Cloud-Mail API token。
- Cloud-Mail API token：填入 Sage 的 `CLOUD_MAIL_TOKEN`，Sage 用它收件和发件。
- Sage 管理员密码：只用于登录 Sage Web UI，不会发送给 Cloud-Mail。

#### A. 创建或确认专用邮箱

1. 登录 [Cloud-Mail](https://skymail.ink) 管理页面。
2. 在邮箱/账号管理中确认已经存在 `sage@astryn.top`。
3. 如果不存在，使用 Cloud-Mail 的“添加邮箱/邮箱地址”功能创建它。域名 `astryn.top` 必须已经在 Cloud-Mail 中配置并验证；如果添加邮箱时报域名未配置或地址已存在，先在 Cloud-Mail 管理端处理，Sage 本身不能创建 Cloud-Mail 邮箱。
4. 登录后打开邮箱列表，找到 `sage@astryn.top`，记下它的 `accountId`。它是邮箱账号 ID，不是用户 `userId`。

#### B. 获取推荐 API token

推荐用 Cloud-Mail 登录接口获取 token，不要把管理员密码放进命令历史。先安装 `jq`，然后执行：

```bash
sudo apt-get update
sudo apt-get install -y jq
umask 077
read -r -p 'Cloud-Mail 管理员邮箱: ' CM_EMAIL
read -r -s -p 'Cloud-Mail 管理员密码: ' CM_PASSWORD
printf '\n'
CM_LOGIN_JSON=$(jq -n --arg email "$CM_EMAIL" --arg password "$CM_PASSWORD" '{email: $email, password: $password}')
CM_LOGIN_RESPONSE=$(curl -fsS -X POST 'https://skymail.ink/api/login' \
  -H 'content-type: application/json' \
  --data "$CM_LOGIN_JSON")
CM_TOKEN=$(printf '%s' "$CM_LOGIN_RESPONSE" | jq -er '.data.token')
printf 'Cloud-Mail token 已获取，长度: %s\n' "${#CM_TOKEN}"
unset CM_EMAIL CM_PASSWORD CM_LOGIN_JSON CM_LOGIN_RESPONSE
```

成功响应的结构是：

```json
{"code":200,"message":"success","data":{"token":"..."}}
```

`CM_TOKEN` 只存在于当前 shell 内存中。可以直接复制它到 Sage Web UI，也可以继续用下面的命令自动查询账号 ID。

#### C. 查询 account ID

如果上一段命令执行的 shell 仍然存在：

```bash
CM_ACCOUNT_RESPONSE=$(curl -fsS 'https://skymail.ink/api/my/loginUserInfo' \
  -H "Authorization: $CM_TOKEN")
CM_ACCOUNT_ID=$(printf '%s' "$CM_ACCOUNT_RESPONSE" | jq -er '.data.account.accountId')
printf 'Sage account ID: %s\n' "$CM_ACCOUNT_ID"
```

将 `CM_ACCOUNT_ID` 填入 Sage 设置页的 **Cloud-Mail account ID**，将 `CM_TOKEN` 填入 **Cloud-Mail token**。验证结束后清理：

```bash
unset CM_TOKEN CM_ACCOUNT_RESPONSE CM_ACCOUNT_ID
```

#### D. 验证 token 和收件邮箱

下面只查询邮件，不会发送邮件：

```bash
read -r -s -p 'Cloud-Mail token: ' CM_TOKEN
printf '\n'
curl -fsS -X POST 'https://skymail.ink/api/public/emailList' \
  -H "Authorization: $CM_TOKEN" \
  -H 'content-type: application/json' \
  --data '{"toEmail":"sage@astryn.top","type":0,"num":1,"size":1,"full":1,"timeSort":"asc"}'
unset CM_TOKEN
```

当前 Sage 客户端使用 `POST /api/public/emailList` 查询收件，使用 `POST /api/email/send` 且携带 `sendType=reply` 回复原邮件。Cloud-Mail 文档的推荐登录接口是 `/api/login`；文档还列出了旧的 `POST /api/public/genToken`，但该开放 API 已标记为弃用。只有你的 Cloud-Mail 实例明确要求旧接口时才执行：

```bash
read -r -p 'Cloud-Mail 管理员邮箱: ' CM_EMAIL
read -r -s -p 'Cloud-Mail 管理员密码: ' CM_PASSWORD
printf '\n'
CM_TOKEN=$(curl -fsS -X POST 'https://skymail.ink/api/public/genToken' \
  -H 'content-type: application/json' \
  --data "$(jq -n --arg email "$CM_EMAIL" --arg password "$CM_PASSWORD" '{email: $email, password: $password}')" | jq -er '.data.token')
unset CM_EMAIL CM_PASSWORD
printf '旧版 token 已获取，长度: %s\n' "${#CM_TOKEN}"
unset CM_TOKEN
```

Cloud-Mail 的 `Authorization` 按文档直接填写 token，不要自行加 `Bearer ` 前缀。遇到 `401/403` 时依次检查 token 是否过期、是否误加了 `Bearer`、账号是否有收发权限、`accountId` 是否填成了 `userId`。

### 6.2 QQ Bot AppID、AppSecret 和 Access Token

1. 打开 [QQ 开放平台](https://q.qq.com/#/)，注册并完成开发者入驻。
2. 进入应用管理，选择“创建机器人”，创建后进入机器人管理端。
3. 在“开发基础设置”复制 `AppID` 和 `AppSecret`。QQ 官方文档说明旧的机器人 `Token` 鉴权已弃用，Sage 使用 `AppID + AppSecret` 自动换取 Access Token。
4. 在 QQ 后台完成“使用范围与人员”中的消息列表单聊/私信沙箱配置。个人开发者通常应先在沙箱中加入自己的 QQ，完成测试后再按平台要求发布/审核。
5. QQ Access Token 不需要手工填入 Sage。Gateway 会调用官方接口自动获取并缓存：

```bash
curl -fsS -X POST 'https://bots.qq.com/app/getAppAccessToken' \
  -H 'content-type: application/json' \
  -d '{"appId":"你的 AppID","clientSecret":"你的 AppSecret"}'
```

响应中的 `access_token` 是短期凭据，不要保存到 `.env`；Sage 只保存 AppSecret，并在内存中缓存 Access Token。若返回 `invalid appid`、`invalid clientSecret` 或权限错误，请回 QQ 机器人管理端检查应用状态、AppID/AppSecret 是否来自同一个机器人，以及沙箱/正式环境是否匹配。

将 `AppID` 和 `AppSecret` 填入 Web UI。成功配置后可在 `/api/health` 看到 QQ 状态；没有 `QQ_USER_OPENID` 前会显示未完成绑定。

### 6.3 QQ Webhook Secret、回调和个人 OpenID

QQ 的事件回调签名密钥由 QQ 机器人管理端生成或展示，不是 AppSecret，也不是 Access Token。进入机器人管理端的开发设置/事件回调设置，复制平台提供的事件签名密钥，填入 Web UI 的 `QQ Webhook Secret`，对应环境变量是 `QQ_EVENT_SECRET`。

回调 URL 填：

```text
https://sage.example.com/api/qq/events
```

保存回调设置后，QQ 会向该地址发送 `op=13` 握手。验证：

```bash
curl -fsS -X POST 'https://sage.example.com/api/qq/events' \
  -H 'content-type: application/json' \
  -d '{"op":13,"d":{"plain_token":"test-token","event_ts":"'"$(date +%s)'"}}'
```

正式回调由 QQ 平台带上 `X-Signature-Ed25519` 和 `X-Signature-Timestamp`；Sage 使用原始 body 验签，并拒绝超过 5 分钟的时间戳。QQ 后台必须订阅 `C2C_MESSAGE_CREATE`，否则收不到个人私聊事件。

`QQ_USER_OPENID` 不在后台手工猜测，也不是 QQ 号码。获取方法：

1. 在 Web UI 登录后进入“设置”，点击“生成绑定码”。
2. 在绑定码有效的 10 分钟内，用你的个人 QQ 主动打开该 Bot 的私聊/消息列表会话并发送：

```text
bind SAGE-XXXXXXXXXXXX
```

3. Gateway 从 `C2C_MESSAGE_CREATE` 事件的 `d.author.user_openid` 读取 OpenID，校验一次性绑定码后自动写入 `.env`。
4. 以后 QQ 控制命令只接受这个 OpenID。QQ 机器人必须先在 QQ 端建立允许的私聊/好友关系；没有关系时主动 C2C 发送可能失败。

验证绑定：

```bash
curl -fsS https://sage.example.com/api/health
```

不要把 OpenID 曝光到邮件、截图或公开仓库；它不是密码，但属于账户绑定信息。

### 6.4 LLM provider API key

Sage 不会替你创建模型账号或生成 API key。使用你选择的 OpenAI-compatible provider 的官方控制台：

1. 注册/登录 provider 账户并完成余额、额度或实名认证要求。
2. 在 API Keys/密钥页面创建一个只用于 Sage 的 key，权限尽量限制为模型推理，不要授予管理权限。
3. 复制 provider 的 Base URL、模型名和 API key。
4. 在 Web UI 的 provider JSON 中配置。provider 按 `priority` 从小到大调用，只有超时、网络错误、429 或 5xx 才切换。

用临时环境变量验证兼容接口，不要把 key 写入命令历史：

```bash
read -r -s -p 'LLM API key: ' LLM_KEY
printf '\\n'
curl -fsS 'https://api.openai.com/v1/chat/completions' \
  -H "Authorization: Bearer $LLM_KEY" \
  -H 'content-type: application/json' \\
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"只回复 OK"}],"max_tokens":8}'
unset LLM_KEY
```

不同 provider 的 API 域名、模型名、余额和区域限制不同，以 provider 官方控制台为准。不要把上面的 OpenAI 地址和模型名硬套到其他 provider。

### 6.5 管理员密码、Session Secret 和 setup token

管理员密码不需要预先生成 hash。第一次生产启动时：

1. `sage-gateway` 发现没有 `SAGE_ADMIN_PASSWORD_HASH`。
2. 服务生成一次性 `SAGE_SETUP_TOKEN`，写入 `.env` 并只在日志中打印一次。
3. 查看：

```bash
sudo journalctl -u sage-gateway -n 100 --no-pager | grep 'Sage first-run setup token:'
```

4. 打开 Web UI，输入 token 和至少 12 位管理员密码。
5. 初始化成功后 setup token 会从 `.env` 清除。

`SAGE_SESSION_SECRET` 当前作为预留的服务端 secret 保存；可以用下面的命令生成随机值后填入 Web UI 或 `.env`：

```bash
openssl rand -hex 32
```

如果 setup token 丢失且尚未初始化，停止服务后删除 `.env` 中的 `SAGE_SETUP_TOKEN`，确认没有管理员 hash，再启动服务生成新的 token。不要删除 SQLite 数据库。

### 6.6 Web UI 配置总表

首次登录后进入设置页，填写：

- Cloud-Mail 地址：通常为 `https://skymail.ink`
- Cloud-Mail token：`/api/login` 返回的 `data.token`
- Cloud-Mail account ID：`/api/my/loginUserInfo` 返回的 `data.account.accountId`
- QQ App ID：QQ 机器人管理端“开发基础设置”中的 AppID
- QQ App Secret：同一页面的 AppSecret
- QQ Webhook Secret：QQ 事件回调设置中的签名密钥
- QQ 用户 OpenID：首次绑定后自动写入，也可以从已记录事件确认
- OpenAI-compatible providers JSON：模型 provider 官方控制台创建的 key
- 邮件轮询间隔、每日小结时间和时区
- AI 身份、声明文案、说话风格和自动回复开关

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

凭据和 OpenID 的获取过程见上一节。QQ 开放平台回调地址：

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
