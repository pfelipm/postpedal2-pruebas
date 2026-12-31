// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Compositor: escribe y sintetiza música para un guion de entrenamiento ya decidido.
// No usa grabaciones ni IA: una receta (partes, tempo, melodía, variantes) se convierte en notas y las
// notas en sonido, por bloques pequeños para gastar poca memoria. Sin dependencias, apta para un Worker.

function crearCompositor() {
    const SR = 48000, BLOQUE = 512, TAU = 2 * Math.PI;

    let semilla = 1, tono = 0;
    const azar = () => { semilla ^= semilla << 13; semilla ^= semilla >>> 17; semilla ^= semilla << 5; return (semilla >>> 0) / 4294967296; };
    const ruido = () => azar() * 2 - 1;
    const hz = m => 440 * 2 ** ((m + tono - 69) / 12);
    const entre = (v, a, b) => v < a ? a : v > b ? b : v;
    const mezcla = (a, b, x) => a + (b - a) * entre(x, 0, 1);

    // --- Piezas básicas ---

    class Filtro {
        constructor(fc = 1000, q = 0.7) { this.a = this.b = 0; this.set(fc, q); }
        set(fc, q = this.q) {
            const g = Math.tan(Math.PI * entre(fc, 20, SR * 0.45) / SR);
            this.q = q; this.k = 1 / q;
            this.a1 = 1 / (1 + g * (g + this.k)); this.a2 = g * this.a1; this.a3 = g * this.a2;
        }
        paso(x) {
            const v3 = x - this.b, v1 = this.a1 * this.a + this.a2 * v3, v2 = this.b + this.a2 * this.a + this.a3 * v3;
            this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b;
            this.banda = v1; this.alto = x - this.k * v1 - v2;
            return v2;
        }
        pa(x) { this.paso(x); return this.alto; }
        pb(x) { this.paso(x); return this.banda * this.k; }
    }

    // Diente de sierra sin el siseo digital de los agudos (PolyBLEP).
    const sierra = (p, d) => {
        let s = 2 * p - 1;
        if (p < d) { const t = p / d; s -= t + t - t * t - 1; }
        else if (p > 1 - d) { const t = (p - 1) / d; s -= t * t + t + t + 1; }
        return s;
    };

    // --- Instrumentos: cada uno devuelve f(k, i, B), la muestra k de la nota escrita en la posición i ---

    function bombo(vol, blando) {
        let f = 0;
        const n = SR * 0.34 | 0, lp = new Filtro(blando ? 240 : 9000, 0.6);
        return [n, (k, i, B) => {
            const t = k / SR;
            f += (47 + 105 * Math.exp(-t * 36) + (blando ? 0 : 900 * Math.exp(-t * 320))) / SR;
            const x = Math.tanh(1.9 * Math.sin(TAU * f) * Math.exp(-t * 6.5)) * Math.min(1, (n - k) / 900);
            B.bombo[i] += vol * lp.paso(x);
        }];
    }

    function caja(vol, grande) {
        const n = SR * (grande ? 0.42 : 0.26) | 0, bpL = new Filtro(2100, 0.6), bpR = new Filtro(2500, 0.6), cae = grande ? 9 : 15;
        return [n, (k, i, B) => {
            const t = k / SR, c = (Math.sin(TAU * 188 * t) + 0.6 * Math.sin(TAU * 331 * t)) * Math.exp(-t * 24) * 0.55;
            const e = Math.exp(-t * cae) * Math.min(1, (n - k) / 500);
            const l = Math.tanh(1.5 * (c + bpL.pb(ruido()) * e * 1.5)) * vol, r = Math.tanh(1.5 * (c + bpR.pb(ruido()) * e * 1.5)) * vol;
            B.percL[i] += l; B.percR[i] += r;
            const s = grande ? 0.3 : 0.14;
            B.revL[i] += l * s; B.revR[i] += r * s;
        }];
    }

    function palmas(vol) {
        const n = SR * 0.24 | 0, a = new Filtro(1350, 1.1), b = new Filtro(1550, 1.1);
        return [n, (k, i, B) => {
            const t = k / SR, e = t < 0.024 ? Math.exp(-(t % 0.012) * 190) : Math.exp(-(t - 0.024) * 19);
            const l = a.pb(ruido()) * e * vol, r = b.pb(ruido()) * e * vol;
            B.percL[i] += l; B.percR[i] += r; B.revL[i] += l * 0.25; B.revR[i] += r * 0.25;
        }];
    }

    function plato(vol, cae, fc, pan = 0, rev = 0.05) {
        const n = Math.min(SR * 4, SR * 6 / cae) | 0, a = new Filtro(fc, 0.8), b = new Filtro(fc * 1.07, 0.8);
        const gl = vol * Math.cos((pan + 1) * Math.PI / 4), gr = vol * Math.sin((pan + 1) * Math.PI / 4);
        return [n, (k, i, B) => {
            const t = k / SR, e = Math.exp(-t * cae) * Math.min(1, (n - k) / 400);
            const m = 0.22 * (Math.sin(TAU * 5231 * t + 2 * Math.sin(TAU * 3517 * t)) + Math.sin(TAU * 7919 * t));
            const l = (a.pa(ruido()) * 1.3 + m) * e * gl, r = (b.pa(ruido()) * 1.3 + m) * e * gr;
            B.percL[i] += l; B.percR[i] += r; B.revL[i] += l * rev; B.revR[i] += r * rev;
        }];
    }

    function timbal(vol, f0, pan) {
        let f = 0;
        const n = SR * 0.5 | 0;
        return [n, (k, i, B) => {
            const t = k / SR;
            f += f0 * (1 + 0.7 * Math.exp(-t * 28)) / SR;
            const x = Math.tanh(1.6 * Math.sin(TAU * f)) * Math.exp(-t * 7.5) * Math.min(1, (n - k) / 500) * vol;
            const l = x * (1 - pan) * 0.7, r = x * (1 + pan) * 0.7;
            B.percL[i] += l; B.percR[i] += r; B.revL[i] += l * 0.22; B.revR[i] += r * 0.22;
        }];
    }

    // Ruido que sube barriendo el espectro, para anunciar los cambios.
    function subida(n, vol) {
        const a = new Filtro(400, 1.6), b = new Filtro(400, 1.6);
        return [n, (k, i, B) => {
            const x = k / n;
            if (k % 64 === 0) { const f = 350 * 24 ** x; a.set(f); b.set(f * 1.08); }
            const e = x ** 2.4 * vol * Math.min(1, (n - k) / 300), l = a.pb(ruido()) * e, r = b.pb(ruido()) * e;
            B.fxL[i] += l; B.fxR[i] += r; B.revL[i] += l * 0.2; B.revR[i] += r * 0.2;
        }];
    }

    function impacto(vol) {
        let f = 0;
        const n = SR * 2.2 | 0;
        return [n, (k, i, B) => {
            const t = k / SR;
            f += (34 + 60 * Math.exp(-t * 3.2)) / SR;
            const x = Math.sin(TAU * f) * Math.exp(-t * 1.9) * Math.min(1, k / 200, (n - k) / 2000) * vol;
            B.fxL[i] += x; B.fxR[i] += x;
        }];
    }

    function bajo(nota, n, vol, brillo) {
        const d = hz(nota) / SR, lp = new Filtro(300, 1.3), largo = n + 900;
        let p = azar(), q = azar(), s = 0;
        return [largo, (k, i, B) => {
            p += d * 1.003; p -= p | 0; q += d * 0.997; q -= q | 0; s += d;
            if (k % 32 === 0) lp.set(140 + brillo * (0.25 + 0.75 * Math.exp(-k / SR * 11)));
            const e = Math.min(1, k / 90, (largo - k) / 900);
            B.bajo[i] += (Math.tanh(1.7 * lp.paso(sierra(p, d) + sierra(q, d))) * 0.55 + 0.6 * Math.sin(TAU * s)) * e * vol;
        }];
    }

    function colchon(nota, n, vol) {
        const V = [-0.11, -0.065, -0.02, 0.025, 0.07, 0.115].map(c => ({ d: hz(nota + c) / SR, p: azar() }));
        const at = SR * 0.35, largo = n + SR * 0.9 | 0;
        return [largo, (k, i, B) => {
            let l = 0, r = 0;
            for (let j = 0; j < 6; j++) {
                const v = V[j];
                v.p += v.d; if (v.p >= 1) v.p -= 1;
                const s = sierra(v.p, v.d);
                if (j & 1) { l += s; r += s * 0.3; } else { r += s; l += s * 0.3; }
            }
            const e = Math.min(1, k / at, (largo - k) / (SR * 0.9)) * vol;
            B.padL[i] += l * e; B.padR[i] += r * e;
        }];
    }

    function punteo(nota, vol, brillo, pan) {
        const d = hz(nota) / SR, n = SR * 0.3 | 0, lp = new Filtro(800, 1.8), gl = vol * (1 - pan) * 0.7, gr = vol * (1 + pan) * 0.7;
        let p = azar(), q = azar();
        return [n, (k, i, B) => {
            p += d; if (p >= 1) p -= 1;
            q += d * 2.004; if (q >= 1) q -= 1;
            if (k % 32 === 0) lp.set(200 + brillo * Math.exp(-k / SR * 16));
            const x = lp.paso(sierra(p, d) + 0.4 * sierra(q, d * 2)) * Math.exp(-k / SR * 9) * Math.min(1, k / 40, (n - k) / 400);
            B.musL[i] += x * gl; B.musR[i] += x * gr; B.delL[i] += x * gl * 0.42; B.delR[i] += x * gr * 0.42; B.revL[i] += x * gl * 0.2; B.revR[i] += x * gr * 0.2;
        }];
    }

    function solista(nota, desde, n, vol) {
        const V = [-0.09, 0, 0.09].map(() => azar()), largo = n + 5000 | 0, lp = new Filtro(4600, 0.9), lp2 = new Filtro(4800, 0.9);
        return [largo, (k, i, B) => {
            const t = k / SR, m = nota + (desde - nota) * Math.exp(-t * 42) + 0.11 * Math.sin(TAU * 5.4 * t) * Math.min(1, t * 1.6);
            const d = hz(m) / SR;
            let l = 0, r = 0;
            for (let j = 0; j < 3; j++) {
                const dd = d * (1 + (j - 1) * 0.0052);
                V[j] += dd; if (V[j] >= 1) V[j] -= 1;
                const s = sierra(V[j], dd);
                l += s * (j === 2 ? 0.45 : 1); r += s * (j === 0 ? 0.45 : 1);
            }
            const e = Math.min(1, k / 260, (largo - k) / 5000) * vol;
            l = lp.paso(l) * e; r = lp2.paso(r) * e;
            B.musL[i] += l; B.musR[i] += r; B.delL[i] += l * 0.3; B.delR[i] += r * 0.3; B.revL[i] += l * 0.32; B.revR[i] += r * 0.32;
        }];
    }

    // Cuerda pulsada (Karplus-Strong). Con púa repetida y distorsión da el trémolo del postrock.
    function cuerda({ nota, n, pua = 0, vol, pan = 0, dist = 0, brillo = 0.5, crece = 1, rev = 0.3, eco = 0.2 }) {
        const N = SR / hz(nota) - 0.5, tam = Math.ceil(N) + 2, lin = new Float32Array(tam);
        const largo = n + SR * (dist ? 0.12 : 1.2) | 0, cola = largo - n;
        const hp = new Filtro(dist ? 150 : 90, 0.7), c1 = new Filtro(6500, 0.7), c2 = new Filtro(4900, 0.8), cuerpo = new Filtro(900, 0.8);
        const gl = vol * Math.cos((pan + 1) * Math.PI / 4), gr = vol * Math.sin((pan + 1) * Math.PI / 4);
        const mantiene = dist ? 0.996 : 0.9975;
        let w = 0, ant = 0, exc = 0, fexc = 0, fuerza = 1, prox = 0;
        return [largo, (k, i, B) => {
            if (k === prox && k < n) { exc = tam; fuerza = 0.8 + 0.2 * azar(); prox = pua ? prox + Math.round(pua * (1 + 0.012 * ruido())) : -1; }
            let x = 0;
            if (exc > 0) { exc--; fexc += brillo * (ruido() - fexc); x = fexc * fuerza * (dist ? 0.5 : 0.9); }
            let r = w - N; if (r < 0) r += tam;
            const a = r | 0, y = lin[a] + (lin[a + 1 === tam ? 0 : a + 1] - lin[a]) * (r - a);
            const s = (y + ant) * 0.5 * mantiene; ant = y;
            lin[w] = s + x; if (++w === tam) w = 0;
            let z = hp.pa(s);
            if (dist) z = c2.paso(Math.tanh(1.8 * c1.paso(Math.tanh(dist * (z + 0.8 * cuerpo.pb(z)))))) * 0.6;
            z *= Math.min(1, (largo - k) / cola) * (crece === 1 ? 1 : mezcla(crece, 1, k / n));
            const l = z * gl, q = z * gr;
            B.gtrL[i] += l; B.gtrR[i] += q; B.revL[i] += l * rev; B.revR[i] += q * rev; B.delL[i] += l * eco; B.delR[i] += q * eco;
        }];
    }

    // --- Efectos comunes ---

    function reverberacion(seg) {
        const L = [1837, 2099, 2447, 2729, 3089, 3449, 3821, 4159].map(n => new Float32Array(n)), P = new Int32Array(8), D = new Float32Array(8), v = new Float32Array(8);
        const G = L.map(b => 10 ** (-3 * b.length / SR / seg)), pre = new Float32Array(1200 * 2), hl = new Filtro(230, 0.7), hr = new Filtro(230, 0.7);
        let q = 0;
        return (il, ir, o) => {
            const a = pre[q], b = pre[q + 1];
            pre[q] = hl.pa(il); pre[q + 1] = hr.pa(ir); q = (q + 2) % pre.length;
            let s = 0;
            for (let j = 0; j < 8; j++) { const y = L[j][P[j]]; D[j] += 0.42 * (y - D[j]); v[j] = D[j] * G[j]; s += v[j]; }
            s *= 0.25;
            for (let j = 0; j < 8; j++) { L[j][P[j]] = (j & 1 ? b : a) + v[j] - s; if (++P[j] === L[j].length) P[j] = 0; }
            o[0] = (v[0] + v[2] - v[4] + v[6]) * 0.6; o[1] = (v[1] + v[3] - v[5] + v[7]) * 0.6;
        };
    }

    // --- Material musical (escrito en mi menor; cada pieza lo transporta) ---

    const ACORDES = {
        Em: { v: [52, 59, 62, 67], b: 28 }, C: { v: [48, 55, 59, 64], b: 36 }, G: { v: [50, 55, 59, 62], b: 31 },
        D: { v: [50, 57, 62, 66], b: 38 }, Am: { v: [52, 57, 60, 64], b: 33 }, Bm: { v: [50, 54, 59, 62], b: 35 }
    };
    // Cada motivo: vuelta de acordes (dos compases cada uno), vuelta «alzada» para el clímax
    // y melodía de ocho compases en forma [pulso, duración, nota].
    const MOTIVOS = [
        { vuelta: ['Em', 'C', 'G', 'D'], alzada: ['C', 'D', 'Em', 'G'], mel: [[0, 3, 71], [3, 1, 74], [4, 3, 76], [7, 1, 74], [8, 3, 76], [11, 1, 74], [12, 2, 72], [14, 2, 71], [16, 3, 74], [19, 1, 76], [20, 3, 79], [23, 1, 78], [24, 3, 81], [27, 1, 79], [28, 2, 78], [30, 2, 74]] },
        { vuelta: ['C', 'G', 'D', 'Em'], alzada: ['Am', 'C', 'G', 'D'], mel: [[0, 1.5, 76], [1.5, 0.5, 74], [2, 2, 71], [4, 3, 72], [7, 1, 74], [8, 3, 74], [11, 1, 71], [12, 2, 71], [14, 2, 74], [16, 3, 78], [19, 1, 76], [20, 2, 74], [22, 2, 69], [24, 4, 71], [28, 2, 76], [30, 1, 78], [31, 1, 79]] },
        { vuelta: ['Em', 'Bm', 'C', 'D'], alzada: ['G', 'D', 'C', 'Em'], mel: [[0, 1.5, 76], [1.5, 1.5, 79], [3, 1, 78], [4, 3, 76], [7, 1, 71], [8, 1.5, 74], [9.5, 1.5, 78], [11, 1, 76], [12, 4, 74], [16, 1.5, 72], [17.5, 1.5, 76], [19, 1, 78], [20, 3, 79], [23, 1, 76], [24, 3, 78], [27, 1, 81], [28, 4, 78]] },
        { vuelta: ['Am', 'C', 'G', 'D'], alzada: ['C', 'Em', 'D', 'G'], mel: [[0, 3, 69], [3, 1, 71], [4, 2, 72], [6, 2, 76], [8, 3, 79], [11, 1, 78], [12, 4, 76], [16, 3, 74], [19, 1, 76], [20, 2, 74], [22, 2, 71], [24, 3, 69], [27, 1, 71], [28, 2, 74], [30, 2, 78]] },
        { vuelta: ['Em', 'D', 'C', 'D'], alzada: ['C', 'D', 'Am', 'Em'], mel: [[0, 1, 71], [1, 1, 76], [2, 1.5, 79], [3.5, 0.5, 78], [4, 3, 76], [7, 1, 74], [8, 1, 69], [9, 1, 74], [10, 1.5, 78], [11.5, 0.5, 76], [12, 4, 74], [16, 1, 67], [17, 1, 72], [18, 1.5, 76], [19.5, 0.5, 74], [20, 3, 71], [23, 1, 72], [24, 3, 74], [27, 1, 76], [28, 2, 78], [30, 2, 81]] },
        { vuelta: ['G', 'D', 'Em', 'C'], alzada: ['C', 'D', 'Em', 'G'], mel: [[0, 3, 71], [3, 1, 74], [4, 3, 79], [7, 1, 78], [8, 3, 78], [11, 1, 76], [12, 4, 74], [16, 3, 76], [19, 1, 78], [20, 2, 79], [22, 2, 83], [24, 3, 79], [27, 1, 78], [28, 4, 76]] }
    ];
    const ESCALA = [0, 2, 3, 5, 7, 8, 10];     // mi menor natural
    const grado = (m, pasos) => {              // sube o baja por la escala
        let i = ESCALA.indexOf((m - 64 + 120) % 12), o = Math.floor((m - 64) / 12);
        i += pasos; o += Math.floor(i / 7); i = (i + 70) % 7;
        return 64 + o * 12 + ESCALA[i];
    };

    // ¿Queda la nota un semitono por encima de alguna del acorde? (La fundamental se perdona.)
    const choca = (m, { v, b }) => (m - b + 120) % 12 !== 0 && [...v, b].some(x => (m - x + 120) % 12 === 1);
    // Segunda voz: una tercera por encima, o la siguiente nota de la escala que no choque.
    const segunda = (m, ac) => grado(m, [2, 3, 4, 5].find(k => !choca(grado(m, k), ac)) || 2);

    const ARPEGIOS = [
        { m: [0, 2, 3, 1, 3, 2], acento: 3, alto: k => k % 12 > 8 },
        { m: [0, 1, 2, 3, 2, 1], acento: 3, alto: k => k % 24 > 17 },
        { m: [3, 2, 1, 0], acento: 4, alto: k => k % 16 > 11 },
        { m: [0, 3, 1, 3, 2, 3], acento: 2, alto: k => k % 12 > 5 }
    ];
    // Bajos: [posición, octava, duración] dentro de cuatro unidades.
    const BAJOS = [
        [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map(p => [p, p % 2 === 1.5 ? 12 : 0, 0.42]),
        [0, 1, 2, 3].flatMap(b => [[b, 0, 0.4], [b + 0.5, 0, 0.2], [b + 0.75, b === 3 ? 12 : 0, 0.2]]),
        [[0, 0, 0.3], [0.5, 0, 0.42], [1.5, 0, 0.42], [2.5, 0, 0.42], [3.5, 0, 0.3], [3.75, 12, 0.2]],
        [[0, 0, 0.6], [0.75, 0, 0.6], [1.5, 0, 0.42], [2, 0, 0.6], [2.75, 0, 0.6], [3.5, 12, 0.42]]
    ];

    // Carácter de cada tipo de parte: volumen, corte del filtro del colchón y bombeo.
    const TIPOS = {
        arranque: { vol: [1.05, 0.95], corte: x => mezcla(480, 1300, x), bombeo: 0.15, pad: [0.35, 0.8] },
        subida: { vol: [0.66, 0.86], corte: x => 800 * 6 ** x, bombeo: 0.55, pad: [0.8, 0.8] },
        rodar: { vol: [0.8, 0.84], corte: x => 3000 + 1400 * Math.sin(x * 9), bombeo: 0.55, pad: [0.85, 0.85] },
        ataque: { vol: [0.84, 0.88], corte: () => 5200, bombeo: 0.62, pad: [1, 1], fuerte: true },
        respiro: { vol: [0.85, 0.75], corte: x => mezcla(1300, 700, x), bombeo: 0.12, pad: [0.9, 0.9] },
        remonte: { vol: [0.6, 0.86], corte: x => 600 * 9 ** x, bombeo: 0.4, pad: [0.8, 0.8] },
        final: { vol: [0.84, 0.94], corte: () => 6500, bombeo: 0.5, pad: [1, 1], fuerte: true },
        flotar: { vol: [0.95, 0.85], corte: x => mezcla(1500, 900, x), bombeo: 0.15, pad: [0.85, 0.8] },
        salida: { vol: [0.85, 0.7], corte: x => mezcla(3500, 300, x), bombeo: 0.1, pad: [0.8, 0.5] }
    };

    const PREVIO_PIEZA = 4;    // silencio inicial: el mezclador lo usa para cuadrar la entrada
    const COLA = 4;

    // La pieza original, que sirve de referencia de estilo.
    const ORIGINAL = {
        nombre: 'Se fue la luz y seguimos', motivo: 0, tono: 0, pedal: 2, semilla: 7, arpegio: 0, bajo: 0, bateria: 0, solista: 0, intro: 0,
        partes: [
            { tipo: 'arranque', c: 24, bpm: [126, 126], esfuerzo: [58, 58] }, { tipo: 'subida', c: 40, bpm: [126, 130], esfuerzo: [64, 76] },
            { tipo: 'ataque', c: 32, bpm: [130, 130], esfuerzo: [86, 86] }, { tipo: 'respiro', c: 24, bpm: [126, 126], esfuerzo: [60, 60] },
            { tipo: 'remonte', c: 16, bpm: [126, 134], esfuerzo: [70, 80] }, { tipo: 'final', c: 32, bpm: [134, 134], esfuerzo: [93, 93] },
            { tipo: 'salida', c: 8, bpm: [134, 126], esfuerzo: [58, 58] }
        ]
    };

    // Tempo en un punto (0-1) de una parte. La salida frena en su primer tercio y luego se mantiene,
    // para que el fundido con la pieza siguiente se haga a tempo constante.
    const tempoEn = (g, x) => mezcla(g.bpm[0], g.bpm[1], g.tipo === 'salida' ? x * 3 : x);

    // Tiempos de una pieza sin sintetizarla: instante de cada pulso y tramos de esfuerzo.
    function planear({ partes, pedal }) {
        const T = [PREVIO_PIEZA], ini = [];
        for (const g of partes) {
            ini.push(T.length - 1);
            for (let p = 0, n = g.c * 4; p < n; p++) T.push(T[T.length - 1] + 60 / tempoEn(g, (p + 0.5) / n));
        }
        const pulsos = T.length - 1, tramos = [];
        partes.forEach((g, i) => {
            const n = g.c * 4, [e0, e1] = g.esfuerzo;
            // Un esfuerzo que cambia dentro de la parte se reparte en escalones de medio minuto o más.
            const k = Math.abs(e1 - e0) < 4 ? 1 : entre(Math.floor((T[ini[i] + n] - T[ini[i]]) / 28), 1, g.c / 4);
            for (let j = 0; j < k; j++) {
                const a = ini[i] + Math.round(j / k * g.c) * 4, b = ini[i] + Math.round((j + 1) / k * g.c) * 4;
                const r = p => tempoEn(g, (p - ini[i]) / n) / pedal;
                tramos.push({ parte: g.tipo, a: T[a], b: T[b], esfuerzo: Math.round(k > 1 ? mezcla(e0, e1, j / (k - 1)) : (e0 + e1) / 2), rpm: [r(a), r(b)] });
            }
        });
        return { T, ini, pulsos, tramos, dur: T[pulsos] + COLA };
    }

    // --- Partitura: convierte la receta en notas con su instante exacto ---

    // Acorde de cada compás. En el ataque final la armonía se alza a partir de la mitad.
    function armonizar({ partes, motivo }) {
        const M = MOTIVOS[motivo];
        return partes.flatMap(g => Array.from({ length: g.c }, (_, c) => ACORDES[(g.tipo === 'final' && c >= Math.max(8, g.c >> 4 << 3) ? M.alzada : M.vuelta)[c % 8 >> 1]]));
    }

    function escribir(rec, { T, ini, pulsos }) {
        const { partes, pedal } = rec, M = MOTIVOS[rec.motivo], arp = ARPEGIOS[rec.arpegio], lineaBajo = BAJOS[rec.bajo];
        const rapido = pedal === 1;                     // llano: un pulso por pedalada
        const sem = rapido ? 1 / 6 : 0.25;              // división de arpegios y trémolos
        const d8 = rapido ? 0.5 : 1;                    // los bajos van al doble de densidad en llano
        const seg = p => { const a = Math.min(p | 0, pulsos - 1); return T[a] + (p - a) * (T[a + 1] - T[a]); };
        const mu = p => Math.round(seg(p) * SR), largo = (p, d) => mu(p + d) - mu(p);
        const notas = [], golpesBombo = [];
        const poner = (p, [n, f]) => { if (p < pulsos) notas.push({ s: mu(p), n: Math.round(n), f }); };
        const bombea = (p, vol, blando) => { if (p < pulsos) { poner(p, bombo(vol, blando)); golpesBombo.push([mu(p), blando ? 0.25 : 1]); } };

        const armonia = armonizar(rec);
        const acorde = c => armonia[Math.min(c, armonia.length - 1)];

        const cantar = (desde, n, f, mel = M.mel) => mel.forEach(([p, d, m], i) => { if (p < n) f(desde + p, Math.min(d, n - p), m, i); });
        // En las repeticiones, algunas notas largas se adornan para que no suenen calcadas.
        const adornar = () => M.mel.flatMap(([p, d, m]) => d >= 3 && azar() < 0.4 ? [[p, d - 1, m], [p + d - 1, 0.5, grado(m, 1)], [p + d - 0.5, 0.5, m]] : [[p, d, m]]);
        const val = (v, x) => typeof v === 'function' ? v(x) : v;

        const arpegiar = (desde, hasta, vol, brillo) => {
            for (let k = 0, n = Math.round((hasta - desde) / sem); k < n; k++) {
                const p = desde + k * sem, x = k / n, v = acorde(p + 0.001 >> 2).v;
                poner(p, punteo(v[arp.m[k % arp.m.length]] + 12 + (arp.alto(k) ? 12 : 0), val(vol, x) * (k % arp.acento ? 0.62 : 1) * (0.92 + 0.16 * azar()), val(brillo, x), k & 1 ? 0.45 : -0.45));
            }
        };
        const bajear = (desde, hasta, vol, brillo) => {
            for (let u = desde; u < hasta; u += 4 * d8) for (const [q, o, d] of lineaBajo) {
                const p = u + q * d8; if (p >= hasta) continue;
                const x = (p - desde) / (hasta - desde);
                poner(p, bajo(acorde(p >> 2).b + o, largo(p, d * d8), val(vol, x) * (q % 1 ? 1 : 0.8), val(brillo, x)));
            }
        };
        const limpia = (desde, n, vol, mel) => cantar(desde, n, (p, d, m, i) => poner(p, cuerda({ nota: m, n: largo(p, d), vol: vol * 0.55, pan: i & 1 ? 0.35 : -0.35, brillo: 0.42, rev: 0.55, eco: 0.5 })), mel);
        const rasgueo = (desde, n, vol) => { for (let c = 0; c < n / 4; c++) [0, 1.5, 3].forEach((q, j) => { const p = desde + c * 4 + q; poner(p, cuerda({ nota: acorde(p >> 2).v[j], n: largo(p, 1.5), vol, pan: [-0.5, 0.5, 0][j], brillo: 0.3, rev: 0.5, eco: 0.35 })); }); };
        const latir = (desde, hasta, v0, v1) => { for (let p = desde; p < hasta; p += pedal) bombea(p, mezcla(v0, v1, (p - desde) / (hasta - desde)), true); };
        const redoble = (desde, hasta, v0, v1) => {
            for (let p = desde; p < hasta - 0.01;) {
                const x = (p - desde) / (hasta - desde);
                poner(p, caja(mezcla(v0, v1, x ** 1.4) * (p % 1 ? 0.75 : 1), false));
                p += (x < 0.5 ? 0.5 : 0.25) * d8;
            }
        };
        const tremolo = (desde, n, v0, v1, op = {}) => cantar(desde, n, (p, d, m) => {
            const v = mezcla(v0, v1, (p - desde) / n), pua = largo(p, sem);
            for (const pan of op.panes || [-0.8, 0.8]) poner(p, cuerda({ nota: (op.nota ? op.nota(m, acorde(p >> 2)) : m) + pan * 0.05, n: largo(p, d), pua, vol: v, pan, dist: op.dist || 9, brillo: 0.6, rev: 0.26, eco: 0.16 }));
        }, op.mel);

        // Batería completa. En llano el bombo puede romperse, pero la caja sigue marcando la pedalada.
        const ritmo = (desde, n, modo) => {
            const final = modo === 'final', suave = modo === 'rodar', roto = rapido && rec.bateria === 1 && !final;
            for (let p = desde; p < desde + n; p++) {
                const c = (p - desde) >> 2, b = p % 4, relleno = c % 8 === 7 && b >= 2;
                if (!roto || b === 0 || b === 2) bombea(p, suave ? 0.88 : 1);
                if (roto && b === 2) bombea(p + 0.75, 0.75);
                if (final && b === 2) bombea(p + 0.75, 0.7);
                if (rapido && !roto && b === 3) bombea(p + 0.5, 0.65);
                if (!rapido && rec.bateria === 1 && !final && b === 3 && c % 2) bombea(p + 0.75, 0.6);
                if (b % 2 === 1 && !relleno) { poner(p, caja(final ? 0.8 : suave ? 0.42 : 0.6, final || (rapido && !suave))); if (!final) poner(p, palmas(suave ? 0.45 : 0.55)); }
                poner(p + 0.5, plato(final ? 0.21 : 0.27, 13, 7200, 0.2));
                for (const q of [0, 0.25, 0.75]) poner(p + q, plato(0.1 + 0.03 * azar(), 58, 9200, -0.3));
                if (final) poner(p, plato(0.07, 5, 5200, 0.55));
                if (relleno && (!suave || c % 16 === 15)) for (let j = 0; j < 4; j++) poner(p + j / 4, j & 1 ? caja(0.45, false) : timbal(0.8, b === 2 ? 150 - j * 8 : 112 - j * 8, b === 2 ? -0.4 : 0.4));
                const cada = !final ? 32 : p >= desde + n / 2 ? 8 : 16;
                if ((p - desde) % cada === 0) poner(p, plato(final ? 0.38 : suave ? 0.25 : 0.4, 1.5, 3300, final && c & 2 ? -0.35 : 0.35, 0.2));
            }
        };

        let previa = 71;
        const solo = (desde, n, vol, oct = 0, mel) => cantar(desde, n, (p, d, m) => {
            poner(p, solista(m + oct, previa + oct, largo(p, d * 0.94), vol));
            previa = m;
        }, mel);

        const ESCRITOR = {
            arranque(a, n) {
                if (rec.intro === 0) rasgueo(a, n, 0.22); else arpegiar(a, Math.min(a + n, a + 32), x => mezcla(0.03, 0.07, x), 700);
                latir(a + Math.min(16, n / 2), a + n, 0.3, 0.6);
                for (let q = 32; q < n; q += 32) limpia(a + q, 32, q === 32 ? 0.5 : 0.65);
                if (n > 32) arpegiar(a + 32, a + n, x => mezcla(0.02, 0.1, x), x => mezcla(500, 1300, x));
            },
            subida(a, n) {
                const z = a + n, C = n / 4;
                arpegiar(a, z - 4, x => mezcla(0.1, 0.17, x), x => mezcla(1300, 5200, x ** 1.6));
                bajear(a, z - 4, x => mezcla(0.24, 0.42, x), x => mezcla(180, 1500, x ** 1.5));
                if (n >= 128) limpia(a + n - 64, 32, 0.5);
                for (let p = a; p < z - 8; p++) {
                    const c = (p - a) >> 2, x = c / C;
                    if (!(rapido && rec.bateria === 1 && p % 4 === 2 && x > 0.4)) bombea(p, mezcla(0.5, 0.95, x * 1.4), x < 0.2);
                    if (x >= 0.2) poner(p + 0.5, plato(x < 0.6 ? 0.16 : 0.22, 26, 7800, 0.2));
                    if (x >= 0.4 && p % 2 === 1) poner(p, palmas(mezcla(0.5, 0.85, (x - 0.4) * 2.5)));
                    if (x >= 0.5) for (const q of [0.25, 0.75]) poner(p + q, plato(0.09, 60, 9000, -0.3));
                }
                const r = Math.min(32, n / 2);
                redoble(z - r, z - 2, 0.1, 0.62);
                poner(z - r, subida(largo(z - r, r - 1), 0.55));
                for (let j = 0; j < 4; j++) poner(z - 2 + j / 2, timbal(0.9, [150, 128, 108, 88][j], [-0.5, -0.15, 0.2, 0.5][j]));
            },
            rodar(a, n) {
                poner(a, impacto(0.55));
                ritmo(a, n, 'rodar');
                bajear(a, a + n, 0.42, x => 1200 + 500 * Math.sin(x * 9));
                arpegiar(a, a + n, x => 0.115 + 0.025 * Math.sin(x * 9), x => 2600 + 1500 * Math.sin(x * 9));
                // Cada ocho compases canta alguien distinto.
                for (let q = 0, v = 0; q < n; q += 32, v++) {
                    if (v % 4 === 1 || v % 4 === 3) limpia(a + q, Math.min(32, n - q), 1.1, v > 3 ? adornar() : undefined);
                    if (v % 4 === 2 || v % 4 === 3) solo(a + q, Math.min(32, n - q), v % 4 === 2 ? 0.1 : 0.07, v % 4 === 2 ? -12 : 0);
                }
            },
            ataque(a, n) {
                poner(a, impacto(0.75));
                ritmo(a, n, 'ataque');
                bajear(a, a + n, 0.46, 1700);
                arpegiar(a, a + n, 0.13, 4200);
                const espera = n >= 96 ? 32 : 0;
                for (let q = espera; q < n; q += 32) {
                    const ultima = q + 32 >= n, l = Math.min(32, n - q), mel = q > espera + 32 ? adornar() : M.mel;
                    solo(a + q, l, 0.12, 0, mel);
                    if (ultima) solo(a + q, l, 0.06, 12, mel);
                    if (rec.solista === 1) tremolo(a + q, l, 0.13, 0.17, { dist: 6, mel });
                }
            },
            respiro(a, n) {
                poner(a, plato(0.5, 1.1, 2800, 0, 0.4));
                poner(a, impacto(0.55));
                for (let q = 0; q < n; q += 32) limpia(a + q, Math.min(32, n - q), mezcla(0.75, 0.9, q / n), q >= 64 ? adornar() : undefined);
                rasgueo(a, n, 0.3);
                latir(a, a + n, 0.5, 0.5);
                for (let p = a; p < a + n; p += 8) poner(p, bajo(acorde(p >> 2).b, largo(p, 7.5), 0.2, 90));
                if (n >= 48) arpegiar(a + (n >> 1), a + n, x => mezcla(0.02, 0.07, x), 900);
            },
            remonte(a, n) {
                const z = a + n;
                arpegiar(a, z - 4, x => mezcla(0.08, 0.16, x), x => mezcla(1000, 6000, x));
                bajear(a, z - 4, x => mezcla(0.2, 0.42, x), x => mezcla(200, 1500, x));
                if (n >= 64) { tremolo(a, 32, 0.05, 0.17, { dist: 5 }); tremolo(a + 32, 32, 0.17, 0.4, { dist: 8 }); } else tremolo(a, n, 0.07, 0.4, { dist: 7 });
                for (let p = a; p < z - 4; p++) {
                    const x = (p - a) / n;
                    if (p % 2 === 0 || rapido || x > 0.5) bombea(p, mezcla(0.5, 0.95, x), x < 0.25);
                    if (x > 0.25) poner(p + 0.5, timbal(mezcla(0.2, 0.6, x), p & 1 ? 104 : 132, p & 1 ? 0.45 : -0.45));
                }
                redoble(z - Math.min(32, n * 0.75), z - 2, 0.08, 0.75);
                const r = n >= 64 ? 48 : n - 4;
                poner(z - r, subida(largo(z - r, r - 1), 0.75));
                for (let j = 0; j < 8; j++) poner(z - 2 + j / 4, timbal(0.95, 165 - j * 11, -0.6 + j * 0.17));
            },
            final(a, n) {
                poner(a, impacto(0.75));
                ritmo(a, n, 'final');
                bajear(a, a + n, 0.46, 2100);
                arpegiar(a, a + n, 0.12, 5200);
                const V = n / 32;
                for (let v = 0; v < V; v++) {
                    const d = a + v * 32, x = v / V;
                    tremolo(d, 32, 0.36, 0.36);
                    if (x >= 0.25) tremolo(d, 32, 0.17, 0.17, { nota: m => m + 12, panes: [-0.35, 0.35], dist: 7 });
                    if (x >= 0.5) tremolo(d, 32, 0.22, 0.22, { nota: segunda, panes: [-0.95, 0.95] });
                    cantar(d, 32, (p, l, m) => poner(p, solista(m, m, largo(p, l * 0.94), x < 0.5 ? 0.05 : 0.08)));
                }
                for (let p = a; p < a + n; p += 4) {
                    const r = acorde(p >> 2).b + 12;
                    for (const [m, pan] of [[r, -0.9], [r + 7, 0.9], [r + 12, -0.6], [r + 7, 0.6]])
                        poner(p, cuerda({ nota: m + pan * 0.04, n: largo(p, 4), pua: largo(p, 0.5 * d8), vol: 0.2, pan, dist: 11, brillo: 0.5, rev: 0.12, eco: 0 }));
                }
            },
            flotar(a, n) {
                rasgueo(a, n, 0.26);
                latir(a, a + n, 0.5, 0.4);
                for (let p = a; p < a + n; p += 8) poner(p, bajo(acorde(p >> 2).b, largo(p, 7.5), 0.2, 110));
                arpegiar(a, a + n, x => 0.05 + 0.03 * Math.sin(x * 7), x => 900 + 500 * Math.sin(x * 7));
                for (let q = 0, v = 0; q < n; q += 32, v++) if (v % 2 === 0) limpia(a + q, Math.min(32, n - q), 0.75, v > 1 ? adornar() : undefined);
            },
            salida(a, n, i) {
                const z = a + n;
                if (i && partes[i - 1].tipo !== 'flotar') {
                    poner(a, plato(0.6, 0.9, 2600, 0, 0.4)); poner(a, impacto(0.8)); bombea(a, 1);
                    const { v, b } = acorde(a >> 2);
                    for (const [m, pan] of [[b + 12, -0.8], [b + 19, 0.8], [v[0], -0.4], [v[1], 0.4], [v[3], 0]]) poner(a, cuerda({ nota: m, n: largo(a, 14), vol: 0.3, pan, dist: 6, brillo: 0.5, rev: 0.4 }));
                }
                limpia(a, Math.min(28, n - 4), 0.73);
                latir(a + pedal, z - 4, 0.5, 0.15);
            }
        };

        // Colchón de acordes, de dos en dos compases.
        partes.forEach((g, i) => {
            const t = TIPOS[g.tipo], a = ini[i], n = g.c * 4;
            for (let p = a; p < a + n; p += 8) {
                const l = largo(p, Math.min(8, a + n - p)), v = mezcla(t.pad[0], t.pad[1], (p - a) / n);
                for (const m of acorde(p >> 2).v) poner(p, colchon(m, l, v * 0.05));
                if (t.fuerte) poner(p, colchon(acorde(p >> 2).v[3] + 12, l, 0.03));
            }
            ESCRITOR[g.tipo](a, n, i);
        });
        notas.sort((x, y) => x.s - y.s);
        golpesBombo.sort((x, y) => x[0] - y[0]);
        return { notas, golpesBombo };
    }

    // --- Síntesis y mezcla: entrega el audio por bloques [izquierda, derecha, muestras] ---

    function* componer(rec = ORIGINAL) {
        semilla = Math.imul(rec.semilla || 1, 2654435761) || 1;
        for (let i = 0; i < 8; i++) azar();
        tono = rec.tono;
        const plan = planear(rec), { T, ini, pulsos } = plan, { partes } = rec;
        const { notas, golpesBombo } = escribir(rec, plan);
        const total = Math.ceil(plan.dur * SR);

        const BUSES = ['bombo', 'bajo', 'percL', 'percR', 'padL', 'padR', 'musL', 'musR', 'gtrL', 'gtrR', 'fxL', 'fxR', 'revL', 'revR', 'delL', 'delR'];
        const B = Object.fromEntries(BUSES.map(b => [b, new Float32Array(BLOQUE)]));
        const izq = new Float32Array(BLOQUE), der = new Float32Array(BLOQUE), master = masterizar();
        const pfL = new Filtro(400, 0.9), pfR = new Filtro(400, 0.9), ph = [new Filtro(130, 0.7), new Filtro(130, 0.7)], hpM = [new Filtro(27, 0.7), new Filtro(27, 0.7)];
        const rv = reverberacion(3.4), o = [0, 0];
        const ecoL = new Float32Array(SR), ecoR = new Float32Array(SR), el = new Filtro(2600, 0.6), er = new Filtro(2600, 0.6);
        // Equilibrio entre instrumentos.
        const N = { bombo: 0.42, bajo: 0.44, perc: 0.8, pad: 0.85, mus: 1.25, gtr: 0.62, fx: 0.5, rev: 0.62 };
        let vivas = [], sig = 0, gb = 0, ultimo = -SR, hondo = 0, w = 0, tramo = 0, pu = 0;

        for (let s0 = 0; s0 < total + master.retraso; s0 += BLOQUE) {
            const t = s0 / SR;
            for (const b of BUSES) B[b].fill(0);
            while (sig < notas.length && notas[sig].s < s0 + BLOQUE) vivas.push(notas[sig++]);
            let k = 0;
            for (const v of vivas) {
                const a = Math.max(0, v.s - s0), b = Math.min(BLOQUE, v.s + v.n - s0), f = v.f;
                for (let i = a; i < b; i++) f(s0 + i - v.s, i, B);
                if (v.s + v.n > s0 + BLOQUE) vivas[k++] = v;
            }
            vivas.length = k;

            while (pu < pulsos && T[pu + 1] <= t) pu++;
            while (tramo < ini.length - 1 && pu >= ini[tramo + 1]) tramo++;
            const x = (pu - ini[tramo]) / (partes[tramo].c * 4), tipo = TIPOS[partes[tramo].tipo], corte = tipo.corte(x);
            pfL.set(corte); pfR.set(corte);
            const vol = mezcla(tipo.vol[0], tipo.vol[1], x), bombeo = tipo.bombeo;
            const eco = Math.min(SR - 1, Math.round((T[Math.min(pu + 1, pulsos)] - T[Math.min(pu, pulsos - 1)]) * 0.75 * SR));

            for (let i = 0; i < BLOQUE; i++) {
                const n = s0 + i;
                while (gb < golpesBombo.length && golpesBombo[gb][0] <= n) { ultimo = golpesBombo[gb][0]; hondo = golpesBombo[gb++][1]; }
                // Cada bombo aparta un instante al resto para que se note el golpe.
                const g = 1 - bombeo * hondo * Math.exp(-(n - ultimo) / SR * 9) * Math.min(1, (n - ultimo) / 120);
                const r = w - eco < 0 ? w - eco + SR : w - eco;
                const a = el.paso(ecoL[r]), b = er.paso(ecoR[r]);
                ecoL[w] = B.delL[i] + b * 0.46; ecoR[w] = B.delR[i] * 0.4 + a * 0.46; if (++w === SR) w = 0;
                rv(B.revL[i] + a * 0.2 + B.padL[i] * 0.14, B.revR[i] + b * 0.2 + B.padR[i] * 0.14, o);
                const pl = ph[0].pa(pfL.paso(B.padL[i])), pr = ph[1].pa(pfR.paso(B.padR[i])), gg = 0.45 + 0.55 * g;
                const c = B.bombo[i] * N.bombo + B.bajo[i] * g * N.bajo;
                izq[i] = vol * hpM[0].pa(c + B.percL[i] * N.perc + (pl * N.pad + B.musL[i] * N.mus + a * 0.45 + o[0] * N.rev) * g + B.gtrL[i] * gg * N.gtr + B.fxL[i] * N.fx);
                der[i] = vol * hpM[1].pa(c + B.percR[i] * N.perc + (pr * N.pad + B.musR[i] * N.mus + b * 0.45 + o[1] * N.rev) * g + B.gtrR[i] * gg * N.gtr + B.fxR[i] * N.fx);
            }
            // El limitador mira unas muestras por delante: se descarta ese retraso al empezar.
            master.paso(izq, der);
            const q = Math.max(0, master.retraso - s0), fin = Math.min(BLOQUE, total + master.retraso - s0);
            if (fin > q) yield [izq.subarray(q, fin), der.subarray(q, fin), fin - q];
        }
    }

    // Pegamento y limitador con anticipación, por bloques: sube el conjunto sin recortar los golpes.
    function masterizar(empuje = 1.25, techo = 0.82) {
        const V = 240, L = V + 1, l = new Float32Array(L), r = new Float32Array(L), q = new Float32Array(L).fill(1);
        const val = new Float32Array(L + 1), idx = new Float64Array(L + 1), cae = Math.exp(-1 / (SR * 0.09));
        let i = 0, a = 0, b = 0, g = 1, suave = 1;
        return {
            retraso: V,
            paso(x, y) {
                for (let k = 0; k < x.length; k++, i++) {
                    const p = i % L, m0 = l[p] = Math.tanh(x[k] * empuje * 0.8) / 0.8, m1 = r[p] = Math.tanh(y[k] * empuje * 0.8) / 0.8;
                    const m = Math.max(Math.abs(m0), Math.abs(m1)), n = q[p] = m > techo ? techo / m : 1;
                    // Mínimo móvil de la ganancia necesaria en las próximas V muestras.
                    while (b !== a && val[(b + L) % (L + 1)] >= n) b = (b + L) % (L + 1);
                    val[b] = n; idx[b] = i; b = (b + 1) % (L + 1);
                    while (idx[a] < i - V) a = (a + 1) % (L + 1);
                    const meta = val[a];
                    g = meta < g ? meta : meta + (g - meta) * cae;
                    suave += (g - suave) * 0.03;
                    const s = (i + 1) % L, f = Math.min(suave, q[s]);
                    x[k] = l[s] * f; y[k] = r[s] * f;
                }
            }
        };
    }

    return { SR, componer, planear, escribir, armonizar, ORIGINAL, MOTIVOS, ACORDES, ARPEGIOS, BAJOS, choca, segunda };
}

if (typeof module !== 'undefined') module.exports = { crearCompositor };
