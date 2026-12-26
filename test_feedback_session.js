import test from 'node:test'
import assert from 'node:assert/strict'
import { beginAppFeedbackSession, createAccountFeedback, getAppFeedbackSession, isCurrentAppFeedbackSession } from './src/lib/appFeedback.js'

test('feedback stays bound to its initiating UID and generation across auth switches', async () => {
  const previousWindow = globalThis.window
  const fakeWindow = new EventTarget()
  globalThis.window = fakeWindow
  try {
    const notified = []
    let pending = null
    fakeWindow.addEventListener('buhay:notify', event => notified.push(event.detail))
    fakeWindow.addEventListener('buhay:confirm', event => { pending = event.detail })
    fakeWindow.addEventListener('buhay:feedback-session-change', () => {
      if (pending) { pending.resolve(false); pending = null }
    })
    const aSession = beginAppFeedbackSession('synthetic-a')
    fakeWindow.__buhayFeedbackSession = aSession
    const a = createAccountFeedback('synthetic-a')
    a.notifyApp({ message: 'A fake private amount' })
    const confirmation = a.confirmApp('Old account confirmation')
    const oldResolve = pending.resolve
    assert.equal(notified.length, 1)

    const bSession = beginAppFeedbackSession('synthetic-b')
    fakeWindow.__buhayFeedbackSession = bSession
    assert.equal(await confirmation, false)
    assert.equal(isCurrentAppFeedbackSession(aSession), false)
    a.notifyApp({ message: 'Stale fake record', action: { label: 'Undo', onClick: () => assert.fail('stale undo') } })
    assert.equal(await a.confirmApp('Stale confirmation'), false)
    oldResolve(true)
    assert.equal(notified.length, 1)
    const wrongAccount = createAccountFeedback('synthetic-a')
    wrongAccount.notifyApp('Wrong account event')
    assert.equal(notified.length, 1)
    const b = createAccountFeedback('synthetic-b')
    b.notifyApp('Current account event')
    assert.equal(notified.length, 2)
    const allowed = b.confirmApp('Current confirmation')
    pending.resolve(true)
    pending = null
    assert.equal(await allowed, true)

    const newA = beginAppFeedbackSession('synthetic-a')
    fakeWindow.__buhayFeedbackSession = newA
    assert.notEqual(newA, aSession)
    assert.equal(getAppFeedbackSession(), newA)
    a.notifyApp('Old A after sign-in again')
    assert.equal(notified.length, 2)
    createAccountFeedback('synthetic-a').notifyApp('New A')
    assert.equal(notified.length, 3)
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})
