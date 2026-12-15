<script>
// 目前開著的面板（後開的在最後）。面板可以疊在另一個面板上（例如匯出蝦皮裡的編輯內容）
const stack = []
</script>

<script setup>
// 手機：由下往上滑出的面板；寬螢幕：置中對話框
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from '../../components/AppIcon.vue'

const props = defineProps({ open: Boolean, title: { type: String, required: true } })
const emit = defineEmits(['close'])
const panel = ref(null)
let lastFocus = null

const me = {}
// Esc 只關最上面那個；全部關掉才恢復頁面捲動
function onKey(e) {
  if (e.key === 'Escape' && stack[stack.length - 1] === me) emit('close')
}
function leave() {
  const i = stack.indexOf(me)
  if (i < 0) return
  stack.splice(i, 1)
  if (!stack.length) document.body.style.overflow = ''
}

watch(
  () => props.open,
  async (v) => {
    if (v) {
      lastFocus = document.activeElement
      document.addEventListener('keydown', onKey)
      if (!stack.includes(me)) stack.push(me)
      document.body.style.overflow = 'hidden'
      await nextTick()
      panel.value?.querySelector('input:not([type=file]), select, textarea')?.focus({ preventScroll: true })
    } else {
      document.removeEventListener('keydown', onKey)
      leave()
      lastFocus?.focus?.({ preventScroll: true })
    }
  },
)
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey)
  leave()
})
</script>

<template>
  <Teleport to="body">
    <Transition name="sheet">
      <div v-if="open" class="admin sheet-root" @click.self="emit('close')">
        <div ref="panel" class="sheet" role="dialog" aria-modal="true" :aria-label="title">
          <header class="sheet-head">
            <h2 class="serif">{{ title }}</h2>
            <button type="button" class="close" aria-label="關閉" @click="emit('close')">
              <AppIcon name="x" :size="22" />
            </button>
          </header>
          <div class="sheet-body">
            <slot />
          </div>
          <footer v-if="$slots.footer" class="sheet-foot">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.sheet-root {
  position: fixed;
  inset: 0;
  z-index: 80;
  min-height: 0;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  background: rgba(45, 32, 22, 0.42);
}
.sheet {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 560px;
  max-height: 92dvh;
  border-radius: 22px 22px 0 0;
  background: var(--bg);
  box-shadow: 0 -10px 40px -10px rgba(45, 32, 22, 0.35);
}
.sheet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 10px 6px 20px;
}
.sheet-head h2 {
  margin: 0;
  font-size: 1.25rem;
}
.close {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: var(--muted);
}
.sheet-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 20px 12px;
}
.sheet-foot {
  display: flex;
  gap: 10px;
  padding: 12px 20px calc(14px + var(--safe-bottom));
  border-top: 1px solid var(--line);
}
@media (min-width: 720px) {
  .sheet-root {
    align-items: center;
  }
  .sheet {
    border-radius: 22px;
  }
}

.sheet-enter-active,
.sheet-leave-active {
  transition: background-color 260ms;
}
.sheet-enter-active .sheet,
.sheet-leave-active .sheet {
  transition:
    transform 340ms var(--ease-out),
    opacity 260ms;
}
.sheet-enter-from,
.sheet-leave-to {
  background-color: transparent;
}
.sheet-enter-from .sheet,
.sheet-leave-to .sheet {
  transform: translateY(40%);
  opacity: 0;
}
</style>
