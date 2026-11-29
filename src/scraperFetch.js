const SCRAPINGBEE_URL = 'https://app.scrapingbee.com/api/v1/'
const SCRAPE_TIMEOUT_MS = 30000

export function isBlockedHtml(html) {
  if (!html || html.length < 8000) return true
  return /_____tmd_____|captchaRecaptcha|unusual traffic|哎哟喂,被挤爆啦/i.test(html)
}

/** Readable reason for a failed scrape (shown to the admin next to "לא ניתן לאמת"). */
function reasonForStatus(status, body = '') {
  if (status === 401) return /credit/i.test(body) ? 'נגמרו הקרדיטים בשירות הסריקה' : 'מפתח שירות הסריקה אינו תקין'
  if (status === 402 || status === 403) return 'נגמרו הקרדיטים בשירות הסריקה'
  if (status === 429) return 'שירות הסריקה עמוס, נסו שוב מאוחר יותר'
  return `שירות הסריקה החזיר שגיאה ${status}`
}

async function scrapeOnce(apiKey, pageUrl, mode) {
  const proxyUrl = new URL(SCRAPINGBEE_URL)
  proxyUrl.searchParams.set('api_key', apiKey)
  proxyUrl.searchParams.set('url', pageUrl)
  proxyUrl.searchParams.set('country_code', 'us')
  if (mode === 'stealth') {
    // For sites with strong bot protection (AliExpress shows a captcha to plain proxies).
    proxyUrl.searchParams.set('stealth_proxy', 'true')
    proxyUrl.searchParams.set('render_js', 'true')
  } else {
    proxyUrl.searchParams.set('premium_proxy', 'true')
    proxyUrl.searchParams.set('render_js', 'false')
  }
  const response = await fetch(proxyUrl, { redirect: 'follow', signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS) })
  const body = await response.text()
  if (!response.ok) return { html: null, reason: reasonForStatus(response.status, body), status: response.status }
  if (isBlockedHtml(body)) return { html: null, reason: 'גם שירות הסריקה קיבל דף חסימה', status: response.status }
  return { html: body, reason: '', status: response.status }
}

/**
 * Fetches a page through ScrapingBee: a premium proxy first, then stealth mode if
 * the page comes back blocked. Never hangs: each attempt has a time limit.
 * Returns the HTML (or null) and, when it failed, why.
 */
export async function scrapePage(pageUrl, { allowStealth = true } = {}) {
  const apiKey = process.env.SCRAPINGBEE_API_KEY
  if (!apiKey) return { html: null, reason: 'שירות הסריקה (ScrapingBee) לא מוגדר בשרת', attempts: [] }

  const attempts = []
  for (const mode of allowStealth ? ['premium', 'stealth'] : ['premium']) {
    try {
      const result = await scrapeOnce(apiKey, pageUrl, mode)
      attempts.push({ mode, status: result.status, reason: result.reason })
      if (result.html) return { html: result.html, reason: '', attempts }
      // Key or credit problems will not get better in stealth mode.
      if (result.status === 401 || result.status === 402 || result.status === 403) {
        return { html: null, reason: result.reason, attempts }
      }
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError'
      attempts.push({ mode, status: null, reason: timedOut ? 'פג הזמן' : 'שגיאת חיבור' })
    }
  }
  return { html: null, reason: attempts[attempts.length - 1]?.reason || 'שירות הסריקה לא הצליח', attempts }
}

/** Backwards-compatible: HTML or null. */
export async function fetchHtmlViaScrapingBee(pageUrl) {
  return (await scrapePage(pageUrl)).html
}
