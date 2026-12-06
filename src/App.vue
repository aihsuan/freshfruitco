<script setup>
import { computed, onMounted, ref, watchEffect } from 'vue'
import { loadPendingPay, clearPendingPay, saveLastOrder } from './utils/lastOrder'
import { checkPendingPayment } from './services/api'
import { useCartStore } from './stores/cart'
import { useRoute, useRouter } from 'vue-router'

const transitionName = ref('fade')
const router = useRouter()
const route = useRoute()

// 後台使用自己的 RWD 版面，不套前台的手機外框
const isAdmin = computed(() => route.path.startsWith('/admin'))
watchEffect(() => document.body.classList.toggle('admin-mode', isAdmin.value))

// LINE Pay 付款可能在 LINE App 完成後，從另一個瀏覽器回到網站；
// 這裡在原本的瀏覽器打開網站時核對：已成立就清空購物車，未成立就清掉付款中紀錄
onMounted(async () => {
  await router.isReady()
  const pending = loadPendingPay()
  if (!pending || route.path.startsWith('/admin') || route.name === 'done') return
  try {
    const s = await checkPendingPayment(pending.id, pending.payment_token)
    if (s === 'placed') {
      const { payment_token, ...o } = pending
      saveLastOrder({ ...o, payment_status: 'paid' })
      useCartStore().clearFor(pending.community_slug)
      clearPendingPay()
    } else if (s === 'cancelled') {
      clearPendingPay()
    }
  } catch {
    /* 連不上時下次再核對 */
  }
})

router.afterEach((to, from) => {
  if (from.matched.length === 0) return (transitionName.value = 'fade')
  const a = to.meta.depth ?? 0
  const b = from.meta.depth ?? 0
  transitionName.value = a > b ? 'push' : a < b ? 'pop' : 'fade'
})
</script>

<template>
  <RouterView v-if="isAdmin" />
  <div v-else class="device">
    <RouterView v-slot="{ Component, route }">
      <Transition :name="transitionName">
        <!-- 商品頁保留狀態與捲動位置，從購物車返回時不重新載入 -->
        <KeepAlive include="ShopPage">
          <component :is="Component" :key="`${route.params.slug}:${route.name}`" class="page" />
        </KeepAlive>
      </Transition>
    </RouterView>
  </div>
</template>

<style>
/* 手機全螢幕；桌機呈現為置中的手機卡片 */
.device {
  position: relative;
  width: 100%;
  max-width: 480px;
  height: 100dvh;
  margin: 0 auto;
  overflow: hidden;
  background:
    radial-gradient(120% 60% at 50% 0%, #fbf6ee 0%, transparent 70%),
    var(--bg);
  isolation: isolate;
}
@media (min-width: 640px) {
  body:not(.admin-mode) {
    display: grid;
    place-items: center;
    padding: 28px;
    background:
      radial-gradient(80% 60% at 50% 20%, #f3ecdf 0%, transparent 70%),
      var(--bg-deep);
  }
  .device {
    height: min(880px, calc(100dvh - 56px));
    border-radius: 36px;
    box-shadow:
      0 0 0 1px rgba(90, 60, 35, 0.06),
      0 30px 60px -20px rgba(90, 60, 35, 0.35),
      0 12px 24px -12px rgba(90, 60, 35, 0.2);
  }
}

.page {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: inherit;
}

/* 頁面轉場：前進向左推入，返回向右退出（iOS 式減速曲線，不回彈）
   用 animation 而非 transition，保留狀態的商品頁重新顯示時也能確實播放 */
.push-enter-active,
.push-leave-active,
.pop-enter-active,
.pop-leave-active {
  animation-duration: 380ms;
  animation-timing-function: cubic-bezier(0.32, 0.72, 0, 1);
  animation-fill-mode: both;
}
.push-enter-active,
.pop-leave-active {
  z-index: 2;
  box-shadow: -16px 0 32px rgba(90, 60, 35, 0.1);
}
.push-enter-active {
  animation-name: slide-in-right;
}
.push-leave-active {
  animation-name: recede-left;
}
.pop-enter-active {
  animation-name: return-from-left;
}
.pop-leave-active {
  animation-name: slide-out-right;
}
@keyframes slide-in-right {
  from {
    transform: translateX(100%);
  }
}
@keyframes slide-out-right {
  to {
    transform: translateX(100%);
  }
}
@keyframes recede-left {
  to {
    transform: translateX(-20%);
    opacity: 0.75;
  }
}
@keyframes return-from-left {
  from {
    transform: translateX(-20%);
    opacity: 0.75;
  }
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 240ms var(--ease-out);
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .push-enter-active,
  .push-leave-active,
  .pop-enter-active,
  .pop-leave-active {
    animation-name: none;
  }
}
</style>
