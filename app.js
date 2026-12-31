// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

{
    const $ = id => document.getElementById(id);
    const mmss = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    const num = (v, d = 1) => v.toFixed(d).replace('.', ',');
    const SR = 11025;
    const mz = new Mezclador();

    let biblioteca = [];      // canciones analizadas
    let sesion = null;        // sesión propuesta o en marcha
    let pedaleando = false;
    let cargando = 0;
    let quitando = false;     // la lista muestra «Quitar» en cada canción
    let revisada = null;      // id de la canción cuyo pulso se está revisando
    let guarda = true;
    let fuente = 'propia';    // o 'generada'
    let ratos = [];           // ratos de pie de la sesión, si no se han apagado
    let metas = [];           // metas volantes de la sesión
    let antesT = 0, fiesta = null;      // último segundo pintado y meta que se acaba de pasar
    let viaje = null, traza = null, en3d = false, antes3d = 0;
    let escucha = null;       // pieza que se está preescuchando: { i, tirando }
    let cuaderno = null;      // lo que va sonando mientras se pedalea, para el resumen
    let resumen = null;       // resumen en pantalla
    let obra = null;          // composición en curso: { taller, avance }
    let abierta = null;       // sesión leída de un archivo: { nombre, doc, clave, parejas }
    const compositor = crearCompositor();

    const el = (tag, props = {}, ...hijos) => {
        const { attrs, ...resto } = props;
        const e = Object.assign(document.createElement(tag), resto);
        for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
        e.append(...hijos);
        return e;
    };

    // --- Análisis y lectura de ALAC en segundo plano ---

    const trabajador = new Worker(URL.createObjectURL(new Blob([
        crearAnalizador.toString(), ';', crearLectorAlac.toString(),
        `;const A = { ...crearAnalizador(), ...crearLectorAlac() };
        onmessage = ({ data: { id, op, args } }) => {
            try { const r = A[op](...args); postMessage({ id, r }, r instanceof ArrayBuffer ? [r] : []); }
            catch (e) { postMessage({ id, error: String(e) }); }
        };`
    ], { type: 'text/javascript' })));
    const pendientes = new Map();
    let ultimoId = 0;
    trabajador.onmessage = ({ data: { id, r, error } }) => {
        const p = pendientes.get(id);
        pendientes.delete(id);
        error ? p.no(new Error(error)) : p.si(r);
    };
    const pedir = (op, args, transferir = []) => new Promise((si, no) => {
        pendientes.set(++ultimoId, { si, no });
        trabajador.postMessage({ id: ultimoId, op, args }, transferir);
    });
    const alacAWav = b => pedir('aWav', [b], [b]);

    // --- Biblioteca ---

    async function analizar(archivo, paso) {
        paso('Leyendo el archivo', 0);
        let datos;
        try { datos = await archivo.arrayBuffer(); } catch { throw new Error('ilegible'); }
        paso('Abriendo la canción', 0.15);
        // Descodificar ya a baja frecuencia evita ocupar 100 MB por canción.
        const oc = new OfflineAudioContext(1, 1, SR);
        let buf, alac = false;
        // Al descodificar se pierden los datos leídos: los M4A guardan una copia por si hay que abrirlos aquí.
        const copia = /\.(m4a|mp4|m4b)$/i.test(archivo.name) && datos.slice(0);
        try { buf = await oc.decodeAudioData(datos); }
        catch (e) {
            if (!copia) throw e;
            paso('Abriendo un M4A sin pérdidas, que tarda más', 0.2);
            const wav = await alacAWav(copia);
            if (!wav) throw e;
            buf = await oc.decodeAudioData(wav);
            alac = true;
        }
        if (buf.duration < 40) throw new Error('corta');
        const mono = new Float32Array(buf.length);
        for (let ch = 0; ch < buf.numberOfChannels; ch++) {
            const d = buf.getChannelData(ch);
            for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels;
        }
        const dur = buf.duration;
        paso('Buscando el pulso', 0.6);
        const r = await pedir('analizar', [mono, SR], [mono.buffer]);
        return { ...r, dur, alac, tempo: 1, ganancia: limitar(10 ** ((-15 - r.energia.nivel) / 20), 0.25, 1.6) };
    }

    // Carga en curso: { lista, i, peso, hecho, desde, fin, fallos, nuevas, parar }
    let carga = null;
    const idDe = f => `${f.name}|${f.size}`;
    function anadir(archivos, ejemplo = false) {
        // Las pistas de ejemplo desaparecen en cuanto llega música de verdad.
        if (!ejemplo) biblioteca = biblioteca.filter(c => !c.ejemplo);
        const hay = new Set([...biblioteca.map(c => c.id), ...(carga ? carga.lista.map(x => idDe(x.f)) : [])]);
        const lista = archivos.filter(f => !hay.has(idDe(f)) && hay.add(idDe(f))).map(f => ({ f, ejemplo }));
        // Si se eligen más canciones mientras se preparan otras, se ponen a la cola.
        if (carga) { carga.lista.push(...lista); carga.peso += lista.reduce((a, x) => a + x.f.size, 0); return carga.fin; }
        if (!lista.length) { decir(archivos.length === 1 ? 'Esa canción ya la tenías.' : 'Esas canciones ya las tenías.'); proponer(); return Promise.resolve(); }
        const k = carga = { lista, i: 0, peso: lista.reduce((a, x) => a + x.f.size, 0), hecho: 0, desde: performance.now(), fallos: [], nuevas: 0, parar: false };
        decir('');
        return k.fin = preparar(k);
    }
    async function preparar(k) {
        cargando++;
        mantenerPantalla();
        for (; k.i < k.lista.length && !k.parar; k.i++) {
            const { f, ejemplo } = k.lista[k.i];
            const nombre = f.name.replace(/\.[^.]+$/, '').replace(/^(\d-)?[0-3]\d[ ._-]+(?=\S)/, '');
            const paso = (texto, parte) => pintarCarga(nombre, texto, parte);
            paso('Leyendo el archivo', 0);
            pintar();
            try {
                const c = { id: idDe(f), archivo: f, usar: true, corregida: false, ejemplo, nombre, ...await analizar(f, paso) };
                biblioteca.push(c);
                k.nuevas++;
                await guardar(c);
                await usarCopia(c);
            } catch (e) { k.fallos.push(`${f.name}: ${{ corta: 'dura menos de 40 segundos.', ilegible: 'no se ha podido leer. Si está en la nube, descárgala antes en el dispositivo.' }[e.message] || 'este navegador no puede leerla.'}`); }
            k.hecho += f.size;
        }
        cargando--;
        carga = null;
        if (!pedaleando && !obra) soltarPantalla();
        const listas = k.nuevas ? k.nuevas === 1 ? '1 canción lista' : `${k.nuevas} canciones listas` : '';
        decir(listas && listas + '.');
        // Si algo ha fallado, el panel se queda con la explicación hasta que se cierre.
        $('carga').hidden = !k.fallos.length;
        $('carga').className = 'hecha';
        $('carga-titulo').textContent = listas ? `${listas}, ${k.fallos.length} sin añadir` : 'No se ha podido añadir la música';
        $('carga-nombre').textContent = '';
        $('carga-paso').textContent = k.fallos.join('\n');
        $('carga-parar').textContent = 'Cerrar';
        $('carga-parar').disabled = false;
        proponer();
    }
    // El archivo elegido puede seguir en la nube: en adelante se usa la copia guardada, que no necesita conexión.
    async function usarCopia(c) {
        if (!guarda || c.ejemplo) return;
        try { c.archivo = (await almacen.una(c.id)).archivo || c.archivo; } catch { /* se sigue con el original */ }
    }

    // Panel de carga, a la vista desde que se abre el selector: si las canciones están en la nube, el sistema
    // las descarga antes de entregarlas y la página no se entera hasta el final.
    let espera0;
    function esperarArchivos() {
        clearTimeout(espera0);
        if (carga) return;
        espera0 = setTimeout(() => {
            if (carga) return;
            $('carga').hidden = false;
            $('carga').className = 'sinfin';
            $('carga-parar').disabled = false;
            $('carga-titulo').textContent = 'Esperando los archivos';
            $('carga-barra').removeAttribute('aria-valuenow');
            $('carga-nombre').textContent = '';
            $('carga-paso').textContent = 'Si están en Drive o en otra nube, el dispositivo los descarga antes de entregarlos. Puede tardar un poco.';
            $('carga-parar').textContent = 'Ocultar';
        }, 300);
    }
    function llegaron() { clearTimeout(espera0); if (!carga) $('carga').hidden = true; }
    function pintarCarga(nombre, texto, parte) {
        const k = carga, f = k.lista[k.i].f, hecho = Math.min(1, (k.hecho + f.size * parte) / k.peso), seg = (performance.now() - k.desde) / 1000;
        const quedan = k.i && hecho < 1 ? seg / hecho * (1 - hecho) : 0;
        $('carga').hidden = false;
        $('carga').className = '';
        $('carga-titulo').textContent = `Preparando ${k.i + 1} de ${k.lista.length}`;
        $('carga-nombre').textContent = nombre;
        $('carga-paso').textContent = `${texto}.${quedan >= 5 ? ` ${quedan < 55 ? `Quedan unos ${Math.ceil(quedan / 5) * 5} segundos.` : quedan < 90 ? 'Queda alrededor de 1 minuto.' : `Quedan unos ${Math.round(quedan / 60)} minutos.`}` : ''}`;
        $('carga-barra').setAttribute('aria-valuenow', Math.round(hecho * 100));
        $('carga-barra').firstElementChild.style.transform = `scaleX(${hecho.toFixed(3)})`;
        $('carga-parar').textContent = k.parar ? 'Parando…' : 'Parar';
        $('carga-parar').disabled = k.parar;
    }

    async function guardar(c) {
        if (!guarda || c.ejemplo || !biblioteca.includes(c)) return;
        const { url, ...datos } = c;
        try { await almacen.guardar(datos); } catch { guarda = false; }
    }

    const dudosa = c => !pulsoFirme(c);
    function decir(t) { $('estado').textContent = t; }

    // Las canciones se preparan de una en una: tener todos los ALAC abiertos llenaría la memoria.
    async function asegurar(i, lista = mz.lista) {
        const c = lista[i];
        if (!c || c.url) return;
        c.preparando ??= (async () => {
            const wav = c.alac && await alacAWav(await c.archivo.arrayBuffer());
            c.url = URL.createObjectURL(wav ? new Blob([wav], { type: 'audio/wav' }) : c.archivo);
        })().finally(() => { c.preparando = null; });
        await c.preparando;
    }
    function soltar(c) { if (c && c.url) { URL.revokeObjectURL(c.url); c.url = null; } }

    // --- Ajustes ---

    const GRUPOS = [
        ['minutos', 'Duración', [[20, '20 min'], [30, '30 min'], [45, '45 min'], [60, '60 min']]],
        ['intensidad', 'Intensidad', [[1, 'Suave'], [2.5, 'Media'], [4, 'Dura'], [5, 'Brutal']]],
        ['recuperacion', 'Recuperación entre esfuerzos', [[0, 'Poca'], [1, 'Normal'], [2, 'Mucha']]],
        ['terreno', 'Terreno', [['llano', 'Llano'], ['mixto', 'Mixto'], ['escalada', 'Escalada']]],
        ['dePie', 'Ponerse de pie', [['nunca', 'Nunca'], ['ratos', 'A ratos'], ['serie', 'Con serie']]],
        ['voz', 'Indicaciones por voz', [['no', 'Sin voz'], ['justo', 'Lo justo'], ['todo', 'Todo']]],
        ['quien', 'Tipo de voz', [['femenina', 'Femenina'], ['masculina', 'Masculina'], ['robot', 'Robot']]]
    ];
    const op = { minutos: 30, intensidad: 2.5, recuperacion: 1, terreno: 'mixto', dePie: 'ratos', voz: 'no', quien: 'femenina', semilla: 1, pedaladas: 8, evitar: [], fijas: {} };
    try {
        const previos = JSON.parse(localStorage.getItem('postpedal2') || '{}');
        for (const [k, , vs] of GRUPOS) if (vs.some(v => v[0] === previos[k])) op[k] = previos[k];
        if (previos.semilla > 0) op.semilla = previos.semilla;
        for (const p of PUESTOS) if (typeof previos.fijas?.[p] === 'string') op.fijas[p] = previos.fijas[p];
        if (previos.fuente === 'generada') fuente = 'generada';
        en3d = !!previos.en3d;
    } catch { /* Sin almacenamiento: se usan los ajustes de partida. */ }

    function recordar() { try { localStorage.setItem('postpedal2', JSON.stringify({ ...op, evitar: [], fuente, en3d })); } catch { /* no pasa nada */ } }

    const opciones = [];      // [ajuste, valor, botón]
    const pintarAjustes = () => { for (const [k, v, b] of opciones) b.checked = op[k] === v; };
    for (const [k, titulo, valores] of GRUPOS) {
        $('ajustes').append(el('fieldset', { id: 'ajuste-' + k }, el('legend', { textContent: titulo }), el('div', { className: 'ops' },
            ...valores.map(([v, texto]) => {
                const b = el('input', {
                    type: 'radio', name: k,
                    onchange: () => {
                        op[k] = v;
                        if (k === 'voz' || k === 'quien') { recordar(); pintarVoz(); return; }
                        // La postura no cambia la sesión abierta ni la música, salvo que la serie pida su propia pieza.
                        if (k === 'dePie') { recordar(); fuente === 'generada' && !abierta ? proponer() : pintar(); return; }
                        op.evitar = [];
                        cerrarAbierta();
                        recordar();
                        proponer();
                    }
                });
                opciones.push([k, v, b]);
                return el('label', { className: 'op' }, b, texto);
            }))));
    }
    pintarAjustes();

    // La voz: el tipo solo se elige si está encendida, y el audio se baja en ese momento.
    const monitor = crearMonitor(mz, compositor);
    $('ajuste-quien').append($('prueba-voz'));
    async function pintarVoz(estado = '') {
        const con = op.voz !== 'no', quien = op.quien;
        monitor.callar();                  // la muestra era de la voz anterior
        $('ajuste-quien').hidden = !con;
        $('voz-estado').textContent = estado;
        if (!con) return;
        const espera = setTimeout(() => { $('voz-estado').textContent = 'Descargando la voz…'; }, 300);
        try { await monitor.cargar(quien); } catch { estado = 'No se ha podido descargar la voz. Prueba otra vez con conexión.'; }
        clearTimeout(espera);
        if (quien === op.quien) $('voz-estado').textContent = estado;
    }
    pintarVoz();
    // Mientras suena la muestra, el mismo botón sirve para pararla.
    let muestra = null;
    $('oir-voz').onclick = async () => {
        if (muestra) return monitor.callar();
        callar();
        const b = $('oir-voz'), esta = muestra = {};
        b.classList.add('suena');
        b.textContent = 'Parar';
        $('voz-estado').textContent = '';
        try { await monitor.probar(op.quien); } catch { pintarVoz(); }
        if (muestra !== esta) return;
        muestra = null;
        b.classList.remove('suena');
        b.textContent = 'Escuchar la voz';
    };

    // --- Canciones clave: puestos fijos de abrir, gran final y cerrar ---

    // Lo que se elige aquí manda sobre la app, que solo coloca el resto. Cada canción ocupa un único puesto.
    function fijar(puesto, id) {
        const f = { ...op.fijas };
        for (const p of PUESTOS) if (p === puesto || f[p] === id) delete f[p];
        if (id) f[puesto] = id;
        op.fijas = f;
        op.evitar = [];
        cerrarAbierta();
        recordar();
        proponer();
    }
    // Una canción que se quita o se desmarca pierde su puesto.
    function liberar(id) {
        op.fijas = Object.fromEntries(Object.entries(op.fijas).filter(([, v]) => v !== id));
        recordar();
    }
    function pintarFijas() {
        const cs = biblioteca.filter(c => c.usar || Object.values(op.fijas).includes(c.id)), avisos = avisosFijas(cs, op);
        const n = PUESTOS.filter(p => cs.some(c => c.id === op.fijas[p])).length;
        $('fijas').hidden = fuente === 'generada' || cs.length < 2;
        $('fijas-cuantas').textContent = n ? `${n} de ${PUESTOS.length}` : 'Las decide la app';
        for (const p of PUESTOS) {
            const s = $('fija-' + p);
            s.replaceChildren(el('option', { value: '', textContent: 'La que mejor encaje' }), ...cs.map(c => el('option', { value: c.id, textContent: c.nombre })));
            s.value = cs.some(c => c.id === op.fijas[p]) ? op.fijas[p] : '';
            $('aviso-' + p).textContent = avisos[p] || '';
        }
    }
    for (const p of PUESTOS) $('fija-' + p).onchange = e => fijar(p, e.target.value);

    // --- Propuesta de sesión ---

    let anticipo;
    function proponer() {
        if (pedaleando) return;
        callar();
        if (sesion) sesion.canciones.forEach(soltar);
        if (fuente === 'generada') { proponerGenerada(); return; }
        dejarDeComponer();
        if (abierta) {
            sesion = rehacerSesion(abierta.doc, abierta.parejas = emparejar(abierta.doc, biblioteca));
            op.fijas = Object.fromEntries((sesion ? sesion.canciones : []).filter(c => c.puesto).map(c => [c.puesto, c.id]));
        }
        else sesion = generarSesion(biblioteca.filter(c => c.usar), op);
        if (sesion) sesion.canciones.forEach(c => { c.url = null; c.preparando = null; });
        // La primera canción se deja lista para que el arranque sea inmediato.
        clearTimeout(anticipo);
        const s = sesion;
        anticipo = setTimeout(() => { if (s && s === sesion) asegurar(0, s.canciones).catch(() => { }); }, 700);
        pintar();
    }

    // --- Música generada: el guion se ve al instante; componerla lleva un rato ---

    // Si cambia el compositor, las piezas guardadas de versiones anteriores dejan de valer.
    const claveDe = o => [tocaSerie(o) ? 'v2' : 'v1', o.minutos, o.intensidad, o.recuperacion, o.terreno, o.semilla].join('|');
    const compuesta = s => !!s && s.canciones.every(c => c.archivo);

    function proponerGenerada() {
        const clave = abierta ? abierta.clave : claveDe(op);
        if (!sesion || sesion.clave !== clave || sesion.abierta !== abierta) {
            dejarDeComponer();
            const s = sesion = abierta ? montarSesionMusical(abierta.doc.ajustes, abierta.doc.piezas, compositor) : generarSesionMusical(op, compositor);
            s.clave = clave;
            s.abierta = abierta;      // un archivo puede traer la misma música con otros títulos
            almacen.piezas(clave).then(ps => {
                if (s !== sesion || obra) return;
                ps.forEach(p => { if (s.canciones[p.i]) s.canciones[p.i].archivo = p.blob; });
                if (ps.length) pintar();
            }).catch(() => { });
        }
        pintar();
    }

    async function componer() {
        const s = sesion, faltan = s.canciones.map((c, i) => ({ i, receta: c.receta, peso: c.dur, hecha: !!c.archivo })).filter(p => !p.hecha);
        decir('');
        // Solo se conserva la última sesión: varias llenarían el dispositivo.
        if (faltan.length === s.canciones.length) almacen.vaciarPiezas().catch(() => { });
        const taller = abrirTaller(faltan, {
            alAvanzar: x => { if (obra) { obra.avance = x; pintarBoton(); } },
            alTerminar: (i, blob) => { s.canciones[i].archivo = blob; almacen.guardarPieza(s.clave, i, blob).catch(() => { }); if (s === sesion) { dibujar($('plan'), s, null, ratos, metas); pintarFila(i); } }
        });
        obra = { taller, avance: 0 };
        mantenerPantalla();
        pintar();
        try { await taller.fin; decir('Sesión compuesta. Cuando quieras.'); }
        catch { decir('No se ha podido componer la sesión. Prueba con una más corta.'); }
        obra = null;
        soltarPantalla();
        pintar();
    }
    function dejarDeComponer() { if (obra) { obra.taller.cancelar(); obra = null; soltarPantalla(); decir(''); } }

    function pintarBoton() {
        const b = $('empezar');
        b.disabled = !sesion || !!cargando || !!obra;
        b.textContent = obra ? `Componiendo… ${Math.floor(obra.avance * 100)} %` : fuente === 'generada' && !compuesta(sesion) ? 'Componer sesión' : 'A pedalear';
    }

    // --- Guardar y abrir sesiones ---

    function guardarSesion() {
        // Si faltan canciones se guarda la sesión completa que se abrió, no el trozo que se puede oír.
        const doc = abierta && !abierta.doc.piezas && abierta.parejas.includes(null) ? abierta.doc : sesionADoc({ ...sesion, op: { ...sesion.op, dePie: op.dePie } });
        const de = k => GRUPOS.find(g => g[0] === k)[2].find(v => v[0] === op[k])[1].toLowerCase(), d = new Date(), dos = n => String(n).padStart(2, '0');
        const marca = sesion.generada ? `semilla${op.semilla}` : `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}-${dos(d.getHours())}${dos(d.getMinutes())}`;
        const nombre = abierta ? abierta.nombre : ['postpedal2', op.minutos + 'min', de('intensidad'), de('terreno'), marca].join('-');
        const url = URL.createObjectURL(new Blob([docATexto(doc)], { type: 'application/json' }));
        const a = el('a', { href: url, download: nombre + '.json' });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    // Deja una sesión de archivo como la actual, con sus ajustes a la vista.
    function ponerAbierta(nombre, doc, alArrancar = false) {
        for (const [k, , vs] of GRUPOS) if (vs.some(v => v[0] === doc.ajustes[k])) op[k] = doc.ajustes[k];
        // «Nunca» es de quien pedalea y se respeta; lo demás, como se guardó.
        const suya = doc.ajustes.serie || doc.piezas && doc.piezas.some(r => r.papel === 'tandas') ? 'serie' : 'ratos';
        if (op.dePie !== 'nunca' && !alArrancar) op.dePie = suya;
        op.semilla = doc.ajustes.semilla;
        op.evitar = [];
        fuente = doc.fuente;
        abierta = { nombre, doc, parejas: [] };
        if (doc.piezas) {
            // Si el compositor sigue dando esa misma sesión, vale el audio que ya estuviera compuesto.
            // Los títulos no cuentan: pueden cambiar sin que cambie la música.
            const musica = rs => JSON.stringify(rs.map(r => ({ ...copiarReceta(r), nombre: '' }))), texto = musica(doc.piezas), como = { ...op, dePie: suya };
            const igual = musica(generarSesionMusical(como, compositor).canciones.map(c => c.receta)) === texto;
            let h = 5381;
            for (const x of texto) h = Math.imul(h, 33) ^ x.codePointAt(0);
            abierta.clave = igual ? claveDe(como) : `v1|archivo|${h >>> 0}|${doc.piezas.length}`;
        }
        pintarAjustes();
        for (const r of document.querySelectorAll('input[name=fuente]')) r.checked = r.value === fuente;
    }
    function cerrarAbierta() {
        abierta = null;
        $('abierta-aviso').textContent = '';
        try { localStorage.removeItem('postpedal2-abierta'); } catch { /* no pasa nada */ }
    }

    async function abrir(archivos) {
        const json = archivos.find(f => /\.json$/i.test(f.name) || f.type === 'application/json');
        let aviso = '';
        try {
            if (!json) throw new Error('Elige el archivo .json de la sesión. Puedes elegir a la vez sus canciones.');
            if (json.size > 5e6) throw new Error('Ese archivo no es una sesión de PostPedal 2.');
            const doc = leerSesion(await json.text(), compositor), nombre = json.name.replace(/\.json$/i, '');
            if (pedaleando) return;
            if (revisada) await revisar(null);
            ponerAbierta(nombre, doc);
            recordar();
            try { localStorage.setItem('postpedal2-abierta', JSON.stringify({ nombre, texto: docATexto(doc) })); } catch { /* se olvidará al cerrar */ }
        } catch (e) { aviso = e instanceof DOMException ? 'No se ha podido leer el archivo. Si está en la nube, descárgalo antes en el dispositivo.' : e.message; }
        decir('');
        $('abierta-aviso').textContent = aviso;
        if (!aviso) {
            proponer();
            const canciones = archivos.filter(f => f !== json);
            if (canciones.length && abierta.doc.canciones) await traer(canciones);
        }
        pintarAbierta();
        $('abierta').scrollIntoView({ block: 'nearest' });
    }

    const queFaltan = () => abierta && abierta.doc.canciones ? abierta.doc.canciones.filter((_, i) => !abierta.parejas[i]) : [];
    // De lo elegido, que puede ser una carpeta entera, solo se analizan las canciones que hacen falta.
    async function traer(archivos) {
        const faltan = queFaltan(), utiles = archivos.filter(f => faltan.some(x => puedeSer(x, f.name, f.size)));
        $('abierta-aviso').textContent = utiles.length || !faltan.length ? '' : 'Ahí no está ninguna de las canciones que faltan.';
        if (utiles.length) await anadir(utiles);
    }

    function pintarAbierta() {
        const faltan = queFaltan(), aviso = $('abierta-aviso').textContent;
        $('abierta').hidden = !abierta && !aviso;
        $('abierta-nombre').textContent = abierta ? `Sesión abierta: ${abierta.nombre}` : 'No se ha podido abrir la sesión';
        $('faltan').hidden = !faltan.length || !!cargando;
        if (!faltan.length) return;
        const n = faltan.length, de = abierta.doc.canciones.length;
        $('faltan-texto').textContent = (n === de ? n === 1 ? 'Falta su única canción.' : `Faltan sus ${n} canciones.` : `${n === 1 ? 'Falta 1' : `Faltan ${n}`} de sus ${de} canciones. Añade ${n === 1 ? 'la que falta' : 'las que faltan'} o pedalea sin ${n === 1 ? 'ella' : 'ellas'}.`);
        $('faltan-pista').textContent = n > 1 ? `Puedes elegir ${$('carpeta').hidden ? '' : 'la carpeta entera o '}muchas canciones a la vez, aunque sobren: solo se añaden las que faltan.` : '';
        $('faltan-lista').replaceChildren(...faltan.map(x => el('li', { textContent: x.archivo + (biblioteca.some(c => !c.ejemplo && raiz(c.id.slice(0, c.id.lastIndexOf('|'))) === raiz(x.archivo)) ? ' (tienes otra versión, con distinta duración)' : '') })));
    }

    function lienzo(cv) {
        const r = devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
        if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
        const g = cv.getContext('2d');
        g.setTransform(r, 0, 0, r, 0, 0);
        g.clearRect(0, 0, w, h);
        return [g, w, h];
    }

    function dibujar(cv, s, t = null, marcas = [], metas = []) {
        const [g, w, h] = lienzo(cv);
        if (!w || !s) return;
        const pie = 6, alto = h - pie - (metas.length ? 21 : marcas.length ? 11 : 4);      // las marcas y las banderas van encima de las barras
        for (const p of s.tramos) {
            const x = p.t / s.dur * w, an = p.dur / s.dur * w, al = limitar((p.esfuerzo - 25) / 72, 0.06, 1) * alto;
            g.fillStyle = zona(p.esfuerzo).color;
            g.globalAlpha = (t !== null && t > p.t + p.dur) || (s.generada && !s.canciones[p.cancion].archivo) ? 0.4 : 1;
            g.beginPath();
            g.roundRect(x + 0.75, h - pie - al, Math.max(1, an - 1.5), al, 3);
            g.fill();
        }
        g.fillStyle = '#fff';
        const alto1 = metas.length ? 13 : 0, tandas = marcas.filter(m => m.serie);
        for (const m of marcas) {
            if (m.serie) continue;
            g.globalAlpha = t !== null && t > m.t + m.dur ? 0.4 : 1;
            g.beginPath();
            g.roundRect(m.t / s.dur * w, alto1, Math.max(4, m.dur / s.dur * w), 5, 2.5);
            g.fill();
        }
        // La serie es un peine: una púa por cada vez que toca levantarse, aunque a escala no se distinguieran.
        if (tandas.length) {
            const a = tandas[0], b = tandas[tandas.length - 1], paso = Math.max(5, (b.t - a.t) / s.dur * w / (tandas.length - 1)), x0 = (a.t + b.t + b.dur) / 2 / s.dur * w - (paso * (tandas.length - 1) + 3) / 2;
            tandas.forEach((m, i) => {
                g.globalAlpha = t !== null && t > m.t + m.dur ? 0.4 : 1;
                g.fillRect(x0 + i * paso, alto1 - (metas.length ? 5 : 0), 3, 10);
            });
        }
        // Una bandera a cuadros en cada meta volante.
        for (const m of metas) {
            const x = Math.min(w - 14, m.t / s.dur * w);
            g.globalAlpha = t !== null && t > m.t ? 0.5 : 1;
            g.fillStyle = '#fff';
            g.fillRect(x - 0.75, 0, 1.5, h - pie);
            g.fillRect(x, 0, 13, 10);
            g.fillStyle = '#020617';
            for (let i = 0; i < 6; i++) if ((i + (i / 3 | 0)) % 2) g.fillRect(x + 1 + i % 3 * 4, 1 + (i / 3 | 0) * 4, 4, 4);
        }
        // La línea inferior separa las canciones.
        g.globalAlpha = 1;
        g.fillStyle = '#475569';
        s.canciones.forEach((c, i) => {
            const fin = s.canciones[i + 1]?.t0 ?? s.dur;
            g.fillRect(c.t0 / s.dur * w + 1, h - 3, (fin - c.t0) / s.dur * w - 2, 3);
        });
        if (t !== null) { g.fillStyle = '#fff'; g.fillRect(limitar(t / s.dur * w - 1.5, 0, w - 3), 0, 3, h); }
    }

    function textoPaso(a, b) {
        const p = planTransicion(a, b);
        return p.casa ? 'Funde a compás con la siguiente' : 'Fundido simple con la siguiente';
    }

    function pintarSesion() {
        const s = sesion, n = biblioteca.filter(c => c.usar).length;
        $('previa').hidden = !s && !!cargando;      // el panel de carga ya cuenta lo que pasa
        pintarBoton();
        $('otra').disabled = $('guardar').disabled = !s || !!cargando;
        // Las pistas de ejemplo no se conservan, así que su sesión no se podría recuperar.
        $('guardar').hidden = !!s && s.canciones.some(c => c.ejemplo);
        $('orden').replaceChildren();
        pintarFijas();
        ratos = s && op.dePie !== 'nunca' ? ratosDePie(s, op.dePie === 'serie') : [];
        metas = s ? metasVolantes(s) : [];
        $('metas').hidden = !metas.length;
        $('metas-texto').textContent = `${metas.length === 1 ? 'Meta volante' : 'Metas volantes'} en ${metas.map(m => mmss(m.t)).join(' y ')}.`;
        $('de-pie').hidden = !s || op.dePie === 'nunca';
        if (!s) {
            $('serie').hidden = $('cabe').hidden = true;
            $('resumen').textContent = cargando ? '' : 'Marca alguna canción para montar la sesión.';
            lienzo($('plan'));
            return;
        }
        const duro = s.zonas[3] + s.zonas[4];
        let t = `${mmss(s.dur)} con ${s.canciones.length} ${s.generada ? 'piezas' : s.canciones.length === 1 ? 'canción' : 'canciones'}. Esfuerzo medio del ${s.media}\u00a0%, ${duro >= 30 ? `con ${mmss(duro)} en zonas 4 y 5` : 'sin pasar de zona 3'}.`;
        if (s.falta > 30) {
            const media = biblioteca.reduce((a, c) => a + c.dur, 0) / biblioteca.length;
            const f = Math.ceil(s.falta / media);
            t += ` Para llegar a ${op.minutos} minutos ${f === 1 ? 'falta 1 canción' : `faltan unas ${f} canciones`}.`;
        }
        $('resumen').textContent = t;
        $('otra').disabled ||= !s.generada && (n < 3 || n - s.canciones.filter(c => c.puesto).length < 2);
        const serie = ratos.filter(r => r.serie), sueltos = ratos.filter(r => !r.serie);
        const sprints = sueltos.filter(r => r.tipo === 'sprint').length, subidas = sueltos.length - sprints, veces = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
        const donde = !sprints ? 'en subida' : !subidas ? 'al esprintar' : `${subidas} en subida y ${sprints} al esprintar`;
        $('de-pie').className = sueltos.length ? 'marcas' : 'gris';
        $('de-pie').textContent = sueltos.length ? `${veces(sueltos.length, 'rato', 'ratos')} de pie, ${donde}. En total, ${mmss(sueltos.reduce((a, r) => a + r.dur, 0))}.` : 'En esta sesión no toca ponerse de pie.';
        $('de-pie').hidden ||= !!serie.length && !sueltos.length;
        $('serie').hidden = op.dePie !== 'serie';
        $('serie').className = serie.length ? '' : 'gris';
        $('serie-texto').textContent = !serie.length ? s.generada && abierta ? 'Esta sesión se guardó sin serie.' : !cabeSerie(op) ? 'Para una serie hacen falta 30 minutos o más y, al menos, intensidad media.' : 'En esta sesión ninguna canción permite una serie. Prueba con otra mezcla o con más intensidad.' : `Serie en ${mmss(serie[0].t)}: ${serie.length} veces ${Math.round(serie[0].dur)} s de pie y ${Math.round(serie[1].t - serie[0].t - serie[0].dur)} s sentado.`;
        // En las largas y duras se sugiere, porque es donde suele hacerse en clase.
        $('cabe').hidden = op.dePie !== 'ratos' || !!obra || op.minutos < 45 || op.intensidad < 4 || !(s.generada && !abierta || serieDePie(s).length);
        $('cabe-texto').textContent = `Aquí cabe una serie de pie y sentado.${s.generada && !abierta && compuesta(s) ? ' Habrá que componer otra vez.' : ''}`;
        $('plan').setAttribute('aria-label', 'Perfil de la sesión: ' + t);
        dibujar($('plan'), s, null, ratos, metas);
        $('orden').className = s.generada ? 'oible' : '';
        s.canciones.forEach((c, i) => {
            const dif = Math.round((c.tempo - 1) * 100), sig = s.canciones[i + 1];
            const r = s.generada ? c.tramos.flatMap(x => x.rpm).map(Math.round) : [Math.round(cadencia(c) * c.tempo)], r0 = Math.min(...r), r1 = Math.max(...r);
            $('orden').append(el('li', {},
                el('span', { className: 'gris t', textContent: mmss(c.t0) }),
                el('b', { className: 'corta', textContent: c.nombre, title: c.nombre }),
                el('span', { className: 'rpm num', textContent: `${r0 === r1 ? r0 : `${r0}-${r1}`} RPM` }),
                el('span', { className: 'gris paso', textContent: s.generada ? c.papel : [c.puesto && (c.puesto !== 'final' || sig) ? { abre: 'Abre la sesión', final: 'Gran final', cierra: 'Cierra la sesión' }[c.puesto] : '', cadenciaBaja(c) ? 'Cadencia baja, mejor para subir' : '', dif ? `Tempo ${dif > 0 ? '+' : '−'}${Math.abs(dif)} %` : '', sig ? textoPaso(c, sig) : 'Vuelta a la calma'].filter(Boolean).join('. ') })));
            if (s.generada) pintarFila(i);
        });
    }

    // --- Preescucha de las piezas generadas ---

    const ICONO = { oir: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l13 8-13 8z"/></svg>', parar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v14H5z"/></svg>' };
    // Botón de escuchar de una pieza (cuando ya está compuesta) y, si suena, su barra de avance.
    function pintarFila(i) {
        const li = $('orden').children[i], c = sesion.canciones[i], suena = escucha?.i === i;
        if (!li || !c.archivo) return;
        let b = li.querySelector('.oir');
        if (!b) li.append(b = el('button', { className: 'oir', onclick: () => escucha?.i === i ? callar() : oir(i) }));
        b.innerHTML = suena ? ICONO.parar : ICONO.oir;
        b.setAttribute('aria-label', `${suena ? 'Parar' : 'Escuchar'} ${c.nombre}`);
        li.querySelector('.ir')?.remove();
        if (!suena) return;
        const barra = el('input', {
            type: 'range', min: 0, max: Math.floor(c.salida), step: 1, attrs: { 'aria-label': `Punto de ${c.nombre}` },
            oninput: () => { escucha.tirando = true; pintarEscucha(); },
            onchange: () => { escucha.tirando = false; mz.irA(+barra.value); }
        });
        li.append(el('div', { className: 'ir num' }, barra, el('span', {})));
        pintarEscucha();
    }
    function pintarEscucha() {
        const [barra, texto] = $('orden').children[escucha.i].querySelector('.ir').children;
        if (!escucha.tirando && mz.actual) barra.value = mz.plato.el.currentTime;
        texto.textContent = `${mmss(+barra.value)} / ${mmss(+barra.max)}`;
        barra.setAttribute('aria-valuetext', texto.textContent);
    }
    async function oir(i) {
        callar();
        monitor.callar();
        const c = { ...sesion.canciones[i], preparando: null }, e = escucha = { i, tirando: false };
        mz.preparar();
        mz.ctx.resume();
        mz.clic = false;
        mz.lista = [c];
        // Empieza poco antes del momento más intenso, que es lo que se quiere oír.
        const cima = c.tramos.reduce((a, x) => x.esfuerzo > a.esfuerzo ? x : a);
        try {
            await asegurar(0);
            if (escucha === e) await mz.tocar(0, Math.max(c.entrada, cima.a - 8));
            if (escucha === e) pintarFila(i);
        } catch { if (escucha === e) { callar(); decir('No se ha podido reproducir la pieza.'); } }
    }
    function callar() {
        if (!escucha) return;
        const { i } = escucha;
        escucha = null;
        mz.parar();
        mz.lista.forEach(soltar);
        mz.lista = [];
        pintarFila(i);
    }

    function pintarLista() {
        const n = biblioteca.length, megas = biblioteca.reduce((a, c) => a + c.archivo.size, 0) / 1e6;
        $('quitando').textContent = quitando ? 'Listo' : 'Quitar';
        $('quitando').setAttribute('aria-pressed', quitando);
        $('todas').hidden = !quitando || n < 2;
        $('todas').disabled = !!cargando;       // las que se están analizando llegarían después
        $('guardado').textContent = biblioteca.some(c => c.ejemplo) ? 'Son pistas sintéticas. Desaparecerán cuando añadas tu música.' + (guarda ? '' : ' Este navegador no permite guardarla: tendrás que cargarla cada vez.') : guarda
            ? `${n === 1 ? '1 canción' : `${n} canciones`}, ${megas < 1000 ? `${Math.max(1, Math.round(megas))} MB` : `${num(megas / 1000)} GB`}. Se ${n === 1 ? 'guarda' : 'guardan'} en este navegador, así que no tendrás que volver a cargarla${n === 1 ? '' : 's'}.`
            : 'Este navegador no permite guardar la música: tendrás que cargarla cada vez.';
        $('lista').replaceChildren(...biblioteca.map(c => {
            const caja = el('input', { type: 'checkbox', checked: c.usar, onchange: () => { c.usar = caja.checked; if (!c.usar) liberar(c.id); guardar(c); cerrarAbierta(); proponer(); } });
            const abierta = revisada === c.id, otra = otraCadencia(c);
            const li = el('li', {}, el('div', { className: 'can' },
                el('label', {}, caja, el('span', { className: 'corta' }, c.nombre,
                    el('small', {
                        className: dudosa(c) || cadenciaBaja(c) ? 'aviso' : 'gris',
                        textContent: `${mmss(c.dur)}, ${Math.round(cadencia(c))} RPM${cadenciaBaja(c) ? ', cadencia baja' : ''}${dudosa(c) ? ', pulso irregular' : ''}`
                    }))),
                quitando ? el('button', { textContent: 'Quitar', attrs: { 'aria-label': `Quitar ${c.nombre}` }, onclick: () => quitar(c) }) :
                el('button', { textContent: abierta ? 'Cerrar' : 'Revisar', attrs: { 'aria-expanded': abierta, 'aria-label': `${abierta ? 'Cerrar' : 'Revisar'} ${c.nombre}` }, onclick: () => revisar(abierta ? null : c) })));
            if (abierta) li.append(el('div', { className: 'revisar' },
                el('div', { className: 'gris', textContent: 'Suena con un clic en cada golpe. Si no cuadra, toca «Marcar pulso» al ritmo de la música, 6 veces o más.' }),
                el('div', { textContent: `La música va a ${num(c.bpm)} BPM y se pedalea a ${Math.round(cadencia(c))} RPM, ${{ 0.25: 'dos golpes por pierna', 0.5: 'un golpe por pierna', 1: 'una vuelta por golpe', 2: 'dos vueltas por golpe' }[factorCadencia(c)]}.${otra ? ` También se puede a ${Math.round(otra.rpm)} RPM, ${otra.rpm > cadencia(c) ? 'para llanear' : 'para subir'}.` : ''}` }),
                el('div', { className: 'fila' },
                    ...(otra ? [el('button', { textContent: `Cambiar a ${Math.round(otra.rpm)} RPM`, onclick: () => { c.vueltas = otra.vueltas; guardar(c); proponer(); } })] : []),
                    el('button', { textContent: 'Marcar pulso', onclick: e => marcar(c, e.target) }),
                    el('button', { textContent: 'Mover ½ golpe', onclick: () => { c.golpes = c.golpes.slice(1).map((g, k) => (g + c.golpes[k]) / 2); c.corregida = true; mz.ultimoClic = null; guardar(c); proponer(); } }),
                    el('button', { textContent: 'Avanzar 30 s', onclick: () => mz.irA(mz.plato.el.currentTime + 30) }),
                    el('button', { textContent: 'Quitar de la lista', onclick: () => quitar(c) }))));
            return li;
        }));
    }

    function pintar() {
        // Actualizar recarga la página: no conviene a mitad de un análisis o de una composición.
        for (const b of document.querySelectorAll('.actualizar')) b.disabled = !!cargando || !!obra;
        $('sin-guardar').textContent = !guarda && biblioteca.length ? '. Al actualizar tendrás que volver a cargar la música.' : '';
        const hay = biblioteca.length > 0, gen = fuente === 'generada';
        $('vacio').hidden = gen || hay || !!cargando || !!abierta;
        $('musica').hidden = gen || !hay;
        $('sesion').hidden = !gen && (!hay || !!abierta && !sesion);
        pintarAbierta();
        $('presenta').hidden = !gen;
        if (gen || hay) pintarSesion();
        if (!gen && hay) pintarLista();
    }

    // --- Revisar el pulso de una canción ---

    async function revisar(c) {
        clearTimeout(espera);
        toques = [];
        mz.parar();
        biblioteca.forEach(soltar);
        mz.clic = !!c;
        revisada = c ? c.id : null;
        pintarLista();
        if (!c) return;
        mz.preparar();
        mz.ctx.resume();
        mz.lista = [c];
        await asegurar(0);
        if (revisada === c.id) mz.tocar(0, c.energia.inicio + 15);
    }
    async function quitar(c) {
        await revisar(null);
        const i = biblioteca.indexOf(c), fijas = op.fijas;
        if (i < 0) return;
        biblioteca = biblioteca.filter(x => x !== c);
        borrada(almacen.borrar(c.id), c);
        liberar(c.id);
        proponer();
        // Ya está borrada; mientras se ve el aviso, se puede volver a guardar.
        avisarQuitada(`Has quitado «${c.nombre}»`, () => {
            if (biblioteca.some(x => x.id === c.id)) return;
            biblioteca.splice(i, 0, c);
            op.fijas = fijas;
            recordar();
            guardar(c);
            proponer();
        });
    }
    async function quitarTodas() {
        if (cargando) return;
        await revisar(null);
        const habia = biblioteca;
        biblioteca = [];
        quitando = false;
        avisarQuitada();
        if (habia.some(c => !c.ejemplo)) borrada(almacen.vaciar());
        op.fijas = {};
        recordar();
        decir('');
        proponer();
        scrollTo(0, 0);
    }
    // Sin esto, una canción que no se ha podido borrar reaparecería sin explicación.
    function borrada(tarea, c) {
        tarea.catch(() => { if (guarda && !c?.ejemplo) decir('El navegador no ha podido borrar la música guardada. Cierra otras pestañas de PostPedal, recarga la página e inténtalo de nuevo.'); });
    }
    let quitarAviso;
    function avisarQuitada(texto, deshacer) {
        clearTimeout(quitarAviso);
        const caja = $('quitada'), [p, boton] = caja.children;
        caja.hidden = !texto;
        if (!texto) return;
        p.textContent = texto;
        boton.onclick = () => { avisarQuitada(); deshacer(); };
        quitarAviso = setTimeout(avisarQuitada, 8000);
    }
    function preguntarTodas() {
        const n = biblioteca.length;
        $('confirma-titulo').textContent = `¿Quitar las ${n} canciones?`;
        $('confirma-texto').textContent = `Se borran de ${guarda ? 'este navegador' : 'la lista'} y no se puede deshacer. Tus archivos originales no se tocan: podrás volver a añadirlos cuando quieras.`;
        $('confirma').showModal();
    }

    let toques = [], espera;
    function marcar(c, boton) {
        // Se mide en tiempo de canción, no de reloj.
        toques.push(mz.plato.el.currentTime);
        boton.textContent = `Sigue… ${toques.length}`;
        clearTimeout(espera);
        espera = setTimeout(async () => {
            const d = toques.slice(1).map((t, k) => t - toques[k]).sort((a, b) => a - b), n = toques.length;
            toques = [];
            boton.textContent = 'Marcar pulso';
            if (n < 6) { boton.textContent = 'Marcar pulso (mínimo 6)'; return; }
            Object.assign(c, await pedir('pulso', [c.env, c.fps, c.sr, limitar(60 / d[d.length >> 1], 45, 220)]), { corregida: true, vueltas: undefined });
            mz.ultimoClic = null;
            guardar(c);
            proponer();
        }, 1800);
    }

    // --- Pedaleo ---

    async function empezar() {
        if (revisada) { mz.parar(); revisada = null; }
        callar();
        clearTimeout(anticipo);
        // Preparar el audio dentro del propio toque: los móviles lo exigen.
        mz.preparar();
        mz.ctx.resume();
        mz.clic = false;
        mz.pedaladas = sesion.op.pedaladas;
        monitor.empezar(sesion, ratos, metas, op.voz, op.quien);
        pedaleando = true;
        cuaderno = crearCuaderno();
        $('balance').hidden = true;
        // Una copia: saltar canción cambia la salida y no debe alterar la propuesta.
        mz.lista = sesion.canciones.map(c => ({ ...c, preparando: null }));
        $('preparar').hidden = true;
        $('pedaleo').hidden = false;
        traza = trazarViaje(sesion, ratos, metas);
        antesT = 0;
        fiesta = null;
        poner3d(en3d);
        $('cancion').textContent = 'Preparando…';
        scrollTo(0, 0);
        try {
            await asegurar(0);
            await mz.tocar(0);
        } catch { terminar(); decir('No se ha podido iniciar la música. Toca otra vez «A pedalear».'); }
    }

    function anotar() { if (pedaleando && mz.actual) { const { cancion, t } = mz.visible; cuaderno.anotar(cancion, t); } }
    setInterval(anotar, 500);
    setInterval(() => { if (pedaleando && mz.sonando && mz.actual) monitor.tic(situacion().t); }, 200);

    function terminar() {
        anotar();
        pedaleando = false;
        const oido = cuaderno.leer();
        monitor.acabar();
        resumen = resumirPedaleo(sesion.op, oido);
        // Una meta cuenta si la música ha pasado por ella; saltando de canción, no.
        if (resumen) resumen.metas = metas.filter(m => oido.some(o => o.c.t0 === sesion.canciones[m.cancion].t0 && o.a < m.s && o.b >= m.s - 1)).length;
        // Igual con la serie: solo si se han oído todas sus tandas.
        const serie = ratos.filter(r => r.serie);
        if (resumen && serie.length && serie.every(r => oido.some(o => o.c.t0 === sesion.canciones[r.cancion].t0 && o.a <= r.a + 1 && o.b >= r.b - 1))) resumen.serie = serie.length;
        document.body.classList.remove('meta');
        if (resumen && resumen.dur < MINIMO_RESUMEN) resumen = null;
        mz.parar();
        mz.lista.forEach(soltar);
        mz.lista = [];
        sesion.canciones.forEach(c => { c.url = null; });
        $('pedaleo').hidden = true;
        poner3d(false);
        soltarPantalla();
        const prevista = sesion.dur;
        proponer();
        if (resumen) mostrarResumen(prevista); else $('preparar').hidden = false;
    }

    mz.alAcabar = () => { callar(); if (pedaleando) { terminar(); decir('Sesión terminada. ¡Buen trabajo!'); } };

    // --- Resumen al terminar ---

    function mostrarResumen(prevista) {
        const r = resumen, n = r.canciones.length, duro = r.zonas[3] + r.zonas[4], mayor = Math.max(...r.zonas);
        const que = `${n} ${r.generada ? n === 1 ? 'pieza' : 'piezas' : n === 1 ? 'canción' : 'canciones'}`;
        $('preparar').hidden = true;
        $('balance').hidden = false;
        // Los fundidos se solapan, así que una sesión completa puede quedarse unos segundos por debajo.
        $('hecho').textContent = r.dur > prevista - 30 ? `Sesión completa, con ${que}.` : `Has pedaleado ${mmss(r.dur)} de los ${mmss(prevista)} previstos, con ${que}.`;
        if (r.metas) $('hecho').textContent += r.metas === 1 ? ' Has pasado una meta volante.' : ` Has pasado ${r.metas} metas volantes.`;
        if (r.serie) $('hecho').textContent += ` Y has hecho la serie entera, ${r.serie} veces de pie.`;
        $('datos').replaceChildren(...[
            [mmss(r.dur), 'pedaleando'], [`${r.media}\u00a0%`, 'de esfuerzo medio'], [mmss(duro), 'en zonas 4 y 5'], [(Math.round(r.pedaladas / 10) * 10).toLocaleString('es'), 'pedaladas aprox.']
        ].map(([v, t]) => el('li', {}, el('b', { className: 'num', textContent: v }), el('span', { className: 'gris', textContent: t }))));
        $('perfil').setAttribute('aria-label', `Perfil de lo pedaleado: ${mmss(r.dur)} al ${r.media} % de media`);
        dibujar($('perfil'), r);
        $('zonas').replaceChildren(...ZONAS.map((z, i) => el('li', { className: r.zonas[i] ? '' : 'gris' },
            el('span', {}, `Zona ${i + 1} `, el('span', { className: 'gris', textContent: z.texto })),
            el('i', { style: `--l:${r.zonas[i] / mayor};--c:${z.color}` }),
            el('b', { className: 'num', textContent: mmss(r.zonas[i]) }))));
        $('sonado').replaceChildren(...r.canciones.map((c, i) => {
            const v = r.generada ? c.tramos.flatMap(x => x.rpm).map(Math.round) : [Math.round(cadencia(c) * c.tempo)], a = Math.min(...v), b = Math.max(...v);
            const final = c.puesto === 'final' && i < n - 1;
            return el('li', {}, el('canvas', { width: 168, height: 168, attrs: { 'aria-hidden': true } }),
                el('div', {}, el('b', { textContent: c.nombre }), el('span', { className: 'gris', textContent: r.generada ? c.papel : '' }), ...(final ? [el('span', { className: 'final', textContent: 'Gran final' })] : [])),
                el('div', { className: 'num' }, el('b', { textContent: `${a === b ? a : `${a}-${b}`} RPM` }), el('span', { className: 'gris', textContent: mmss(c.t0) })));
        }));
        $('guardar-hecha').hidden = $('guardar').hidden;
        scrollTo(0, 0);
        $('balance-titulo').focus({ preventScroll: true });
        vestir(r);
    }
    // Primero salen las carátulas dibujadas; las de los archivos van llegando de una en una.
    async function vestir(r) {
        const filas = [...$('sonado').children];
        r.canciones.forEach((c, i) => dibujarCaratula(filas[i].firstChild.getContext('2d'), 168, c));
        if (r.generada) return;
        for (const [i, c] of r.canciones.entries()) {
            const { titulo, artista, imagen } = await leerEtiquetas(c.archivo);
            if (r !== resumen) return;
            const [titular, quien] = filas[i].children[1].children;
            if (titulo) titular.textContent = titulo;
            quien.textContent = artista;
            try {
                const im = imagen && await createImageBitmap(imagen), g = filas[i].firstChild.getContext('2d');
                if (!im) continue;
                const e = 168 / Math.min(im.width, im.height);
                g.imageSmoothingQuality = 'high';
                g.drawImage(im, (168 - im.width * e) / 2, (168 - im.height * e) / 2, im.width * e, im.height * e);
                im.close();
            } catch { /* Imagen estropeada: se queda la dibujada. */ }
        }
    }
    function cerrarResumen() {
        resumen = null;
        $('balance').hidden = true;
        $('preparar').hidden = false;
        decir('');
        pintar();
        scrollTo(0, 0);
    }

    function situacion() {
        const v = mz.visible, c = v.cancion;
        let k = c.tramos.findIndex(x => v.t < x.b);
        if (k < 0) k = c.tramos.length - 1;
        const x = c.tramos[k], sig = c.tramos[k + 1], otra = mz.lista[v.indice + 1];
        // Si se ha pulsado «Siguiente canción», la salida llega antes que el final del tramo.
        const fin = Math.min(x.b, c.salida), corte = !sig || fin < x.b;
        return {
            c, x, rpm: Math.round(x.rpm ? (x.rpm[0] + (x.rpm[1] - x.rpm[0]) * limitar((v.t - x.a) / (x.b - x.a), 0, 1)) * v.v : cadencia(c) * v.v), t: c.t0 + limitar(v.t - c.entrada, 0, c.salida - c.entrada) / c.tempo,
            resta: Math.max(0, (fin - v.t) / v.v), parte: limitar((fin - v.t) / Math.max(1, fin - x.a), 0, 1),
            luego: corte ? otra && { e: otra.tramos[0].esfuerzo, rpm: Math.round(otra.tramos[0].rpm ? otra.tramos[0].rpm[0] : cadencia(otra) * otra.tempo) } : { e: sig.esfuerzo, rpm: Math.round(sig.rpm ? sig.rpm[1] : cadencia(c) * c.tempo) }
        };
    }

    // Sentado, de pie o a punto de cambiar. La cuenta atrás se dice una vez a los lectores de pantalla.
    function pintarPostura(p) {
        const n = Math.max(1, Math.ceil(p.resta)), clase = p.aviso ? p.ya ? 'aviso ya' : 'aviso' : p.pie ? 'pie' : 'sentado';
        $('postura').hidden = !ratos.length;
        $('postura').className = `${clase} ${p.pie !== p.aviso ? 'arriba' : 'abajo'}${p.serie && p.serie.dentro ? ' dentro' : ''}`;
        // Levantarse sin carga es pedalear en el vacío: primero se sube y en los últimos segundos se cuenta.
        // Dentro de la serie la carga no se toca: solo cambia la postura, y se dice por cuál se va.
        const dentro = p.serie && p.serie.dentro, carga = p.aviso && !p.pie && !p.ya, cual = p.serie ? `${p.serie.n} de ${p.serie.de}` : '';
        $('postura-texto').textContent = carga ? 'Sube la carga' : p.aviso ? `${p.pie ? 'Siéntate' : 'De pie'} en ${n}` : p.pie ? `De pie ${mmss(p.resta)}` : dentro ? `Sentado ${mmss(p.resta)}` : 'Sentado';
        $('postura-nota').textContent = carga ? p.serie ? `Serie de ${p.serie.de}, en ${n}` : `De pie en ${n}` : dentro ? p.pie || p.aviso ? cual : 'Mantén la carga' : p.aviso ? cual : p.soltar ? 'Baja un poco la carga' : '';
        const voz = !p.aviso ? '' : dentro ? p.pie ? 'Siéntate' : `De pie, ${cual}` : `${p.pie ? 'Siéntate' : `Sube la carga: ${p.serie ? `serie de ${p.serie.de}, ` : ''}de pie`} en ${p.pie ? POSTURA.sentarse : POSTURA.levantarse} segundos`;
        if ($('postura-voz').textContent !== voz) $('postura-voz').textContent = voz;
    }

    // El último minuto antes de una meta se cuenta donde pone lo que viene luego; al pasarla, se celebra.
    function pintarMeta(t) {
        const pasada = metas.find(m => antesT < m.t && t >= m.t && t - antesT < 2);
        if (pasada) fiesta = pasada;
        if (fiesta && (t < fiesta.t || t > fiesta.t + METAS.fiesta)) fiesta = null;
        antesT = t;
        const m = metaCerca(metas, t), voz = fiesta ? 'Meta volante. Recupera sin dejar de pedalear.' : m ? 'Se acerca una meta volante' : '';
        document.body.classList.toggle('meta', !!fiesta);
        if (fiesta) {
            $('zona').textContent = '¡Meta volante!';
            $('resis').textContent = 'Recupera sin dejar de pedalear';
        }
        $('luego').classList.toggle('bandera', !!m);
        if (m) $('luego').textContent = `Meta volante en ${mmss(m.resta)}`;
        if ($('meta-voz').textContent !== voz) $('meta-voz').textContent = voz;
    }

    function pintarPedaleo() {
        if (!pedaleando || !mz.actual) return;
        const s = situacion(), z = zona(s.x.esfuerzo), r = resistencia(s.x.esfuerzo, s.rpm);
        document.documentElement.style.setProperty('--z', z.color);
        $('cancion').textContent = s.c.nombre;
        $('total').innerHTML = `<span class="largo">Quedan </span><span class="corto" aria-hidden="true">−</span>${mmss(sesion.dur - s.t)}`;
        $('rpm').textContent = s.rpm;
        $('zona').textContent = `${z.nombre}, ${z.texto.toLowerCase().replace('vo₂', 'VO₂')}`;
        $('resis').textContent = `Esfuerzo ${s.x.esfuerzo}\u00a0%, resistencia ${r.texto.toLowerCase()}`;
        $('resta').textContent = mmss(s.resta);
        $('barra').firstElementChild.style.transform = `scaleX(${s.parte})`;
        $('luego').textContent = s.luego ? `Luego ${zona(s.luego.e).nombre.toLowerCase()} a ${s.luego.rpm} RPM` : 'Y a estirar';
        $('pausa').textContent = mz.sonando ? 'Pausa' : 'Seguir';
        $('salta').disabled = !mz.siguiente || !!mz.trans || !mz.sonando;
        pintarPostura(posturaEn(ratos, s.t));
        pintarMeta(s.t);
        dibujar($('marcha'), sesion, s.t, ratos, metas);
    }

    const quieto = matchMedia('(prefers-reduced-motion:reduce)');
    let cuadro = 0;
    // --- Viaje 3D ---

    function poner3d(si) {
        // Se crea la primera vez que hace falta; si el dispositivo no puede, el botón desaparece.
        if (si && !viaje && !(viaje = crearViaje($('viaje')))) { $('ver3d').hidden = true; en3d = si = false; }
        $('viaje').hidden = !si;
        document.body.classList.toggle('v3d', si);
        $('ver3d').setAttribute('aria-pressed', si);
        if (viaje) viaje.olvidar();
        if (si) scrollTo(0, 0);
        if (si && !mz.sonando) viajar(performance.now());      // en pausa, una sola estampa
    }
    function viajar(ahora) {
        // En pantallas muy rápidas basta con una imagen de cada dos.
        if (!en3d || !viaje || !mz.actual || ahora - antes3d < 10) return;
        const v = mz.visible, dt = (ahora - antes3d) / 1000, s = situacion();
        antes3d = ahora;
        viaje.pintar(traza, pedalada(traza, v.cancion, v.indice, v.t), s.rpm / 60, dt, mz.espectro);
    }

    function animar(ahora) {
        requestAnimationFrame(animar);
        if (escucha && mz.actual && ++cuadro % 10 === 0) pintarEscucha();
        if (!pedaleando || !mz.sonando || !mz.actual) return;
        if (++cuadro % 10 === 0) pintarPedaleo();
        viajar(ahora);
        if (quieto.matches) return;
        // La cifra late una vez por pedalada.
        const { cancion, t } = mz.visible;
        const f = fase(cancion.golpes, t) * factorCadencia(cancion);
        $('rpm').style.transform = `scale(${1 + 0.05 * (1 - (f - Math.floor(f))) ** 4})`;
    }

    // --- Pantalla encendida y controles del sistema ---

    let bloqueo = null;
    async function mantenerPantalla() {
        try {
            if ((pedaleando || obra || carga || $('comparte').open) && !bloqueo) { bloqueo = await navigator.wakeLock.request('screen'); bloqueo.onrelease = () => { bloqueo = null; }; }
        } catch { /* No disponible en este navegador. */ }
    }
    function soltarPantalla() { if (bloqueo) bloqueo.release().catch(() => { }); }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) mantenerPantalla(); });

    mz.alCambiar = () => {
        if (!pedaleando) return;
        anotar();
        // Se prepara la canción siguiente y se libera la que ya no hace falta.
        if (mz.indice >= 0) {
            asegurar(mz.indice + 1).then(pintarPedaleo).catch(() => { mz.lista.splice(mz.indice + 1, 1); });
            soltar(mz.lista[mz.indice - 1]);
        }
        pintarPedaleo();
        mantenerPantalla();
        if ('mediaSession' in navigator && mz.actual) {
            navigator.mediaSession.metadata = new MediaMetadata({ title: mz.actual.nombre, artist: 'PostPedal 2' });
            navigator.mediaSession.playbackState = mz.sonando ? 'playing' : 'paused';
        }
    };
    if ('mediaSession' in navigator) {
        for (const a of ['play', 'pause']) navigator.mediaSession.setActionHandler(a, () => mz.alternar());
        navigator.mediaSession.setActionHandler('nexttrack', () => { if (pedaleando) mz.saltar(); });
    }

    // --- Controles ---

    for (const x of document.querySelectorAll('input[type=file]')) {
        x.addEventListener('click', esperarArchivos);
        for (const e of ['change', 'cancel']) x.addEventListener(e, llegaron);
    }
    $('carga-parar').onclick = () => {
        if (!carga) { $('carga').hidden = true; return; }
        carga.parar = true;
        $('carga-parar').textContent = 'Parando…';
        $('carga-parar').disabled = true;
    };
    for (const id of ['archivos', 'mas']) $(id).onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) anadir(f); };
    $('ejemplo').onclick = async () => {
        $('ejemplo').disabled = true;
        decir('Creando pistas de ejemplo…');
        await new Promise(r => setTimeout(r, 50));
        await anadir(pistasEjemplo(), true);
        $('ejemplo').disabled = false;
    };
    for (const x of document.querySelectorAll('.abrir')) x.onchange = () => { const f = [...x.files]; x.value = ''; if (f.length) abrir(f); };
    for (const x of [$('traer'), $('carpeta').firstElementChild]) x.onchange = async () => { const f = [...x.files]; x.value = ''; if (f.length) { await traer(f); pintarAbierta(); } };
    $('carpeta').hidden = !('webkitdirectory' in HTMLInputElement.prototype) || matchMedia('(pointer:coarse)').matches && !carpetaEnMovil(navigator.userAgent);
    $('guardar').onclick = guardarSesion;
    $('cerrar-abierta').onclick = () => { const habia = abierta; cerrarAbierta(); habia ? proponer() : pintarAbierta(); };
    $('otra').onclick = () => { cerrarAbierta(); op.semilla++; recordar(); op.evitar = [sesion.canciones.map(c => c.nombre), ...op.evitar].slice(0, 8); proponer(); };
    $('empezar').onclick = () => fuente === 'generada' && !compuesta(sesion) ? componer() : empezar();
    for (const r of document.querySelectorAll('input[name=fuente]')) {
        r.checked = r.value === fuente;
        r.onchange = async () => { if (revisada) await revisar(null); quitando = false; avisarQuitada(); fuente = r.value; cerrarAbierta(); decir(''); recordar(); proponer(); };
    }
    $('poner-serie').onclick = () => { const b = opciones.find(([k, v]) => k === 'dePie' && v === 'serie')[2]; b.focus({ preventScroll: true }); b.click(); };
    $('acerca').onclick = () => { $('info').showModal(); $('hoja').scrollTop = 0; };
    // Compartir: siempre la web oficial, la misma que lleva dentro qr.svg (lo genera imagenes/qr.py).
    const WEB = 'https://postpedal2.pablofelip.online', ENVIAR = navigator.share ? 'Enviar enlace' : 'Copiar enlace';
    let pedida = null;
    for (const b of document.querySelectorAll('.compartir')) b.onclick = () => { $('enviar').textContent = ENVIAR; $('comparte').showModal(); pedida = mantenerPantalla(); };
    $('comparte-cerrar').onclick = () => $('comparte').close();
    $('comparte').onclose = async () => { await pedida; if (!pedaleando && !obra && !carga && !$('comparte').open) soltarPantalla(); };
    $('enviar').onclick = async () => {
        try {
            if (navigator.share) return await navigator.share({ title: 'PostPedal 2', text: 'PostPedal 2: sesiones de ciclo indoor guiadas por la música.', url: WEB });
        } catch (e) { if (e.name === 'AbortError') return; }
        const copiado = await navigator.clipboard.writeText(WEB).then(() => true, () => false);
        $('enviar').textContent = copiado ? 'Enlace copiado' : 'No se ha podido copiar';
        setTimeout(() => { $('enviar').textContent = ENVIAR; }, 2500);
    };
    // Barras laterales: suben por las zonas de esfuerzo, de abajo arriba, cada una a su aire.
    for (const ala of document.querySelectorAll('.ala')) for (let i = 0, n = 36; i < n; i++) {
        const t = i / (n - 1), onda = 0.78 + 0.22 * Math.sin(i * 2.4) * Math.cos(i * 0.9), b = el('i');
        b.style.cssText = `--l:${((0.34 + 0.6 * t) * onda).toFixed(2)};--c:${ZONAS[Math.min(4, Math.floor(t * 5))].color};--d:${(1.5 + (i * 7 % 5) * 0.22).toFixed(2)}s;--r:${(-(i * 5 % 13) * 0.31).toFixed(2)}s`;
        ala.append(b);
    }
    $('quitando').onclick = async () => { quitando = !quitando; if (revisada) await revisar(null); else pintarLista(); };
    $('todas').onclick = preguntarTodas;
    $('confirma-no').onclick = () => $('confirma').close();
    $('confirma-si').onclick = () => { $('confirma').close(); quitarTodas(); };
    $('confirma').onclick = e => { if (e.target === $('confirma')) $('confirma').close(); };
    $('cerrar').onclick = () => $('info').close();
    $('info').onclick = e => { if (e.target === $('info')) $('info').close(); };   // toque fuera del cuadro
    for (const b of document.querySelectorAll('.pantalla')) {
        b.hidden = !document.fullscreenEnabled;     // el iPhone no lo permite
        b.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' })).catch(() => { });
        document.addEventListener('fullscreenchange', () => b.setAttribute('aria-pressed', !!document.fullscreenElement));
    }
    $('ver3d').onclick = () => { en3d = !en3d; poner3d(en3d); recordar(); pintarPedaleo(); };
    $('pausa').onclick = () => mz.alternar();
    $('salta').onclick = () => { mz.saltar(); pintarPedaleo(); };
    $('fin').onclick = () => terminar();
    $('volver').onclick = cerrarResumen;
    $('repetir').onclick = () => { resumen = null; empezar(); };
    $('guardar-hecha').onclick = guardarSesion;
    addEventListener('resize', () => { if (pedaleando) { pintarPedaleo(); if (!mz.sonando) viajar(performance.now()); } else if (resumen) dibujar($('perfil'), resumen); else if (sesion) dibujar($('plan'), sesion, null, ratos, metas); });

    (async () => {
        // La pantalla no espera al almacén más de un segundo; si responde tarde, la música se suma entonces.
        const lectura = almacen.leer().then(cs => {
            const hay = new Set(biblioteca.map(c => c.id));
            biblioteca = [...cs.filter(c => !hay.has(c.id)), ...(cs.length ? biblioteca.filter(c => !c.ejemplo) : biblioteca)];
            return cs.length;
        }, () => { guarda = false; return 0; });
        try {
            const previa = JSON.parse(localStorage.getItem('postpedal2-abierta') || 'null');
            if (previa) ponerAbierta(previa.nombre, leerSesion(previa.texto, compositor), true);
        } catch { cerrarAbierta(); }
        const aTiempo = await Promise.race([lectura.then(() => true), new Promise(r => setTimeout(r, 1000, false))]);
        proponer();
        animar();
        if (!aTiempo && await lectura && fuente === 'propia' && !pedaleando) proponer();
    })();
    window.__pp = { mz, get viaje() { return viaje; }, get traza() { return traza; }, get sesion() { return sesion; }, get biblioteca() { return biblioteca; }, anadir, situacion };   // para las comprobaciones desde la consola
}
