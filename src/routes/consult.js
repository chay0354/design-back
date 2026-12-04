import { Router } from 'express'
import { route } from '../lib/http.js'
import { publicConsultConfig } from '../lib/consult.js'
import { adminReturnUrl, checkState, finishConnect } from '../lib/googleCalendar.js'

/** Public: whether the consult service is shown on the site, its price and length. */
export const consultPublicRoutes = Router()
consultPublicRoutes.get(
  '/config',
  route(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=0, s-maxage=10')
    res.json(await publicConsultConfig())
  }),
)

/**
 * Google sends the admin back here after "חיבור יומן Google" (no site session on this request,
 * so it is checked by the signed state instead).
 */
export const googleCallbackRoute = Router()
googleCallbackRoute.get('/', async (req, res) => {
  if (req.query.error) return res.redirect(adminReturnUrl(`denied`))
  if (!checkState(req.query.state) || !req.query.code) return res.redirect(adminReturnUrl('expired'))
  try {
    const { email } = await finishConnect(String(req.query.code))
    res.redirect(adminReturnUrl(`connected:${email}`))
  } catch (err) {
    console.error('google connect failed', err?.message)
    res.redirect(adminReturnUrl('failed'))
  }
})
