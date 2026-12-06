<script setup>
// 舊網址（沒有社區代號，例如 / 或 /cart）：導到預設社區的對應頁面，保留網址參數
import { onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { fetchDefaultSlug } from '../services/api'

const route = useRoute()
const router = useRouter()
const failed = ref(false)

onMounted(async () => {
  try {
    const slug = await fetchDefaultSlug()
    if (!slug) return (failed.value = true)
    const target = route.meta.target ? `/${route.meta.target}` : ''
    router.replace({ path: `/${slug}${target}`, query: route.query })
  } catch {
    failed.value = true
  }
})
</script>

<template>
  <div class="redirect">
    <p v-if="failed">目前沒有開放的社區，請確認網址。</p>
  </div>
</template>

<style scoped>
.redirect {
  display: grid;
  place-items: center;
  padding: 24px;
  color: var(--muted);
  text-align: center;
}
</style>
