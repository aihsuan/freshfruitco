-- 店內售價（門市原本的參考價）：只給後台試算毛利，前台不顯示
-- 前台顯示的價格是 products.price（社區團購價）
alter table public.product_costs
  add column if not exists store_price integer check (store_price is null or store_price > 0);
