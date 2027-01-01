import { agesToday } from '../lib/family.js'
import { runStudioJob } from '../lib/studioQueue.js'
import { getAiSettings, generateDesignVariant } from '../lib/aiDesign.js'
import { withStudioUsage } from '../lib/studioUsage.js'
import { isAllowedOrigin } from '../lib/origins.js'
import { Router } from 'express'
import { route } from '../lib/http.js'
import { checkWatchedProducts, lastFinishedRun, processRun, sendLinkReport, startRun, RUN_INTERVAL_DAYS } from '../lib/linkCheck.js'
import { getAdmin, unwrap } from '../lib/supabaseAdmin.js'
import { getSetting, setSetting } from '../lib/settings.js'
import { studioState } from '../lib/studio.js'
import { tickCuration } from '../lib/curation.js'
import { prepareStudioItems } from '../lib/studioPrepare.js'
import { readBuilder } from '../lib/designBuilder.js'
import { recommendationReport } from '../lib/studioReport.js'
import { sendEmail, escapeHtml, publicApiUrl, emailConfigured, siteUrl } from '../lib/email.js'

const router = Router()

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. */
function authorized(req) {
  const secret = process.env.CRON_SECRET
  return Boolean(secret) && req.headers.authorization === `Bearer ${secret}`
}

/**
 * Runs daily. Starts a new link check once a week and keeps going until all
 * links are checked (chaining itself when one invocation is not enough),
 * then emails the report.
 */
router.get(
  '/link-check',
  route(async (req, res) => {
    if (!authorized(req)) {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }

    // Local recommendations are calculated daily without a paid model or external
    // provider request, even on days when the weekly link check is not due.
    try{
      const previous=await getSetting('studio_scout_report')
      if(!previous?.at||Date.now()-Date.parse(previous.at)>22*3600000){
        const [studio,builder]=await Promise.all([studioState(),readBuilder(getAdmin())])
        await setSetting('studio_scout_report',recommendationReport(studio.items,builder.workspace?.reviews))
      }
    }catch(error){console.warn('Studio background report failed',error?.message)}
    if(process.env.LINK_MONITOR_DISABLED==='true'){res.json({skipped:'link monitor disabled'});return}
    const active = unwrap(
      await getAdmin().from('link_check_runs').select('*').is('finished_at', null).limit(1).maybeSingle(),
    )
    if (!active) {
      const last = await lastFinishedRun()
      const dueAt = last ? new Date(last.finished_at).getTime() + (RUN_INTERVAL_DAYS - 0.5) * 86400000 : 0
      if (Date.now() < dueAt) {
        res.json({ skipped: true, nextRunAfter: new Date(dueAt).toISOString() })
        return
      }
    }

    const run = active || (await startRun('cron'))
    const result = await processRun(run, { budgetMs: 45000 })

    if (result.remaining === 0) {
      // Products replaced while out of stock / not shipping: are they available again?
      await checkWatchedProducts().catch(() => undefined)
      const report = await sendLinkReport(result.run)
      res.json({ done: true, run: result.run, report })
      return
    }

    // Not finished: trigger the next batch as a separate invocation.
    const next = `${process.env.SELF_URL || siteUrl() + '/api'}/cron/link-check`.replace(/\/api\/api\//, '/api/')
    fetch(next, {
      headers: { Authorization: req.headers.authorization },
      signal: AbortSignal.timeout(2000),
    }).catch(() => {})
    await new Promise((resolve) => setTimeout(resolve, 500))
    res.json({ done: false, remaining: result.remaining })
  }),
)

/** Every few minutes: the studio's own work continues (finding products, building collections), with no page open. */
router.get('/studio-curate', route(async (req, res) => {
  if (!authorized(req)) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  res.json(await tickCuration())
}))

/** Every few minutes: catalog photos for products still waiting in the studio review queue. */
router.get('/studio-prepare', route(async (req, res) => {
  if (!authorized(req)) {
    res.status(401).json({ error: 'Unauthorized' })
    return
  }
  res.json(await prepareStudioItems({ limit: 6, budgetMs: 100000 }))
}))

router.get('/magazine',route(async(req,res)=>{
  if(!authorized(req)){res.status(401).json({error:'Unauthorized'});return}
  // Run only explicitly approved, bounded Studio jobs even when newsletters are disabled.
  let studioJob
  try{const estimate=(await getAiSettings()).costPerImage;studioJob=await runStudioJob(getAdmin(),{estimate,produce:job=>withStudioUsage(getAdmin(),job.kind,job.estimatedUsd,()=>generateDesignVariant(job.input,{siteOrigin:'https://petite-dreams.com',isAllowedOrigin}))})}catch(error){console.warn('Studio queue:',error?.message)}
  if(process.env.MAGAZINE_CRON_DISABLED==='true'){res.json({skipped:'newsletter disabled',studioJob});return}
  if(!emailConfigured()){res.json({skipped:'email not configured'});return}
  const db=getAdmin()
  const articles=((await getSetting('magazine_articles'))||[]).filter(a=>a.newsletter&&a.status!=='draft'&&a.publishAt&&Date.parse(a.publishAt)<=Date.now())
  const subscriptions=unwrap(await db.from('magazine_subscriptions').select('user_id,unsubscribe_token').eq('subscribed',true).limit(1000))
  let sent=0,failed=0
  for(const sub of subscriptions){
    if(sent+failed>=30)break
    const profile=unwrap(await db.from('petite_profiles').select('email,children,family,purchased_packages').eq('id',sub.user_id).maybeSingle())
    if(!profile?.email||!profile.purchased_packages?.length)continue
    const ages=agesToday(profile)
    for(const a of articles){
      if(sent+failed>=30)break
      if((a.minAge!=null||a.maxAge!=null)&&!ages.some(age=>(a.minAge==null||age>=a.minAge)&&(a.maxAge==null||age<=a.maxAge)))continue
      const claim=await db.from('magazine_deliveries').insert({article_id:a.id,user_id:sub.user_id})
      if(claim.error?.code==='23505')continue
      if(claim.error)throw claim.error
      try{
        const result=await sendEmail({to:profile.email,subject:a.title,html:'<div dir="rtl"><h2>'+escapeHtml(a.title)+'</h2><p>'+escapeHtml(a.subtitle)+'</p><a href="'+siteUrl()+'/account?article='+encodeURIComponent(a.id)+'">לקריאת הכתבה</a><p><a href="'+publicApiUrl()+'/rooms/magazine/unsubscribe?token='+sub.unsubscribe_token+'">הסרה מהניוזלטר</a></p></div>',idempotencyKey:'magazine-'+a.id+'-'+sub.user_id})
        if(!result.sent)throw new Error(result.reason)
        unwrap(await db.from('magazine_deliveries').update({sent_at:new Date().toISOString()}).eq('article_id',a.id).eq('user_id',sub.user_id))
        sent++
      }catch(error){failed++;console.error('Magazine delivery failed',error?.message);await db.from('magazine_deliveries').delete().eq('article_id',a.id).eq('user_id',sub.user_id)}
    }
  }
  res.json({sent,failed})
}))
export default router

