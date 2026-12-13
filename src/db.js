// 手機本機資料庫（IndexedDB）：照片資料和圖檔分開存
import { openDB } from 'idb'

const dbp = openDB('photo-map', 1, {
  upgrade(db) {
    db.createObjectStore('photos', { keyPath: 'id' })   // 時間、位置、參數、備註
    db.createObjectStore('blobs', { keyPath: 'id' })    // 壓縮圖與縮圖
  }
})

export async function allPhotos() {
  return (await dbp).getAll('photos')
}
export async function savePhoto(photo, blobs) {
  const db = await dbp
  const tx = db.transaction(['photos', 'blobs'], 'readwrite')
  tx.objectStore('photos').put(photo)
  if (blobs) tx.objectStore('blobs').put({ id: photo.id, ...blobs })
  await tx.done
}
export async function updatePhoto(photo) {
  return (await dbp).put('photos', photo)
}
export async function getBlobs(id) {
  return (await dbp).get('blobs', id)
}
export async function deletePhoto(id) {
  const db = await dbp
  const tx = db.transaction(['photos', 'blobs'], 'readwrite')
  tx.objectStore('photos').delete(id)
  tx.objectStore('blobs').delete(id)
  await tx.done
}
