// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Sesiones de música generada: aquí manda el entrenamiento. A partir de los ajustes se decide
// qué piezas hacen falta y qué esfuerzo pide cada parte; el compositor las escribe después.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'), require('./compositor.js'), require('./titulos.js'), require('./postura.js'));

const PAPELES = { calentar: 'Calentamiento', rodar: 'Ritmo sostenido', series: 'Ataques con respiro', tandas: 'Tandas cortas', epica: 'Crescendo y ataque final', calma: 'Vuelta a la calma' };

// Partes de cada papel: [tipo, compases, nivel de esfuerzo al empezar y al acabar (0-1)].
function plantilla(papel, respiro) {
    return {
        calentar: [['arranque', 16, 0, 0.1], ['subida', 32, 0.2, 0.5], ['rodar', 24, 0.5, 0.5], ['salida', 8, 0.25, 0.25]],
        rodar: [['arranque', 8, 0.3, 0.3], ['subida', 24, 0.45, 0.65], ['rodar', 48, 0.68, 0.68], ['ataque', 24, 0.84, 0.84], ['salida', 8, 0.3, 0.3]],
        series: [['arranque', 8, 0.25, 0.25], ['subida', 24, 0.45, 0.7], ['ataque', 24, 0.88, 0.88], ['respiro', respiro, 0.18, 0.18], ['remonte', 8, 0.65, 0.65],
            ['ataque', 24, 0.92, 0.92], ['respiro', respiro, 0.18, 0.18], ['remonte', 16, 0.6, 0.8], ['final', 24, 1, 1], ['salida', 8, 0.25, 0.25]],
        epica: [['arranque', 16, 0.2, 0.3], ['subida', 40, 0.4, 0.7], ['ataque', 32, 0.86, 0.86], ['respiro', respiro + 8, 0.2, 0.2], ['remonte', 16, 0.55, 0.8], ['final', 32, 1, 1], ['salida', 8, 0.25, 0.25]],
        calma: [['flotar', 32, 0.25, 0.1], ['salida', 16, 0.05, 0.05]]
    }[papel];
}
// Cuánto puede encoger o crecer cada tipo de parte para clavar la duración.
const MARGEN = { arranque: [8, 24], subida: [16, 48], rodar: [16, 72], ataque: [16, 40], respiro: [8, 32], final: [16, 40], flotar: [16, 56] };

// Pieza para la serie de pie y sentado: en cada tanda de pie la música ataca, y al sentarse se contiene. La carga no cambia.
function recetaTandas(pedal, op, azar) {
    const b0 = pedal === 2 ? 124 + Math.floor(azar() * 6) : 74 + Math.floor(azar() * 4), b1 = b0 + (pedal === 2 ? 4 : 2);
    const s = elegirSerie(b1 / pedal, op, azar), compases = n => n * pedal / 4;
    const techo = 72 + op.intensidad * 5, suelo = 47 + op.intensidad * 2 - op.recuperacion * 3, e = n => Math.round(suelo + n * (techo - suelo));
    const parte = (tipo, c, ini, fin, n0, n1 = n0) => ({ tipo, c, bpm: [ini, fin], esfuerzo: [e(n0), e(n1)] });
    const uno = n => Math.floor(azar() * n);
    return {
        papel: 'tandas', pedal, partes: [
            parte('arranque', 8, b0, b0, 0.3), parte('subida', pedal === 2 ? 24 : 16, b0, b1, 0.45, 0.68),
            ...Array.from({ length: s.veces }, (_, i) => [...(i ? [parte('rodar', compases(s.sentado), b1, b1, 0.8)] : []), parte('ataque', compases(s.pie), b1, b1, 0.8)]).flat(),
            parte('respiro', 16, b0, b0, 0.18), parte('salida', 8, b0, b0, 0.25)
        ], arpegio: uno(4), bajo: uno(4), bateria: uno(2), solista: uno(2), intro: uno(2), semilla: 1 + uno(1e9)
    };
}

function recetaPieza(papel, pedal, op, azar) {
    const cerca = (a, b) => a + azar() * (b - a);
    // En subida, dos pulsos por pedalada (62-67 RPM); en llano, uno (84-94 RPM).
    const b0 = Math.round(pedal === 2 ? cerca(124, 129) : cerca(84, 88)), b1 = b0 + (pedal === 2 ? 4 : 3), b2 = b0 + (pedal === 2 ? 8 : 6);
    const techo = 72 + op.intensidad * 5, suelo = 47 + op.intensidad * 2 - op.recuperacion * 3;
    let bpm = b0;
    const partes = plantilla(papel, [8, 16, 24][op.recuperacion]).map(([tipo, c, n0, n1]) => {
        const fin = { subida: b1, ataque: b1, rodar: bpm, final: b2, remonte: b2, respiro: b0, flotar: b0, salida: b0, arranque: b0 }[tipo];
        const ini = tipo === 'respiro' || tipo === 'arranque' || tipo === 'final' || tipo === 'ataque' ? fin : bpm;
        bpm = fin;
        const e = n => { const v = suelo + n * (techo - suelo); return Math.round(papel === 'calma' ? Math.min(v, 55) : papel === 'calentar' ? Math.min(v, 70) : v); };
        return { tipo, c: pedal === 1 ? Math.max(8, Math.round(c / 12) * 8) : c, bpm: [ini, fin], esfuerzo: [e(n0), e(n1)] };
    });
    // El último ajuste de tempo de un remonte tiene que llegar al del ataque que viene detrás.
    partes.forEach((p, i) => { if (p.tipo === 'remonte' && partes[i + 1]) p.bpm[1] = partes[i + 1].bpm[0]; });
    const uno = n => Math.floor(azar() * n);
    return { papel, pedal, partes, arpegio: uno(4), bajo: uno(4), bateria: uno(2), solista: uno(2), intro: uno(2), semilla: 1 + uno(1e9) };
}

// Los títulos se barajan una sola vez y cada semilla toma los suyos donde los dejó la anterior: al pedir
// una mezcla tras otra no se repite ninguno hasta haber pasado por casi todos.
const POR_SESION = { calentar: 1, trabajo: 11, epica: 1, calma: 1 };      // 11: las que caben en una hora
const BARAJADOS = Object.fromEntries(Object.entries(TITULOS).map(([tipo, lista]) => {
    const v = [...lista], azar = azarCon(15485863 + lista.length);
    for (let i = 0; i < 8; i++) azar();
    for (let i = v.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [v[i], v[j]] = [v[j], v[i]]; }
    return [tipo, v];
}));
function repartirTitulos(tipo, cuantos, semilla) {
    const v = BARAJADOS[tipo], paso = POR_SESION[tipo], vuelta = Math.floor(v.length / paso);
    // En cada vuelta se empieza un poco más allá, para que no salgan siempre los mismos juntos.
    const desde = semilla * paso + (paso > 1 ? Math.floor(semilla / vuelta) * 3 : 0);
    return Array.from({ length: cuantos }, (_, i) => v[(desde + i) % v.length]);
}

function generarSesionMusical(op, C) {
    const azar = azarCon(op.semilla * 104729 + op.minutos * 31 + 7);
    for (let i = 0; i < 8; i++) azar();
    const barajar = v => { const r = [...v]; for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(azar() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

    // Papeles: calentar, trabajo, un gran final y volver a la calma.
    const medias = Math.max(1, Math.round((op.minutos - 9) / 4.6)), papeles = ['calentar'];
    for (let i = 0; i < medias; i++) {
        const peso = { rodar: 2.4 - op.intensidad * 0.3, series: 0.3 + op.intensidad * 0.4, epica: 1 };
        peso[papeles[papeles.length - 1]] = 0;
        if (i === medias - 1) peso.epica = 0;      // la siguiente ya lo es
        let x = azar() * Object.values(peso).reduce((a, b) => a + b, 0);
        papeles.push(Object.keys(peso).find(k => (x -= peso[k]) < 0) || 'rodar');
    }
    papeles.push('epica', 'calma');

    const titulos = [...repartirTitulos('calentar', 1, op.semilla), ...repartirTitulos('trabajo', medias, op.semilla), ...repartirTitulos('epica', 1, op.semilla), ...repartirTitulos('calma', 1, op.semilla)];
    for (let i = 0; i < 31; i++) azar();      // los títulos gastaban este azar: así cada semilla conserva su música
    const motivos = [];
    while (motivos.length < papeles.length) { const m = barajar(C.MOTIVOS.map((_, i) => i)); if (m[0] === motivos[motivos.length - 1]) m.reverse(); motivos.push(...m); }
    let tono = Math.floor(azar() * 7) - 3, llano = azar() < 0.5;
    const recetas = papeles.map((papel, i) => {
        // Terreno mixto: se alternan llano y subida, y el gran final siempre es cuesta arriba.
        let pedal = op.terreno === 'escalada' ? 2 : 1;
        if (op.terreno === 'mixto') { pedal = papel === 'calentar' || papel === 'calma' ? 1 : i === papeles.length - 2 ? 2 : llano ? 1 : 2; llano = !llano; }
        // Cambios de tonalidad entre vecinas, para que los fundidos no choquen.
        const saltos = [5, -5, 2, -2].filter(s => tono + s >= -3 && tono + s <= 4);
        if (i) tono += saltos[Math.floor(azar() * saltos.length)];
        return { ...recetaPieza(papel, pedal, op, azar), nombre: titulos[i], motivo: motivos[i], tono };
    });
    // La serie sustituye a la pieza que cae más cerca de la mitad, en cuesta si el terreno la tiene. Usa su propio azar: las demás no cambian.
    if (tocaSerie(op)) {
        const suerte = azarCon(op.semilla * 7717 + op.minutos * 13 + 3), largos = recetas.map((_, i) => { const l = limitesPieza(op, recetas, i, C); return l.salida - l.entrada; });
        for (let i = 0; i < 8; i++) suerte();
        const total = largos.reduce((a, b) => a + b, 0), lejos = i => Math.abs((largos.slice(0, i).reduce((a, b) => a + b, 0) + largos[i] / 2) / total - SERIE.centro);
        const i = recetas.map((_, i) => i).filter(i => i > 0 && i <= medias && (op.terreno !== 'mixto' || recetas[i].pedal === 2)).reduce((m, i) => lejos(i) < lejos(m) ? i : m);
        const { nombre, motivo, tono } = recetas[i];
        recetas[i] = { ...recetaTandas(recetas[i].pedal, op, suerte), nombre, motivo, tono };
    }
    // Cada pieza se despide al tempo con el que entra la siguiente, si comparten terreno.
    recetas.forEach((r, i) => { const s = recetas[i + 1]; if (s && s.pedal === r.pedal) r.partes[r.partes.length - 1].bpm[1] = s.partes[0].bpm[0]; });

    const duracion = () => recetas.reduce((s, r, i) => { const l = limitesPieza(op, recetas, i, C); return s + l.salida - l.entrada; }, 0);
    // Se alargan o acortan partes, de ocho en ocho compases, hasta acercarse a lo pedido.
    let falta = op.minutos * 60 - duracion();
    for (let v = 0; v < 400 && Math.abs(falta) > 6; v++) {
        const r = recetas[Math.floor(azar() * recetas.length)], g = r.partes[Math.floor(azar() * r.partes.length)], m = MARGEN[g.tipo];
        const paso = g.tipo === 'flotar' ? 4 : 8, c = g.c + Math.sign(falta) * paso, seg = Math.sign(falta) * paso * 240 / (g.bpm[0] + g.bpm[1]) * 2;
        if (r.papel === 'tandas' && /ataque|rodar/.test(g.tipo)) continue;      // los tiempos de la serie no se tocan
        if (!m || c < m[0] || c > m[1] || Math.abs(falta - seg) >= Math.abs(falta)) continue;
        g.c = c;
        falta = op.minutos * 60 - duracion();
    }
    return montarSesionMusical(op, recetas, C);
}

// Una pieza sale antes de su final si detrás viene otra, para dejar sitio al fundido.
function limitesPieza(op, recetas, i, C) {
    const p = C.planear(recetas[i]), n = p.pulsos - (i < recetas.length - 1 ? op.pedaladas * recetas[i].pedal : 0);
    return { p, entrada: p.T[0], salida: p.T[n] };
}

// Sesión a partir de sus recetas, recién hechas o leídas de un archivo.
function montarSesionMusical(op, recetas, C) {
    let t = 0;
    const canciones = recetas.map((receta, i) => {
        const { p, entrada, salida } = limitesPieza(op, recetas, i, C), tramos = [];
        for (const x of p.tramos) {
            if (x.a >= salida - 1) continue;
            const b = Math.min(x.b, salida), ant = tramos[tramos.length - 1];
            if (ant && Math.abs(ant.esfuerzo - x.esfuerzo) < 3 && Math.abs(ant.rpm[1] - x.rpm[0]) < 1) { ant.b = b; ant.rpm = [ant.rpm[0], x.rpm[1]]; }
            else tramos.push({ a: x.a, b, esfuerzo: x.esfuerzo, rpm: [...x.rpm] });
        }
        const partes = receta.partes, c = {
            generada: true, receta, nombre: receta.nombre, papel: PAPELES[receta.papel], dur: p.dur, golpes: p.T.slice(0, -1), estable: 1, tempo: 1, ganancia: 1,
            bpm: (p.pulsos - 1) * 60 / (p.T[p.pulsos - 1] - p.T[0]), bpmInicio: partes[0].bpm[0], bpmFin: partes[partes.length - 1].bpm[1],
            energia: { inicio: entrada, fin: salida, curva: [] }, entrada, salida, tramos, t0: t
        };
        t += salida - entrada;
        return c;
    });
    const plano = canciones.flatMap((c, i) => c.tramos.map(x => ({ cancion: i, esfuerzo: x.esfuerzo, rpm: Math.round((x.rpm[0] + x.rpm[1]) / 2), t: c.t0 + x.a - c.entrada, dur: x.b - x.a })));
    return {
        op: { ...op }, generada: true, canciones, tramos: plano, dur: t, falta: 0,
        zonas: ZONAS.map((_, z) => plano.filter(p => indiceZona(p.esfuerzo) === z).reduce((s, p) => s + p.dur, 0)),
        media: Math.round(plano.reduce((s, p) => s + p.esfuerzo * p.dur, 0) / t)
    };
}

if (typeof module !== 'undefined') module.exports = { generarSesionMusical, montarSesionMusical, recetaPieza, PAPELES };
