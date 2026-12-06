import { createRouter, createWebHistory } from 'vue-router'
import { useCartStore } from './stores/cart'
import { isSignedIn } from './admin/auth'

// 各社區的前台：/:slug（例如 /lufu）。depth 決定轉場方向：往深一層向左滑入，返回則向右滑出
const shop = () => import('./pages/ShopPage.vue')
const routes = [
  // 舊網址（沒有社區代號）：導到預設社區
  { path: '/', component: () => import('./pages/RootRedirect.vue'), meta: { target: '' } },
  { path: '/cart', component: () => import('./pages/RootRedirect.vue'), meta: { target: 'cart' } },
  { path: '/checkout', component: () => import('./pages/RootRedirect.vue'), meta: { target: 'cart' } },
  { path: '/done', component: () => import('./pages/RootRedirect.vue'), meta: { target: 'done' } },
  { path: '/admin/login', name: 'admin-login', component: () => import('./admin/LoginPage.vue'), meta: { title: '登入', public: true } },
  {
    path: '/admin',
    meta: { requiresAuth: true },
    component: () => import('./admin/AdminLayout.vue'),
    children: [
      { path: '', redirect: '/admin/today' },
      { path: 'today', name: 'admin-today', component: () => import('./admin/TodayPage.vue'), meta: { title: '今日訂單' } },
      { path: 'calendar', name: 'admin-calendar', component: () => import('./admin/CalendarPage.vue'), meta: { title: '出貨日曆' } },
      { path: 'customers', name: 'admin-customers', component: () => import('./admin/CustomersPage.vue'), meta: { title: '客戶紀錄' } },
      { path: 'products', name: 'admin-products', component: () => import('./admin/ProductsPage.vue'), meta: { title: '商品管理' } },
      { path: 'settings', name: 'admin-settings', component: () => import('./admin/SettingsPage.vue'), meta: { title: '團購設定' } },
    ],
  },
  { path: '/:slug', name: 'shop', component: shop, meta: { depth: 0 } },
  { path: '/:slug/cart', name: 'cart', component: () => import('./pages/CartPage.vue'), meta: { depth: 1 } },
  {
    path: '/:slug/checkout',
    name: 'checkout',
    component: () => import('./pages/CheckoutPage.vue'),
    meta: { depth: 2 },
    beforeEnter: (to) => {
      const cart = useCartStore()
      cart.use(to.params.slug)
      if (cart.count === 0) return { name: 'cart', params: to.params }
    },
  },
  { path: '/:slug/done', name: 'done', component: () => import('./pages/DonePage.vue'), meta: { depth: 3 } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (to, from, saved) => (to.path.startsWith('/admin') ? saved || { top: 0 } : undefined),
})

// 後台需要登入
router.beforeEach(async (to) => {
  if (to.matched.some((r) => r.meta.requiresAuth) && !(await isSignedIn())) {
    return { name: 'admin-login', query: { redirect: to.fullPath } }
  }
})

// 進入某社區的頁面時，切換到該社區的購物車
router.beforeEach((to) => {
  if (to.params.slug) useCartStore().use(String(to.params.slug))
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title}｜FreshFruit 後台` : 'Fresh Fruit 社區團購'
})

export default router
