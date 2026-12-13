// 手機本機資料庫（IndexedDB）。
// 有雲端時它是「快取」：沒網路也能看、還沒上傳的變更先排在這裡。
import { openDB } from 'idb'

const dbp = openDB('photo-map', 2, {
  upgrade(db, oldVersion) {
    if (oldVersion < 1) {
      db.createObjectStore('photos', { keyPath: 'id' })   // 時間、位置、參數、備註
      db.createObjectStore('blobs', { keyPath: 'id' })    // 壓縮圖與縮圖
    }
    if (oldVersion < 2) {
      db.createObjectStore('profiles', { keyPath: 'id' }) // 自己和好友的名字、顏色
    }
  }
})

export async function allPhotos() { return (await dbp).getAll('photos') }
export async function putPhoto(photo) { return (await dbp).put('photos', photo) }
export async function getPhoto(id) { return (await dbp).get('photos', id) }

export async function savePhoto(photo, blobs) {
  const db = await dbp
  const tx = db.transaction(['photos', 'blobs'], 'readwrite')
  tx.objectStore('photos').put(photo)
  if (blobs) tx.objectStore('blobs').put({ id: photo.id, ...blobs })
  await tx.done
}

export async function getBlobs(id) { return (await dbp).get('blobs', id) }
export async function putBlob(id, which, blob) {
  const db = await dbp
  const cur = (await db.get('blobs', id)) || { id }
  cur[which] = blob
  return db.put('blobs', cur)
}

export async function deletePhotoLocal(id) {
  const db = await dbp
  const tx = db.transaction(['photos', 'blobs'], 'readwrite')
  tx.objectStore('photos').delete(id)
  tx.objectStore('blobs').delete(id)
  await tx.done
}

export async function allProfiles() { return (await dbp).getAll('profiles') }
export async function replaceProfiles(list) {
  const db = await dbp
  const tx = db.transaction('profiles', 'readwrite')
  await tx.store.clear()
  for (const p of list) tx.store.put(p)
  await tx.done
}

export async function clearAll() {
  const db = await dbp
  for (const s of ['photos', 'blobs', 'profiles']) await db.clear(s)
}
