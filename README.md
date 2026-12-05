This is project "Fresh Fruit Community" is designed for users to group-buy our fresh fruit.

## 技術

- 前端：Vue 3 + Vite、Vue Router、Pinia
- 資料庫 / 登入 / 圖片：Supabase
- 部署：Cloudflare Workers 靜態網站（`wrangler.jsonc`）；`netlify.toml` 為先前 Netlify 的設定，可保留

## 頁面

- 前台：`/` 商品列表 → `/cart` 購物車 → `/checkout` 訂購資訊
- 後台：`/admin`（Supabase 帳號登入，且需列在 `admins` 表）
  - 今日訂單、出貨日曆、客戶紀錄、商品管理（含分類、成本與毛利試算）、團購設定

## 本機開發

```bash
npm install
cp .env.example .env.local   # 填入 Supabase URL 與 publishable key
npm run dev
```

沒有填 Supabase 設定時會使用示範資料（存在瀏覽器），後台密碼為 `.env.local` 的 `VITE_DEMO_ADMIN_PASSWORD`。

## 資料庫

`supabase/migrations/` 內的 SQL 依檔名順序在 Supabase SQL Editor 執行。

## 部署（Cloudflare Workers）

- 設定檔：`wrangler.jsonc`（輸出 `dist`、SPA 模式讓 `/cart`、`/admin` 等子頁不會 404）
- Build command：`npm run build`；Deploy command：`npx wrangler deploy`
- Node 版本由 `.node-version` 指定（22）
- `VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY` 要設在 **Settings → Build → Variables and secrets**（建置時用），改完要重新部署

## 功能開關

`src/config/features.js`：`shareCart`（分享購物車給家人）目前關閉。
