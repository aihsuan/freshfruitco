import { computed } from 'vue'
import { useRoute } from 'vue-router'

// 目前社區的網址前綴，例如 /lufu
export function useBase() {
  const route = useRoute()
  return computed(() => (route.params.slug ? `/${route.params.slug}` : ''))
}
