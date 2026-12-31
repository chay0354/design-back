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

/** The visitor's address. Behind Vercel req.ip is the proxy, the same for everyone; x-real-ip is set by the platform. */
export const clientIp = (req) => String(req.headers['x-real-ip'] || req.ip || 'anon')
