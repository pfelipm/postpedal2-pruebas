// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Ratos de pie y serie de pie y sentado. Se deducen de los tramos de la sesión, así que la misma sesión da siempre los mismos y
// no hace falta guardarlos. Los límites son orientativos: cambiarlos aquí basta para cambiar toda la app.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'), require('./metas.js'));

const POSTURA = {
    subida: { rpm: [50, 80], esfuerzo: 75, max: 60 },      // despacio y con mucha resistencia
    sprint: { rpm: [81, 85], esfuerzo: 88, max: 30 },      // casi al máximo; por encima de 85 RPM se esprinta sentado
    min: 20, sentado: 60,                                  // segundos: lo mínimo de pie y lo mínimo sentado entre dos ratos
    calentar: 240, estirar: 150,                           // sin levantarse al empezar ni al acabar
    cada: 240, parte: 0.2,                                 // como mucho, un rato cada cuatro minutos y la quinta parte de la sesión
    levantarse: 15, sentarse: 5, ya: 5,                    // segundos de aviso; en los «ya» últimos, bien destacado
    soltar: 8                                              // recién sentado, segundos para recordar que se baje la carga
};

// La serie: varias tandas seguidas de pie y sentado, con la misma carga. Una por sesión, si se pide en los ajustes,
// a mitad de camino entre las dos metas volantes. Cada mezcla elige sus repeticiones y sus tiempos dentro de esto.
const SERIE = {
    desde: 28 * 60, intensidad: 2.5,                       // segundos de sesión e intensidad mínima (2,5 es «Media»): por debajo no hay carga para ir de pie
    tanda: [14, 31.5], veces: [3, 6],                      // segundos de cada rato, de pie o sentado, y repeticiones
    dePie: { 2.5: [45, 80], 4: [55, 100], 5: [70, 130] },  // segundos de pie en total, según la intensidad
    larga: 28, corta: 20,                                  // solo 3 repeticiones si son largas; 6, si son cortas
    zona: [0.3, 0.7], centro: 0.475,                       // dónde puede caer si no hay dos metas, en partes de la sesión
    aviso: 3, libre: 120                                   // segundos de aviso en cada cambio y sin levantarse antes ni después
};

// ¿La sesión admite una serie? ¿Y se ha pedido?
const cabeSerie = (op, dur = op.minutos * 60) => op.intensidad >= SERIE.intensidad && dur >= SERIE.desde;
const tocaSerie = op => op.dePie === 'serie' && cabeSerie(op);

// Todas las series que valen a esa cadencia: { veces, pie, sentado }, en pedaladas y de ocho en ocho, como las frases de la música.
function seriesPosibles(rpm, op) {
    const S = SERIE, seg = n => n * 60 / rpm, largos = [8, 16, 24, 32, 40, 48].filter(n => seg(n) >= S.tanda[0] && seg(n) <= S.tanda[1]);
    const [min, max] = S.dePie[op.intensidad >= 5 ? 5 : op.intensidad >= 4 ? 4 : 2.5], r = [];
    for (const pie of largos) for (const sentado of largos) {
        // Con poca recuperación nunca se descansa más de lo que se trabaja; con mucha, nunca menos.
        if (op.recuperacion === 0 && sentado > pie || op.recuperacion === 2 && sentado < pie || Math.abs(sentado - pie) > 8) continue;
        for (let veces = S.veces[0]; veces <= S.veces[1]; veces++) {
            if (seg(pie * veces) < min || seg(pie * veces) > max || veces === 3 && seg(pie) < S.larga || veces === 6 && seg(pie) > S.corta) continue;
            r.push({ veces, pie, sentado, dur: seg(pie * veces + sentado * (veces - 1)) });
        }
    }
    return r;
}
function elegirSerie(rpm, op, azar, cabe = Infinity) {
    const r = seriesPosibles(rpm, op).filter(x => x.dur <= cabe);
    return r.length ? r[Math.floor(azar() * r.length)] : null;
}

// Pasa de pedaladas a segundos de la canción, y de estos a los de la sesión.
function relojDe(c) {
    const g = c.golpes, f = factorCadencia(c);
    return {
        pedal: t => fase(g, t) * f,
        cuando: p => { const q = limitar(p / f, 0, g.length - 1.001), k = Math.floor(q); return g[k] + (q - k) * (g[k + 1] - g[k]); },
        enSesion: t => c.t0 + (t - c.entrada) / c.tempo
    };
}

// Los ratos de pie de la serie, con serie: { n, de }, o una lista vacía si no toca o no hay dónde ponerla.
function serieDePie(sesion) {
    const { op, canciones } = sesion;
    // La música generada ya trae la suya escrita: se está de pie en los ataques de esa pieza.
    const i = canciones.findIndex(c => c.receta && c.receta.papel === 'tandas');
    if (i >= 0) {
        const c = canciones[i], { enSesion } = relojDe(c), r = [];
        let p = 0;
        for (const g of c.receta.partes) {
            const a = c.golpes[p], b = c.golpes[p += g.c * 4];
            if (g.tipo === 'ataque' && b <= c.salida) r.push({ a, b });
        }
        const esfuerzo = c.receta.partes.find(g => g.tipo === 'ataque')?.esfuerzo[0];
        return r.map(({ a, b }, k) => ({ tipo: 'subida', cancion: i, a, b, t: enSesion(a), dur: enSesion(b) - enSesion(a), esfuerzo, serie: { n: k + 1, de: r.length } }));
    }
    if (sesion.generada || !cabeSerie(op, sesion.dur)) return [];
    // Con canciones propias hace falta un esfuerzo largo que permita ir de pie. Si no lo hay, no se fuerza.
    // Entre las dos metas; si solo hay una, o si entre ellas no cabe, en cualquier sitio de la parte central sin pisar ninguna.
    const metas = metasVolantes(sesion).map(m => m.t), [z0, z1] = SERIE.zona.map(x => x * sesion.dur);
    const zonas = [...(metas.length === 2 ? [metas] : []), [z0, ...metas.filter(m => m > z0 && m < z1), z1]];
    const centro = metas.length === 2 ? (metas[0] + metas[1]) / 2 : SERIE.centro * sesion.dur, azar = azarCon(op.semilla * 6007 + Math.round(sesion.dur));
    for (let k = 0; k < 5; k++) azar();
    let mejor = null;
    for (const bordes of zonas) if (!mejor) canciones.forEach((c, cancion) => {
        const { pedal, cuando, enSesion } = relojDe(c), rpm = cadencia(c) * c.tempo;
        for (let k = 0; k < c.tramos.length; k++) {
            const tipo = tipoDePie(c.tramos[k].esfuerzo, rpm);
            if (!tipo) continue;
            let u = k;
            while (c.tramos[u + 1] && tipoDePie(c.tramos[u + 1].esfuerzo, rpm)) u++;
            for (let v = 0; v + 1 < bordes.length; v++) {
                const desde = bordes[v], hasta = bordes[v + 1], fin = Math.min(c.tramos[u].b, c.salida - 8 * c.tempo, c.entrada + (hasta - c.t0) * c.tempo);
                const ini = Math.max(k ? c.tramos[k].a : cuando(pedal(c.entrada) + 8), c.entrada + (desde + 60 - c.t0) * c.tempo);
                const s = fin > ini && elegirSerie(rpm, op, azar, (fin - ini) / c.tempo - 1);
                if (s) {
                    // Dentro del esfuerzo, lo más cerca posible del punto medio y sin partir las frases.
                    const suyo = pedal(c.entrada + (centro - s.dur / 2 - c.t0) * c.tempo), p0 = pedal(ini), sobra = Math.floor((pedal(fin) - p0 - s.pie * s.veces - s.sentado * (s.veces - 1)) / 8) * 8;
                    const p = p0 + limitar(Math.round((suyo - p0) / 8) * 8, 0, Math.max(0, sobra)), lejos = Math.abs(enSesion(cuando(p)) + s.dur / 2 - centro);
                    if (!mejor || lejos < mejor.lejos) mejor = { lejos, ratos: Array.from({ length: s.veces }, (_, j) => {
                        const a = cuando(p + j * (s.pie + s.sentado)), b = cuando(p + j * (s.pie + s.sentado) + s.pie), x = c.tramos.find(x => x.b > a) || c.tramos[u];
                        return { tipo: tipoDePie(x.esfuerzo, rpm), cancion, a, b, t: enSesion(a), dur: (b - a) / c.tempo, esfuerzo: x.esfuerzo, serie: { n: j + 1, de: s.veces } };
                    }) };
                }
            }
            k = u;
        }
    });
    return mejor ? mejor.ratos : [];
}

function tipoDePie(esfuerzo, rpm) {
    return ['subida', 'sprint'].find(k => rpm >= POSTURA[k].rpm[0] - 0.5 && rpm <= POSTURA[k].rpm[1] + 0.5 && esfuerzo >= POSTURA[k].esfuerzo) || null;
}

// Devuelve [{ tipo, cancion, a, b, t, dur, serie }], en orden: a y b son segundos de la canción; t y dur, de la sesión.
function ratosDePie(sesion, conSerie = tocaSerie(sesion.op)) {
    const P = POSTURA, desde = Math.min(P.calentar, sesion.dur * 0.2), hasta = sesion.dur - Math.min(P.estirar, sesion.dur * 0.12);
    const posibles = [], serie = conSerie ? serieDePie(sesion) : [];
    sesion.canciones.forEach((c, i) => {
        const { pedal, cuando, enSesion } = relojDe(c);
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
    // La serie manda: gasta su parte del tiempo de pie y deja aire a los lados.
    const cuantos = Math.floor(sesion.dur / P.cada) - (serie.length ? 1 : 0), elegidos = [], porCancion = sesion.canciones.map(() => 0);
    const [s0, s1] = serie.length ? [serie[0].t - SERIE.libre, serie[serie.length - 1].t + serie[serie.length - 1].dur + SERIE.libre] : [0, 0];
    let total = serie.reduce((a, r) => a + r.dur, 0);
    for (let quedan = posibles.filter(r => !serie.length || r.t + r.dur <= s0 || r.t >= s1); quedan.length && elegidos.length < cuantos;) {
        quedan = quedan.filter(r => total + r.dur <= sesion.dur * P.parte && elegidos.every(e => r.t >= e.t + e.dur + P.sentado - 0.5 || r.t + r.dur <= e.t - P.sentado + 0.5));
        if (!quedan.length) break;
        const r = quedan.reduce((m, x) => (porCancion[x.cancion] - porCancion[m.cancion] || m.esfuerzo - x.esfuerzo || m.t - x.t) < 0 ? x : m);
        elegidos.push(r);
        porCancion[r.cancion]++;
        total += r.dur;
    }
    return [...elegidos, ...serie].sort((a, b) => a.t - b.t);
}

// Qué toca en el segundo t de la sesión: { pie, resta, aviso, ya, soltar, serie }. resta: segundos hasta el siguiente cambio (null si no lo hay).
// serie: { n, de, dentro } si el próximo cambio es de la serie; dentro, desde que se empieza hasta que se acaba.
function posturaEn(ratos, t) {
    const r = ratos.find(r => t < r.t + r.dur), pie = !!r && t >= r.t, resta = r ? (pie ? r.t + r.dur : r.t) - t : null;
    const serie = r && r.serie ? { ...r.serie, dentro: pie || r.serie.n > 1 } : null, corto = !!serie && serie.dentro;
    return {
        pie, tipo: r ? r.tipo : null, resta, serie,
        aviso: !!r && resta <= (corto ? SERIE.aviso : pie ? POSTURA.sentarse : POSTURA.levantarse), ya: !!r && resta <= (corto ? SERIE.aviso : POSTURA.ya),
        soltar: !pie && !corto && ratos.some(r => t >= r.t + r.dur && t < r.t + r.dur + POSTURA.soltar)
    };
}

if (typeof module !== 'undefined') module.exports = { relojDe, ratosDePie, serieDePie, posturaEn, tipoDePie, cabeSerie, tocaSerie, seriesPosibles, elegirSerie, POSTURA, SERIE };
