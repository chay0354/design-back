/** Simple per-instance limiter for the chat endpoints. */
export function rateLimiter(max, windowMs) {
  const hits = new Map()
  return (key, now = Date.now()) => {
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs)
    recent.push(now)
    hits.set(key, recent)
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k)
    return recent.length > max
  }
}
