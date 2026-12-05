<script setup>
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { authMode, demoReady, signIn } from './auth'
import AppIcon from '../components/AppIcon.vue'
import './admin.css'

const route = useRoute()
const router = useRouter()
const email = ref('')
const password = ref('')
const show = ref(false)
const busy = ref(false)
const error = ref('')

async function submit() {
  error.value = ''
  if ((authMode === 'supabase' && !email.value) || !password.value) {
    error.value = authMode === 'supabase' ? '請輸入 Email 和密碼' : '請輸入密碼'
    return
  }
  busy.value = true
  try {
    await signIn(email.value.trim(), password.value)
    const to = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/admin') ? route.query.redirect : '/admin/today'
    router.replace(to)
  } catch (e) {
    error.value = e.message
    password.value = ''
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="admin login">
    <form class="panel box" novalidate @submit.prevent="submit">
      <span class="mark"><AppIcon name="store" :size="26" /></span>
      <h1 class="serif">FreshFruit <span>Admin</span></h1>
      <p class="sub">團購營運管理中心</p>

      <p v-if="authMode === 'demo' && !demoReady" class="notice" role="alert">
        示範模式尚未設定後台密碼。請在專案的 <code>.env.local</code> 設定 <code>VITE_DEMO_ADMIN_PASSWORD</code> 後重新啟動。
      </p>

      <div v-if="authMode === 'supabase'" class="field">
        <label for="l-email">Email</label>
        <input id="l-email" v-model="email" type="email" class="input" autocomplete="username" inputmode="email" />
      </div>
      <div class="field">
        <label for="l-pw">密碼</label>
        <div class="pw">
          <input
            id="l-pw"
            v-model="password"
            :type="show ? 'text' : 'password'"
            class="input"
            :class="{ invalid: error }"
            autocomplete="current-password"
            aria-describedby="l-err"
          />
          <button type="button" class="eye" :aria-label="show ? '隱藏密碼' : '顯示密碼'" :aria-pressed="show" @click="show = !show">
            {{ show ? '隱藏' : '顯示' }}
          </button>
        </div>
        <p id="l-err" class="error" role="alert">{{ error }}</p>
      </div>
      <button type="submit" class="btn primary full" :disabled="busy">{{ busy ? '登入中…' : '登入後台' }}</button>
      <a href="/" class="back">回到前台</a>
    </form>
  </div>
</template>

<style scoped>
.login {
  display: grid;
  place-items: center;
  padding: 24px 16px;
}
.box {
  width: 100%;
  max-width: 380px;
  padding: 28px 22px 20px;
  text-align: center;
}
.mark {
  display: inline-grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  color: #fff;
  background: var(--grad-primary);
  box-shadow: var(--shadow-raised);
}
h1 {
  margin: 14px 0 0;
  font-size: 1.5rem;
}
h1 span {
  color: var(--primary);
}
.sub {
  margin: 2px 0 22px;
  color: var(--muted);
  font-size: 0.9rem;
}
.field {
  text-align: left;
}
.pw {
  position: relative;
}
.pw .input {
  padding-right: 64px;
}
.eye {
  position: absolute;
  right: 4px;
  top: 2px;
  min-width: 52px;
  height: 44px;
  color: var(--primary-ink);
  font-size: 0.85rem;
  font-weight: 700;
}
.error {
  min-height: 1.3em;
}
.full {
  width: 100%;
  min-height: 50px;
}
.back {
  display: inline-block;
  margin-top: 14px;
  padding: 8px;
  color: var(--muted);
  font-size: 0.88rem;
}
.notice {
  margin: 0 0 16px;
  padding: 10px 12px;
  border-radius: var(--radius-sm);
  background: var(--warn-bg);
  color: var(--warn-ink);
  font-size: 0.85rem;
  text-align: left;
}
code {
  font-size: 0.8rem;
}
</style>
