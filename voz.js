// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Indicaciones por voz. El guion se decide entero antes de empezar, a partir de los mismos ratos de pie y metas que
// salen en pantalla. Las frases están grabadas (voces.js dice dónde empieza cada una dentro del audio de su voz) y el
// robot se fabrica aquí con la voz masculina y las notas del acorde que suena.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'), require('./metas.js'), require('./postura.js'), require('./voces.js'));

const VOZ = {
    hueco: 0.7,                        // segundos de silencio como mínimo entre dos frases
    cambios: 25, salto: 12,            // con «Todo»: segundos entre cambios de esfuerzo anunciados y cuánto tiene que cambiar
    nivel: 1, musica: [0.22, 0.5],     // volumen de la voz y cuánto baja la música mientras habla: más si suena fuerte
    presencia: 0.1, margen: 2.8,       // fuerza de la voz entre 500 y 4000 Hz, donde se entiende, y cuántas veces ha de superar a la música ahí
    calma: 60,                         // por debajo de este esfuerzo, y ya hasta el final, es vuelta a la calma
    antes: 1.6, taller: 9              // segundos de antelación al programar una frase y al fabricar la del robot
};

// El robot habla con la voz masculina, menos estas frases, que robotizadas no se entienden.
const deQuien = q => q === 'robot' ? 'masculina' : q, SIN_ROBOT = ['aguanta1', 'lento1', 'mitad1'];
const frasesDe = q => Object.fromEntries(Object.entries(VOCES[deQuien(q)].frases).filter(([k]) => q !== 'robot' || !SIN_ROBOT.includes(k)));

// --- Qué se dice y cuándo ---

// Devuelve [{ t, clave, dur, grupo, cancion }] en segundos de sesión. modo: 'justo' o 'todo'. frases: { clave: [inicio, duración] }.
function guionDeVoz(sesion, ratos, metas, modo, frases) {
    const { canciones, dur: total } = sesion, azar = azarCon(sesion.op.semilla * 3571 + Math.round(total)), dichas = [], turno = {};
    const variantes = {};
    for (const k of Object.keys(frases)) (variantes[k.replace(/\d$/, '')] ??= []).push(k);
    // Las versiones de una misma frase se van turnando.
    const elige = tipo => { const v = variantes[tipo]; turno[tipo] ??= Math.floor(azar() * v.length); return v[turno[tipo]++ % v.length]; };
    const cancionEn = t => { let i = canciones.length - 1; while (i && canciones[i].t0 > t) i--; return i; };
    const libre = (a, b, h = VOZ.hueco) => a >= 1 && b <= total && dichas.every(d => b + h <= d.t || a >= d.t + d.dur + h);
    const poner = (t, clave, grupo) => { dichas.push({ t, clave, dur: frases[clave][1], grupo, cancion: cancionEn(t) }); return true; };
    // Dice algo en t o, si está ocupado, lo más cerca que se pueda sin salirse de [t - antes, t + luego].
    const di = (t, tipo, antes = 0, luego = 0, hueco) => {
        const clave = elige(tipo), dur = frases[clave][1];
        for (let d = 0; d <= Math.max(antes, luego); d += 0.5) for (const s of [d, -d]) {
            if (s > luego || -s > antes || !libre(t + s, t + s + dur, hueco)) continue;
            return poner(t + s, clave, tipo);
        }
        turno[tipo]--;
        return false;
    };

    // Lo que no puede fallar: levantarse y sentarse. La cuenta cae en las tres últimas pedaladas.
    const ORDEN = { 2: 'segunda', 3: 'tercera', 4: 'cuarta', 5: 'quinta' };
    for (const r of ratos) {
        const { pedal, cuando, enSesion } = relojDe(canciones[r.cancion]), p = Math.round(pedal(r.a) * 2) / 2, s = r.serie, ultima = s && s.n === s.de;
        const cuenta = variantes.tres.length > 1 && !(s && ultima) && azar() < 0.4 ? 2 : 1, tres = enSesion(cuando(p - 3));
        const entrada = elige(!s || s.n === 1 ? 'prepara' : ultima ? 'ultima' : ORDEN[s.n]);
        poner(tres - frases[entrada][1] - 0.25, entrada, 'cuenta');
        ['tres', 'dos', 'uno', 'arriba'].forEach((k, j) => poner(enSesion(cuando(p - 3 + j)), k + cuenta, 'cuenta'));
        poner(r.t + r.dur - 0.15, elige('sienta'), 'sienta');
    }
    for (const r of ratos) {
        const s = r.serie, fin = r.t + r.dur;
        if (!s || s.n === 1) di(r.t - POSTURA.levantarse, s ? 'serie' : 'carga', 2, 4);
        // Dentro de la serie la carga no se toca; al acabar, o tras un rato suelto, sí se baja. En una meta, lo dice la meta.
        if (s && s.n < s.de) { if (s.n < 3 || modo === 'todo') di(fin + 1.4, 'manten', 0, 2, 0.4); }
        else if (!metas.some(m => Math.abs(m.t - fin) < 6)) di(fin + 1.4, s ? 'finserie' : 'baja', 0, 4, 0.4);
    }
    for (const m of metas) {
        di(m.t + 0.2, 'meta', 0, 5, 0.4);
        di(m.t - 11, 'empuja', 3, 5);
        di(m.t - METAS.aviso, 'minuto', 6, 6);
    }
    // La calma empieza cuando ya no queda nada duro; el gran final es el último momento de máximo esfuerzo.
    const tramos = sesion.tramos, duro = tramos.findLastIndex(x => x.esfuerzo > VOZ.calma), calma = duro < 0 ? 0 : tramos[duro].t + tramos[duro].dur;
    const tarde = tramos.filter(x => x.t > total * 0.55 && x.t < calma), tope = Math.max(...tarde.map(x => x.esfuerzo)), final = tarde.findLast(x => x.esfuerzo >= tope - 2);
    di(3, 'inicio', 0, 6);
    if (calma && total - calma > 25) di(calma + 1.5, 'calma', 0, 12);
    if (final && tope >= 65) di(final.t - 2.5, 'final', 14, 10);
    di(total - 9, 'fin', 6, 0);
    di(total / 2, 'mitad', 45, 45, 4);
    // Los ánimos, en los ratos de pie largos; con «Todo», también en los demás.
    for (const r of ratos) {
        if (r.dur >= (modo === 'todo' ? 24 : 34) && (!r.serie || r.serie.n % 2)) di(r.t + r.dur * 0.4, 'animo', 2, 3, 3);
        if (r.dur >= 24 || r.serie && r.serie.n === r.serie.de) di(r.t + r.dur - 5.5, 'aguanta', 1.5, 1.5, 1);
    }
    if (modo === 'todo') {
        // Los cambios de esfuerzo o de cadencia que más se notan, sin atropellarse.
        const x = sesion.tramos, rpm = a => { const c = canciones[a.cancion]; return a.rpm || cadencia(c) * c.tempo; };
        const cambios = x.slice(1).map((b, i) => {
            const de = b.esfuerzo - x[i].esfuerzo, dr = rpm(b) - rpm(x[i]);
            const tipo = b.cancion !== x[i].cancion && Math.abs(dr) >= 8 ? dr > 0 ? 'rapido' : b.esfuerzo >= 65 ? 'lento' : null : de >= VOZ.salto && b.esfuerzo >= 70 ? 'aprieta' : de <= -VOZ.salto && b.esfuerzo <= 65 ? 'suave' : null;
            return { t: b.t + 0.3, tipo, peso: Math.abs(de) + Math.abs(dr) * 1.5, dur: b.dur };
        }).filter(c => c.tipo && c.dur >= 12 && c.t > 60 && c.t < (calma || total) - 1).sort((a, b) => b.peso - a.peso);
        const puestos = [];
        for (const c of cambios) if (puestos.every(t => Math.abs(t - c.t) >= VOZ.cambios) && di(c.t, c.tipo, 0, 2, 5)) puestos.push(c.t);
    }
    return dichas.sort((a, b) => a.t - b.t);
}

// --- El robot: la forma de la voz sobre unas sierras afinadas con la canción ---

const SR_VOZ = 24000;

function crearRobot() {
    const N = 512, H = 128, cos = new Float64Array(N / 2), sen = new Float64Array(N / 2), inv = new Uint16Array(N), ventana = new Float64Array(N);
    for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sen[i] = Math.sin(2 * Math.PI * i / N); }
    for (let i = 0; i < N; i++) { inv[i] = inv[i >> 1] >> 1 | (i & 1 ? N >> 1 : 0); ventana[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N); }
    function fft(re, im) {
        for (let i = 0; i < N; i++) if (inv[i] > i) { const j = inv[i], a = re[i], b = im[i]; re[i] = re[j]; im[i] = im[j]; re[j] = a; im[j] = b; }
        for (let m = 2; m <= N; m *= 2) for (let i = 0, h = m / 2, paso = N / m; i < N; i += m) for (let k = 0; k < h; k++) {
            const c = cos[k * paso], s = -sen[k * paso], u = i + k, v = u + h, x = re[v] * c - im[v] * s, y = re[v] * s + im[v] * c;
            re[v] = re[u] - x; im[v] = im[u] - y; re[u] += x; im[u] += y;
        }
    }
    // Bandas anchas: con bandas finas se cuela el tono de la voz original.
    const hz = SR_VOZ / N, bandas = [];
    for (let f = 90; f < 10500;) { const g = f + Math.max(240, f * 0.16), a = Math.ceil(f / hz), b = Math.min(N / 2, Math.ceil(g / hz)); if (b > a) bandas.push([a, b]); f = g; }

    // x: muestras de la frase; notas(s): notas MIDI que suenan en el segundo s. Va por partes para no frenar la animación.
    return async function robotizar(x, notas, respiro = async () => { }, natural = 0.1) {
        const total = x.length + 2 * N, voz = new Float64Array(total), sierra = new Float64Array(total), sale = new Float64Array(total);
        voz.set(x, N);
        const fases = {};
        for (let i = 0, ns; i < total; i++) {
            if (i % 4800 === 4799) await respiro();
            if (i % 240 === 0) ns = notas((i - N) / SR_VOZ).flatMap(n => [n - 0.06, n + 0.06]).map(n => ({ n, paso: 440 * 2 ** ((n - 69) / 12) / SR_VOZ }));
            let y = 0;
            for (const { n, paso } of ns) { const f = fases[n] = ((fases[n] ?? (n * 0.37 % 1)) + paso) % 1; y += 2 * f - 1; }
            sierra[i] = y / 10;
        }
        const vr = new Float64Array(N), vi = new Float64Array(N), cr = new Float64Array(N), ci = new Float64Array(N), azar = azarCon(7);
        for (let k = 0, cuadro = 0; k + N <= total; k += H, cuadro++) {
            if (cuadro % 12 === 11) await respiro();
            // La voz y el ruido caben en una transformada; la sierra, en otra.
            for (let i = 0; i < N; i++) { vr[i] = voz[k + i] * ventana[i]; vi[i] = (azar() - 0.5) * 1.2 * ventana[i]; cr[i] = sierra[k + i] * ventana[i]; ci[i] = 0; }
            fft(vr, vi); fft(cr, ci);
            let todo = 1e-9, agudo = 0;
            const V = new Float64Array(N / 2), Rr = new Float64Array(N / 2), Ri = new Float64Array(N / 2);
            for (let i = 1; i < N / 2; i++) {
                const j = N - i, a = (vr[i] + vr[j]) / 2, b = (vi[i] - vi[j]) / 2;
                V[i] = a * a + b * b; Rr[i] = (vi[i] + vi[j]) / 2; Ri[i] = (vr[j] - vr[i]) / 2;
                todo += V[i]; if (i * hz > 3000) agudo += V[i];
            }
            // Las eses y las tes son ruido, no notas.
            const sorda = limitar((agudo / todo - 0.25) / 0.35, 0, 1), yr = new Float64Array(N), yi = new Float64Array(N);
            for (const [a, b] of bandas) {
                let e = 0, q = 1e-6;
                for (let i = a; i < b; i++) { yr[i] = cr[i] * (1 - sorda) + Rr[i] * sorda; yi[i] = ci[i] * (1 - sorda) + Ri[i] * sorda; e += V[i]; q += yr[i] ** 2 + yi[i] ** 2; }
                const g = Math.sqrt(e / q);
                for (let i = a; i < b; i++) { yr[i] *= g; yi[i] *= g; yr[N - i] = yr[i]; yi[N - i] = -yi[i]; }
            }
            // La inversa se hace con la directa, cambiando el signo de lo imaginario.
            for (let i = 0; i < N; i++) yi[i] = -yi[i];
            fft(yr, yi);
            for (let i = 0; i < N; i++) sale[k + i] += yr[i] / N * ventana[i];
        }
        let a = 1e-9, b = 1e-9, pico = 0;
        for (let i = 0; i < x.length; i++) { a += x[i] ** 2; b += sale[i + N] ** 2; }
        const y = new Float32Array(x.length), g = Math.sqrt(a / b);
        for (let i = 0; i < y.length; i++) { y[i] = sale[i + N] * g + x[i] * natural; pico = Math.max(pico, Math.abs(y[i])); }
        if (pico > 0.98) for (let i = 0; i < y.length; i++) y[i] *= 0.98 / pico;
        return y;
    };
}

// Notas del robot al decir una frase: al contar sube por el acorde y al levantarse lo abre entero. Sin acordes, uno fijo y neutro.
const ACORDE_FIJO = { v: [45, 52, 57, 64], b: 33 };
function notasDeVoz(clave, ac) {
    const k = clave.replace(/\d$/, ''), j = ['tres', 'dos', 'uno'].indexOf(k);
    return j >= 0 ? [ac.v[j] - 12, ac.v[j]] : k === 'arriba' ? [...ac.v, ac.v[1] + 12, ac.v[2] + 12] : [...ac.v, ac.b + 12];
}

// --- Decirlo a tiempo ---

// Se apoya en el reloj del mezclador: la voz sale por el mismo sitio que la música y se para con ella.
function crearMonitor(mz, compositor) {
    const robotizar = crearRobot(), audios = {}, fijas = new Map();
    let quien = null, guion = [], sesion = null, sonando = [], antes = null, acordes = [], sonda = null, espectro = null, fuerza = 0, prueba = null;

    // El audio se baja la primera vez que se elige y queda guardado para usarlo sin conexión.
    async function traer(q) {
        const { archivo, huella } = VOCES[q], url = `${archivo}?v=${huella}`;
        const cache = typeof caches === 'undefined' ? null : await caches.open('postpedal2-voces').catch(() => null);
        let r = cache && await cache.match(url);
        if (!r) {
            r = await fetch(url);
            if (!r.ok) throw new Error(archivo);
            if (cache) {
                for (const k of await cache.keys()) if (k.url.includes(archivo)) await cache.delete(k);
                await cache.put(url, r.clone()).catch(() => { });
            }
        }
        const datos = await r.arrayBuffer();
        return (await new Promise((si, no) => new OfflineAudioContext(1, 1, SR_VOZ).decodeAudioData(datos, si, no))).getChannelData(0);
    }
    const cargar = q => audios[deQuien(q)] ??= traer(deQuien(q)).catch(e => { delete audios[deQuien(q)]; throw e; });

    async function frase(clave, notas) {
        const [ini, dur] = VOCES[deQuien(quien)].frases[clave], x = (await cargar(quien)).slice(Math.round(ini * SR_VOZ), Math.round((ini + dur + 0.08) * SR_VOZ));
        const y = quien === 'robot' ? await robotizar(x, notas || (() => notasDeVoz(clave, ACORDE_FIJO)), () => new Promise(f => setTimeout(f))) : x;
        const b = mz.ctx.createBuffer(1, y.length, SR_VOZ);
        b.copyToChannel(y, 0);
        return b;
    }
    // Las frases del robot en la música generada dependen del momento; las demás se reutilizan.
    function preparar(e) {
        if (e.buf) return;
        e.buf = true;
        const ac = acordes[e.cancion], q = quien, clave = `${q} ${e.clave}`;
        let p;
        if (q === 'robot' && ac) {
            const c = sesion.canciones[e.cancion], s0 = c.entrada + (e.t - c.t0) * c.tempo;
            p = frase(e.clave, s => { const a = ac[limitar(Math.floor(fase(c.golpes, s0 + s) / 4), 0, ac.length - 1)], tono = c.receta.tono; return notasDeVoz(e.clave, a).map(n => n + tono); });
        } else { p = fijas.get(clave) || frase(e.clave); fijas.set(clave, p); p.catch(() => fijas.delete(clave)); }
        p.then(b => { e.buf = b; }, () => { e.buf = null; });
    }

    function montar() {
        if (mz.voz) return;
        mz.voz = mz.ctx.createGain();
        mz.voz.gain.value = VOZ.nivel;
        mz.voz.connect(mz.salida);
        // Escucha la música antes de apartarla.
        sonda = mz.ctx.createAnalyser();
        sonda.fftSize = 1024;
        sonda.smoothingTimeConstant = 0;
        espectro = new Float32Array(sonda.frequencyBinCount);
        mz.platos.forEach(p => p.vol.connect(sonda));
        // Un poco de sala, para que no suene pegada al oído.
        for (const [s, g, lado] of [[0.037, 0.14, -0.6], [0.071, 0.08, 0.6]]) {
            const d = mz.ctx.createDelay(0.2), v = mz.ctx.createGain(), p = mz.ctx.createStereoPanner ? mz.ctx.createStereoPanner() : mz.ctx.createGain();
            d.delayTime.value = s; v.gain.value = g; if (p.pan) p.pan.value = lado;
            mz.voz.connect(d).connect(v).connect(p).connect(mz.salida);
        }
    }
    // Potencia de la música donde se entiende la voz, promediada en los últimos segundos.
    function medir() {
        sonda.getFloatFrequencyData(espectro);
        const hz = mz.ctx.sampleRate / sonda.fftSize;
        let p = 0;
        for (let i = Math.ceil(500 / hz); i * hz < 4000; i++) p += 10 ** (espectro[i] / 10);
        p *= 2 / 0.305;                                  // 0,305 es lo que se lleva la ventana del analizador
        fuerza = fuerza ? fuerza * 0.85 + p * 0.15 : p;
    }
    const apartar = () => fuerza ? limitar(VOZ.presencia * VOZ.nivel / (VOZ.margen * Math.sqrt(fuerza)), ...VOZ.musica) : VOZ.musica[1];
    function suena(b, cuando, dur, golpe = 0) {
        for (const [k, g] of golpe ? [[0, 1], [1, 0.3], [2, 0.17], [3, 0.08]] : [[0, 1]]) {
            const s = mz.ctx.createBufferSource(), v = mz.ctx.createGain();
            s.buffer = b; v.gain.value = g;
            s.connect(v).connect(mz.voz);
            s.start(cuando + k * golpe);
            s.desde = cuando + k * golpe;
            sonando.push(s);
            s.onended = () => { sonando = sonando.filter(x => x !== s); };
        }
        // La música se aparta mientras habla.
        const m = mz.musica.gain;
        m.cancelScheduledValues(Math.max(mz.ctx.currentTime, cuando - 0.12));
        m.setTargetAtTime(apartar(), Math.max(mz.ctx.currentTime, cuando - 0.12), 0.06);
        m.setTargetAtTime(1, cuando + dur + 0.15, 0.26);
    }
    function callar() {
        prueba?.();
        prueba = null;
        for (const s of sonando) { s.onended = null; try { s.stop(); } catch { /* aún no había empezado */ } }
        sonando = [];
        if (!mz.ctx || !mz.musica) return;
        mz.musica.gain.cancelScheduledValues(mz.ctx.currentTime);
        mz.musica.gain.setTargetAtTime(1, mz.ctx.currentTime, 0.1);
    }

    return {
        cargar, callar,
        get guion() { return guion; },
        // Con la voz apagada se llama con modo 'no': no hay guion y no se dice nada.
        empezar(s, ratos, metas, modo, q) {
            callar();
            quien = q; sesion = s; antes = null; fuerza = 0; fijas.clear();
            guion = modo === 'justo' || modo === 'todo' ? guionDeVoz(s, ratos, metas, modo, frasesDe(q)) : [];
            acordes = guion.length && q === 'robot' ? s.canciones.map(c => c.receta ? compositor.armonizar(c.receta) : null) : [];
            if (!guion.length) return;
            montar();
            cargar(q).catch(() => { });
        },
        acabar() { callar(); guion = []; antes = null; },
        // t: segundo de la sesión que se oye ahora. Se llama varias veces por segundo mientras suena la música.
        tic(t) {
            if (!guion.length) return;
            const ahora = mz.ctx.currentTime;
            medir();
            // Al saltar de canción, lo que estaba a punto de decirse ya no viene a cuento.
            if (antes && Math.abs(t - antes.t - (ahora - antes.ahora)) > 1) { callar(); guion.forEach(e => { e.dicha = false; }); }
            antes = { t, ahora };
            for (const e of guion) {
                const falta = e.t - t;
                if (falta > VOZ.taller) break;
                if (falta < -0.25 || e.dicha) continue;
                preparar(e);
                if (falta > VOZ.antes || !(e.buf instanceof AudioBuffer)) continue;
                e.dicha = true;
                const c = sesion.canciones[e.cancion];
                suena(e.buf, Math.max(ahora + 0.02, ahora + falta), e.dur, e.clave.startsWith('arriba') ? 30 / (cadencia(c) * c.tempo) : 0);
                e.buf = null;
            }
        },
        // Una muestra para elegir: subir la carga y la cuenta atrás. Termina cuando acaba de sonar o la callan.
        async probar(q) {
            mz.preparar();
            mz.ctx.resume();
            montar();
            callar();
            fuerza = 0;
            quien = q;
            let callada = false;
            const fin = new Promise(f => { prueba = () => { callada = true; f(); }; });
            const claves = ['carga1', 'tres1', 'dos1', 'uno1', 'arriba1'], bs = [];
            for (const k of claves) {
                bs.push(await frase(k));
                if (callada) return;
            }
            const ini = mz.ctx.currentTime + 0.1;
            claves.forEach((k, i) => suena(bs[i], ini + (i ? bs[0].duration + 0.1 + (i - 1) * 0.8 : 0), bs[i].duration, i === 4 ? 0.4 : 0));
            // El último eco es lo último que se oye.
            const s = sonando.at(-1), quitar = s.onended, acabar = prueba;
            s.onended = () => { quitar(); acabar(); };
            await fin;
        }
    };
}

if (typeof module !== 'undefined') module.exports = { guionDeVoz, frasesDe, crearRobot, notasDeVoz, ACORDE_FIJO, VOZ, SR_VOZ };
