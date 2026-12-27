import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const read = path => readFileSync(path, 'utf8')
const index = read('index.html')
const landing = read('src/pages/LandingPage.jsx')
const route = read('src/components/RouteMeta.jsx')
const config = JSON.parse(read('vercel.json'))
const title = index.match(/<title>(.*?)<\/title>/)[1]
const description = index.match(/name="description" content="([^"]+)"/)[1]
assert.ok(landing.includes(`title="${title}"`))
assert.ok(landing.includes(`description="${description}"`))
assert.ok(index.includes(`property="og:title" content="${title}"`))
assert.ok(index.includes(`name="twitter:title" content="${title}"`))
assert.ok(index.includes(`property="og:description" content="${description}"`))
assert.ok(index.includes(`name="twitter:description" content="${description}"`))
assert.equal(JSON.parse(index.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).description, description)
assert.ok(route.includes('/og-image.png'))
const png = readFileSync('public/og-image.png')
assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
assert.equal(png.readUInt32BE(16), 1200)
assert.equal(png.readUInt32BE(20), 630)
assert.ok(index.includes('https://buhay-app.vercel.app/og-image.png'))
assert.ok(config.headers.every(rule => rule.headers.every(header => typeof header.key === 'string' && typeof header.value === 'string')))
for (const path of ['/login','/signup','/app','/app/(.*)']) {
  const rule = config.headers.find(rule => rule.source === path)
  assert.ok(rule?.headers.some(header => header.key === 'X-Robots-Tag' && /\bnoindex\b/.test(header.value)), path)
}
for (const path of ['/','/privacy','/terms','/(.*)']) {
  assert.ok(!config.headers.find(rule => rule.source === path)?.headers.some(header => header.key === 'X-Robots-Tag'), path)
}
const robots = read('public/robots.txt')
assert.ok(!/^Disallow:\s*\/(?:login|signup|app)(?:\s|$)/m.test(robots))
assert.deepEqual([...read('public/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match=>match[1]),[
  'https://buhay-app.vercel.app/','https://buhay-app.vercel.app/privacy','https://buhay-app.vercel.app/terms'
])
assert.ok(landing.includes('Sample data'))
assert.ok(landing.includes('₱7,458'))
assert.equal(34279 - 26821, 7458)
assert.ok(!/100% private|exact liquidity|without overdrafts/.test(read('src/pages/AuthScreen.jsx')))
console.log('Public copy and metadata checks passed (static/source).')
