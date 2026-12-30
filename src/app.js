import cors from 'cors'
import express from 'express'
import { createClient } from '@supabase/supabase-js'
import {
  fetchImageBuffer,
  fetchOgImage,
  isValidHttpUrl,
  resolveProductLink,
} from './productImage.js'
import { HttpError } from './lib/http.js'
import { getScrapingUsage } from './scraperFetch.js'
import checkoutRoutes from './routes/checkout.js'
import voucherRoutes, { shareRouter } from './routes/vouchers.js'
import trackingRoutes from './routes/tracking.js'
import adminRoutes from './routes/admin.js'
import cronRoutes from './routes/cron.js'
import yourRoomRoutes from './routes/yourRoom.js'
import roomRoutes from './routes/rooms.js'
import authRoutes from './routes/auth.js'
import helpRoutes from './routes/help.js'
import ellaRoutes from './routes/ella.js'
import { isAllowedOrigin } from './lib/origins.js'
import { aiState } from './lib/geminiModels.js'
import { emailConfigured } from './lib/email.js'
import { consultPublicRoutes, googleCallbackRoute } from './routes/consult.js'
import { googleConfigured } from './lib/googleCalendar.js'

function getSupabase() {
  const supabaseUrl = process.env.SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Missing SUPABASE_URL or SUPABASE_PUBLISHABLE_KEY')
  }

  return createClient(supabaseUrl, supabaseKey)
}

const app = express()

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || isAllowedOrigin(origin)) {
        callback(null, origin || true)
        return
      }
      callback(null, false)
    },
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
)
const smallJson = express.json({ limit: '200kb' })
const photoJson = express.json({ limit: '4mb' })
// Routes that receive images (room photo, admin image classification) get a larger body limit.
const PHOTO_ROUTES = new Set(['/api/ella/chat', '/api/rooms/visualize', '/api/rooms/mix-match', '/api/rooms/design/photo', '/api/admin/packages/agent', '/api/admin/ai-design/style', '/api/admin/code-agent/step', '/api/admin/media/classify', '/api/admin/studio/import', '/api/admin/studio/builder', '/api/admin/studio/scout', '/api/admin/guides/corners'])
app.use((req, res, next) => (PHOTO_ROUTES.has(req.path) ? photoJson : smallJson)(req, res, next))

app.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'design-back',
    endpoints: [
      '/api/health',
      '/api/product-image',
      '/api/image-proxy',
      '/api/checkout/*',
      '/api/vouchers/*',
      '/api/referrals/visit',
      '/api/events',
      '/api/admin/*',
    ],
  })
})

app.get('/api/resolve-product-link', async (req, res) => {
  const sourceUrl = req.query.url
  if (!isValidHttpUrl(sourceUrl)) {
    res.status(400).json({ error: 'Invalid or missing url' })
    return
  }

  try {
    const resolved = await resolveProductLink(sourceUrl.trim())
    if (!resolved) {
      res.status(422).json({ error: 'Could not resolve product link' })
      return
    }
    res.json({ ...resolved, sourceUrl: sourceUrl.trim() })
  } catch (err) {
    res.status(502).json({ error: String(err) })
  }
})

app.get('/api/product-image', async (req, res) => {
  const sourceUrl = req.query.url
  if (!isValidHttpUrl(sourceUrl)) {
    res.status(400).json({ error: 'Invalid or missing url' })
    return
  }

  try {
    const trimmedUrl = sourceUrl.trim()
    const resolved = await resolveProductLink(trimmedUrl)
    const imageUrl = await fetchOgImage(trimmedUrl)
    if (!imageUrl) {
      res.status(422).json({
        error: process.env.SCRAPINGBEE_API_KEY
          ? 'No product image found for this link'
          : 'AliExpress blocked automated fetch. Add SCRAPINGBEE_API_KEY on the backend, use a local backend override, or paste direct alicdn image URLs.',
        itemId: resolved?.itemId ?? null,
        productUrl: resolved?.productUrl ?? null,
      })
      return
    }
    res.json({
      imageUrl,
      sourceUrl: trimmedUrl,
      itemId: resolved?.itemId ?? null,
      productUrl: resolved?.productUrl ?? null,
    })
  } catch (err) {
    res.status(502).json({ error: String(err) })
  }
})

app.get('/api/image-proxy', async (req, res) => {
  const imageUrl = req.query.url
  if (!isValidHttpUrl(imageUrl)) {
    res.status(400).json({ error: 'Invalid or missing url' })
    return
  }

  try {
    const { buffer, contentType } = await fetchImageBuffer(imageUrl.trim())
    res.setHeader('Content-Type', contentType.split(';')[0])
    res.setHeader('Cache-Control', 'public, max-age=86400')
    res.send(buffer)
  } catch (err) {
    res.status(502).json({ error: String(err) })
  }
})

app.get('/api/health', async (_req, res) => {
  try {
    const supabase = getSupabase()
    const { error } = await supabase.auth.getSession()
    // Status only (no numbers or keys), so a deploy can be checked from outside.
    const scraping = (await getScrapingUsage()).state
    const ai = await aiState()
    res.json({
      ok: !error,
      supabase: error ? `error: ${error.message}` : 'connected',
      version: (process.env.VERCEL_GIT_COMMIT_SHA || 'local').slice(0, 7),
      scraping,
      ai,
      email: emailConfigured() ? 'configured' : 'missing',
      google: googleConfigured() ? 'configured' : 'missing',
    })
  } catch (err) {
    res.status(500).json({ ok: false, supabase: String(err) })
  }
})

app.use('/api/checkout', checkoutRoutes)
app.use('/api/vouchers', voucherRoutes)
app.use('/api/rooms/design', yourRoomRoutes)
app.use('/api/rooms', roomRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/help', helpRoutes)
app.use('/api/ella', ellaRoutes)
app.use('/api/g', shareRouter)
app.use('/api', trackingRoutes)
app.use('/api/admin/google/callback', googleCallbackRoute)
app.use('/api/consult', consultPublicRoutes)
app.use('/api/admin', adminRoutes)
app.use('/api/cron', cronRoutes)

app.use((err, req, res, next) => {
  if (res.headersSent) {
    next(err)
    return
  }
  if (err instanceof HttpError) {
    const origin = req.headers.origin
    if (origin && isAllowedOrigin(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    res.status(err.status).json({ error: err.message, details: err.details })
    return
  }
  const privateRoute=/^\/api\/(?:ella(?:\/|$)|rooms\/design(?:\/|$))/.test(req.path)
  if(privateRoute)console.error('Private room request failed');else console.error(err)
  const origin = req.headers.origin
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  const message = err instanceof Error ? err.message : typeof err?.message === 'string' ? err.message : String(err)
  res.status(500).json({ error: privateRoute?'שגיאת שרת, נסו שוב':message || 'שגיאת שרת, נסו שוב' })
})

export default app
