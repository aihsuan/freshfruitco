-- 讓 Edge Function「place-order」（service_role）可以呼叫 place_order
-- 新專案預設不會自動授權，少了這行，經過 Turnstile 的下單會回 400
grant execute on function public.place_order(jsonb) to service_role;
