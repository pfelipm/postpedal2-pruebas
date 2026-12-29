// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Carátula, título y artista que ya vienen dentro de la canción: ID3 (MP3), FLAC y MP4 (M4A).
// Solo se leen los trozos del archivo que hacen falta y nada sale del dispositivo.
// Si no hay carátula, se dibuja una con los esfuerzos de la canción.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'));

const MAX_ETIQUETAS = 64e6;     // nada razonable pasa de aquí: es un archivo estropeado

// Devuelve { titulo, artista, imagen }, con lo que falte en blanco. Un archivo raro nunca da error.
async function leerEtiquetas(archivo) {
    const r = { titulo: '', artista: '', imagen: null };
    const leer = async (a, b) => new Uint8Array(await archivo.slice(a, Math.min(b, archivo.size)).arrayBuffer());
    const ascii = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));
    const limpio = t => t.replace(/\0+$/, '').split('\0').filter(Boolean).join(', ').trim().slice(0, 300);
    // El tipo se decide por el contenido: lo que diga la etiqueta puede estar mal, y así no se cuela otra cosa.
    const imagen = d => {
        const tipo = d[0] === 0xFF && d[1] === 0xD8 ? 'jpeg' : ascii(d, 1, 3) === 'PNG' ? 'png' : ascii(d, 0, 3) === 'GIF' ? 'gif' : ascii(d, 0, 4) === 'RIFF' && ascii(d, 8, 4) === 'WEBP' ? 'webp' : '';
        return tipo ? new Blob([d], { type: 'image/' + tipo }) : null;
    };
    try {
        let b = await leer(0, 12), desde = 0;
        if (ascii(b, 0, 3) === 'ID3') desde = await id3(b);
        b = await leer(desde, desde + 12);
        if (ascii(b, 0, 4) === 'fLaC') await flac(desde + 4);
        else if (!desde && ascii(b, 4, 4) === 'ftyp') await mp4();
    } catch { /* Etiquetas estropeadas: vale lo que se haya podido leer. */ }
    return r;

    async function id3(cab) {
        const version = cab[3], largo = seguro(cab, 6), fin = 10 + largo;
        if (version < 2 || version > 4 || fin > MAX_ETIQUETAS) return 0;
        let d = await leer(10, fin), p = 0, tapa = null;
        // «Desincronizado»: tras cada FF se intercaló un 00 que hay que quitar.
        const quitar = x => { const y = new Uint8Array(x.length); let n = 0; for (let i = 0; i < x.length; i++) if (x[i] || !i || x[i - 1] !== 0xFF) y[n++] = x[i]; return y.subarray(0, n); };
        if (cab[5] & 0x80 && version < 4) d = quitar(d);
        if (cab[5] & 0x40 && version > 2) p = version === 4 ? seguro(d, 0) : 4 + entero(d, 0);
        const corto = version === 2, cabecera = corto ? 6 : 10;
        while (p + cabecera < d.length && d[p]) {
            const id = ascii(d, p, corto ? 3 : 4);
            // iTunes escribió durante años los tamaños de la versión 4 como los de la 3: vale el que lleve a otra etiqueta.
            const cuadra = n => { const q = p + 10 + n; return q === d.length || q < d.length && (!d[q] || /^[A-Z][A-Z0-9]{3}$/.test(ascii(d, q, 4))); };
            const n = corto ? d[p + 3] << 16 | d[p + 4] << 8 | d[p + 5] : version === 4 && (cuadra(seguro(d, p + 4)) || !cuadra(entero(d, p + 4))) ? seguro(d, p + 4) : entero(d, p + 4);
            const marcas = corto ? 0 : d[p + 9];
            p += cabecera;
            if (n <= 0 || p + n > d.length) break;
            let x = d.subarray(p, p + n);
            p += n;
            if (marcas & (version === 4 ? 0x0C : 0xC0)) continue;      // comprimido o cifrado
            if (version === 4 && marcas & 1) x = x.subarray(4);
            if (version === 4 && (marcas & 2 || cab[5] & 0x80)) x = quitar(x);
            if (id === 'TIT2' || id === 'TT2') r.titulo ||= limpio(texto(x[0], x.subarray(1)));
            else if (id === 'TPE1' || id === 'TP1') r.artista ||= limpio(texto(x[0], x.subarray(1)));
            else if (id === 'APIC' || id === 'PIC') {
                let q = corto ? 4 : x.indexOf(0, 1) + 1;
                if (!q) continue;
                const tipo = x[q++], doble = x[0] === 1 || x[0] === 2;
                while (q < x.length && (x[q] || doble && x[q + 1])) q += doble ? 2 : 1;
                const im = imagen(x.subarray(q + (doble ? 2 : 1)));
                if (im && (!tapa || tipo === 3 && tapa.tipo !== 3)) tapa = { tipo, im };
            }
        }
        if (tapa) r.imagen = tapa.im;
        return fin;
    }

    async function flac(p) {
        let tipo3 = false;
        for (let ultimo = false; !ultimo && p + 4 < archivo.size;) {
            const c = await leer(p, p + 4), tipo = c[0] & 0x7F, n = c[1] << 16 | c[2] << 8 | c[3];
            ultimo = !!(c[0] & 0x80);
            p += 4;
            if (tipo === 4) {
                const d = await leer(p, p + n), v = new DataView(d.buffer);
                let q = 4 + v.getUint32(0, true), k = v.getUint32(q, true);
                for (q += 4; k-- > 0 && q + 4 <= d.length;) {
                    const l = v.getUint32(q, true), t = new TextDecoder().decode(d.subarray(q + 4, q + 4 + Math.min(l, 2000))), i = t.indexOf('=');
                    q += 4 + l;
                    if (/^title$/i.test(t.slice(0, i))) r.titulo ||= limpio(t.slice(i + 1));
                    if (/^artist$/i.test(t.slice(0, i))) r.artista ||= limpio(t.slice(i + 1));
                }
            } else if (tipo === 6 && !tipo3) {
                const d = await leer(p, p + n);
                let q = 4;
                q += 4 + entero(d, q);
                q += 4 + entero(d, q) + 16;
                const im = imagen(d.subarray(q + 4, q + 4 + entero(d, q)));
                if (im && (!r.imagen || entero(d, 0) === 3)) { r.imagen = im; tipo3 = entero(d, 0) === 3; }
            }
            p += n;
        }
    }

    async function mp4() {
        for (let p = 0; p + 8 <= archivo.size;) {
            const c = await leer(p, p + 16), corto = entero(c, 0), n = corto === 1 ? entero(c, 8) * 2 ** 32 + entero(c, 12) : corto || archivo.size - p;
            if (n < 8) return;
            if (ascii(c, 4, 4) === 'moov') {
                if (n > MAX_ETIQUETAS) return;
                const d = await leer(p, p + n), meta = dentro(d, dentro(d, { a: 8, b: d.length }, 'udta'), 'meta');
                // En los MP4, «meta» lleva 4 bytes delante de su contenido; en los de QuickTime, no.
                const lista = meta && dentro(d, { a: meta.a + (ascii(d, meta.a + 4, 4) === 'hdlr' ? 0 : 4), b: meta.b }, 'ilst');
                const dato = tipo => { const x = dentro(d, dentro(d, lista, tipo), 'data'); return x && d.subarray(x.a + 8, x.b); };
                const t = dato('\xA9nam'), a = dato('\xA9ART'), im = dato('covr');
                if (t) r.titulo = limpio(texto(3, t));
                if (a) r.artista = limpio(texto(3, a));
                if (im) r.imagen = imagen(im);
                return;
            }
            p += n;
        }
    }
    function dentro(d, caja, tipo) {
        for (let p = caja ? caja.a : Infinity; caja && p + 8 <= caja.b;) {
            const n = entero(d, p);
            if (n < 8 || p + n > caja.b) return null;
            if (ascii(d, p + 4, 4) === tipo) return { a: p + 8, b: p + n };
            p += n;
        }
        return null;
    }

    function entero(d, p) { return ((d[p] << 24 | d[p + 1] << 16 | d[p + 2] << 8 | d[p + 3]) >>> 0); }
    function seguro(d, p) { return d[p] << 21 | d[p + 1] << 14 | d[p + 2] << 7 | d[p + 3]; }     // 7 bits por byte
    function texto(clase, d) {
        if (clase === 1 || clase === 2) return new TextDecoder(clase === 2 || d[0] === 0xFE && d[1] === 0xFF ? 'utf-16be' : 'utf-16le').decode(d).replace(/\uFEFF/g, '');
        return new TextDecoder(clase === 3 ? 'utf-8' : 'windows-1252').decode(d);
    }
}

// Carátula dibujada: un sol del color de lo más duro sobre un perfil de montañas hecho con los esfuerzos.
function dibujarCaratula(g, n, c) {
    let h = 7;
    for (const x of c.nombre) h = Math.imul(h, 31) + x.codePointAt(0) >>> 0;
    const parte = k => (h >>> k) % 100 / 100;
    const rgb = s => [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16)), mezcla = (a, b, k) => `rgb(${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k))})`;
    const tiempo = new Map();
    for (const x of c.tramos) tiempo.set(zona(x.esfuerzo).color, (tiempo.get(zona(x.esfuerzo).color) || 0) + x.b - x.a);
    const base = [...tiempo].sort((a, b) => b[1] - a[1])[0][0], cima = zona(Math.max(...c.tramos.map(x => x.esfuerzo))).color, noche = '#020617';
    const cielo = g.createLinearGradient(0, 0, 0, n);
    cielo.addColorStop(0, mezcla(base, noche, 0.8));
    cielo.addColorStop(1, mezcla(base, noche, 0.35));
    g.fillStyle = cielo;
    g.fillRect(0, 0, n, n);
    g.fillStyle = mezcla(cima, '#ffffff', 0.25);
    g.beginPath();
    g.arc(n * (0.28 + 0.44 * parte(3)), n * (0.3 + 0.1 * parte(9)), n * (0.14 + 0.08 * parte(15)), 0, 7);
    g.fill();
    const largo = c.salida - c.entrada, alto = u => { const t = c.entrada + limitar(u, 0, 1) * largo; return ((c.tramos.find(x => t < x.b) || c.tramos[c.tramos.length - 1]).esfuerzo - 40) / 55; };
    for (let capa = 0; capa < 3; capa++) {
        g.fillStyle = mezcla(base, noche, 0.5 + 0.2 * capa);
        g.beginPath();
        g.moveTo(0, n);
        for (let i = 0; i <= 40; i++) {
            const u = i / 40, v = [-2, -1, 0, 1, 2].reduce((s, k) => s + alto(u + k * 0.05), 0) / 5;
            const onda = Math.sin(u * (7 + 5 * capa) + 6 * parte(capa * 7)) * 0.05;
            g.lineTo(u * n, n * (0.72 + 0.13 * capa - v * (0.3 - 0.08 * capa) - onda));
        }
        g.lineTo(n, n);
        g.fill();
    }
}

if (typeof module !== 'undefined') module.exports = { leerEtiquetas, dibujarCaratula };
