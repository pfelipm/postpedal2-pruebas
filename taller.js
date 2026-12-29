// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Taller: compone piezas en segundo plano y las entrega listas para reproducir.
// Comprime a Opus con el codificador del navegador; si no lo tiene, entrega WAV sin comprimir.

// --- Código que se ejecuta dentro de cada Worker ---

function crearCodificador() {
    const TABLA = Uint32Array.from({ length: 256 }, (_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; return r >>> 0; });

    // Contenedor Ogg mínimo: páginas numeradas con su suma de comprobación.
    function ogg() {
        const partes = [];
        let num = 0;
        return {
            partes,
            pagina(paquetes, granulo, marca) {
                const tabla = paquetes.flatMap(p => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]);
                const datos = paquetes.reduce((s, p) => s + p.length, 0), b = new Uint8Array(27 + tabla.length + datos), v = new DataView(b.buffer);
                b.set([79, 103, 103, 83, 0, marca]);
                v.setBigUint64(6, BigInt(granulo), true); v.setUint32(14, 0x5050, true); v.setUint32(18, num++, true);
                b[26] = tabla.length; b.set(tabla, 27);
                let o = 27 + tabla.length;
                for (const p of paquetes) { b.set(p, o); o += p.length; }
                let c = 0;
                for (let i = 0; i < b.length; i++) c = ((c << 8) ^ TABLA[(c >>> 24) ^ b[i]]) >>> 0;
                v.setUint32(22, c, true);
                partes.push(b);
            }
        };
    }

    async function opus(sr, total) {
        const cfg = { codec: 'opus', sampleRate: sr, numberOfChannels: 2, bitrate: 160000 };
        if (typeof AudioEncoder === 'undefined' || !(await AudioEncoder.isConfigSupported(cfg)).supported) return null;
        const O = ogg(), TROZO = 9600, buf = new Float32Array(TROZO * 2);
        let lleno = 0, hechas = 0, granulo = 0, salto = 312, cab = null, cola = [], error = null, segs = 0;
        const cabecera = () => {
            const h = cab || new Uint8Array([79, 112, 117, 115, 72, 101, 97, 100, 1, 2, 56, 1, 128, 187, 0, 0, 0, 0, 0]);
            salto = h[10] | h[11] << 8;
            O.pagina([h], 0, 2);
            O.pagina([new Uint8Array([79, 112, 117, 115, 84, 97, 103, 115, 2, 0, 0, 0, 80, 80, 0, 0, 0, 0])], 0, 0);
        };
        const enc = new AudioEncoder({
            output(trozo, meta) {
                if (!O.partes.length) { const d = meta && meta.decoderConfig && meta.decoderConfig.description; if (d) cab = new Uint8Array(d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d); cabecera(); }
                const p = new Uint8Array(trozo.byteLength), n = Math.floor(p.length / 255) + 1;
                trozo.copyTo(p);
                if (cola.length >= 50 || segs + n > 250) { O.pagina(cola, granulo, 0); cola = []; segs = 0; }
                cola.push(p); segs += n;
                granulo += Math.round((trozo.duration || 20000) * 48 / 1000);
            },
            error(e) { error = e; }
        });
        enc.configure(cfg);
        const enviar = () => {
            const d = new Float32Array(lleno * 2);
            d.set(buf.subarray(0, lleno)); d.set(buf.subarray(TROZO, TROZO + lleno), lleno);
            const a = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: lleno, numberOfChannels: 2, timestamp: Math.round(hechas / sr * 1e6), data: d });
            enc.encode(a); a.close();
            hechas += lleno; lleno = 0;
        };
        return {
            meter(l, r, n) {
                for (let i = 0; i < n;) {
                    const k = Math.min(n - i, TROZO - lleno);
                    buf.set(l.subarray(i, i + k), lleno); buf.set(r.subarray(i, i + k), TROZO + lleno);
                    lleno += k; i += k;
                    if (lleno === TROZO) enviar();
                }
            },
            async respirar() {
                do await new Promise(s => setTimeout(s, 0)); while (enc.encodeQueueSize > 20 && !error);
                if (error) throw error;
            },
            async fin() {
                if (lleno) enviar();
                await enc.flush(); enc.close();
                if (error) throw error;
                O.pagina(cola, Math.min(granulo, salto + total), 4);
                return new Blob(O.partes, { type: 'audio/ogg; codecs=opus' });
            }
        };
    }

    function wav(sr) {
        const partes = [];
        let n = 0;
        return {
            meter(l, r, k) {
                const p = new Int16Array(k * 2);
                for (let i = 0; i < k; i++) { p[i * 2] = l[i] * 32767; p[i * 2 + 1] = r[i] * 32767; }
                partes.push(p); n += k;
            },
            respirar: () => new Promise(s => setTimeout(s, 0)),
            async fin() {
                const v = new DataView(new ArrayBuffer(44)), txt = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
                txt(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
                v.setUint32(24, sr, true); v.setUint32(28, sr * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, n * 4, true);
                return new Blob([v, ...partes], { type: 'audio/wav' });
            }
        };
    }

    return async (sr, total, comprimir) => (comprimir && await opus(sr, total).catch(() => null)) || wav(sr);
}

function oficioTaller() {
    const C = crearCompositor(), codificar = crearCodificador();
    onmessage = async ({ data: { i, receta, comprimir } }) => {
        try {
            const total = Math.ceil(C.planear(receta).dur * C.SR), cod = await codificar(C.SR, total, comprimir);
            let n = 0, aviso = 0;
            for (const [l, r, k] of C.componer(receta)) {
                cod.meter(l, r, k);
                n += k;
                if (n - aviso > C.SR * 4) { aviso = n; postMessage({ i, avance: n / total }); await cod.respirar(); }
            }
            postMessage({ i, blob: await cod.fin() });
        } catch (e) { postMessage({ i, error: String(e) }); }
    };
}

// --- Reparto del trabajo ---

// Compone las recetas pendientes. Devuelve { fin: promesa, cancelar() }.
function abrirTaller(pendientes, { alAvanzar, alTerminar }) {
    const url = URL.createObjectURL(new Blob([`${crearCompositor};${crearCodificador};(${oficioTaller})()`], { type: 'text/javascript' }));
    const manos = Math.min(pendientes.length, Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)));
    // Las largas primero: así no queda una sola mano trabajando al final.
    // Hay navegadores que saben comprimir en Opus, pero no reproducir este contenedor.
    const comprimir = !!new Audio().canPlayType('audio/ogg; codecs=opus');
    const cola = [...pendientes].sort((a, b) => b.peso - a.peso), obreros = [], parte = new Map(pendientes.map(p => [p.i, 0]));
    const total = pendientes.reduce((s, p) => s + p.peso, 0);
    let quedan = pendientes.length, cerrar;
    const fin = new Promise((si, no) => {
        cerrar = e => { obreros.forEach(o => o.terminate()); URL.revokeObjectURL(url); e ? no(e) : si(); };
        const avisar = () => alAvanzar(pendientes.reduce((s, p) => s + p.peso * parte.get(p.i), 0) / total);
        for (let k = 0; k < manos; k++) {
            const o = new Worker(url), dar = () => { const p = cola.shift(); if (p) o.postMessage({ i: p.i, receta: p.receta, comprimir }); };
            obreros.push(o);
            o.onerror = e => cerrar(new Error(e.message));
            o.onmessage = ({ data: { i, avance, blob, error } }) => {
                if (error) return cerrar(new Error(error));
                parte.set(i, blob ? 1 : avance);
                if (blob) { alTerminar(i, blob); quedan--; dar(); }
                avisar();
                if (!quedan) cerrar();
            };
            dar();
        }
    });
    return { fin, cancelar() { obreros.forEach(o => o.terminate()); URL.revokeObjectURL(url); } };
}
