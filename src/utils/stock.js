// 商品剩餘可買數量：stock_limit 為空代表不限量（最多 99）
export function remainingOf(product) {
  if (product?.stock_limit == null) return 99
  return Math.max(0, Math.min(99, product.stock_limit - (product.sold || 0)))
}
