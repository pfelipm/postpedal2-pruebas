// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Metas volantes: hitos en las cimas de la sesión, justo cuando acaba lo duro y empieza a aflojar.
// No añaden esfuerzo, solo señalan el que ya hay. Si no hay una cima clara donde tocaría, no se inventa.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'));

const METAS = {
    dos: 40 * 60,                       // segundos de sesión a partir de los que hay dos; antes, una
    minima: 15 * 60,                    // y en sesiones muy cortas, ninguna
    sitios: { 1: [0.5], 2: [0.33, 0.62] }, margen: 0.17,      // dónde caen, en partes de la sesión
    esfuerzo: 70, bajada: 10, descanso: 20,                   // lo mínimo en la cima, lo que tiene que aflojar y durante cuánto
    aviso: 60, fiesta: 8                                      // segundos de aviso y de felicitación
};

// Devuelve [{ cancion, s, t, esfuerzo }], en orden: s son segundos de la canción; t, de la sesión.
function metasVolantes(sesion) {
    const M = METAS, x = sesion.tramos, cimas = [];
    if (sesion.dur < M.minima) return [];
    x.forEach((a, i) => {
        const fin = a.t + a.dur;
        if (a.esfuerzo < M.esfuerzo || !x[i + 1]) return;
        // El descanso tiene que empezar ya y durar un poco, aunque vaya en varios tramos.
        let suave = 0, suma = 0;
        for (let k = i + 1; k < x.length && a.esfuerzo - x[k].esfuerzo >= M.bajada && suave < 60; k++) { suave += x[k].dur; suma += x[k].esfuerzo * x[k].dur; }
        if (suave < M.descanso) return;
        // Es una cima si en el minuto y medio anterior no se ha apretado más.
        if (x.some(b => b.t + b.dur > fin - 90 && b.t < fin - 1 && b.esfuerzo > a.esfuerzo)) return;
        const c = sesion.canciones[a.cancion];
        cimas.push({ cancion: a.cancion, s: c.entrada + (fin - c.t0) * c.tempo, t: fin, esfuerzo: a.esfuerzo, bajada: a.esfuerzo - suma / suave });
    });
    const elegidas = [];
    for (const sitio of M.sitios[sesion.dur >= M.dos ? 2 : 1]) {
        const lejos = m => Math.abs(m.t / sesion.dur - sitio), nota = m => m.esfuerzo + Math.min(25, m.bajada) * 0.6 - lejos(m) * 90;
        const mejor = cimas.filter(m => lejos(m) <= M.margen && elegidas.every(e => Math.abs(e.t - m.t) >= 300)).reduce((p, m) => !p || nota(m) > nota(p) ? m : p, null);
        if (mejor) elegidas.push(mejor);
    }
    return elegidas.map(({ cancion, s, t, esfuerzo }) => ({ cancion, s, t, esfuerzo }));
}

// La próxima meta y lo que falta, si ya toca avisar.
function metaCerca(metas, t) {
    const i = metas.findIndex(m => m.t > t);
    return i >= 0 && metas[i].t - t <= METAS.aviso ? { n: i + 1, resta: metas[i].t - t } : null;
}

if (typeof module !== 'undefined') module.exports = { metasVolantes, metaCerca, METAS };
