<script setup>
import AppIcon from './AppIcon.vue'

defineProps({
  qty: { type: Number, required: true },
  label: { type: String, required: true },
  size: { type: String, default: 'md' }, // md | lg
  max: { type: Number, default: 99 },
})
const emit = defineEmits(['increase', 'decrease'])
</script>

<template>
  <div class="stepper" :class="size" role="group" :aria-label="`${label} 數量`">
    <button type="button" class="step" :aria-label="`減少 ${label}`" @click="emit('decrease')">
      <AppIcon name="minus" :size="18" />
    </button>
    <Transition name="tick" mode="out-in">
      <span :key="qty" class="qty num" aria-live="polite">{{ qty }}</span>
    </Transition>
    <button type="button" class="step" :aria-label="`增加 ${label}`" :disabled="qty >= max" @click="emit('increase')">
      <AppIcon name="plus" :size="18" />
    </button>
  </div>
</template>

<style scoped>
.stepper {
  display: inline-flex;
  align-items: center;
  border-radius: var(--radius-pill);
  background: var(--sand-1);
  box-shadow: var(--shadow-inset);
  color: var(--primary-deep);
}
.stepper.lg {
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow:
    0 2px 6px -2px rgba(90, 60, 35, 0.12),
    inset 0 1px 0 #fff;
}
.step {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  transition:
    transform 140ms var(--ease-out),
    background-color 140ms;
}
.step:disabled {
  opacity: 0.3;
  cursor: not-allowed;
}
.step:active {
  transform: scale(0.88);
  background: rgba(166, 95, 70, 0.12);
}
.qty {
  min-width: 1.6em;
  text-align: center;
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--ink);
}
.tick-enter-active,
.tick-leave-active {
  transition:
    transform 140ms var(--ease-out),
    opacity 140ms;
}
.tick-enter-from {
  transform: translateY(6px);
  opacity: 0;
}
.tick-leave-to {
  transform: translateY(-6px);
  opacity: 0;
}
</style>
