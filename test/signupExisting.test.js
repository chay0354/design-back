import assert from 'node:assert/strict'
import test from 'node:test'
import express from 'express'

process.env.SUPABASE_URL = 'http://supabase.test'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_test'
const { default: auth } = await import('../src/routes/auth.js')

test('signing up with the email of a working account never changes its password', async () => {
  const real = globalThis.fetch
  const changed = []
  let confirmed = '2026-01-01T00:00:00Z'
  globalThis.fetch = async (url, options = {}) => {
    const target = String(url?.url || url)
    if (!target.startsWith('http://supabase.test')) return real(url, options)
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (options.method === 'POST' && target.includes('/admin/users')) return json({ code: 'email_exists', message: 'already been registered' }, 422)
    if (options.method === 'PUT') { changed.push(target); return json({ id: '11111111-1111-4111-8111-111111111111' }) }
    if (target.includes('/admin/users')) return json({ users: [{ id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com', email_confirmed_at: confirmed }] })
    return json([{ id: '11111111-1111-4111-8111-111111111111' }])
  }
  const app = express().use(express.json()).use('/', auth).use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }))
  const server = app.listen(0)
  const signup = () => fetch(`http://127.0.0.1:${server.address().port}/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'Owner@example.com', password: 'another-one' }) })
  try {
    assert.equal((await signup()).status, 409)
    assert.equal(changed.length, 0)
    // An account that was never confirmed can still be unlocked.
    confirmed = null
    assert.equal((await signup()).status, 200)
    assert.equal(changed.length, 1)
  } finally {
    server.close()
    globalThis.fetch = real
  }
})
