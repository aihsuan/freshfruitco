<script setup>
import { computed } from 'vue'
import { useCartStore } from '../stores/cart'
import AppIcon from './AppIcon.vue'
import QtyStepper from './QtyStepper.vue'
import { remainingOf } from '../utils/stock'

const props = defineProps({ product: { type: Object, required: true }, closed: Boolean })
const cart = useCartStore()
const qty = computed(() => cart.qtyOf(props.product.id))
const left = computed(() => remainingOf(props.product))
const soldOut = computed(() => left.value <= 0)
</script>

<template>
  <article class="tile" :class="{ picked: qty > 0, 'sold-out': soldOut }">
    <div class="photo">
      <img :src="product.image_url" :alt="product.name" width="600" height="600" loading="lazy" decoding="async" />

      <Transition name="swap">
        <button
          v-if="qty === 0 && !closed && !soldOut"
          type="button"
          class="add"
          :aria-label="`加入 ${product.name} 到購物車`"
          @click="cart.add(product)"
        >
          <AppIcon name="plus" :size="20" />
        </button>
      </Transition>

      <span v-if="product.featured_rank" class="hot" title="人氣商品">
        <AppIcon name="star" :size="14" />
        <span>人氣</span>
      </span>

      <span v-if="soldOut" class="flag out">已售完</span>
      <span v-else-if="product.stock_limit != null && left <= 5" class="flag low num">剩 {{ left }} 份</span>
    </div>

    <div class="info">
      <h2>{{ product.name }}</h2>
      <div class="row">
        <p class="spec">{{ product.spec }}</p>
        <p class="price serif num">${{ product.price.toLocaleString('zh-TW') }}</p>
      </div>
    </div>

    <!-- 已加入：數量調整器展開在文字下方，不遮住商品圖與文字 -->
    <div class="qty-slot" :class="{ open: qty > 0 && !closed }" :inert="qty === 0 || closed">
      <div class="qty-inner">
        <QtyStepper
          :qty="Math.max(qty, 1)"
          :label="product.name"
          :max="left"
          class="stepper"
          @increase="cart.add(product)"
          @decrease="cart.decrease(product.id)"
        />
      </div>
    </div>
  </article>
</template>

<style scoped>
.photo {
  position: relative;
  aspect-ratio: 1 / 1;
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--sand-1);
  box-shadow: 0 0 0 1px rgba(217, 197, 169, 0.45);
  transition: box-shadow 220ms var(--ease-out);
}
.tile.picked .photo {
  box-shadow:
    0 0 0 2px var(--sand-3),
    0 10px 22px -14px rgba(90, 60, 35, 0.4);
}
.photo img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 600ms var(--ease-out);
}
@media (hover: hover) {
  .tile:hover .photo img {
    transform: scale(1.04);
  }
}

.flag {
  position: absolute;
  left: 8px;
  bottom: 8px;
  padding: 3px 10px;
  border-radius: var(--radius-pill);
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.hot {
  position: absolute;
  left: 8px;
  top: 8px;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 9px 3px 7px;
  border-radius: var(--radius-pill);
  color: #fff;
  background: var(--grad-primary);
  box-shadow: 0 2px 6px -2px rgba(140, 70, 40, 0.5);
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.06em;
}
.hot :deep(svg path) {
  fill: currentColor;
}
.flag.low {
  color: var(--primary-ink);
  background: rgba(252, 249, 243, 0.92);
}
.flag.out {
  color: #fff;
  background: rgba(58, 46, 38, 0.78);
}
.tile.sold-out .photo img {
  filter: grayscale(0.6) opacity(0.6);
}
.tile.sold-out .info {
  opacity: 0.55;
}
.add {
  position: absolute;
  top: 6px;
  right: 6px;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
}
/* 視覺是 36px 的陶土色圓鈕，可點範圍維持 44px */
.add::before {
  content: '';
  position: absolute;
  inset: 4px;
  border-radius: 50%;
  background: var(--grad-primary);
  box-shadow: var(--shadow-raised);
  transition:
    transform 160ms var(--ease-out),
    box-shadow 160ms;
}
.add :deep(svg) {
  position: relative;
  color: #fff;
}
.add:active::before {
  transform: scale(0.88);
  box-shadow: var(--shadow-pressed);
}

.qty-slot {
  display: grid;
  grid-template-rows: 0fr;
  opacity: 0;
  transition:
    grid-template-rows 280ms var(--ease-out),
    opacity 200ms var(--ease-out);
}
.qty-slot.open {
  grid-template-rows: 1fr;
  opacity: 1;
}
.qty-inner {
  overflow: hidden;
}
.stepper {
  display: flex;
  justify-content: space-between;
  margin-top: 10px;
  background: var(--surface);
  border: 1px solid var(--sand-3);
  color: var(--primary-deep);
  box-shadow:
    0 4px 12px -8px rgba(90, 60, 35, 0.45),
    inset 0 1px 0 #fff;
}

.info {
  padding: 10px 2px 0;
}
h2 {
  margin: 0;
  font-size: 1rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  margin-top: 2px;
}
.spec {
  margin: 0;
  min-width: 0;
  font-size: 0.85rem;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.price {
  flex: none;
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--primary-ink);
}

.swap-enter-active,
.swap-leave-active {
  transition:
    opacity 160ms var(--ease-out),
    transform 220ms var(--ease-spring);
}
.swap-enter-from,
.swap-leave-to {
  opacity: 0;
  transform: scale(0.6);
}
</style>
