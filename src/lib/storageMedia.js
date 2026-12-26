import { getBlob, ref as storageRef } from 'firebase/storage'
import { auth, storage } from './firebase'
import { isOwnedReceiptPath } from './receiptPaths'

export async function loadStorageObjectUrl(path = '') {
  if (!path) return ''
  const uid = auth.currentUser?.uid
  if (!uid || !isOwnedReceiptPath(path, uid)) throw new Error('Receipt path is not owned by this account.')
  const blob = await getBlob(storageRef(storage, path))
  if (auth.currentUser?.uid !== uid) throw new Error('Account changed while reading receipt.')
  return URL.createObjectURL(blob)
}
