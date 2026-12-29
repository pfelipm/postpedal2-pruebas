// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Lector de M4A sin pérdidas (ALAC), que Chrome y Firefox no saben reproducir.
// Extrae los paquetes del MP4, los descodifica y devuelve un WAV de 16 bits.
// Una sola función sin dependencias, para poder ejecutarla en un Web Worker.

function crearLectorAlac() {

    // --- Contenedor MP4 ---

    function* cajas(v, desde, hasta) {
        while (desde + 8 <= hasta) {
            let n = v.getUint32(desde), cab = 8;
            const tipo = String.fromCharCode(...[4, 5, 6, 7].map(i => v.getUint8(desde + i)));
            if (n === 1) { n = Number(v.getBigUint64(desde + 8)); cab = 16; }
            if (n === 0) n = hasta - desde;
            if (n < cab || desde + n > hasta) return;
            yield { tipo, a: desde + cab, b: desde + n };
            desde += n;
        }
    }
    const buscar = (v, c, ...ruta) => {
        for (const tipo of ruta) {
            c = [...cajas(v, c.a, c.b)].find(x => x.tipo === tipo);
            if (!c) return null;
        }
        return c;
    };

    // Devuelve la pista ALAC (configuración y posición de cada paquete) o null si no hay.
    function abrir(buffer) {
        const v = new DataView(buffer);
        const moov = buscar(v, { a: 0, b: buffer.byteLength }, 'moov');
        if (!moov) return null;
        for (const trak of cajas(v, moov.a, moov.b)) {
            if (trak.tipo !== 'trak') continue;
            const stbl = buscar(v, trak, 'mdia', 'minf', 'stbl');
            const stsd = stbl && buscar(v, stbl, 'stsd');
            if (!stsd) continue;
            const entrada = [...cajas(v, stsd.a + 8, stsd.b)][0];
            if (!entrada || entrada.tipo !== 'alac') continue;
            // Tras los 28 bytes fijos de la entrada (más los extra de QuickTime) va la configuración.
            const version = v.getUint16(entrada.a + 8);
            const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
            let c = [...cajas(v, entrada.a + 28 + extra, entrada.b)].find(x => x.tipo === 'alac' || x.tipo === 'wave');
            if (c && c.tipo === 'wave') c = [...cajas(v, c.a, c.b)].find(x => x.tipo === 'alac');
            if (!c) return null;
            const p = c.a + 4;
            const cfg = {
                marco: v.getUint32(p), bits: v.getUint8(p + 5), pb: v.getUint8(p + 6), mb: v.getUint8(p + 7),
                kb: v.getUint8(p + 8), canales: v.getUint8(p + 9), sr: v.getUint32(p + 20)
            };
            return { cfg, paquetes: tabla(v, stbl) };
        }
        return null;
    }

    function tabla(v, stbl) {
        const stsz = buscar(v, stbl, 'stsz'), stsc = buscar(v, stbl, 'stsc');
        const co = buscar(v, stbl, 'stco') || buscar(v, stbl, 'co64');
        const fijo = v.getUint32(stsz.a + 4), n = v.getUint32(stsz.a + 8);
        const bloques = v.getUint32(co.a + 4), tramos = v.getUint32(stsc.a + 4);
        const r = [];
        let k = 0, tramo = 0;
        for (let b = 0; b < bloques && k < n; b++) {
            while (tramo + 1 < tramos && v.getUint32(stsc.a + 8 + (tramo + 1) * 12) <= b + 1) tramo++;
            let pos = co.tipo === 'co64' ? Number(v.getBigUint64(co.a + 8 + b * 8)) : v.getUint32(co.a + 8 + b * 4);
            for (let i = v.getUint32(stsc.a + 12 + tramo * 12); i > 0 && k < n; i--, k++) {
                const largo = fijo || v.getUint32(stsz.a + 12 + k * 4);
                r.push([pos, largo]);
                pos += largo;
            }
        }
        return r;
    }

    // --- Lectura de bits ---

    let d, bit;
    const mirar32 = () => {
        const i = bit >>> 3, s = bit & 7;
        const w = ((d[i] << 24) | (d[i + 1] << 16) | (d[i + 2] << 8) | d[i + 3]) >>> 0;
        return s ? ((w << s) | (d[i + 4] >>> (8 - s))) >>> 0 : w;
    };
    const leer = n => { if (!n) return 0; const x = mirar32() >>> (32 - n); bit += n; return x; };

    // --- Descodificación (según la implementación de referencia de Apple) ---

    // Código de Golomb: prefijo de unos y k bits de resto. Con 9 unos, el valor va literal.
    function codigo(k, m, ancho) {
        const pre = Math.clz32(~mirar32());
        if (pre > 8) { bit += 9; return leer(ancho); }
        bit += pre + 1;
        if (k <= 1) return pre * m;
        const v = mirar32() >>> (32 - k);
        if (v > 1) { bit += k; return pre * m + v - 1; }
        bit += k - 1;
        return pre * m;
    }

    // Residuos: códigos adaptativos con rachas de ceros.
    function residuos(sal, n, cfg, pb, ancho) {
        const tope = (1 << cfg.kb) - 1;
        let mb = cfg.mb, tras = 0;
        for (let i = 0; i < n;) {
            const k = Math.min(31 - Math.clz32((mb >>> 9) + 3), cfg.kb);
            const x = codigo(k, (1 << k) - 1, ancho), y = x + tras;
            sal[i++] = y & 1 ? -((y + 1) / 2) : y / 2;
            mb = x > 0xffff ? 0xffff : pb * y + mb - ((pb * mb) >>> 9);
            tras = 0;
            if (mb < 128 && i < n) {
                const kz = Math.clz32(mb) - 24 + ((mb + 16) >>> 6);
                const ceros = codigo(kz, ((1 << kz) - 1) & tope, 16);
                for (let z = 0; z < ceros && i < n; z++) sal[i++] = 0;
                tras = ceros >= 0xffff ? 0 : 1;
                mb = 0;
            }
        }
    }

    // Predicción lineal con coeficientes que se van adaptando.
    function predecir(r, sal, n, coef, num, ancho, den) {
        const s = 32 - ancho;
        sal[0] = r[0];
        if (num === 0) { for (let i = 1; i < n; i++) sal[i] = r[i]; return; }
        const directas = num === 31 ? n - 1 : num;
        for (let i = 1; i <= directas && i < n; i++) sal[i] = ((sal[i - 1] + r[i]) << s) >> s;
        if (num === 31) return;
        const media = den ? 1 << (den - 1) : 0;
        for (let i = num + 1; i < n; i++) {
            const base = sal[i - num - 1];
            let suma = 0;
            for (let j = 0; j < num; j++) suma = (suma + Math.imul(coef[j], sal[i - 1 - j] - base)) | 0;
            let e = r[i];
            sal[i] = ((e + base + ((suma + media) >> den)) << s) >> s;
            const sg = Math.sign(e);
            for (let j = num - 1; j >= 0 && e * sg > 0; j--) {
                const dif = base - sal[i - 1 - j], sd = sg * Math.sign(dif);
                coef[j] = ((coef[j] - sd) << 16) >> 16;
                e -= (num - j) * ((sd * dif) >> den);
            }
        }
    }

    function paquete(cfg, buf, salida, desde) {
        let canal = 0, total = 0;
        while (bit + 3 <= d.length * 8) {
            const tipo = leer(3);
            if (tipo === 7) break;
            if (tipo === 4) {           // datos auxiliares: se saltan
                leer(4);
                const alinear = leer(1);
                let n = leer(8);
                if (n === 255) n += leer(8);
                if (alinear) bit = (bit + 7) & ~7;
                bit += n * 8;
                continue;
            }
            if (tipo === 6) {           // relleno
                let n = leer(4);
                if (n === 15) n += leer(8) - 1;
                bit += n * 8;
                continue;
            }
            if (tipo !== 0 && tipo !== 1 && tipo !== 3) throw new Error('ALAC: elemento no admitido');
            const nc = tipo === 1 ? 2 : 1, x = buf.a, y = buf.b;
            leer(16);
            const parcial = leer(1), baja = leer(2) * 8, literal = leer(1);
            const n = parcial ? leer(32) : cfg.marco;
            if (n > cfg.marco) throw new Error('ALAC: paquete dañado');
            let mezBits = 0, mez = 0;
            if (literal) {
                const s = 32 - cfg.bits;
                for (let i = 0; i < n; i++) {
                    x[i] = (leer(cfg.bits) << s) >> s;
                    if (nc === 2) y[i] = (leer(cfg.bits) << s) >> s;
                }
            } else {
                const ancho = cfg.bits - baja + nc - 1;
                mezBits = leer(8);
                mez = (leer(8) << 24) >> 24;
                const pred = [];
                for (let c = 0; c < nc; c++) {
                    const modo = leer(4), den = leer(4), pb = leer(3), num = leer(5);
                    pred.push({ modo, den, pb, num, coef: Int32Array.from({ length: num }, () => (leer(16) << 16) >> 16) });
                }
                const bajos = bit;
                bit += n * nc * baja;
                pred.forEach((p, c) => {
                    residuos(buf.r, n, cfg, (cfg.pb * p.pb) >>> 2, ancho);
                    if (p.modo) {
                        predecir(buf.r, buf.t, n, null, 31, ancho, 0);
                        predecir(buf.t, c ? y : x, n, p.coef, p.num, ancho, p.den);
                    } else predecir(buf.r, c ? y : x, n, p.coef, p.num, ancho, p.den);
                });
                if (nc === 2 && mez) {
                    for (let i = 0; i < n; i++) {
                        x[i] += y[i] - ((mez * y[i]) >> mezBits);
                        y[i] = x[i] - y[i];
                    }
                }
                if (baja) {             // los bits bajos de 24 bits viajan aparte
                    const fin = bit;
                    bit = bajos;
                    for (let i = 0; i < n; i++) {
                        x[i] = (x[i] << baja) | leer(baja);
                        if (nc === 2) y[i] = (y[i] << baja) | leer(baja);
                    }
                    bit = fin;
                }
            }
            // Solo interesan los dos primeros canales, reducidos a 16 bits.
            const s = cfg.bits - 16, medio = s > 0 ? 1 << (s - 1) : 0;
            for (let c = 0; c < nc && canal < salida.length; c++, canal++) {
                const q = c ? y : x, o = salida[canal];
                for (let i = 0; i < n; i++) o[desde + i] = Math.min(32767, (q[i] + medio) >> s);
            }
            total = n;
        }
        return total;
    }

    // Devuelve el WAV, o null si el archivo no contiene ALAC.
    function aWav(buffer) {
        const pista = abrir(buffer);
        if (!pista) return null;
        const { cfg, paquetes } = pista, nc = Math.min(2, cfg.canales);
        if (cfg.bits < 16 || cfg.bits > 24) throw new Error('ALAC: profundidad no admitida');
        const canales = Array.from({ length: nc }, () => new Int16Array(paquetes.length * cfg.marco));
        const buf = Object.fromEntries(['a', 'b', 'r', 't'].map(k => [k, new Int32Array(cfg.marco)]));
        const bytes = new Uint8Array(buffer);
        let n = 0;
        for (const [pos, largo] of paquetes) {
            d = new Uint8Array(largo + 8);      // margen para mirar 32 bits más allá del final
            d.set(bytes.subarray(pos, pos + largo));
            bit = 0;
            n += paquete(cfg, buf, canales, n);
        }
        const wav = new ArrayBuffer(44 + n * nc * 2), v = new DataView(wav);
        const txt = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
        txt(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 2, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true);
        v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, cfg.sr, true);
        v.setUint32(28, cfg.sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true);
        txt(36, 'data'); v.setUint32(40, n * nc * 2, true);
        const pcm = new Int16Array(wav, 44);
        canales.forEach((q, c) => { for (let i = 0; i < n; i++) pcm[i * nc + c] = q[i]; });
        return wav;
    }

    return { abrir, aWav };
}

if (typeof module !== 'undefined') module.exports = { crearLectorAlac };
