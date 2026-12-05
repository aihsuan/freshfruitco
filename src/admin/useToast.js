import { ref } from 'vue'

const message = ref('')
let timer

export function useToast() {
  function toast(text) {
    message.value = text
    clearTimeout(timer)
    timer = setTimeout(() => (message.value = ''), 2200)
  }
  return { message, toast }
}
