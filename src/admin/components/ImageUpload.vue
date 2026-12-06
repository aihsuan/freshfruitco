<script setup>
// 圖片上傳：選檔後自動裁切 / 縮放成規定尺寸，再上傳
import { ref } from 'vue'
import { resizeImage } from '../../utils/image'
import { uploadImage } from '../../services/api'
import AppIcon from '../../components/AppIcon.vue'

const props = defineProps({
  modelValue: { type: String, default: '' },
  spec: { type: Object, required: true }, // MEDIA.xxx
  mode: { type: String, default: 'cover' }, // cover 裁切填滿；contain 完整保留
  folder: { type: String, required: true },
  label: { type: String, default: '上傳圖片' },
  id: { type: String, required: true },
})
const emit = defineEmits(['update:modelValue'])

const busy = ref(false)
const error = ref('')
const note = ref('')

async function onFile(e) {
  const file = e.target.files?.[0]
  e.target.value = ''
  if (!file) return
  busy.value = true
  error.value = ''
  note.value = ''
  try {
    const out = await resizeImage(file, props.spec, props.mode)
    const url = await uploadImage(out.blob, props.folder)
    emit('update:modelValue', url)
    const o = out.original
    note.value =
      o.width < props.spec.width || o.height < props.spec.height
        ? `原圖 ${o.width}×${o.height} px 小於建議尺寸，可能不夠清晰`
        : `已處理為 ${out.width}×${out.height} px`
  } catch (err) {
    error.value = err.message || '上傳失敗，請再試一次'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="uploader">
    <label :for="id" class="drop" :class="{ has: modelValue, busy }" :style="{ aspectRatio: `${spec.width} / ${spec.height}` }">
      <img v-if="modelValue" :src="modelValue" alt="預覽" :class="mode" />
      <span v-if="!modelValue || busy" class="placeholder">
        <span v-if="busy" class="spinner" aria-hidden="true" />
        <AppIcon v-else name="upload" :size="26" />
        <span>{{ busy ? '處理中…' : label }}</span>
      </span>
      <span v-else class="replace"><AppIcon name="image" :size="16" /> 更換圖片</span>
    </label>
    <input :id="id" type="file" accept="image/*" class="sr-only" :disabled="busy" @change="onFile" />
    <p class="hint">
      建議尺寸 <strong class="num">{{ spec.width }} × {{ spec.height }} px</strong>（{{ spec.ratio }}），{{ spec.formats }}。
      {{ { cover: '上傳後會自動置中裁切成這個比例。', pad: '上傳後會完整縮進這個比例，不會裁切，空白處補上圖片邊緣的顏色。' }[mode] || '上傳後會等比縮放、保留透明背景。' }}
    </p>
    <p v-if="note" class="hint ok" role="status">{{ note }}</p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.uploader {
  display: grid;
  gap: 6px;
}
.drop {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  overflow: hidden;
  border: 1.5px dashed var(--sand-3);
  border-radius: var(--radius);
  background: var(--sand-1);
  color: var(--primary-ink);
  cursor: pointer;
  transition:
    border-color 160ms,
    background-color 160ms;
}
.drop:hover {
  border-color: var(--primary);
}
.uploader:has(input:focus-visible) .drop {
  outline: 3px solid rgba(166, 95, 70, 0.5);
  outline-offset: 2px;
}
.drop.has {
  border-style: solid;
}
.drop img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}
.drop img.cover {
  object-fit: cover;
}
.drop img.contain {
  object-fit: contain;
  padding: 8px;
  background:
    repeating-conic-gradient(#efe7da 0% 25%, #f8f3ea 0% 50%) 50% / 16px 16px;
}
.placeholder {
  position: relative;
  display: grid;
  justify-items: center;
  gap: 6px;
  font-weight: 700;
  font-size: 0.92rem;
}
.drop.has .placeholder {
  padding: 8px 14px;
  border-radius: var(--radius-pill);
  background: rgba(252, 249, 243, 0.9);
}
.replace {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border-radius: var(--radius-pill);
  background: rgba(252, 249, 243, 0.92);
  font-size: 0.82rem;
  font-weight: 700;
}
.hint.ok {
  color: var(--ok-ink);
}
.spinner {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 3px solid var(--sand-3);
  border-top-color: var(--primary);
  animation: spin 700ms linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
