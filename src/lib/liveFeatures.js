import { getSetting } from './settings.js'
import { isOpen } from './ella/ella.js'
import { cornersOpen } from './guides/corners.js'

/**
 * What the studio has really published. The site, Petite Assistant and Ella mention these only while they are open,
 * and start mentioning them by themselves once the content is published in the admin.
 */
export async function liveFeatures(now = Date.now()) {
  const read = (key) => getSetting(key).catch(() => null)
  const [ella, videos, articles, corners] = await Promise.all([read('ella'), read('guide_videos'), read('magazine_articles'), cornersOpen()])
  return {
    ella: isOpen(ella || {}),
    masterclass: Array.isArray(videos) && videos.some((v) => v?.published !== false && /^https:\/\//.test(String(v?.videoUrl || ''))),
    edit: Array.isArray(articles) && articles.some((a) => a?.status !== 'draft' && a?.publishAt && Date.parse(a.publishAt) <= now),
    corners,
  }
}
