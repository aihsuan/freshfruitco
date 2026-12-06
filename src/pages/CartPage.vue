<script setup>
import { nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useCartStore } from '../stores/cart'
import { useSiteStore } from '../stores/site'
import { useBase } from '../composables/useBase'
import { shareUrl } from '../utils/shareCart'
import { remainingOf } from '../utils/stock'
import { FEATURES } from '../config/features'
import { money } from '../utils/format'
import PageHeader from '../components/PageHeader.vue'
import QtyStepper from '../components/QtyStepper.vue'
import AppIcon from '../components/AppIcon.vue'

const cart = useCartStore()
const router = useRouter()
const route = useRoute()
const base = useBase()
const site = useSiteStore()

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

// 移除商品：先跳確認視窗（數量減到 0 也一樣）
const confirming = ref(null)
const cancelBtn = ref(null)
let lastFocus = null
async function askRemove(line) {
  lastFocus = document.activeElement
  confirming.value = line
  await nextTick()
  // preventScroll：對話框還在滑入時移動焦點，瀏覽器會捲動整頁去「找」按鈕，造成畫面跳動
  cancelBtn.value?.focus({ preventScroll: true })
}
function closeConfirm() {
  confirming.value = null
  lastFocus?.focus?.({ preventScroll: true })
}
function confirmRemove() {
  cart.remove(confirming.value.product.id)
  confirming.value = null
}
function onDecrease(line) {
  if (line.qty <= 1) askRemove(line)
  else cart.decrease(line.product.id)
}

// 重新整理也保留購物車；進來時用最新商品資料核對一次
const notice = ref('')
onMounted(async () => {
  try {
    await site.load(String(route.params.slug))
    if (!site.community) return
    const notes = cart.sync(site.products)
    if (notes.length) notice.value = notes.join('；')
  } catch {
    /* 離線時沿用購物車原本的資料 */
  }
})
</script>

<template>
  <div>
    <PageHeader title="購物車" :back="base || '/'" />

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
            <button type="button" class="remove" :aria-label="`移除 ${line.product.name}`" @click="askRemove(line)">
              <AppIcon name="trash" :size="16" /> 刪除
            </button>
          </div>
          <div class="right">
            <p class="subtotal num">{{ money(line.product.price * line.qty) }}</p>
            <QtyStepper
              size="lg"
              :qty="line.qty"
              :label="line.product.name"
              :max="remainingOf(line.product)"
              @increase="cart.add(line.product)"
              @decrease="onDecrease(line)"
            />
          </div>
        </li>
      </TransitionGroup>

      <div v-else class="empty">
        <div class="empty-icon"><AppIcon name="bag" :size="36" /></div>
        <p>購物車還是空的</p>
        <button type="button" class="link-btn" @click="router.push(base || '/')">去逛逛當季水果</button>
      </div>
    </div>

    <Transition name="confirm">
      <div v-if="confirming" class="confirm-root" @click.self="closeConfirm" @keydown.esc="closeConfirm">
        <div class="confirm" role="alertdialog" aria-modal="true" aria-labelledby="rm-title" aria-describedby="rm-desc">
          <h2 id="rm-title" class="serif">要移除這個商品嗎？</h2>
          <div id="rm-desc" class="rm-item">
            <img :src="confirming.product.image_url" alt="" width="56" height="56" />
            <span>
              <strong>{{ confirming.product.name }}</strong>
              <small class="num">{{ confirming.qty }} 件 · {{ money(confirming.product.price * confirming.qty) }}</small>
            </span>
          </div>
          <div class="rm-actions">
            <button ref="cancelBtn" type="button" class="btn-cancel" @click="closeConfirm">取消</button>
            <button type="button" class="btn-remove" @click="confirmRemove">移除</button>
          </div>
        </div>
      </div>
    </Transition>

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
      <button type="button" class="btn-primary" @click="router.push(`${base}/checkout`)">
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
.remove {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  margin: 2px 0 -8px -2px;
  padding: 0 6px 0 2px;
  border-radius: 8px;
  color: var(--muted);
  font-size: 0.85rem;
}
.remove:hover,
.remove:active {
  color: var(--danger);
  background: rgba(179, 38, 30, 0.06);
}

.confirm-root {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 50%;
  width: min(100%, 480px);
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: flex-end;
  background: rgba(45, 32, 22, 0.4);
}
.confirm {
  width: 100%;
  padding: 22px 20px calc(18px + var(--safe-bottom));
  border-radius: 22px 22px 0 0;
  background: var(--bg);
  box-shadow: 0 -10px 30px -10px rgba(45, 32, 22, 0.3);
}
.confirm h2 {
  margin: 0 0 14px;
  font-size: 1.2rem;
}
.rm-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px;
  border-radius: var(--radius-sm);
  background: var(--surface);
  border: 1px solid var(--line);
}
.rm-item img {
  width: 56px;
  height: 56px;
  border-radius: 10px;
  object-fit: cover;
}
.rm-item span {
  display: grid;
}
.rm-item small {
  color: var(--muted);
}
.rm-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 16px;
}
.btn-cancel,
.btn-remove {
  min-height: 52px;
  border-radius: var(--radius-pill);
  font-weight: 700;
  letter-spacing: 0.08em;
}
.btn-cancel {
  border: 1px solid var(--sand-3);
  color: var(--ink-soft);
}
.btn-remove {
  color: #fff;
  background: var(--danger);
  box-shadow: 0 6px 14px -6px rgba(179, 38, 30, 0.5);
}
.btn-remove:active,
.btn-cancel:active {
  transform: scale(0.98);
}
.confirm-enter-active,
.confirm-leave-active {
  transition: opacity 220ms var(--ease-out);
}
.confirm-enter-active .confirm,
.confirm-leave-active .confirm {
  transition: transform 300ms cubic-bezier(0.32, 0.72, 0, 1);
}
.confirm-enter-from,
.confirm-leave-to {
  opacity: 0;
}
.confirm-enter-from .confirm,
.confirm-leave-to .confirm {
  transform: translateY(100%);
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
  flex: 1 0 auto;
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
  position: sticky;
  bottom: 0;
  z-index: 8;
  background: rgba(247, 241, 231, 0.92);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-top: 1px solid var(--line);
  padding: 12px 20px calc(10px + var(--safe-bottom));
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
