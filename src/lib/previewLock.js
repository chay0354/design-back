// A sealed, versioned snapshot. No private room images are placed in the URL or
// returned as cleartext by the public endpoint. No database writes on preview.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { deflateRawSync, inflateRawSync } from 'node:zlib'

const ttl = 7 * 86400000
const maxBytes = 4 * 1024 * 1024
const key = secret => createHash('sha256').update('petite-preview-lock-v1\0').update(secret).digest()
const wall = value => value === 'covering' ? 'covering' : 'paint'
export function previewSecret() {
  const secret = process.env.PREVIEW_LOCK_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.CRON_SECRET
  if (!secret) throw new Error('Missing preview lock secret')
  return secret
}
export function sealPreview(rooms, snapshots, secret, now = Date.now()) {
  if (rooms.length !== snapshots.length || snapshots.some(s => !s)) throw new Error('Missing package snapshot')
  const plain = Buffer.from(JSON.stringify({ v: 1, exp: now + ttl, rooms: rooms.map((r, i) => ({ id: r.packageId, wall: wall(r.wallDesignOption), snapshot: snapshots[i] })) }))
  if (plain.length > maxBytes) throw new Error('Preview snapshot too large')
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(secret), nonce)
  const encrypted = Buffer.concat([cipher.update(deflateRawSync(plain)), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url')
}
export function openPreview(token, rooms, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 180000 || !/^[a-zA-Z0-9_-]+$/.test(token)) throw new Error('Invalid preview')
  const bytes = Buffer.from(token, 'base64url')
  if (bytes.length < 29) throw new Error('Invalid preview')
  const decipher = createDecipheriv('aes-256-gcm', key(secret), bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(12, 28))
  const data = JSON.parse(inflateRawSync(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]), { maxOutputLength: maxBytes }))
  if (data.v !== 1 || data.exp <= now || !Array.isArray(data.rooms) || data.rooms.length !== rooms.length) throw new Error('Expired preview')
  if (data.rooms.some((r, i) => r.id !== rooms[i].packageId || r.wall !== wall(rooms[i].wallDesignOption) || !r.snapshot)) throw new Error('Preview mismatch')
  return data.rooms.map(r => r.snapshot)
}
