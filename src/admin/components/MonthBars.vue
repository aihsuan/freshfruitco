<script setup>
// 每月消費直條圖：單一系列；當月加深並直接標數值，其他月份點按 / 滑過顯示數值
import { computed, ref } from 'vue'
import { money } from '../../utils/format'

const props = defineProps({
  rows: { type: Array, required: true }, // [{ label, value, current }]
  caption: { type: String, default: '每月消費金額' },
})
const max = computed(() => Math.max(1, ...props.rows.map((r) => r.value)))
const active = ref(-1)
</script>

<template>
  <figure class="chart">
    <div class="plot" @mouseleave="active = -1">
      <button
        v-for="(r, i) in rows"
        :key="r.label"
        type="button"
        class="col"
        :class="{ current: r.current, active: active === i }"
        :aria-label="`${r.label} ${money(r.value)}`"
        @mouseenter="active = i"
        @focus="active = i"
        @click="active = active === i ? -1 : i"
      >
        <span v-if="r.current || active === i" class="tip num">{{ money(r.value) }}</span>
        <span class="bar" :style="{ '--h': Math.max(r.value ? 4 : 0, (r.value / max) * 100) + '%' }" />
      </button>
    </div>
    <div class="labels" aria-hidden="true">
      <span v-for="r in rows" :key="r.label" :class="{ current: r.current }">{{ r.label }}</span>
    </div>
    <!-- 給螢幕閱讀器的表格版本 -->
    <table class="sr-only">
      <caption>{{ caption }}</caption>
      <tr v-for="r in rows" :key="r.label"><th scope="row">{{ r.label }}</th><td>{{ money(r.value) }}</td></tr>
    </table>
  </figure>
</template>

<style scoped>
.chart {
  margin: 0;
}
.plot {
  display: grid;
  grid-template-columns: repeat(v-bind('rows.length'), 1fr);
  align-items: end;
  gap: 2px;
  height: 180px;
  padding-top: 26px;
  border-bottom: 1px solid var(--line);
}
.col {
  position: relative;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  cursor: pointer;
}
.bar {
  width: min(70%, 44px);
  height: var(--h);
  border-radius: 4px 4px 0 0;
  background: var(--primary);
  opacity: 0.72;
  transform-origin: bottom;
  animation: rise 600ms var(--ease-out) both;
  transition: opacity 160ms;
}
.col.current .bar,
.col.active .bar {
  opacity: 1;
}
.col.current .bar {
  background: var(--primary-deep);
}
.tip {
  position: absolute;
  bottom: calc(var(--h, 0%) + 4px);
  left: 50%;
  translate: -50% 0;
  white-space: nowrap;
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--ink);
  pointer-events: none;
}
.col .tip {
  bottom: auto;
  top: -22px;
}
@keyframes rise {
  from {
    transform: scaleY(0);
  }
}
.labels {
  display: grid;
  grid-template-columns: repeat(v-bind('rows.length'), 1fr);
  margin-top: 6px;
  text-align: center;
  font-size: 0.82rem;
  color: var(--muted);
}
.labels .current {
  color: var(--ink);
  font-weight: 700;
}
</style>
