<script setup>
// 環形圖：各項佔比。最多 5 項，其餘併入「其他」；旁邊清單標名稱、件數、百分比（不只靠顏色辨識）
import { computed, ref, watch } from 'vue'

const props = defineProps({
  rows: { type: Array, required: true }, // [{ key, label, value }]，由多到少
  unit: { type: String, default: '件' },
  label: { type: String, default: '' },
})
// 已用色盲模擬檢查過彼此的差異；「其他」固定用灰棕色
const COLORS = ['#8f3a24', '#e0a83c', '#2f93a8', '#3b3578', '#e39ab4']
const OTHER = '#7d756b'
const R = 42
const LEN = 2 * Math.PI * R

const total = computed(() => props.rows.reduce((n, r) => n + r.value, 0))
const slices = computed(() => {
  // 剛好 6 項時直接併成「其他」就只剩 1 項，沒有意義，所以第 6 項單獨顯示原名
  const top = props.rows.slice(0, 5).map((r, i) => ({ ...r, color: COLORS[i] }))
  const rest = props.rows.slice(5)
  if (rest.length === 1) top.push({ ...rest[0], color: OTHER })
  else if (rest.length) top.push({ key: '_other', label: `其他 ${rest.length} 項`, value: rest.reduce((n, r) => n + r.value, 0), color: OTHER })
  let at = 0
  const gap = top.length > 1 ? 1.6 : 0
  return top.map((s) => {
    const len = (s.value / total.value) * LEN
    const out = { ...s, dash: `${Math.max(len - gap, 0.8)} ${LEN}`, offset: -at, pct: Math.round((s.value / total.value) * 100) }
    at += len
    return out
  })
})
const active = ref('')
watch(() => props.rows, () => (active.value = ''))
const focus = computed(() => slices.value.find((s) => s.key === active.value))
</script>

<template>
  <figure class="donut">
    <div class="ring">
      <svg viewBox="0 0 100 100" role="img" :aria-label="`${label}：${slices.map((s) => `${s.label} ${s.value} ${unit}`).join('、')}`">
        <circle
          v-for="s in slices"
          :key="s.key"
          cx="50"
          cy="50"
          :r="R"
          fill="none"
          :stroke="s.color"
          :stroke-width="active === s.key ? 16 : 13"
          :stroke-dasharray="s.dash"
          :stroke-dashoffset="s.offset"
          :opacity="active && active !== s.key ? 0.35 : 1"
          @mouseenter="active = s.key"
          @mouseleave="active = ''"
          @click="active = active === s.key ? '' : s.key"
        />
      </svg>
      <p class="center" aria-hidden="true">
        <strong class="num">{{ focus ? focus.value : total }}</strong>
        <small>{{ focus ? focus.label : `共${unit}數` }}</small>
      </p>
    </div>
    <ul class="legend">
      <li v-for="s in slices" :key="s.key">
        <button type="button" :class="{ on: active === s.key }" @mouseenter="active = s.key" @mouseleave="active = ''" @focus="active = s.key" @blur="active = ''">
          <span class="dot" :style="{ background: s.color }" aria-hidden="true" />
          <span class="name">{{ s.label }}</span>
          <span class="num val">{{ s.value }} {{ unit }}</span>
          <span class="num pct">{{ s.pct }}%</span>
        </button>
      </li>
    </ul>
  </figure>
</template>

<style scoped>
.donut {
  display: grid;
  grid-template-columns: 128px 1fr;
  align-items: center;
  gap: 16px;
  margin: 0;
}
.ring {
  position: relative;
}
svg {
  display: block;
  width: 100%;
  rotate: -90deg;
  overflow: visible;
}
circle {
  cursor: pointer;
  transition:
    opacity 160ms,
    stroke-width 160ms;
}
.center {
  position: absolute;
  inset: 22%;
  display: grid;
  place-content: center;
  margin: 0;
  text-align: center;
  pointer-events: none;
}
.center strong {
  font-size: 1.3rem;
  line-height: 1.1;
}
.center small {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  font-size: 0.72rem;
  line-height: 1.25;
  color: var(--muted);
}
.legend {
  list-style: none;
  min-width: 0;
  margin: 0;
  padding: 0;
}
.legend button {
  display: grid;
  grid-template-columns: 12px 1fr auto 2.6em;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 34px;
  padding: 3px 6px;
  border-radius: 8px;
  text-align: left;
  font-size: 0.9rem;
}
.legend button.on {
  background: var(--sand-1);
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 3px;
}
.name {
  overflow-wrap: anywhere;
  line-height: 1.3;
}
.val {
  white-space: nowrap;
  color: var(--ink-soft);
}
.pct {
  text-align: right;
  font-weight: 700;
}
@media (max-width: 420px) {
  .donut {
    grid-template-columns: 104px 1fr;
    gap: 10px;
  }
}
</style>
