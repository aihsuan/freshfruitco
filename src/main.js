import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './style.css'
import { installErrorLog } from './utils/errorLog'

const app = createApp(App)
installErrorLog(app)
app.use(createPinia()).use(router).mount('#app')
