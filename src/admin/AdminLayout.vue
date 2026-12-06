<script setup>
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { signOut } from './auth'
import { useAdminStore } from '../stores/admin'
import { useToast } from './useToast'
import AppIcon from '../components/AppIcon.vue'
import './admin.css'

const route = useRoute()
const router = useRouter()

async function logout() {
  await signOut()
  router.replace('/admin/login')
}
const store = useAdminStore()
const { message } = useToast()
onMounted(() => store.load())

const tabs = [
  { to: '/admin/today', label: '今日訂單', icon: 'receipt' },
  { to: '/admin/calendar', label: '出貨日曆', icon: 'calendar' },
  { to: '/admin/customers', label: '客戶紀錄', icon: 'users' },
  { to: '/admin/products', label: '商品管理', icon: 'box' },
  { to: '/admin/settings', label: '團購設定', icon: 'sliders' },
]
</script>

<template>
  <div class="admin">
    <header class="topbar">
      <div class="brand">
        <span class="mark"><AppIcon name="store" :size="22" /></span>
        <div>
          <p class="name serif">FreshFruit <span>Admin</span></p>
          <p class="sub">團購營運管理中心</p>
        </div>
      </div>
      <div class="actions">
        <a href="/" target="_blank" rel="noopener" class="front-link">
          前台 <AppIcon name="external" :size="16" />
        </a>
        <button type="button" class="logout" @click="logout">登出</button>
      </div>
    </header>

    <!-- 社區切換：訂單、日曆、客戶、團購設定都依這裡選的社區顯示 -->
    <div class="scope">
      <label for="scope" class="scope-label">社區</label>
      <select id="scope" class="scope-select" :value="store.scope" @change="store.setScope($event.target.value)">
        <option value="all">全部社區</option>
        <option v-for="c in store.communities" :key="c.id" :value="c.id">{{ c.name }}{{ c.is_active ? '' : '（停用）' }}</option>
      </select>
    </div>

    <!-- 寬螢幕：上方分頁 -->
    <nav class="tabs-top" aria-label="後台功能">
      <RouterLink v-for="t in tabs" :key="t.to" :to="t.to" class="tab-top">{{ t.label }}</RouterLink>
    </nav>

    <main class="content">
      <h1 class="sr-only">{{ route.meta.title }}</h1>
      <p v-if="store.loadingMore" class="loading-more" role="status">載入較早的訂單…</p>
      <p v-if="store.error" class="load-error" role="alert">
        {{ store.error }}
        <button type="button" class="btn soft" @click="store.load(true)">重新載入</button>
      </p>
      <RouterView v-slot="{ Component }">
        <Transition name="admin-fade" mode="out-in">
          <component :is="Component" />
        </Transition>
      </RouterView>
    </main>

    <!-- 手機：底部五個分頁 -->
    <nav class="tabs-bottom" aria-label="後台功能">
      <RouterLink v-for="t in tabs" :key="t.to" :to="t.to" class="tab-bottom">
        <AppIcon :name="t.icon" :size="22" />
        <span>{{ t.label }}</span>
      </RouterLink>
    </nav>

    <Transition name="toast">
      <p v-if="message" class="toast" role="status">{{ message }}</p>
    </Transition>
  </div>
</template>

<style scoped>
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  max-width: 1080px;
  margin: 0 auto;
  padding: 16px 16px 8px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
@media (max-width: 400px) {
  .sub {
    display: none;
  }
  .mark {
    width: 38px;
    height: 38px;
  }
}
.mark {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 12px;
  color: #fff;
  background: var(--grad-primary);
  box-shadow: var(--shadow-raised);
}
.name {
  margin: 0;
  white-space: nowrap;
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1.2;
}
.name span {
  color: var(--primary);
}
.sub {
  margin: 0;
  font-size: 0.8rem;
  color: var(--muted);
}
.front-link {
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 36px;
  padding: 0 12px;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  color: var(--primary-ink);
  font-size: 0.85rem;
  font-weight: 700;
  text-decoration: none;
}

.actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.logout {
  white-space: nowrap;
  min-height: 44px;
  padding: 0 10px;
  color: var(--muted);
  font-size: 0.85rem;
}
.scope {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 1080px;
  margin: 0 auto;
  padding: 4px 16px 0;
}
.scope-label {
  flex: none;
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--muted);
}
.scope-select {
  flex: 1;
  max-width: 320px;
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--sand-3);
  border-radius: var(--radius-pill);
  background: var(--surface);
  font-size: 1rem;
  font-weight: 700;
  color: var(--ink);
  cursor: pointer;
}
.content {
  max-width: 1080px;
  margin: 0 auto;
  padding: 8px 16px calc(96px + var(--safe-bottom));
}
.load-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: var(--danger);
}

.tabs-top {
  display: none;
}
.tabs-bottom {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 40;
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  padding: 6px 4px calc(6px + var(--safe-bottom));
  background: rgba(252, 249, 243, 0.94);
  border-top: 1px solid var(--line);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.tab-bottom {
  display: grid;
  justify-items: center;
  gap: 2px;
  min-height: 52px;
  padding-top: 6px;
  border-radius: 12px;
  color: var(--muted);
  font-size: 0.72rem;
  font-weight: 500;
  text-decoration: none;
  transition: color 160ms;
}
.tab-bottom.router-link-active {
  color: var(--primary);
  font-weight: 700;
}
.tab-bottom.router-link-active :deep(svg) {
  stroke-width: 2.4;
}

@media (min-width: 900px) {
  .tabs-bottom {
    display: none;
  }
  .tabs-top {
    display: flex;
    gap: 6px;
    max-width: 1080px;
    margin: 0 auto;
    padding: 8px 16px 4px;
  }
  .tab-top {
    min-height: 44px;
    padding: 10px 20px;
    border-radius: var(--radius-pill);
    color: var(--muted);
    font-weight: 500;
    text-decoration: none;
    transition:
      background-color 160ms,
      color 160ms;
  }
  .tab-top:hover {
    background: var(--sand-1);
  }
  .tab-top.router-link-active {
    color: var(--ink);
    font-weight: 700;
    background: var(--sand-2);
  }
  .content {
    padding-bottom: 48px;
  }
  .admin :deep(.toast) {
    bottom: 32px;
  }
}

.admin-fade-enter-active,
.admin-fade-leave-active {
  transition:
    opacity 180ms var(--ease-out),
    transform 220ms var(--ease-out);
}
.admin-fade-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.admin-fade-leave-to {
  opacity: 0;
}
.loading-more {
  position: fixed;
  left: 50%;
  top: 12px;
  z-index: 40;
  translate: -50% 0;
  margin: 0;
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(58, 46, 38, 0.86);
  color: #fff;
  font-size: 0.85rem;
}
</style>
