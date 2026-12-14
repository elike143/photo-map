// 跟 Supabase 溝通：登入、上傳照片、同步資料、好友、分享
import { createClient } from '@supabase/supabase-js'
import { SUPABASE_URL, SUPABASE_KEY, CLOUD } from './config.js'
import * as db from './db.js'

export const sb = CLOUD
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true } })
  : null

const BUCKET = 'photos'
export const APP_URL = location.origin + import.meta.env.BASE_URL

// ---------- 登入 ----------
export async function currentUser() {
  if (!sb) return null
  const { data } = await sb.auth.getSession()
  return data.session?.user || null
}
export function signInWithGoogle() {
  return sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: APP_URL } })
}
export async function signOut() {
  await sb.auth.signOut()
  await db.clearAll()
}

// ---------- 本機欄位 ⇄ 資料庫欄位 ----------
const FIELDS = [
  ['id', 'id'], ['ownerId', 'owner_id'], ['takenAt', 'taken_at'], ['lat', 'lat'], ['lng', 'lng'],
  ['locationSource', 'location_source'], ['address', 'address'], ['note', 'note'], ['camera', 'camera'],
  ['lens', 'lens'], ['fNumber', 'f_number'], ['exposure', 'exposure'], ['iso', 'iso'],
  ['focalLength', 'focal_length'], ['width', 'width'], ['height', 'height'], ['imagePath', 'image_path'],
  ['thumbPath', 'thumb_path'], ['visibility', 'visibility'], ['createdAt', 'created_at'], ['pinIcon', 'pin_icon']
]
const toRow = p => ({ ...Object.fromEntries(FIELDS.map(([a, b]) => [b, p[a] ?? null]).filter(([b, v]) => !(b === 'note' && v == null))), pin_icon: p.pinIcon || 'dot' })
// 雲端還沒加 pin_icon 欄位（還沒跑 supabase/photo-pin.sql）時，先不送這欄，照片照樣上傳
let noPinColumn = false
const missingPin = e => /pin_icon/.test(e?.message || '') && !noPinColumn && (noPinColumn = true)
const dropPin = row => { if (noPinColumn) delete row.pin_icon; return row }
const fromRow = r => Object.fromEntries(FIELDS.filter(([, b]) => b in r).map(([a, b]) => [a, r[b]]))   // 雲端沒有的欄位不要蓋掉手機上的

// ---------- 同步 ----------
let running = null
export let lastError = null   // 最近一次上傳失敗的原因，顯示給使用者看
// 同一時間只跑一次；跑的時候又被叫，就在結束後再跑一次
export function sync(onChange) {
  if (running) { running.again = true; return running.p }
  running = { again: false }
  noPinColumn = false   // 每輪重新確認一次，雲端補上欄位後就會恢復送出
  running.p = (async () => {
    try {
      do { running.again = false; await syncOnce(onChange) } while (running.again)
    } finally { running = null }
  })()
  return running.p
}

async function syncOnce(onChange) {
  if (!sb || !navigator.onLine) return
  lastError = null
  const user = await currentUser()
  if (!user) return
  let changed = false

  // 1. 先把這支手機上還沒上傳的變更推上去
  for (const p of await db.allPhotos()) {
    if (p.ownerId !== user.id || !p.pending) continue
    try {
      if (p.pending === 'delete') {
        // 先刪檔案再刪資料：檔案刪失敗就整筆留到下次重試，不會留下沒人管的檔案
        const paths = [p.imagePath, p.thumbPath].filter(Boolean)
        if (paths.length) {
          const rm = await sb.storage.from(BUCKET).remove(paths)
          if (rm.error) throw rm.error
        }
        const { error } = await sb.from('photos').delete().eq('id', p.id)
        if (error) throw error
        await db.deletePhotoLocal(p.id)
      } else if (p.pending === 'upload') {
        const b = await db.getBlobs(p.id)
        if (!b?.image || !b?.thumb) throw new Error('本機找不到照片檔')
        p.imagePath = `${user.id}/${p.id}.jpg`
        p.thumbPath = `${user.id}/${p.id}_t.jpg`
        for (const [path, blob] of [[p.imagePath, b.image], [p.thumbPath, b.thumb]]) {
          // 不用 upsert：覆蓋檔案需要額外的「更新」權限。上次傳到一半已經存在的檔案，視為成功
          const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false })
          if (error && !/exist|duplicate/i.test(error.message) && String(error.statusCode) !== '409') throw error
        }
        let { error } = await sb.from('photos').upsert(dropPin(toRow(p)))
        if (missingPin(error)) ({ error } = await sb.from('photos').upsert(dropPin(toRow(p))))
        if (error) throw error
        await finish(p, { imagePath: p.imagePath, thumbPath: p.thumbPath })
      } else if (p.pending === 'update') {
        const r = toRow(p)
        const fields = () => dropPin({
          lat: r.lat, lng: r.lng, location_source: r.location_source, address: r.address,
          note: r.note ?? '', visibility: r.visibility, pin_icon: r.pin_icon ?? 'dot', updated_at: new Date().toISOString()
        })
        let { error } = await sb.from('photos').update(fields()).eq('id', p.id)
        if (missingPin(error)) ({ error } = await sb.from('photos').update(fields()).eq('id', p.id))
        if (error) throw error
        await finish(p, {})
      }
      changed = true
    } catch (e) {
      console.warn('同步失敗，下次再試', p.id, e)
      lastError = e.message || String(e)
    }
  }

  // 2. 再把雲端上看得到的照片（自己的＋好友的）拉下來
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('photos').select('*').order('taken_at').range(from, from + 999)
    if (error) { console.warn('讀取照片失敗', error); lastError = error.message; return }
    rows.push(...data)
    if (data.length < 1000) break
  }
  const remote = new Map(rows.map(r => [r.id, fromRow(r)]))
  for (const snap of await db.allPhotos()) {
    const r = remote.get(snap.id)
    remote.delete(snap.id)
    const p = await db.getPhoto(snap.id)          // 重讀一次，避免蓋掉剛剛才改的
    if (!p || p.pending) continue                 // 自己還沒上傳的變更，留著
    if (!r) { await db.deletePhotoLocal(p.id); changed = true; continue }   // 被刪了，或已不是好友
    const merged = { ...p, ...r, pending: null }
    if (JSON.stringify(p) !== JSON.stringify(merged)) { await db.putPhoto(merged); changed = true }
  }
  for (const r of remote.values()) { await db.putPhoto({ ...r, pending: null }); changed = true }

  // 3. 自己和好友的名字、顏色
  const { data: profiles } = await sb.from('profiles').select('*')
  if (profiles) await db.replaceProfiles(profiles)

  if (changed || profiles) onChange?.()
  prefetchThumbs()
}

// 上傳完成：如果上傳期間使用者又改了東西（rev 變了），保留 'update' 讓下一輪再送
async function finish(p, fields) {
  const cur = (await db.getPhoto(p.id)) || p
  const pending = cur.rev === p.rev ? null : 'update'
  await db.putPhoto({ ...cur, ...fields, pending })
  if (pending) running && (running.again = true)
}

// 背景把縮圖下載到手機，沒網路時地圖照片卡也看得到
async function prefetchThumbs() {
  for (const p of await db.allPhotos()) {
    if (!navigator.onLine) return
    const b = await db.getBlobs(p.id)
    if (!b?.thumb && p.thumbPath) await download(p, 'thumb')
  }
}

// 從雲端下載一張照片的壓縮圖或縮圖，存到手機
export async function download(p, which) {
  if (!sb || !navigator.onLine) return null
  const path = which === 'image' ? p.imagePath : p.thumbPath
  if (!path) return null
  const { data, error } = await sb.storage.from(BUCKET).download(path)
  if (error || !data) return null
  await db.putBlob(p.id, which, data)
  return data
}

// ---------- 好友 ----------
export async function addFriend(code) {
  const { data, error } = await sb.rpc('add_friend', { code })
  if (error) throw new Error(error.message)
  if (!data?.id) throw new Error('找不到這個邀請碼')
  return data
}
// 換一組新的邀請碼，舊的立刻失效
export async function regenerateInviteCode() {
  const { data, error } = await sb.rpc('regenerate_invite_code')
  if (error) throw new Error(error.message)
  return data
}
export async function removeFriend(me, friendId) {
  const [a, b] = me < friendId ? [me, friendId] : [friendId, me]
  const { error } = await sb.from('friendships').delete().eq('user_a', a).eq('user_b', b)
  if (error) throw new Error(error.message)
}
export async function updateMyProfile(id, fields) {
  const { error } = await sb.from('profiles').update(fields).eq('id', id)
  if (error) throw new Error(error.message)
}

// ---------- 分享 ----------
export async function shareLink(photoId, me) {
  let { data } = await sb.from('shares').select('token, expires_at').eq('photo_id', photoId).eq('created_by', me).maybeSingle()
  // 過期的連結（180 天）刪掉重建一個新的
  if (data?.expires_at && new Date(data.expires_at) <= new Date()) {
    await sb.from('shares').delete().eq('token', data.token)
    data = null
  }
  if (!data) {
    const res = await sb.from('shares').insert({ photo_id: photoId }).select('token').single()
    if (res.error) throw new Error(res.error.message)
    data = res.data
  }
  return `${APP_URL}?share=${data.token}`
}
export async function getShare(token) {
  const { data, error } = await sb.rpc('get_share', { t: token })
  if (error || !data) return null
  const { data: blob } = await sb.storage.from(BUCKET).download(data.image_path)
  return { ...data, blob }
}

// ---------- 刪除帳號 ----------
// 先刪掉雲端上自己的所有照片檔，再刪帳號（資料庫會連帶刪除照片、好友、分享連結）
export async function deleteAccount(me) {
  for (;;) {
    const { data, error } = await sb.storage.from(BUCKET).list(me, { limit: 1000 })
    if (error) throw new Error(error.message)
    if (!data.length) break
    const rm = await sb.storage.from(BUCKET).remove(data.map(f => `${me}/${f.name}`))
    if (rm.error) throw new Error(rm.error.message)
  }
  const { error } = await sb.rpc('delete_my_account')
  if (error) throw new Error(error.message)
  await sb.auth.signOut().catch(() => {})
  await db.clearAll()
}
