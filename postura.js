// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Ratos de pie. Se deducen de los tramos de la sesión, así que la misma sesión da siempre los mismos y
// no hace falta guardarlos. Los límites son orientativos: cambiarlos aquí basta para cambiar toda la app.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'));

const POSTURA = {
    subida: { rpm: [50, 80], esfuerzo: 75, max: 60 },      // despacio y con mucha resistencia
    sprint: { rpm: [81, 85], esfuerzo: 88, max: 30 },      // casi al máximo; por encima de 85 RPM se esprinta sentado
    min: 20, sentado: 60,                                  // segundos: lo mínimo de pie y lo mínimo sentado entre dos ratos
    calentar: 240, estirar: 150,                           // sin levantarse al empezar ni al acabar
    cada: 240, parte: 0.2,                                 // como mucho, un rato cada cuatro minutos y la quinta parte de la sesión
    levantarse: 15, sentarse: 5, ya: 5,                    // segundos de aviso; en los «ya» últimos, bien destacado
    soltar: 8                                              // recién sentado, segundos para recordar que se baje la carga
};

function tipoDePie(esfuerzo, rpm) {
    return ['subida', 'sprint'].find(k => rpm >= POSTURA[k].rpm[0] - 0.5 && rpm <= POSTURA[k].rpm[1] + 0.5 && esfuerzo >= POSTURA[k].esfuerzo) || null;
}

// Devuelve [{ tipo, cancion, a, b, t, dur }], en orden: a y b son segundos de la canción; t y dur, de la sesión.
function ratosDePie(sesion) {
    const P = POSTURA, desde = Math.min(P.calentar, sesion.dur * 0.2), hasta = sesion.dur - Math.min(P.estirar, sesion.dur * 0.12);
    const posibles = [];
    sesion.canciones.forEach((c, i) => {
        const g = c.golpes, f = factorCadencia(c), pedal = t => fase(g, t) * f;
        const cuando = p => { const q = limitar(p / f, 0, g.length - 1.001), k = Math.floor(q); return g[k] + (q - k) * (g[k + 1] - g[k]); };
        const enSesion = t => c.t0 + (t - c.entrada) / c.tempo;
        const tipos = c.tramos.map(x => tipoDePie(x.esfuerzo, x.rpm ? Math.max(...x.rpm) : cadencia(c) * c.tempo));
        c.tramos.forEach((x, k) => {
            const tipo = tipos[k];
            if (!tipo) return;
            let u = k;
            while (tipos[u + 1] === tipo) u++;
            // Ni en pleno cambio de canción ni a mitad de una frase: se cuentan grupos de ocho pedaladas.
            let a = k ? x.a : cuando(pedal(c.entrada) + 8);
            const tope = Math.min(c.tramos[u].b, c.salida - 8 * c.tempo);
            for (; a < x.b;) {
                const sitio = Math.min(tope, a + P[tipo].max * c.tempo), n = Math.floor((pedal(sitio) - pedal(a)) / 8 + 0.02) * 8;
                const b = Math.min(tope, cuando(pedal(a) + n)), t = enSesion(a), dur = (b - a) / c.tempo;
                if (n < 8 || dur < P.min) break;
                if (t >= desde && t + dur <= hasta) posibles.push({ tipo, cancion: i, a, b, t, dur, esfuerzo: x.esfuerzo });
                a = cuando(pedal(b) + Math.ceil((pedal(Math.min(c.salida, b + P.sentado * c.tempo)) - pedal(b)) / 8) * 8);
                if (a <= b) break;
            }
        });
    });
    // Primero el mejor rato de cada canción, luego el segundo de cada una… Así quedan repartidos.
    const cuantos = Math.floor(sesion.dur / P.cada), elegidos = [], porCancion = sesion.canciones.map(() => 0);
    let total = 0;
    for (let quedan = posibles; quedan.length && elegidos.length < cuantos;) {
        quedan = quedan.filter(r => total + r.dur <= sesion.dur * P.parte && elegidos.every(e => r.t >= e.t + e.dur + P.sentado - 0.5 || r.t + r.dur <= e.t - P.sentado + 0.5));
        if (!quedan.length) break;
        const r = quedan.reduce((m, x) => (porCancion[x.cancion] - porCancion[m.cancion] || m.esfuerzo - x.esfuerzo || m.t - x.t) < 0 ? x : m);
        elegidos.push(r);
        porCancion[r.cancion]++;
        total += r.dur;
    }
    return elegidos.sort((a, b) => a.t - b.t);
}

// Qué toca en el segundo t de la sesión: { pie, resta, aviso, ya, soltar }. resta: segundos hasta el siguiente cambio (null si no lo hay).
function posturaEn(ratos, t) {
    const r = ratos.find(r => t < r.t + r.dur), pie = !!r && t >= r.t, resta = r ? (pie ? r.t + r.dur : r.t) - t : null;
    return { pie, tipo: r ? r.tipo : null, resta, aviso: !!r && resta <= (pie ? POSTURA.sentarse : POSTURA.levantarse), ya: !!r && resta <= POSTURA.ya, soltar: !pie && ratos.some(r => t >= r.t + r.dur && t < r.t + r.dur + POSTURA.soltar) };
}

if (typeof module !== 'undefined') module.exports = { ratosDePie, posturaEn, tipoDePie, POSTURA };
