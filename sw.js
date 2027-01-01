const CACHE = 'mishkat-app-v46';
const ASSETS = ['./', 'index.html', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/logo-transparent.png', 'adhan.mp3', 'adhan-minshawi.mp3', 'adhan-hussary.mp3', 'sahaba/abu-bakr-01.jpg', 'sahaba/abu-bakr-02.jpg', 'sahaba/abu-bakr-03.jpg', 'gift-huwaini.jpg', 'board-emerald.jpg'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  /* الصوت والبيانات الخارجية يمشوا من النت مباشرة.
     اعتراض طلبات الصوت أو تخزين ردود النطاق الجزئية ممكن يوقف التلاوة خصوصًا على الآيفون. */
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || e.request.headers.has('range')) return;
  /* صفحة التطبيق نفسها: النت الأول عشان التحديثات توصل على طول،
     ولو مفيش نت ترجع النسخة المحفوظة. باقي الملفات من الذاكرة الأول. */
  if (e.request.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/')) {
    e.respondWith(
      fetch(e.request).then(res => {
        if (res.ok && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put('index.html', copy));
        }
        return res;
      }).catch(() => caches.match('index.html'))
    );
    return;
  }
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res.ok && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
      }
      return res;
    }).catch(() => Response.error()))
  );
});

/* تنبيهات الصلاة والتطبيق مقفول على قد ما المتصفح يسمح.
   حدود المتصفح بصراحة: عامل الخدمة ما يقدرش يشغّل صوت الأذان الكامل
   في الخلفية، ولا يصحى في وقت محدد بالظبط من نفسه. اللي يقدر يعمله:
   - يعرض تنبيه لو المتصفح صحّاه بمزامنة دورية أو مزامنة خلفية أو Push.
   - التنبيهات المجدولة بالظبط بتتعمل من الصفحة لو المتصفح بيدعمها.
   الدوس على التنبيه بيفتح التطبيق ويشغّل الأذان. */
function idbOpen() {
  return new Promise((res, rej) => {
    try {
      const r = indexedDB.open('mishkat-alerts', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    } catch (e) { rej(e); }
  });
}
async function idbGet(key) {
  try {
    const db = await idbOpen();
    const val = await new Promise((res, rej) => {
      const rq = db.transaction('kv', 'readonly').objectStore('kv').get(key);
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    db.close();
    return val;
  } catch (e) { return undefined; }
}
async function idbSet(key, val) {
  try {
    const db = await idbOpen();
    await new Promise((res, rej) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(val, key);
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    db.close();
  } catch (e) {}
}
async function checkDuePrayers(force) {
  const schedule = await idbGet('schedule');
  if (!schedule || !Array.isArray(schedule.events)) return 0;
  /* لو التنبيهات المجدولة شغالة، هي المسؤولة عن التوقيت بالظبط،
     إلا لو جالنا Push فبنراجع الجدول بنفسنا ونعرض التنبيه المستحق. */
  if (schedule.triggers && !force) return 0;
  const fired = (await idbGet('fired')) || {};
  const now = Date.now();
  let changed = false;
  let shown = 0;
  for (const ev of schedule.events) {
    const url = './?adhan=' + ev.prayer + '&at=' + ev.at;
    if (ev.beforeAt && now >= ev.beforeAt && now < ev.at && !fired[ev.key + '-before']) {
      fired[ev.key + '-before'] = now; changed = true;
      const mins = Math.max(1, Math.round((ev.at - now) / 60000));
      await self.registration.showNotification('صلاة ' + ev.ar + ' قربت', {
        body: 'باقي حوالي ' + mins + ' دقيقة على صلاة ' + ev.ar + '، استعد للوضوء والصلاة',
        icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
        tag: 'mishkat-sched-' + ev.key + '-before', vibrate: [300, 150, 300],
        data: { url: url }
      }).then(() => { shown++; }).catch(() => {});
    }
    if ((schedule.alertAt || schedule.adhanAt) && now >= ev.at && now < ev.at + 15 * 60000 && !fired[ev.key + '-at']) {
      fired[ev.key + '-at'] = now; changed = true;
      await self.registration.showNotification('حان وقت صلاة ' + ev.ar, {
        body: 'دخل وقت صلاة ' + ev.ar + ' دلوقتي. دوس هنا عشان تسمع الأذان. المشكاة – الأستاذ ناجي البسيوني',
        icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
        tag: 'mishkat-sched-' + ev.key + '-at', vibrate: [400, 200, 400, 200, 400],
        requireInteraction: true, data: { url: url }
      }).then(() => { shown++; }).catch(() => {});
    }
  }
  /* تنضيف العلامات القديمة */
  Object.keys(fired).forEach(k => { if (now - fired[k] > 3 * 86400000) { delete fired[k]; changed = true; } });
  if (changed) await idbSet('fired', fired);
  return shown;
}
self.addEventListener('message', e => {
  if (e.data && e.data.type === 'MISHKAT_SCHEDULE' && e.data.schedule) {
    e.waitUntil(idbSet('schedule', e.data.schedule));
  }
});
self.addEventListener('periodicsync', e => {
  if (e.tag === 'mishkat-prayer-check') e.waitUntil(checkDuePrayers());
});
self.addEventListener('sync', e => {
  if (e.tag === 'mishkat-prayer-check') e.waitUntil(checkDuePrayers());
});
self.addEventListener('push', e => {
  /* الخادم بيبعت Push من غير محتوى، وعامل الخدمة يقرأ جدول الصلوات
     المحفوظ على الجهاز ويعرض التنبيه المستحق. لازم دايمًا نعرض تنبيه
     ظاهر، لأن اشتراك Push معمول بشرط userVisibleOnly. */
  e.waitUntil((async () => {
    let title = '';
    let body = '';
    let url = './';
    try {
      const data = e.data ? e.data.json() : null;
      if (data) { title = data.title || ''; body = data.body || ''; url = data.url || url; }
    } catch (err) {
      try { body = e.data ? e.data.text() : ''; } catch (err2) {}
    }
    if (title || body) {
      let tag = '';
      try { tag = (data && data.tag) || ''; } catch (err) {}
      await self.registration.showNotification(title || 'المشكاة – ناجي البسيوني', {
        body: body || 'تنبيه من تطبيق المشكاة',
        icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
        tag: tag || ('mishkat-push-' + Date.now()), vibrate: [300, 150, 300],
        requireInteraction: true, data: { url: url }
      });
      return;
    }
    const shown = await checkDuePrayers(true);
    if (!shown) {
      await self.registration.showNotification('تنبيه صلاة من المشكاة', {
        body: 'افتح المشكاة عشان تشوف الصلاة القادمة وتسمع الأذان، وجدّد جدول التنبيهات.',
        icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
        tag: 'mishkat-push-' + Date.now(), vibrate: [300, 150, 300],
        requireInteraction: true, data: { url: './' }
      });
    }
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const client of list) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
