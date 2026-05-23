# HaloWebUI 部署与架构说明

## 部署架构

```
用户浏览器
  │
  ├─ 静态资源 (HTML/JS/CSS)
  │    └─ Cloudflare Pages: https://<your-cf-domain>
  │         (也支持 Vercel: https://<your-vercel-domain>)
  │
  └─ API / WebSocket (直连，跨域)
       └─ VPS 后端: https://<your-vps-ip>:9443
            └─ Nginx (TLS 终止, IP 证书 via acme.sh)
                 └─ uvicorn 127.0.0.1:8081
                      └─ FastAPI (HaloWebUI backend)
```

实际地址见 `.env.local`（不进 git）。

---

## 前后端分离机制

### 运行时后端地址注入

前端通过 `/static/config.js` 在运行时获取后端地址，**不需要重新构建**：

```js
// /static/config.js（部署时生成，已加入 .gitignore）
window.__BACKEND_URL__ = 'https://<your-backend>';
```

`src/lib/constants.ts` 读取该值：

```ts
export const WEBUI_BASE_URL = browser
  ? ((window as any).__BACKEND_URL__ ?? '').replace(/\/$/, '')
  : '';
```

所有 API 请求和 WebSocket 都基于 `WEBUI_BASE_URL`，浏览器直连后端，Vercel/CF Pages 不参与 API 流量。

### 更换后端地址

- **Cloudflare Pages**：Dashboard → Settings → Environment Variables → 改 `BACKEND_URL` → 保存（立即生效，`/static/config.js` 由 CF Pages Function 动态生成，无需重新部署）
- **Vercel**：Dashboard → Settings → Environment Variables → 改 `BACKEND_URL` → 重新部署

### CF Pages Function（动态 config.js）

`functions/static/config.js.js` 在边缘动态返回配置，读取 CF Pages 环境变量：

```js
export function onRequest(context) {
  const backendUrl = context.env.BACKEND_URL ?? '';
  return new Response(`window.__BACKEND_URL__ = ${JSON.stringify(backendUrl)};\n`, {
    headers: { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' }
  });
}
```

---

## CORS 配置

后端通过环境变量控制允许的前端域名（见 `/opt/halowebui-data/.env`）：

```
CORS_ALLOW_ORIGIN=https://<cf-domain>;https://<vercel-domain>
```

不能用 `*`：前端请求带 `credentials: include`，浏览器要求 `Access-Control-Allow-Origin` 必须是具体域名。

---

## /api/config 认证修复

`/api/config` 原本只读 Cookie token，前后端分离后 Cookie 跨域不发送，
导致后端返回精简版 config（缺少 `audio`、`tools`、`file` 等字段）。

修复（`backend/open_webui/main.py`）：同时支持 `Authorization: Bearer` header：

```python
token = request.cookies.get("token")
if not token:
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token = auth_header[7:]
```

---

## LLM 连接配置

### 两层配置优先级

| 层级 | 存储位置 | 优先级 | 说明 |
|------|---------|--------|------|
| 用户级 | user settings `ui.connections` | **高** | 每个用户自己的连接，覆盖全局 |
| 全局级 | `app.state.config.OPENAI_API_*` | 低 | 管理员默认值，对已有用户级配置的用户无效 |

`/api/models` 读用户级 connections。管理员在 Admin → Connections 改的是全局配置，
对已初始化过 connections 的用户不生效（由 `_legacy_global_connections_seeded_v1` 标记控制）。

### 添加/更新连接（正确方式）

直接更新 user settings：

```bash
TOKEN=<your_token>
curl -X POST https://<backend>/api/v1/users/user/settings/update \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "ui": {
      "connections": {
        "openai": {
          "OPENAI_API_BASE_URLS": ["https://provider-a.com/v1", "https://provider-b.com/v1"],
          "OPENAI_API_KEYS": ["key-a", "key-b"],
          "OPENAI_API_CONFIGS": {
            "0": {"name": "Provider A", "prefix_id": "pa"},
            "1": {"name": "Provider B", "prefix_id": "pb"}
          }
        }
      }
    }
  }'
```

模型 ID 格式：`{prefix_id}.{model_id}`，例如 `pb.grok-4`。

---

## 后端服务管理

```bash
# 状态 / 重启 / 日志
systemctl status halowebui
systemctl restart halowebui
tail -f /var/log/halowebui.log

# 代码与数据
/opt/halowebui-src/   # 源码（git clone）
/opt/halowebui-data/  # 数据库、上传文件、.env
```

---

## 证书续签

IP 证书由 acme.sh 管理，cron 每天自动续签（shortlived 模式，有效期约 3 天）：

```bash
# 手动续签
~/.acme.sh/acme.sh --renew -d <your-vps-ip> --server letsencrypt --force
```

---

## 构建与部署

```bash
# 本地构建（注入后端地址）
BACKEND_URL=https://<backend> npm run build

# 部署到 CF Pages（~40秒）
npx wrangler pages deploy build --project-name halowebui

# 部署到 Vercel（~40秒，使用预构建产物）
rsync -a --delete build/ .vercel/output/static/
npx vercel deploy --prebuilt --prod
```
