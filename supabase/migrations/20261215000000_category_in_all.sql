-- 分類可以設定「不顯示在全部」（例如禮盒專區、水果切盒）：
-- 前台要點該分類才看得到裡面的商品，搜尋時仍找得到。既有分類預設都顯示，不受影響。
alter table public.categories add column if not exists show_in_all boolean not null default true;
