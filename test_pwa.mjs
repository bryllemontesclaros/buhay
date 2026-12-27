import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
const source = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8')
const paths = ['/index.html','/manifest.json','/assets/index-abc.js']
const name = 'buhay-public-shell-v2:fixture'
const origin = 'https://buhay.test'
function setup({online=true,badIndex=false}={}) {
  const handlers=new Map(), cachesByName=new Map([['unrelated',new Map()],['buhay-public-shell-v2:old',new Map()]])
  let claimed=0,skipped=0,network=0
  const open=async key=>{
    if(!cachesByName.has(key))cachesByName.set(key,new Map())
    const store=cachesByName.get(key)
    return {async addAll(requests){for(const request of requests){if(!online)throw new Error('offline');store.set(request.path,{text:async()=>request.path==='/index.html'?`<script src="/assets/${badIndex?'new':'index-abc'}.js"></script>`:'public artifact'})}},async match(path){return store.get(path)}}
  }
  const context={URL,Request:class{constructor(path){this.path=path}},Response:{error:()=> 'unavailable'},self:{location:{origin},addEventListener(name,callback){handlers.set(name,callback)},skipWaiting(){skipped++},clients:{async claim(){claimed++}}},caches:{open,keys:async()=>[...cachesByName.keys()],delete:async key=>cachesByName.delete(key)},fetch:async request=>{network++;if(!online)throw new Error('offline');return {request}}}
  vm.runInNewContext(source.replace('__BUHAY_SW_BUILD_ID__','fixture').replace('/*__BUHAY_SW_ASSETS__*/ []',JSON.stringify(paths)),context)
  async function lifecycle(type){let promise;handlers.get(type)({waitUntil(value){promise=value}});return promise}
  function request(path,options={}){let promise;handlers.get('fetch')({request:{url:path.startsWith('http')?path:origin+path,method:'GET',mode:'cors',headers:new Headers(),...options},respondWith(value){promise=value}});return promise}
  return {lifecycle,request,cachesByName,setOnline(v){online=v},get claimed(){return claimed},get skipped(){return skipped},get network(){return network}}
}
test('precache is explicit, activation keeps unrelated caches and never skip-waits',async()=>{
  const app=setup();await app.lifecycle('install')
  assert.deepEqual([...app.cachesByName.get(name).keys()],paths)
  await app.lifecycle('activate')
  assert.equal(app.skipped,0);assert.equal(app.claimed,1)
  assert.equal(app.cachesByName.has('unrelated'),true)
  assert.equal(app.cachesByName.has('buhay-public-shell-v2:old'),false)
})
test('offline fallback serves only built shell and assets; online navigation never cached',async()=>{
  const app=setup();await app.lifecycle('install')
  assert.equal((await app.request('/app',{mode:'navigate'})).request.url,origin+'/app')
  assert.equal(app.cachesByName.get(name).has('/app'),false)
  app.setOnline(false)
  assert.match(await (await app.request('/app',{mode:'navigate'})).text(),/index-abc/)
  assert.equal(await (await app.request('/assets/index-abc.js')).text(),'public artifact')
  for(const [path,opts] of [['/api/records',{}],['/unlisted',{mode:'navigate'}],['/assets/index-abc.js?private=1',{}],['/assets/index-abc.js',{method:'POST'}],['/assets/index-abc.js',{headers:new Headers({authorization:'fixture'})}],['https://firestore.googleapis.com/private-records',{}]])assert.equal(app.request(path,opts),undefined)
})
test('failed or mixed pre-cache is removed rather than activated',async()=>{
  for(const opts of [{online:false},{badIndex:true}]){
    const app=setup(opts);await assert.rejects(app.lifecycle('install'))
    assert.equal(app.cachesByName.has(name),false);assert.equal(app.cachesByName.has('unrelated'),true)
  }
})
test('compiled worker contains a real public build manifest',()=>{
  const compiled=readFileSync(new URL('./dist/sw.js',import.meta.url),'utf8')
  assert.doesNotMatch(compiled,/__BUHAY_SW_BUILD_ID__|__BUHAY_SW_ASSETS__/)
  const manifest=JSON.parse(compiled.match(/const STATIC_ASSETS = (\[[^\n]+\])/)[1])
  assert(manifest.includes('/index.html'))
  assert(manifest.every(path=>['/index.html','/manifest.json','/buhay-icon.svg','/favicon.svg'].includes(path)||/^\/assets\//.test(path)))
  assert.equal(manifest.length,new Set(manifest).size)
})
