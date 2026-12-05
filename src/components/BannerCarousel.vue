<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { MEDIA } from '../config/media'

const props = defineProps({ banners: { type: Array, required: true } })

const track = ref(null)
const index = ref(0)
let timer = null
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

function goTo(i) {
  const el = track.value
  if (!el) return
  el.scrollTo({ left: i * el.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' })
}

function onScroll() {
  const el = track.value
  index.value = Math.round(el.scrollLeft / el.clientWidth)
}

// 自動輪播：5 秒換一張，使用者觸碰或滑動時暫停
function start() {
  stop()
  if (reduceMotion || props.banners.length < 2) return
  timer = setInterval(() => goTo((index.value + 1) % props.banners.length), 5000)
}
function stop() {
  clearInterval(timer)
}
onMounted(start)
onBeforeUnmount(stop)
</script>

<template>
  <section
    v-if="banners.length"
    class="banner"
    aria-roledescription="輪播"
    aria-label="活動消息"
    @pointerdown="stop"
    @pointerup="start"
    @mouseenter="stop"
    @mouseleave="start"
    @focusin="stop"
    @focusout="start"
  >
    <div ref="track" class="track" @scroll.passive="onScroll">
      <div
        v-for="(b, i) in banners"
        :key="b.id"
        class="slide"
        role="group"
        aria-roledescription="投影片"
        :aria-label="`${i + 1} / ${banners.length}`"
      >
        <img
          :src="b.image_url"
          :alt="b.alt || b.title || ''"
          :width="MEDIA.banner.width"
          :height="MEDIA.banner.height"
          :loading="i === 0 ? 'eager' : 'lazy'"
          :fetchpriority="i === 0 ? 'high' : undefined"
        />
        <div v-if="b.title" class="copy">
          <p class="title serif">{{ b.title }}</p>
          <p v-if="b.subtitle" class="subtitle">{{ b.subtitle }}</p>
        </div>
      </div>
    </div>

    <div v-if="banners.length > 1" class="dots">
      <button
        v-for="(b, i) in banners"
        :key="b.id"
        type="button"
        class="dot"
        :class="{ on: i === index }"
        :aria-label="`第 ${i + 1} 張`"
        :aria-current="i === index"
        @click="goTo(i)"
      />
    </div>
  </section>
</template>

<style scoped>
.banner {
  position: relative;
  border-radius: var(--radius-lg);
  overflow: hidden;
  box-shadow: var(--shadow-card);
  background: var(--sand-1);
}
.track {
  display: flex;
  overflow-x: auto;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
  overscroll-behavior-x: contain;
}
.track::-webkit-scrollbar {
  display: none;
}
.slide {
  position: relative;
  flex: 0 0 100%;
  aspect-ratio: 2 / 1;
  scroll-snap-align: start;
  color: #fff;
}
.slide img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
/* 有標題時加漸層遮罩，確保白字可讀 */
.copy {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  padding: 0 22px;
  background: linear-gradient(90deg, rgba(58, 40, 28, 0.68) 0%, rgba(58, 40, 28, 0.35) 55%, transparent 85%);
}
.title {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0.06em;
}
.subtitle {
  margin: 4px 0 0;
  font-size: 0.9rem;
  opacity: 0.92;
}

.dots {
  position: absolute;
  right: 14px;
  bottom: 10px;
  display: flex;
}
.dot {
  display: grid;
  place-items: center;
  width: 22px;
  height: 24px;
}
.dot::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: var(--radius-pill);
  background: rgba(255, 255, 255, 0.6);
  transition:
    width 260ms var(--ease-out),
    background-color 260ms;
}
.dot.on::before {
  width: 16px;
  background: #fff;
}
</style>
