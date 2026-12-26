// Receipt references are relative object names in this project's owner-scoped
// receipt prefix. Never interpret an imported URL, bucket, or traversal path.
export function isOwnedReceiptPath(path, uid) {
  if (typeof path !== 'string' || path.trim() !== path || !path || /[\\\\%?#:\u0000-\u001f\u007f]/.test(path)) return false
  const parts = path.split('/')
  return parts.length >= 4
    && parts[0] === 'users' && parts[2] === 'receipts'
    && (uid === undefined || (typeof uid === 'string' && uid && parts[1] === uid))
    && parts.every(part => part && part !== '.' && part !== '..')
}

export function sanitizeReceiptReferences(row, uid) {
  const safe = { ...row }
  // Legacy download URLs may contain long-lived bearer tokens. JSON backups
  // are metadata only, not an alternate mechanism for sharing receipt files.
  for (const key of Object.keys(safe)) {
    if (/(url|uri)$/i.test(key)) delete safe[key]
  }
  for (const key of ['imagePath', 'cleanedImagePath', 'storagePath', 'path']) {
    if (Object.prototype.hasOwnProperty.call(safe, key) && !isOwnedReceiptPath(safe[key], uid)) delete safe[key]
  }
  return safe
}
