// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Análisis de una canción: pulso (BPM y posición de cada golpe) y curva de energía.
// Todo vive dentro de una única función sin dependencias para poder ejecutarla
// igual en la página, en un Web Worker (vía toString) y en Node (pruebas).

function crearAnalizador() {
    const SALTO = 128;
    const VENTANA = 512;
    const BPM_MIN = 55;
    const BPM_MAX = 210;

    function fft(re, im) {
        const n = re.length;
        for (let i = 1, j = 0; i < n; i++) {
            let bit = n >> 1;
            for (; j & bit; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                let t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (let len = 2; len <= n; len <<= 1) {
            const ang = -2 * Math.PI / len;
            const wr = Math.cos(ang), wi = Math.sin(ang);
            for (let i = 0; i < n; i += len) {
                let cr = 1, ci = 0;
                for (let k = 0; k < len / 2; k++) {
                    const a = i + k, b = a + len / 2;
                    const xr = re[b] * cr - im[b] * ci;
                    const xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    const nr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr; cr = nr;
                }
            }
        }
    }

    // Envolvente de ataques: cuánto sube la energía, banda a banda, en cada instante.
    function ataques(x, sr) {
        const bandas = 28;
        const n = Math.max(0, Math.floor((x.length - VENTANA) / SALTO));
        const hann = Float32Array.from({ length: VENTANA }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / VENTANA));
        const mel = f => 2595 * Math.log10(1 + f / 700);
        const inv = m => 700 * (10 ** (m / 2595) - 1);
        const m0 = mel(30), m1 = mel(sr / 2 * 0.95);
        const lim = Array.from({ length: bandas + 1 }, (_, b) =>
            Math.round(inv(m0 + (m1 - m0) * b / bandas) * VENTANA / sr));
        const env = new Float32Array(n);
        let ant = new Float32Array(bandas), act = new Float32Array(bandas);
        const re = new Float32Array(VENTANA), im = new Float32Array(VENTANA);
        for (let t = 0; t < n; t++) {
            for (let i = 0; i < VENTANA; i++) { re[i] = x[t * SALTO + i] * hann[i]; im[i] = 0; }
            fft(re, im);
            let flujo = 0;
            for (let b = 0; b < bandas; b++) {
                const desde = lim[b], hasta = Math.max(lim[b + 1], desde + 1);
                let s = 0;
                for (let k = desde; k < hasta; k++) s += Math.hypot(re[k], im[k]);
                act[b] = Math.log(1 + 20 * s / (hasta - desde));
                if (t > 0) flujo += Math.max(0, act[b] - ant[b]) * (b < 4 ? 1.8 : 1);
            }
            env[t] = flujo;
            [ant, act] = [act, ant];
        }
        // Se resta la media local y se normaliza por la dispersión local, para que
        // un pasaje suave marque el pulso igual que uno a todo volumen.
        const fps = sr / SALTO;
        const r = Math.round(fps * 0.4), R = Math.round(fps * 4);
        const suma = new Float64Array(n + 1), suma2 = new Float64Array(n + 1);
        for (let t = 0; t < n; t++) { suma[t + 1] = suma[t] + env[t]; suma2[t + 1] = suma2[t] + env[t] * env[t]; }
        let total = 0;
        for (let t = 0; t < n; t++) total += env[t];
        const piso = total / Math.max(1, n) * 0.35 + 1e-6;
        const sal = new Float32Array(n);
        for (let t = 0; t < n; t++) {
            const a = Math.max(0, t - r), b = Math.min(n, t + r + 1);
            const A = Math.max(0, t - R), B = Math.min(n, t + R + 1);
            const media = (suma[b] - suma[a]) / (b - a);
            const mg = (suma[B] - suma[A]) / (B - A);
            const desv = Math.sqrt(Math.max(0, (suma2[B] - suma2[A]) / (B - A) - mg * mg));
            sal[t] = Math.min(6, Math.max(0, env[t] - media) / (desv + piso));
        }
        return { env: sal, fps };
    }

    // Autocorrelación normalizada de un trozo de la envolvente.
    function autocorr(env, desde, hasta, maxLag) {
        const n = hasta - desde;
        let media = 0;
        for (let i = desde; i < hasta; i++) media += env[i];
        media /= n;
        const ac = new Float32Array(maxLag + 2);
        for (let lag = 0; lag <= maxLag + 1; lag++) {
            let s = 0;
            for (let i = desde; i < hasta - lag; i++) s += (env[i] - media) * (env[i + lag] - media);
            ac[lag] = s / Math.max(1, n - lag);
        }
        const c0 = ac[0] || 1;
        for (let i = 0; i < ac.length; i++) ac[i] /= c0;
        return ac;
    }

    const interp = (a, p) => {
        const i = Math.floor(p);
        return i < 0 || i + 1 >= a.length ? 0 : a[i] + (a[i + 1] - a[i]) * (p - i);
    };

    // Puntúa cada tempo por cuántos múltiplos de su periodo aparecen en la autocorrelación.
    function puntuar(ac, fps) {
        const lista = [];
        for (let bpm = BPM_MIN; bpm <= BPM_MAX; bpm += 0.5) {
            const p = fps * 60 / bpm;
            let s = 0, w = 0;
            for (let k = 1; k <= 8; k++) {
                if (p * k > ac.length - 2) break;
                const peso = k === 1 ? 1 : k % 2 ? 0.45 : 0.8;
                s += peso * interp(ac, p * k); w += peso;
            }
            const previo = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
            lista.push({ bpm, v: Math.max(0, s / w) * previo });
        }
        return lista;
    }

    // Tempo dominante de la canción, y qué parte de ella lo mantiene.
    function tempo(env, fps) {
        const maxLag = Math.ceil(fps * 60 / BPM_MIN * 4);
        const largo = Math.round(fps * 16), paso = Math.round(fps * 6);
        const tramos = [];
        for (let a = 0; a + largo <= env.length; a += paso) tramos.push([a, a + largo]);
        if (!tramos.length) tramos.push([0, env.length]);
        const lags = Math.min(maxLag, Math.floor((tramos[0][1] - tramos[0][0]) * 0.7));
        const suma = [];
        const locales = [];
        for (const [a, b] of tramos) {
            const p = puntuar(autocorr(env, a, b, lags), fps);
            let mejor = p[0];
            p.forEach((q, i) => {
                if (q.v > mejor.v) mejor = q;
                suma[i] = suma[i] || { bpm: q.bpm, v: 0 };
                suma[i].v += q.v;
            });
            if (mejor.v > 0.04) locales.push(mejor.bpm);
        }
        let g = suma[0];
        suma.forEach(q => { if (q.v > g.v) g = q; });
        // Una octava arriba o abajo cuenta como el mismo pulso.
        const igual = b => Math.min(...[0.5, 1, 2].map(k => Math.abs(b * k / g.bpm - 1))) < 0.04;
        const estable = locales.length ? locales.filter(igual).length / tramos.length : 0;
        return { bpm: g.bpm, fuerza: g.v / tramos.length, estable };
    }

    // Seguimiento del pulso por programación dinámica (Ellis, 2007): elige la cadena
    // de golpes que mejor cae sobre los ataques sin apartarse del periodo.
    function seguir(env, fps, bpm, rigidez) {
        const n = env.length, p = fps * 60 / bpm;
        const punt = new Float32Array(n), prev = new Int32Array(n).fill(-1);
        const a = Math.round(p * 0.5), b = Math.round(p * 2);
        const coste = new Float32Array(b + 1);
        for (let d = Math.max(1, a); d <= b; d++) coste[d] = rigidez * Math.log(d / p) ** 2;
        const suave = new Float32Array(n);
        for (let t = 0; t < n; t++) {
            suave[t] = 0.5 * env[t] + 0.25 * ((env[t - 1] || 0) + (env[t + 1] || 0));
        }
        for (let t = 0; t < n; t++) {
            let mejor = 0, de = -1;
            for (let d = Math.max(1, a); d <= b && t - d >= 0; d++) {
                const v = punt[t - d] - coste[d];
                if (v > mejor) { mejor = v; de = t - d; }
            }
            punt[t] = suave[t] + mejor;
            prev[t] = de;
        }
        let fin = Math.max(0, n - Math.round(p));
        for (let t = fin; t < n; t++) if (punt[t] > punt[fin]) fin = t;
        const golpes = [];
        for (let t = fin; t >= 0; t = prev[t]) golpes.push(t);
        return golpes.reverse();
    }

    // Suaviza cada golpe con sus vecinos (recta local) para quitar el escalón de 12 ms
    // de la rejilla sin perder las variaciones de un batería humano.
    function alisar(golpes, fps, sr) {
        const n = golpes.length, w = 8;
        // Centro de la ventana más el adelanto medido (8 ms) con que el flujo ve venir el ataque.
        const centro = VENTANA / 2 / sr + 0.008;
        return golpes.map((_, i) => {
            const a = Math.max(0, i - w), b = Math.min(n - 1, i + w);
            let sx = 0, sy = 0, sxx = 0, sxy = 0;
            const m = b - a + 1;
            for (let k = a; k <= b; k++) { const x = k - i; sx += x; sy += golpes[k]; sxx += x * x; sxy += x * golpes[k]; }
            const den = m * sxx - sx * sx;
            const pend = den ? (m * sxy - sx * sy) / den : 0;
            return (sy - pend * sx) / m / fps + centro;
        });
    }

    function pulso(env, fps, sr, bpm) {
        const crudos = seguir(env, fps, bpm, 120);
        const golpes = alisar(crudos, fps, sr);
        const dif = golpes.slice(1).map((g, i) => g - golpes[i]).sort((x, y) => x - y);
        const med = dif.length ? dif[dif.length >> 1] : 60 / bpm;
        // Media de los intervalos cercanos a la mediana: más fina que la mediana sola.
        const cerca = dif.filter(d => Math.abs(d / med - 1) < 0.04);
        const per = cerca.length ? cerca.reduce((s, d) => s + d, 0) / cerca.length : med;
        return { bpm: 60 / per, golpes };
    }

    // Energía por segundo entre 0 y 1, relativa a la propia canción. Promedia el volumen
    // total y el de los agudos: si solo contara el total, mandaría siempre el bombo.
    function energia(x, sr) {
        const n = Math.max(1, Math.floor(x.length / sr));
        const db = new Float32Array(n), mezcla = new Float32Array(n);
        for (let s = 0; s < n; s++) {
            let e = 0, h = 0;
            for (let i = s * sr; i < Math.min(x.length, (s + 1) * sr); i++) {
                const agudo = x[i] - 0.95 * (x[i - 1] || 0);
                e += x[i] * x[i]; h += agudo * agudo;
            }
            db[s] = 10 * Math.log10(e / sr + 1e-9);
            mezcla[s] = (db[s] + 10 * Math.log10(h / sr + 1e-9)) / 2;
        }
        const suave = mezcla.map((_, i) => {
            let s = 0, k = 0;
            for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s += mezcla[j]; k++; }
            return s / k;
        });
        const orden = Float32Array.from(suave).sort();
        const techo = orden[Math.floor(n * 0.95)];
        const suelo = Math.min(techo - 8, Math.max(techo - 30, orden[Math.floor(n * 0.05)]));
        const alto = Float32Array.from(db).sort()[Math.floor(n * 0.95)];
        return {
            curva: Array.from(suave, v => Math.max(0, Math.min(1, (v - suelo) / (techo - suelo)))),
            nivel: alto,
            // Viveza absoluta, para comparar canciones entre sí.
            viveza: orden[Math.floor(n * 0.6)],
            // Primer y último segundo con sonido real, para no fundir sobre silencio.
            inicio: Math.max(0, db.findIndex(v => v > alto - 35)),
            fin: n - Math.max(0, Array.from(db).reverse().findIndex(v => v > alto - 30))
        };
    }

    function analizar(x, sr) {
        const { env, fps } = ataques(x, sr);
        const t = tempo(env, fps);
        const p = pulso(env, fps, sr, t.bpm);
        return { ...p, estable: t.estable, fuerza: t.fuerza, energia: energia(x, sr), env, fps, sr };
    }

    return { analizar, pulso };
}

if (typeof module !== 'undefined') module.exports = { crearAnalizador };
