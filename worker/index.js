// Cloudflare Worker：網頁本身仍是靜態檔（dist），這裡只做一件事——
// 有人（例如 LINE、Facebook 的預覽機器人）讀取社區網址 /:slug 時，
// 把該社區的名稱、副標、分享圖寫進 <head> 的分享標籤（Open Graph），讓分享連結出現縮圖與介紹。
// 預覽機器人不會執行 JavaScript，所以必須在伺服器端放好。

const RESERVED = new Set(['admin', 'cart', 'checkout', 'done', 'assets', 'api'])
const SITE = 'Fresh Fruit 社區團購'
const DEFAULT_DESC = '產地直送的當季水果，社區一起團購'

// 讀社區資料（Supabase 公開 API；結果在 Cloudflare 快取 5 分鐘）
async function getCommunity(slug, env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return null
  const url =
    `${env.SUPABASE_URL}/rest/v1/communities?select=name,tagline,share_image_url,logo_url` +
    `&slug=eq.${encodeURIComponent(slug)}&is_active=eq.true&limit=1`
  try {
    const res = await fetch(url, {
      headers: { apikey: env.SUPABASE_ANON_KEY, Accept: 'application/json' },
      cf: { cacheTtl: 300, cacheEverything: true },
    })
    if (!res.ok) return null
    const rows = await res.json()
    return rows?.[0] || null
  } catch {
    return null
  }
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

class SetContent {
  constructor(value) {
    this.value = value
  }
  element(el) {
    el.setAttribute('content', this.value)
  }
}

export default {
  async fetch(request, env) {
    const res = await env.ASSETS.fetch(request)
    const url = new URL(request.url)
    const slug = url.pathname.split('/').filter(Boolean)[0]
    const isHtml = (res.headers.get('content-type') || '').includes('text/html')
    if (request.method !== 'GET' || !isHtml || !slug || RESERVED.has(slug) || slug.includes('.')) return res

    const c = await getCommunity(slug, env)
    if (!c) return res

    const title = `${c.name}｜${SITE}`
    const desc = (c.tagline || '').trim() || DEFAULT_DESC
    const image = /^https?:\/\//.test(c.share_image_url || '') ? c.share_image_url : /^https?:\/\//.test(c.logo_url || '') ? c.logo_url : ''
    const pageUrl = `${url.origin}/${slug}`

    return new HTMLRewriter()
      .on('title', { element: (el) => el.setInnerContent(title) })
      .on('meta[name="description"]', new SetContent(desc))
      .on('meta[property="og:title"]', new SetContent(title))
      .on('meta[property="og:description"]', new SetContent(desc))
      .on('meta[name="twitter:title"]', new SetContent(title))
      .on('meta[name="twitter:description"]', new SetContent(desc))
      .on('head', {
        element(el) {
          let extra = `<meta property="og:url" content="${esc(pageUrl)}" />`
          if (image) {
            extra +=
              `<meta property="og:image" content="${esc(image)}" />` +
              (c.share_image_url ? '<meta property="og:image:width" content="1200" /><meta property="og:image:height" content="1200" />' : '') +
              `<meta name="twitter:image" content="${esc(image)}" />`
          }
          el.append(extra, { html: true })
        },
      })
      .transform(res)
  },
}
