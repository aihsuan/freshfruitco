This is project "Fresh Fruit Community" is designed for users to group-buy our fresh fruit.

## 技術

- 前端：Vue 3 + Vite、Vue Router、Pinia
- 資料庫 / 登入 / 圖片：Supabase
- 部署：Cloudflare Pages（`netlify.toml` 為先前 Netlify 的設定，可保留）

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

## 部署（Cloudflare Pages）

- Build command：`npm run build`；Build output directory：`dist`
- Node 版本由 `.node-version` 指定（22）
- 環境變數：`VITE_SUPABASE_URL`、`VITE_SUPABASE_ANON_KEY`（改完要重新部署才會生效）
- `/cart`、`/admin` 等子頁：專案沒有 `404.html`，Cloudflare Pages 會自動把所有網址交給 `index.html`（SPA 模式）

## 功能開關

`src/config/features.js`：`shareCart`（分享購物車給家人）目前關閉。
