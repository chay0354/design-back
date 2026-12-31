import { FAQ } from '../helpFaq.js'

/** The FAQ as the site shows it now: the admin's edited wording wins, and what is not open yet is left out. */
export function faqText(texts = {}, live = {}) {
  const shown = (when)  => when === 'masterclassSoon' ? live.masterclass !== true : !when || live[when] === true
  return FAQ.map((section) => {
    const items = section.items.filter((item) => shown(item.when)).map((item) => {
      const key = `faq2.${section.id}.${item.id}`
      const answer = item.a.flatMap((part, i) => (shown(part.when) ? [texts[`${key}.a${i}`] || part.text] : [])).join(' ')
      return `ש: ${texts[`${key}.q`] || item.q}\nת: ${answer}`
    })
    return `## ${texts[`faq2.${section.id}.title`] || section.title}\n${items.join('\n\n')}`
  }).join('\n\n')
}
