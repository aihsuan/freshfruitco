<script setup>
import { useRouter } from 'vue-router'
import AppIcon from './AppIcon.vue'

const props = defineProps({ title: { type: String, required: true }, back: { type: String, default: '' } })
const router = useRouter()

function goBack() {
  // 有站內上一頁就返回（保留捲動位置），否則前往指定頁
  if (window.history.state?.back) router.back()
  else router.push(props.back || '/')
}
</script>

<template>
  <header class="page-header">
    <button v-if="back" type="button" class="back" aria-label="返回上一頁" @click="goBack">
      <AppIcon name="chevron-left" :size="26" />
    </button>
    <h1>{{ title }}</h1>
  </header>
</template>

<style scoped>
.page-header {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 64px;
  padding: 12px 64px 4px;
}
h1 {
  margin: 0;
  font-family: var(--font-serif);
  font-size: 1.4rem;
  font-weight: 700;
  letter-spacing: 0.12em;
}
.back {
  position: absolute;
  left: 12px;
  top: 50%;
  translate: 0 -40%;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--ink);
  transition: background-color 160ms;
}
.back:hover {
  background: rgba(90, 60, 35, 0.06);
}
.back:active {
  background: rgba(90, 60, 35, 0.1);
}
</style>
