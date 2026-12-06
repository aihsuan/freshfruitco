import { computed } from 'vue'
import { useSiteStore } from '../stores/site'

// 目前社區的名稱
export function useCommunity() {
  const site = useSiteStore()
  return computed(() => site.community?.name || '')
}
