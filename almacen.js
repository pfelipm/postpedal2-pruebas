// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Guarda en el propio navegador las canciones con su análisis y la última sesión compuesta.
// Si el navegador no lo permite, la app funciona igual pero lo olvida todo al cerrar.

const almacen = (() => {
    // Una base por almacén y siempre en su versión actual: ampliar una existente dejaría la página
    // esperando mientras hubiera otra pestaña abierta con la app.
    const bases = {};
    const abrir = almacen => bases[almacen] ??= new Promise((si, no) => {
        const r = indexedDB.open(almacen === 'canciones' ? 'postpedal2' : 'postpedal2-' + almacen);
        r.onupgradeneeded = () => r.result.createObjectStore(almacen, { keyPath: 'id' });
        r.onsuccess = () => si(r.result);
        r.onerror = () => no(r.error);
    });
    // Si la base no responde (la tiene ocupada otra pestaña), se renuncia a guardar en vez de esperar.
    const hacer = async (almacen, modo, f, paciencia = 3000) => {
        const bd = await Promise.race([abrir(almacen), new Promise((_, no) => { if (paciencia) setTimeout(no, paciencia, new Error('El almacén no responde')); })]);
        return new Promise((si, no) => {
            const tx = bd.transaction(almacen, modo), r = f(tx.objectStore(almacen));
            tx.oncomplete = () => si(r && r.result);
            tx.onerror = tx.onabort = () => no(tx.error);
        });
    };
    const deSesion = clave => IDBKeyRange.bound(clave + '|', clave + '|\uffff');
    return {
        leer: () => hacer('canciones', 'readonly', s => s.getAll(), 0),
        una: id => hacer('canciones', 'readonly', s => s.get(id)),
        guardar: c => hacer('canciones', 'readwrite', s => s.put(c)),
        borrar: id => hacer('canciones', 'readwrite', s => s.delete(id)),
        vaciar: () => hacer('canciones', 'readwrite', s => s.clear()),
        piezas: clave => hacer('piezas', 'readonly', s => s.getAll(deSesion(clave))),
        guardarPieza: (clave, i, blob) => hacer('piezas', 'readwrite', s => s.put({ id: `${clave}|${i}`, i, blob })),
        vaciarPiezas: () => hacer('piezas', 'readwrite', s => s.clear())
    };
})();
