import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import './style.css'
import { installErrorLog } from './utils/errorLog'
import { installStaleChunkReload } from './utils/staleChunk'

const app = createApp(App)
installErrorLog(app)
installStaleChunkReload(router)
app.use(createPinia()).use(router).mount('#app')
