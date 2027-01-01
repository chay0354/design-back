import { searchAliexpressProducts } from './affiliate/aliexpress.js'
import { geminiConfigured, geminiJson } from './gemini.js'
import { rankResults, relaxedPhrases, searchPhrases, translateQuery } from './searchRelevance.js'

/** Words the vocabulary does not know, translated once. Nothing is dropped quietly: what stays unknown is reported. */
export async function understandQuery(query, { ai = true } = {}) {
  const first = translateQuery(query)
  if (!first.unknown.length || !ai || !geminiConfigured()) return first
  try {
    const answer = await geminiJson(
      [{ text:
        'Translate words from a Hebrew product search for a kids room studio into English words that sellers write in product titles. ' +
        `Full search: "${String(query).slice(0, 200)}". Words: ${JSON.stringify(first.unknown.slice(0, 8))}. ` +
        'Answer JSON {"words":{"<hebrew word>":["best english word","synonym","synonym"]}}. Use an empty list for a word without search meaning.' }],
      { timeoutMs: 15000 },
    )
    const words = answer?.words && typeof answer.words === 'object' ? answer.words : {}
    const next = translateQuery(query, words)
    return { ...next, unknown: next.unknown.filter((w) => !Array.isArray(words[w])) }
  } catch {
    return first
  }
}

/** One request → several real AliExpress searches, merged and filtered by what was actually asked for. */
export async function findProducts(query, { minRating = 0, translated, search = searchAliexpressProducts, phrases = 3, allowRelaxed = true } = {}) {
  const t = translated || (await understandQuery(query))
  const list = searchPhrases(t, phrases)
  if (!list.length) return { products: [], searched: '', unknown: t.unknown, found: 0 }
  const seen = new Map()
  let failure
  let answered = 0
  for (const phrase of list) {
    try {
      for (const p of await search(phrase, { minRating, pageSize: 50, sort: '' })) if (!seen.has(p.id)) seen.set(p.id, p)
      answered += 1
    } catch (err) {
      failure = err
    }
    if (rankResults([...seen.values()], query, t).filter((p) => !p.partial).length >= 20) break
  }
  let ranked = rankResults([...seen.values()], query, t)
  // If no exact or near match came back at all, try dropping one qualifier so genuine partial matches can be shown and marked.
  if (!ranked.length && allowRelaxed && t.required?.length > 1) {
    for (const phrase of relaxedPhrases(t, 2)) {
      try {
        for (const p of await search(phrase, { minRating, pageSize: 50, sort: '' })) if (!seen.has(p.id)) seen.set(p.id, p)
        answered += 1
      } catch (err) {
        failure = err
      }
      ranked = rankResults([...seen.values()], query, t)
      if (ranked.length >= 10) break
    }
  }
  if (!answered && failure) throw failure
  return { products: ranked, searched: list[0], unknown: t.unknown, found: seen.size }
}
