<script setup>
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { fetchProducts } from '../services/api'
import { shareUrl } from '../utils/shareCart'
import { remainingOf } from '../utils/stock'
import { FEATURES } from '../config/features'
import { money } from '../utils/format'
import PageHeader from '../components/PageHeader.vue'
import QtyStepper from '../components/QtyStepper.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const router = useRouter()

// 分享購物車給家人：手機用系統分享選單，電腦則複製連結
const shareMsg = ref('')
async function share() {
  const url = shareUrl(cart.lines)
  const text = `我在 FreshFruit 選了 ${cart.count} 件水果，打開連結就能一起加進購物車`
  try {
    if (navigator.share) {
      await navigator.share({ title: 'FreshFruit 購物車', text, url })
      return
    }
    await navigator.clipboard.writeText(url)
    shareMsg.value = '已複製連結，貼給家人就能一起選購'
  } catch (e) {
    if (e?.name !== 'AbortError') shareMsg.value = '無法自動分享，請手動複製網址'
  }
  setTimeout(() => (shareMsg.value = ''), 2600)
}

// 重新整理也保留購物車；進來時用最新商品資料核對一次
const notice = ref('')
onMounted(async () => {
  try {
    const notes = cart.sync(await fetchProducts())
    if (notes.length) notice.value = notes.join('；')
  } catch {
    /* 離線時沿用購物車原本的資料 */
  }
})
</script>

<template>
  <div>
    <PageHeader title="購物車" back="/" />

    <div class="scroll">
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>
      <TransitionGroup v-if="cart.count > 0" tag="ul" name="row" class="list" aria-label="購物車商品">
        <li v-for="line in cart.lines" :key="line.product.id" class="row">
          <img
            class="thumb"
            :src="line.product.image_url"
            :alt="line.product.name"
            width="96"
            height="96"
            loading="lazy"
          />
          <div class="info">
            <h2>{{ line.product.name }}</h2>
            <p class="unit num">單價 {{ money(line.product.price) }}</p>
          </div>
          <div class="right">
            <p class="subtotal num">{{ money(line.product.price * line.qty) }}</p>
            <QtyStepper
              size="lg"
              :qty="line.qty"
              :label="line.product.name"
              :max="remainingOf(line.product)"
              @increase="cart.add(line.product)"
              @decrease="cart.decrease(line.product.id)"
            />
          </div>
        </li>
      </TransitionGroup>

      <div v-else class="empty">
        <div class="empty-icon"><AppIcon name="bag" :size="36" /></div>
        <p>購物車還是空的</p>
        <button type="button" class="link-btn" @click="router.push('/')">去逛逛當季水果</button>
      </div>
    </div>

    <footer v-if="cart.count > 0" class="dock">
      <button v-if="FEATURES.shareCart" type="button" class="share" @click="share">
        <AppIcon name="share" :size="18" /> 分享購物車給家人
      </button>
      <p v-if="shareMsg" class="share-msg" role="status">{{ shareMsg }}</p>
      <div class="sum">
        <span class="count num">{{ cart.count }} 件商品</span>
        <span class="total">
          <span class="total-label">總計</span>
          <strong class="num">{{ money(cart.total) }}</strong>
        </span>
      </div>
      <button type="button" class="btn-primary" @click="router.push('/checkout')">
        去結帳 <AppIcon name="arrow-right" />
      </button>
    </footer>
  </div>
</template>

<style scoped>
.share {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  margin: -4px 0 12px;
  border-radius: var(--radius-pill);
  border: 1px solid var(--sand-3);
  color: var(--primary-ink);
  font-weight: 700;
  font-size: 0.95rem;
}
.share:active {
  background: var(--sand-1);
}
.share-msg {
  margin: -6px 0 10px;
  text-align: center;
  font-size: 0.88rem;
  color: var(--primary-ink);
}
.notice {
  margin: 4px 0 8px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--sand-2);
  color: var(--primary-ink);
  font-size: 0.92rem;
}
.scroll {
  flex: 1;
  overflow-y: auto;
  padding: 8px 20px 24px;
}
.list {
  list-style: none;
  margin: 0;
  padding: 0;
  position: relative;
}
.row {
  display: grid;
  grid-template-columns: 88px 1fr auto;
  gap: 14px;
  align-items: center;
  padding: 18px 0;
  border-bottom: 1px solid var(--line);
}
.thumb {
  width: 88px;
  height: 88px;
  object-fit: cover;
  border-radius: 14px;
  background: var(--surface-sunk);
  box-shadow: var(--shadow-card);
}
.info {
  min-width: 0;
}
h2 {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 700;
  letter-spacing: 0.04em;
}
.unit {
  margin: 4px 0 0;
  font-size: 0.92rem;
  color: var(--muted);
}
.right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}
.subtotal {
  font-family: var(--font-serif);
  margin: 0;
  font-size: 1.1rem;
  font-weight: 700;
}

/* 刪除時收合，其他列平滑補位 */
.row-move,
.row-enter-active,
.row-leave-active {
  transition:
    transform 320ms var(--ease-out),
    opacity 240ms var(--ease-out);
}
.row-leave-active {
  position: absolute;
  left: 0;
  right: 0;
}
.row-leave-to {
  opacity: 0;
  transform: translateX(-24px);
}

.empty {
  display: grid;
  justify-items: center;
  gap: 6px;
  padding-top: 18vh;
  color: var(--muted);
}
.empty-icon {
  display: grid;
  place-items: center;
  width: 84px;
  height: 84px;
  margin-bottom: 10px;
  border-radius: 50%;
  color: var(--primary);
  background: var(--surface);
  box-shadow: var(--shadow-card);
}
.empty p {
  margin: 0;
}
.link-btn {
  min-height: 44px;
  padding: 0 18px;
  color: var(--primary-deep);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 4px;
}

.dock {
  padding: 16px 20px calc(14px + var(--safe-bottom));
  border-top: 1px solid var(--line);
  background: var(--bg);
}
.sum {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 14px;
}
.count {
  color: var(--ink-soft);
  font-size: 1.05rem;
}
.total {
  display: inline-flex;
  align-items: baseline;
  gap: 10px;
}
.total-label {
  font-weight: 700;
}
.total strong {
  font-family: var(--font-serif);
  font-size: 1.7rem;
}
</style>
