import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Run against source index.html or a Vite production build's index.html.
// HTML parsing normalizes CRLF to LF before a script's CSP hash is evaluated.
const htmlPath = process.argv[2] || 'index.html'
const html = readFileSync(htmlPath, 'utf8').replace(/\r\n?/g, '\n')
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'))
const rules = vercel.headers.find(item => item.source === '/(.*)')
const header = rules.headers.find(item => item.key.toLowerCase() === 'content-security-policy')
const directives = new Map(header.value.split(';').map(part => part.trim().split(/\s+/)).filter(parts => parts[0]).map(([name, ...values]) => [name, values]))
const scriptSrc = directives.get('script-src')
assert.ok(scriptSrc.includes("'self'"), 'same-origin module bundles must be allowed')
assert.ok(!scriptSrc.includes("'unsafe-inline'"), 'script-src must not allow arbitrary inline scripts')
assert.ok(!scriptSrc.includes("'unsafe-eval'"), 'script-src must not allow arbitrary eval')
assert.deepEqual(directives.get('script-src-attr'), ["'none'"])
assert.deepEqual(directives.get('form-action'), ["'self'"])
assert.deepEqual(directives.get('object-src'), ["'none'"])
assert.deepEqual(directives.get('frame-ancestors'), ["'none'"])

// Preserve the existing Firebase/reCAPTCHA and CSS dependencies. A browser
// integration test with a staging project is still necessary before rollout.
for (const host of ['https://www.gstatic.com', 'https://www.google.com/recaptcha/', 'https://www.gstatic.cn/recaptcha/', 'https://apis.google.com']) {
  assert.ok(scriptSrc.includes(host), `missing existing dependency: ${host}`)
}
for (const host of ['https://www.google.com/recaptcha/', 'https://recaptcha.google.com/recaptcha/', 'https://*.firebaseapp.com']) {
  assert.ok(directives.get('frame-src').includes(host), `missing existing iframe dependency: ${host}`)
}
assert.ok(directives.get('connect-src').includes('https://www.google.com/recaptcha/'))
assert.ok(directives.get('connect-src').includes('https://*.googleapis.com'))
assert.ok(directives.get('style-src').includes("'unsafe-inline'"), 'React/Leaflet inline styles still require this exception')

const inlineScripts = Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi))
  .filter(([, attributes]) => !/\bsrc\s*=/i.test(attributes))
const actualHashes = inlineScripts.map(([, , content]) => `'sha256-${createHash('sha256').update(content, 'utf8').digest('base64')}'`)
const configuredHashes = scriptSrc.filter(source => /^'sha256-/.test(source))
assert.equal(inlineScripts.length, 2, 'expected only theme bootstrap and JSON-LD inline blocks')
assert.deepEqual([...configuredHashes].sort(), [...actualHashes].sort(), 'all inline scripts must match the configured CSP hashes exactly; remove unexpected hashes and update changed approved blocks')
const jsonLd = inlineScripts.find(([, attributes]) => /application\/ld\+json/i.test(attributes))
assert.equal(JSON.parse(jsonLd[2]).name, 'Buhay')
const theme = inlineScripts.find(([, attributes]) => !/application\/ld\+json/i.test(attributes))
assert.match(theme[2], /setAttribute\('data-theme', t\)/)
assert.match(theme[2], /localStorage\.getItem\('buhay_theme'\)/)
assert.ok(!/\son[a-z]+\s*=/i.test(html), 'no inline event handlers should be present in the shell')
assert.ok(!/\b(?:href|src|action)\s*=\s*['"]\s*javascript:/i.test(html), 'no javascript URLs should be present in the shell')
console.log(`CSP static checks passed for ${htmlPath} (${actualHashes.length} exact script hashes).`)
