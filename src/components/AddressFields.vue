<script setup>
// 地址欄位：縣市、區、詳細地址；收件人另外有姓名與電話。直接寫進結帳頁的 form（欄位名稱為 `${who}_...`）
import { computed } from 'vue'
import { TW_CITIES, TW_DISTRICTS, zipOf } from '../data/twDistricts'
import AppIcon from './AppIcon.vue'

const props = defineProps({
  form: { type: Object, required: true },
  errors: { type: Object, required: true },
  who: { type: String, required: true }, // buyer｜recipient
  label: { type: String, required: true },
})
const districts = computed(() => TW_DISTRICTS[props.form[`${props.who}_city`]] || [])
</script>

<template>
  <template v-if="who === 'recipient'">
    <div class="field">
      <label for="f-recipient-name" class="label">收件人姓名</label>
      <input id="f-recipient-name" v-model="form.recipient_name" class="input" :class="{ invalid: errors.recipient_name }" placeholder="請輸入收件人姓名" autocomplete="off" maxlength="40" :aria-invalid="!!errors.recipient_name" aria-describedby="e-recipient-name" />
      <p id="e-recipient-name" class="error" role="alert">{{ errors.recipient_name }}</p>
    </div>
    <div class="field">
      <label for="f-recipient-phone" class="label">收件人電話</label>
      <input id="f-recipient-phone" v-model="form.recipient_phone" class="input num" :class="{ invalid: errors.recipient_phone }" type="tel" inputmode="tel" placeholder="手機或市話" autocomplete="off" maxlength="20" :aria-invalid="!!errors.recipient_phone" aria-describedby="e-recipient-phone" />
      <p id="e-recipient-phone" class="error" role="alert">{{ errors.recipient_phone }}</p>
    </div>
  </template>
  <fieldset class="field addr" :aria-describedby="`e-${who}-address`">
    <legend class="label">{{ label }}</legend>
    <div class="addr-row">
      <div class="select-wrap">
        <label :for="`f-${who}-city`" class="sr-only">縣市</label>
        <select :id="`f-${who}-city`" v-model="form[`${who}_city`]" class="input" :class="{ placeholder: !form[`${who}_city`], invalid: errors[`${who}_address`] && !form[`${who}_city`] }">
          <option value="" disabled>請選擇縣市</option>
          <option v-for="c in TW_CITIES" :key="c" :value="c">{{ c }}</option>
        </select>
        <AppIcon name="chevron-down" class="select-icon" />
      </div>
      <div class="select-wrap">
        <label :for="`f-${who}-district`" class="sr-only">鄉鎮市區</label>
        <select :id="`f-${who}-district`" v-model="form[`${who}_district`]" class="input" :class="{ placeholder: !form[`${who}_district`], invalid: errors[`${who}_address`] && form[`${who}_city`] && !form[`${who}_district`] }" :disabled="!form[`${who}_city`]">
          <option value="" disabled>請選擇區域</option>
          <option v-for="d in districts" :key="d" :value="d">{{ d }}</option>
        </select>
        <AppIcon name="chevron-down" class="select-icon" />
      </div>
    </div>
    <p v-if="zipOf(form[`${who}_city`], form[`${who}_district`])" class="zip num">郵遞區號 {{ zipOf(form[`${who}_city`], form[`${who}_district`]) }}</p>
    <label :for="`f-${who}-address`" class="sr-only">詳細地址</label>
    <input :id="`f-${who}-address`" v-model="form[`${who}_address`]" class="input addr-detail" :class="{ invalid: errors[`${who}_address`] && !form[`${who}_address`].trim() }" placeholder="路名、巷弄、門牌、樓層" autocomplete="off" maxlength="120" />
    <p :id="`e-${who}-address`" class="error" role="alert">{{ errors[`${who}_address`] }}</p>
  </fieldset>
</template>

<style scoped src="./form-fields.css"></style>
<style scoped>
.addr {
  margin-bottom: 6px;
}
.addr-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.addr-detail {
  margin-top: 10px;
}
.zip {
  margin: 6px 2px 0;
  font-size: 0.82rem;
  color: var(--muted);
}
</style>
