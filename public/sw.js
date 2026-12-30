const C='mainstay-v10';
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(['./','index.html','manifest.json','icon.png']))));
self.addEventListener('fetch',e=>/\/(api|auth)\//.test(e.request.url)||e.respondWith(fetch(e.request).catch(()=>caches.match(e.request))));
