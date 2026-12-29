// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Sesiones en un archivo JSON. Se guarda la sesión ya resuelta, no solo sus ajustes: así vuelve a salir
// igual aunque cambien la biblioteca o el generador. Nunca lleva música dentro: de las canciones propias
// van el nombre, el tamaño y la duración, y de las piezas generadas, la receta para componerlas.
// Lo que llega en un archivo puede venir de cualquiera, así que se revisa campo a campo.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'), require('./guion.js'), require('./compositor.js'));

const FORMATO = 'postpedal2-sesion', VERSION_FORMATO = 1;
const MISMA_DURACION = 2;      // segundos de diferencia que se admiten entre dos copias de una canción

const redondo = (v, d = 3) => +v.toFixed(d);
// «01 Tema.FLAC» y «01 tema.mp3» son la misma canción; macOS, además, separa las tildes de sus letras.
const raiz = nombre => nombre.normalize('NFC').toLowerCase().replace(/\.[^.]+$/, '');

// Solo los datos que definen una pieza, siempre en el mismo orden, para poder compararlas.
const copiarReceta = r => ({
    papel: r.papel, pedal: r.pedal, partes: r.partes.map(p => ({ tipo: p.tipo, c: p.c, bpm: [...p.bpm], esfuerzo: [...p.esfuerzo] })),
    arpegio: r.arpegio, bajo: r.bajo, bateria: r.bateria, solista: r.solista, intro: r.intro, semilla: r.semilla, nombre: r.nombre, motivo: r.motivo, tono: r.tono
});

function sesionADoc(s, creada = new Date()) {
    const { minutos, intensidad, recuperacion, terreno, semilla, pedaladas } = s.op;
    const doc = { formato: FORMATO, version: VERSION_FORMATO, creada: creada.toISOString(), fuente: s.generada ? 'generada' : 'propia', ajustes: { minutos, intensidad, recuperacion, terreno, semilla, pedaladas } };
    if (s.generada ? s.canciones.some(c => c.receta.papel === 'tandas') : s.op.dePie === 'serie') doc.ajustes.serie = true;
    if (s.generada) doc.piezas = s.canciones.map(c => copiarReceta(c.receta));
    else doc.canciones = s.canciones.map(c => {
        const corte = c.id.lastIndexOf('|'), x = {
            archivo: c.id.slice(0, corte), bytes: +c.id.slice(corte + 1), duracion: redondo(c.dur), entrada: redondo(c.entrada), salida: redondo(c.salida), tempo: redondo(c.tempo, 6),
            tramos: c.tramos.map(t => [redondo(t.a), redondo(t.b), t.esfuerzo]), cadencia: redondo(cadencia(c), 2)
        };
        if (c.puesto) x.puesto = c.puesto;
        // El pulso solo viaja si se corrigió a mano: el resto lo vuelve a detectar la app.
        if (c.corregida) x.pulso = { bpm: redondo(c.bpm, 4), golpes: c.golpes.map(g => redondo(g)) };
        return x;
    });
    return doc;
}

// Una línea por canción: se puede leer y comparar a simple vista.
const docATexto = doc => '{\n' + Object.entries(doc).map(([k, v]) => `  ${JSON.stringify(k)}: ${Array.isArray(v) ? `[\n${v.map(x => '    ' + JSON.stringify(x)).join(',\n')}\n  ]` : JSON.stringify(v)}`).join(',\n') + '\n}\n';

// Devuelve el contenido revisado o lanza un error que se puede enseñar tal cual.
function leerSesion(texto, C) {
    let d;
    try { d = JSON.parse(texto); } catch { /* se avisa abajo */ }
    if (!d || d.formato !== FORMATO) throw new Error('Ese archivo no es una sesión de PostPedal 2.');
    if (!(d.version <= VERSION_FORMATO)) throw new Error('Esa sesión se guardó con una versión más nueva de PostPedal 2. Recarga la página e inténtalo de nuevo.');
    const mal = () => { throw new Error('El archivo de la sesión está dañado o incompleto.'); };
    const num = (v, a, b) => typeof v === 'number' && v >= a && v <= b ? v : mal();
    const ent = (v, a, b) => Number.isInteger(num(v, a, b)) ? v : mal();
    const uno = (v, de) => de.includes(v) ? v : mal();
    const texto1 = v => typeof v === 'string' && v.trim() ? v.slice(0, 300) : mal();
    const lista = (v, a, b) => Array.isArray(v) && v.length >= a && v.length <= b ? v : mal();
    const par = (v, a, b) => lista(v, 2, 2).map(x => num(x, a, b));
    const o = v => v && typeof v === 'object' ? v : mal();

    const a = o(d.ajustes), ajustes = {
        minutos: num(a.minutos, 5, 180), intensidad: num(a.intensidad, 1, 5), recuperacion: ent(a.recuperacion, 0, 2),
        terreno: uno(a.terreno, Object.keys(TERRENOS)), semilla: ent(a.semilla, 1, 2 ** 31), pedaladas: ent(a.pedaladas, 1, 16)
    };
    if (a.serie === true) ajustes.serie = true;
    const doc = { formato: FORMATO, version: VERSION_FORMATO, creada: typeof d.creada === 'string' ? d.creada.slice(0, 30) : '', fuente: uno(d.fuente, ['generada', 'propia']), ajustes };
    if (doc.fuente === 'generada') {
        const tipos = ['arranque', 'subida', 'rodar', 'ataque', 'respiro', 'remonte', 'final', 'flotar', 'salida'];
        doc.piezas = lista(d.piezas, 1, 60).map(o).map(r => copiarReceta({
            papel: uno(r.papel, Object.keys(PAPELES)), pedal: ent(r.pedal, 1, 2),
            partes: lista(r.partes, 1, 24).map(o).map(p => ({ tipo: uno(p.tipo, tipos), c: ent(p.c, 4, 96) % 2 ? mal() : p.c, bpm: par(p.bpm, 60, 180), esfuerzo: par(p.esfuerzo, 20, 100) })),
            arpegio: ent(r.arpegio, 0, C.ARPEGIOS.length - 1), bajo: ent(r.bajo, 0, C.BAJOS.length - 1), bateria: ent(r.bateria, 0, 1), solista: ent(r.solista, 0, 1), intro: ent(r.intro, 0, 1),
            semilla: ent(r.semilla, 1, 2 ** 31), nombre: texto1(r.nombre), motivo: ent(r.motivo, 0, C.MOTIVOS.length - 1), tono: ent(r.tono, -12, 12)
        }));
        // Una pieza enorme agotaría la memoria al componerla.
        const largos = doc.piezas.map(r => C.planear(r).dur);
        if (Math.max(...largos) > 900 || largos.reduce((x, y) => x + y) > 4 * 3600) mal();
    } else doc.canciones = lista(d.canciones, 1, 200).map(o).map(c => {
        const duracion = num(c.duracion, 10, 6 * 3600), entrada = num(c.entrada, 0, duracion), salida = num(c.salida, entrada + 5, duracion + 1);
        let antes = entrada;
        const x = {
            archivo: texto1(c.archivo), bytes: ent(c.bytes, 0, 2 ** 40), duracion, entrada, salida, tempo: num(c.tempo, 0.8, 1.25),
            tramos: lista(c.tramos, 1, 200).map(t => { lista(t, 3, 3); const p = num(t[0], antes - 0.01, antes + 0.5), q = num(t[1], p, salida + 0.01); antes = q; return [p, q, num(t[2], 20, 100)]; })
        };
        if (antes < salida - 0.5) mal();
        // Las sesiones guardadas antes de poder elegir la cadencia no la llevan.
        if (c.cadencia !== undefined) x.cadencia = num(c.cadencia, 20, 240);
        if (c.puesto !== undefined) x.puesto = uno(c.puesto, PUESTOS);
        if (c.pulso) {
            let g0 = -10;
            x.pulso = { bpm: num(o(c.pulso).bpm, 20, 400), golpes: lista(c.pulso.golpes, 8, 40000).map(g => g0 = num(g, g0 + 0.05, duracion + 10)) };
        }
        return x;
    });
    return doc;
}

// ¿Puede este archivo ser esa canción? Vale otro formato y también un cambio de nombre.
const puedeSer = (x, nombre, bytes) => bytes === x.bytes || raiz(nombre) === raiz(x.archivo);

// Busca cada canción de la sesión en la biblioteca: primero la copia exacta; si no, otra que dure lo mismo.
function emparejar(doc, biblioteca) {
    const usadas = new Set(), r = doc.canciones.map(() => null);
    const datos = biblioteca.map(c => { const k = c.id.lastIndexOf('|'); return { c, nombre: c.id.slice(0, k), bytes: +c.id.slice(k + 1) }; });
    const casa = [
        (x, y) => y.bytes === x.bytes && raiz(y.nombre) === raiz(x.archivo),
        (x, y) => y.bytes === x.bytes,
        (x, y) => raiz(y.nombre) === raiz(x.archivo)
    ];
    casa.forEach((vale, ronda) => doc.canciones.forEach((x, i) => {
        const y = !r[i] && datos.find(y => !usadas.has(y.c) && Math.abs(y.c.dur - x.duracion) <= MISMA_DURACION && vale(x, y));
        if (y) { usadas.add(y.c); r[i] = { c: y.c, exacta: ronda < 2 }; }
    }));
    return r;
}

// Rehace la sesión con las canciones encontradas; las que faltan se saltan.
function rehacerSesion(doc, parejas) {
    const canciones = [];
    let t = 0;
    doc.canciones.forEach((x, i) => {
        if (!parejas[i]) return;
        const { c, exacta } = parejas[i], salida = Math.min(x.salida, c.dur);
        // El plato entrante necesita 3 s previos para cuadrarse en silencio.
        const entrada = Math.min(canciones.length ? Math.max(3.5, x.entrada) : x.entrada, salida - 1);
        const tramos = x.tramos.map(([a, b, esfuerzo]) => ({ a: Math.max(a, entrada), b: Math.min(b, salida), esfuerzo })).filter(p => p.b > p.a);
        tramos[0].a = entrada;
        tramos[tramos.length - 1].b = salida;
        // Una corrección hecha aquí manda sobre la del archivo, y esta solo sirve para la misma grabación.
        const d = { ...c, ...(x.pulso && exacta && !c.corregida ? { ...x.pulso, corregida: true } : {}), tempo: x.tempo, entrada, salida, t0: t, tramos };
        // Se guarda en RPM porque otra copia de la canción puede tener el pulso contado al doble o a la mitad.
        if (x.cadencia && !c.vueltas) d.vueltas = 2 ** Math.round(Math.log2(x.cadencia / d.bpm));
        if (x.puesto) d.puesto = x.puesto;
        canciones.push(d);
        t += (salida - entrada) / x.tempo;
    });
    return canciones.length ? { ...resumirSesion(doc.ajustes, canciones, t), falta: 0 } : null;
}

// Elegir una carpeta entera es reciente en los móviles. Antes no hacía nada, o incluso cerraba el navegador (Chrome 131).
function carpetaEnMovil(ua) {
    const v = r => parseFloat((ua.match(r) || [])[1]?.replace('_', '.')) || 0;
    if (/Android/.test(ua)) return v(/Chrome\/(\d+)/) >= 132 || v(/Firefox\/(\d+)/) >= 142;
    return Math.max(v(/ OS (\d+_\d+)/), v(/Macintosh.*Version\/(\d+\.\d+)/)) >= 18.4;     // iPhone y iPad
}

if (typeof module !== 'undefined') module.exports = { sesionADoc, docATexto, leerSesion, copiarReceta, raiz, puedeSer, emparejar, rehacerSesion, carpetaEnMovil };
