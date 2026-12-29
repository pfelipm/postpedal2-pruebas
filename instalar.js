// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Instalación en el dispositivo, uso sin conexión y aviso de versión nueva.
// Si el navegador no lo admite, la app funciona igual desde la web.
{
    const $ = id => document.getElementById(id);

    // --- Novedades de cada versión ---

    const el = (tag, className, ...hijos) => { const e = document.createElement(tag); e.className = className; e.append(...hijos); return e; };
    const TIPOS = { nuevo: 'Nuevo', mejora: 'Mejora', arreglo: 'Arreglo' };
    const fecha = v => new Date(v.fecha).toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
    let actual = null;        // versión en marcha
    // De la más nueva a la más antigua, las posteriores a «desde». Si no se sabe desde cuál, solo la última.
    const posteriores = (lista, desde) => { const i = lista.findIndex(v => v.version === desde); return lista.slice(0, i < 0 ? 1 : i); };

    function enseñar(titulo, lista, nueva = false) {
        $('cambios-titulo').textContent = titulo;
        $('cambios-pie').hidden = !nueva;
        $('cambios-lista').replaceChildren(...lista.map(v => el('article', '',
            el('h3', '', v.titulo),
            el('p', 'gris', `Versión ${v.version}, ${fecha(v)}`),
            el('ul', '', ...v.cambios.map(([tipo, texto]) => el('li', '', el('b', tipo, TIPOS[tipo]), el('span', '', texto)))))));
        $('cambios').showModal();
        $('cambios-lista').scrollTop = 0;
    }
    // La misma franja avisa de que hay una versión nueva o cuenta que ya se ha instalado.
    function avisar(titulo, lista, nueva) {
        $('novedad-titulo').textContent = titulo;
        $('novedad-texto').textContent = lista ? lista.length === 1 ? lista[0].titulo : `${lista[0].titulo} y ${lista.length === 2 ? '1 versión más' : `${lista.length - 1} versiones más`}` : '';
        $('ver-cambios').hidden = !lista;
        $('ver-cambios').onclick = () => enseñar(titulo, lista, nueva);
        $('actualizar').hidden = $('sin-guardar').hidden = !nueva;
        $('enterado').hidden = nueva;
        $('novedad').hidden = false;
    }
    $('enterado').onclick = () => { $('novedad').hidden = true; };
    $('cambios-cerrar').onclick = () => $('cambios').close();
    $('cambios').onclick = e => { if (e.target === $('cambios')) $('cambios').close(); };
    $('cambios-actualizar').onclick = () => { $('cambios').close(); $('actualizar').click(); };

    const lectura = fetch('novedades.json').then(r => r.json()).then(lista => {
        actual = lista[0].version;
        const estado = `Versión ${actual}, ${fecha(lista[0])}`;
        $('version-texto').textContent = estado;
        $('version').hidden = false;
        $('historial').onclick = () => enseñar('Novedades', lista);
        $('acerca').addEventListener('click', () => { $('version-texto').textContent = estado; });
        // También se actualiza sola al cerrarla y volver a abrirla: entonces se cuenta después.
        try {
            const antes = localStorage.getItem('postpedal2-version'), yaEstaba = antes || localStorage.getItem('postpedal2');
            localStorage.setItem('postpedal2-version', actual);
            if (yaEstaba && antes !== actual && $('novedad').hidden) avisar(`Ya tienes la versión ${actual}`, posteriores(lista, antes), false);
        } catch { /* Sin almacenamiento no se sabe cuál había antes. */ }
    }).catch(() => { /* La app funciona igual sin las notas. */ });

    // --- Versión nueva: se avisa y la persona decide cuándo ---

    const HORA = 3600e3;
    // En local estorbaría, porque serviría archivos viejos mientras se programa: hay que pedirlo con «?pwa».
    const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
    if ('serviceWorker' in navigator && (!local || location.search === '?pwa')) (async () => {
        const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
        const preguntar = sw => new Promise(r => {
            const canal = new MessageChannel();
            canal.port1.onmessage = e => r(e.data);
            sw.postMessage('novedades', [canal.port2]);
            setTimeout(r, 2000, null);
        });
        // La primera instalación no es ninguna novedad: solo cuenta la que espera a relevar a otra.
        let avisada = null, aviso;
        const mirar = () => {
            const sw = reg.waiting;
            if (sw && reg.active && sw !== avisada) { avisada = sw; aviso = contar(sw); }
            return aviso;
        };
        const contar = async sw => {
            const lista = await preguntar(sw);
            await lectura;
            if (reg.waiting !== sw) return;
            if (lista && lista[0].version !== actual) avisar(`Versión ${lista[0].version} disponible`, posteriores(lista, actual), true);
            else avisar('Hay una versión nueva', null, true);
        };
        const seguir = sw => { if (sw) sw.addEventListener('statechange', mirar); };
        reg.addEventListener('updatefound', () => seguir(reg.installing));
        seguir(reg.installing);
        mirar();
        $('actualizar').onclick = () => {
            const sw = reg.waiting;
            if (!sw) { location.reload(); return; }
            $('actualizar').textContent = 'Actualizando…';
            sw.addEventListener('statechange', () => { if (sw.state === 'activated') location.reload(); });
            sw.postMessage('actualizar');
        };
        let ultima = Date.now();
        const buscar = () => {
            if (document.hidden || !$('pedaleo').hidden || Date.now() - ultima < HORA) return;
            ultima = Date.now();
            reg.update().catch(() => { /* Sin conexión: ya se mirará. */ });
        };
        document.addEventListener('visibilitychange', buscar);
        setInterval(buscar, HORA / 4);

        $('buscar-version').hidden = false;
        $('buscar-version').onclick = async () => {
            const decir = t => { $('version-texto').textContent = t; };
            $('buscar-version').disabled = true;
            decir('Buscando…');
            try {
                await reg.update();
                const sw = reg.installing;
                if (sw) { decir('Descargando la versión nueva…'); await new Promise(r => { sw.addEventListener('statechange', r); }); }
                if (reg.waiting) {
                    await mirar();
                    decir('Hay una versión nueva.');
                    $('info').close();
                    if ($('ver-cambios').hidden) $('novedad').scrollIntoView({ block: 'center' }); else $('ver-cambios').click();
                } else decir(sw ? 'Se está publicando una versión nueva. Prueba dentro de unos minutos.' : `Tienes la última versión${actual ? `, la ${actual}` : ''}.`);
            } catch { decir('No se ha podido comprobar. Revisa la conexión.'); }
            $('buscar-version').disabled = false;
        };
    })().catch(() => { /* Sin modo sin conexión: sigue siendo una web. */ });

    // --- Instalar ---

    // Instalada, conviene que el navegador no borre la música guardada si le falta espacio.
    const conservar = () => { navigator.storage?.persist?.().catch(() => { }); };
    if (matchMedia('(display-mode:standalone)').matches) conservar();
    let oferta = null;
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); oferta = e; $('instalar').hidden = false; });
    addEventListener('appinstalled', () => { oferta = null; $('instalar').hidden = true; conservar(); });
    $('instalar').onclick = async () => {
        if (!oferta) return;
        const o = oferta;
        oferta = null;      // cada oferta solo se puede usar una vez; el navegador dará otra si se rechaza
        $('instalar').hidden = true;
        await o.prompt();
    };
}
