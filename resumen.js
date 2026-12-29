// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Resumen de lo pedaleado: solo cuenta lo que ha sonado, aunque se salten canciones o se termine antes.
// Son los datos de la sesión propuesta: la app no mide ni la cadencia ni el esfuerzo de quien pedalea.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'));

const MINIMO_RESUMEN = 120;     // segundos: menos que eso no merece un resumen
const MINIMO_CANCION = 5;

// Va apuntando hasta dónde ha sonado cada canción. Se guía por su posición y no por el reloj,
// así que da igual cada cuánto se le avise y las pausas no cuentan.
function crearCuaderno() {
    const notas = new Map();
    return {
        anotar(c, t) {
            t = limitar(t, c.entrada, c.salida);
            const n = notas.get(c);
            if (n) n.b = Math.max(n.b, t);
            else notas.set(c, { c, a: t - c.entrada < 2 ? c.entrada : t, b: t });
        },
        leer: () => [...notas.values()].map(({ c, a, b }) => ({ c, a, b: c.salida - b < 2 ? c.salida : b }))
    };
}

// sonado: [{ c, a, b }], cada canción con los segundos entre los que se ha oído. null si no hay nada que contar.
function resumirPedaleo(op, sonado) {
    const canciones = [];
    let t = 0, pedaladas = 0;
    for (const { c, a, b } of sonado) {
        if ((b - a) / c.tempo < MINIMO_CANCION) continue;
        const tramos = c.tramos.filter(x => x.b > a && x.a < b).map(x => {
            const r = { ...x, a: Math.max(x.a, a), b: Math.min(x.b, b) }, en = v => x.rpm[0] + (x.rpm[1] - x.rpm[0]) * (v - x.a) / (x.b - x.a);
            if (x.rpm) r.rpm = [en(r.a), en(r.b)];
            pedaladas += (r.b - r.a) / 60 * (x.rpm ? (r.rpm[0] + r.rpm[1]) / 2 : cadencia(c));
            return r;
        });
        canciones.push({ ...c, entrada: a, salida: b, t0: t, tramos });
        t += (b - a) / c.tempo;
    }
    return canciones.length ? { ...resumirSesion(op, canciones, t), generada: !!canciones[0].generada, pedaladas } : null;
}

if (typeof module !== 'undefined') module.exports = { crearCuaderno, resumirPedaleo, MINIMO_RESUMEN };
