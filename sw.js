// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Guarda la app en el dispositivo para que funcione sin conexión. Una versión nueva se descarga aparte y espera:
// solo entra al pulsar «Actualizar» o al volver a abrir la app, nunca a mitad de una sesión.
// Estas dos líneas las rellena GitHub justo antes de publicar, con «node app/pruebas-version.js --sellar».
const VERSION = 'c4a32d90f8';
const ARCHIVOS = {"alac.js":"af9f4e95e324c990b7be","almacen.js":"249e12452a93f282d752","analisis.js":"4db56bb6d894150eba43","app.js":"14e6170acfd8b322cb46","archivo.js":"fd0d59395a1e37a8f665","caratula.js":"f246d8c8f9299302474d","compositor.js":"98cd0f1dcf580d7c68fe","ejemplo.js":"185b9399d803d5049add","guion.js":"5401c588f5c141c89e09","icono-180.png":"0d4e805f7cce2ebfa5c5","icono-512.png":"db507d49c7e8fd77514c","icono.svg":"8df48b5b1ed2bbe727fe","index.html":"1c82e5e33b05f28e5fb7","instalar.js":"e2dd0014294c17134ceb","manifest.json":"60c3781f59738eaa3692","metas.js":"285a6adb490a92a8f1fc","mezclador.js":"29761e7367aab7d3a358","novedades.json":"2d7634da02f7492e5020","pablo-pixel.webp":"3b7827dcd58983eb609c","pablo.webp":"e30480694206219c7821","postura.js":"ede7dc1f86fc37d99ab0","qr.svg":"ccc3524883c98c077c3f","resumen.js":"5afb6d80d0b48ad0bf31","sesion.js":"14e98749083370b4180d","taller.js":"d8d1cd24875eb4c49851","titulos.js":"d56514802fa0fe13a340","viaje.js":"b87e01c5541077b3a807"};

const ALMACEN = 'postpedal2-app-';

addEventListener('install', e => e.waitUntil((async () => {
    const cache = await caches.open(ALMACEN + VERSION);
    await Promise.all(Object.entries(ARCHIVOS).map(async ([nombre, huella]) => {
        const r = await fetch(`${nombre}?v=${VERSION}`, { cache: 'no-store' });
        if (!r.ok) throw new Error(nombre);
        // Recién publicada, la web puede servir unos archivos nuevos y otros viejos: si algo no cuadra, se deja para otra vez.
        const datos = await r.arrayBuffer(), h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', datos))].map(b => b.toString(16).padStart(2, '0')).join('');
        if (!h.startsWith(huella)) throw new Error(`${nombre} es de otra versión`);
        await cache.put(nombre, new Response(datos, { headers: { 'Content-Type': r.headers.get('Content-Type') || '' } }));
    }));
})()));

addEventListener('activate', e => e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(ALMACEN) && k !== ALMACEN + VERSION) await caches.delete(k);
})()));

addEventListener('message', e => {
    if (e.data === 'actualizar') skipWaiting();
    // La página en marcha es de la versión anterior: las novedades de esta se las tiene que contar ella.
    if (e.data === 'novedades') e.waitUntil(caches.open(ALMACEN + VERSION).then(c => c.match('novedades.json')).then(r => r.json()).then(n => e.ports[0].postMessage(n), () => e.ports[0].postMessage(null)));
});

addEventListener('fetch', e => {
    const url = new URL(e.request.url), base = new URL(registration.scope);
    if (e.request.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
    const nombre = url.pathname.slice(base.pathname.length) || 'index.html';
    if (!Object.hasOwn(ARCHIVOS, nombre)) return;
    e.respondWith(caches.open(ALMACEN + VERSION).then(c => c.match(nombre)).then(r => r || fetch(e.request)));
});
