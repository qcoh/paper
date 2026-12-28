'use strict'

const scope = self.registration.scope
const prefix = `paperlight:${scope}:`
const cacheName = prefix+'static-v1'
const assets = new Set([
  'index.html','style.css','scan.js','app.js','manifest.webmanifest',
  'icon.svg','icon-512.png','apple-touch-icon.png'
].map(file=>new URL(file,scope).href))
const index = new URL('index.html',scope).href

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(
    Array.from(assets,url=>new Request(url,{cache:'reload'}))
  )))
})

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys = await caches.keys()
    await Promise.all(keys.filter(key=>key.startsWith(prefix) && key!==cacheName).map(key=>caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch',event=>{
  const request = event.request
  if(request.method!=='GET') return
  const url = new URL(request.url)
  if(request.mode==='navigate') url.search = ''
  const key = url.href===scope ? index : url.href
  if(!assets.has(key)) return
  event.respondWith((async()=>{
    const cache = await caches.open(cacheName)
    try {
      const response = await fetch(key,{cache:'no-cache'})
      if(!response.ok || response.redirected) return await cache.match(key) || response
      event.waitUntil(cache.put(key,response.clone()))
      return response
    } catch(error) {
      const cached = await cache.match(key)
      if(!cached) throw error
      return cached
    }
  })())
})
