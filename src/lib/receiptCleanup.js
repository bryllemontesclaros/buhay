import { isOwnedReceiptPath } from './receiptPaths.js'

function isOwnerPrefix(path, root, uid) {
  return path === root || isOwnedReceiptPath(path, uid)
}

// Firebase Storage client listings are paginated, and a prefix may contain
// assets whose Firestore metadata was deleted or replaced. Enumerate the
// owner prefix, never imported paths, then verify the server listing is empty.
// Provider operations are injectable for tests without user data or credentials.
export async function purgeOwnerReceiptObjects(uid, { assertOwner, listPage, removeObject }) {
  assertOwner()
  if (typeof uid !== 'string' || !uid || !isOwnedReceiptPath(`users/${uid}/receipts/check`, uid)) {
    throw new Error('Invalid receipt owner.')
  }
  const root = `users/${uid}/receipts`

  async function scan() {
    const folders = [root]
    const visited = new Set()
    const objects = new Set()
    while (folders.length) {
      const folder = folders.pop()
      if (visited.has(folder)) continue
      visited.add(folder)
      let pageToken
      const tokens = new Set()
      do {
        assertOwner()
        const page = await listPage(folder, pageToken)
        for (const path of page.items) {
          if (!isOwnedReceiptPath(path, uid) || !path.startsWith(folder + '/')) {
            throw new Error('Unexpected receipt path in owner listing.')
          }
          objects.add(path)
        }
        for (const prefix of page.prefixes) {
          if (!isOwnerPrefix(prefix, root, uid) || !prefix.startsWith(folder + '/')) {
            throw new Error('Unexpected receipt prefix in owner listing.')
          }
          folders.push(prefix)
        }
        pageToken = page.nextPageToken
        if (pageToken && tokens.has(pageToken)) throw new Error('Receipt listing did not finish.')
        if (pageToken) tokens.add(pageToken)
      } while (pageToken)
    }
    return objects
  }

  const objects = await scan()
  for (const path of objects) {
    assertOwner()
    await removeObject(path)
  }
  if ((await scan()).size > 0) throw new Error('Receipt cleanup could not be verified empty.')
  assertOwner()
  return objects.size
}
