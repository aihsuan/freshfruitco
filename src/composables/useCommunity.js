import { computed } from 'vue'
import { useSiteStore } from '../stores/site'

// 社區名稱：讀取後台「團購設定」（一個社區一個專案）
export function useCommunity() {
  const site = useSiteStore()
  site.load()
  return computed(() => site.settings?.community_name || '')
}
