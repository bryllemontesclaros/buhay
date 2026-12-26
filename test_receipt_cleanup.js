import assert from 'node:assert/strict'
import { isOwnedReceiptPath, sanitizeReceiptReferences } from './src/lib/receiptPaths.js'
import { purgeOwnerReceiptObjects } from './src/lib/receiptCleanup.js'

const uid = 'fixture'
const root = 'users/fixture/receipts'
assert.equal(isOwnedReceiptPath(root + '/nested/file.png', uid), true)
for (const unsafe of [
  '', 'users/other/receipts/file.png', root + '/../outside', root + '/./file',
  root + '/%2e%2e/file', root + '//file', root + '/file?token=x',
  'gs://bucket/' + root + '/file', 'https://example.invalid/' + root + '/file',
]) assert.equal(isOwnedReceiptPath(unsafe, uid), false, unsafe)
assert.deepEqual(sanitizeReceiptReferences({
  desc: 'receipt', imagePath: root + '/own.png', cleanedImagePath: 'users/other/receipts/foreign.png',
  imageUrl: 'https://example.invalid/signed', storagePath: root + '/%2fsecret'
}, uid), { desc: 'receipt', imagePath: root + '/own.png' })

function provider(initial, { failDelete, unexpected, reappear = false, changeAccount = false } = {}) {
  const files = new Set(initial)
  const calls = []
  let owner = uid
  let hasReappeared = false
  return {
    files, calls,
    ops: {
      assertOwner() { assert.equal(owner, uid, 'account changed') },
      async listPage(prefix, token) {
        const direct = [...files].filter(path => path.startsWith(prefix + '/'))
        const items = direct.filter(path => !path.slice(prefix.length + 1).includes('/')).sort()
        const prefixes = [...new Set(direct
          .filter(path => path.slice(prefix.length + 1).includes('/'))
          .map(path => prefix + '/' + path.slice(prefix.length + 1).split('/')[0]))]
        if (unexpected) return { items: [unexpected], prefixes: [] }
        if (prefix === root && items.length > 1) {
          return token === 'page2' ? { items: items.slice(1), prefixes } : { items: items.slice(0, 1), prefixes, nextPageToken: 'page2' }
        }
        return { items, prefixes }
      },
      async removeObject(path) {
        calls.push(path)
        if (path === failDelete) throw new Error('permission denied')
        files.delete(path)
        if (changeAccount) owner = 'other'
        if (reappear && files.size === 0 && !hasReappeared) {
          hasReappeared = true
          files.add(root + '/concurrently-added.png')
        }
      },
    }
  }
}

const fixture = provider([root + '/one.png', root + '/two.png', root + '/nested/orphan.png', root + '/nested/deep/no-metadata.png'])
assert.equal(await purgeOwnerReceiptObjects(uid, fixture.ops), 4)
assert.equal(fixture.files.size, 0)
assert.equal(fixture.calls.length, 4)
assert.equal(await purgeOwnerReceiptObjects(uid, fixture.ops), 0)

const crossUser = provider([root + '/own.png'], { unexpected: 'users/other/receipts/foreign.png' })
await assert.rejects(() => purgeOwnerReceiptObjects(uid, crossUser.ops), /Unexpected receipt path/)
assert.deepEqual(crossUser.calls, [])
const failed = provider([root + '/own.png'], { failDelete: root + '/own.png' })
await assert.rejects(() => purgeOwnerReceiptObjects(uid, failed.ops), /permission denied/)
assert.equal(failed.files.size, 1)
const concurrent = provider([root + '/own.png'], { reappear: true })
await assert.rejects(() => purgeOwnerReceiptObjects(uid, concurrent.ops), /could not be verified empty/)
const switched = provider([root + '/first.png', root + '/second.png'], { changeAccount: true })
await assert.rejects(() => purgeOwnerReceiptObjects(uid, switched.ops), /account changed/)
assert.equal(switched.calls.length, 1)
console.log('Owner receipt path and paginated orphan cleanup regressions passed (mock storage).')
