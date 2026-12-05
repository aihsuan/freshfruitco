<script setup>
// 橫向長條排行：單一系列、同一色，數值直接標在右側
import { computed } from 'vue'

const props = defineProps({
  rows: { type: Array, required: true }, // [{ label, value }]
  unit: { type: String, default: '件' },
  limit: { type: Number, default: 5 },
})
const shown = computed(() => props.rows.slice(0, props.limit))
const max = computed(() => Math.max(1, ...shown.value.map((r) => r.value)))
</script>

<template>
  <ol class="bars">
    <li v-for="r in shown" :key="r.label">
      <div class="head">
        <span class="label">{{ r.label }}</span>
        <span class="value num">{{ r.value }} {{ unit }}</span>
      </div>
      <div class="track" aria-hidden="true">
        <div class="fill" :style="{ '--w': (r.value / max) * 100 + '%' }" />
      </div>
    </li>
  </ol>
</template>

<style scoped>
.bars {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 14px;
}
.head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 6px;
  font-size: 0.95rem;
}
.label {
  font-weight: 500;
}
.value {
  color: var(--ink-soft);
}
.track {
  height: 10px;
  border-radius: 4px;
  background: var(--sand-1);
  overflow: hidden;
}
.fill {
  width: var(--w);
  height: 100%;
  border-radius: 4px;
  background: var(--primary);
  transform-origin: left;
  animation: grow 600ms var(--ease-out) both;
}
@keyframes grow {
  from {
    transform: scaleX(0);
  }
}
</style>
