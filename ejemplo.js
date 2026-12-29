// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Pistas sintéticas para ver cómo funciona la app sin tener música a mano.

function pistasEjemplo() {
    const sr = 22050, dur = 120, n = sr * dur;
    const sierra = f => s => (f * s) % 1 + (f * 1.006 * s) % 1 - 1;
    const bombo = s => Math.sin(2 * Math.PI * (48 * s + 3 * (1 - Math.exp(-s * 32))));
    const ruido = () => Math.random() * 2 - 1;
    return [['Ejemplo tranquilo', 80, 49, 0.55], ['Ejemplo rodador', 126, 55, 0.8], ['Ejemplo intenso', 132, 65.4, 1], ['Ejemplo de subida', 122, 43.7, 0.9]].map(([nombre, bpm, raiz, vol]) => {
        const x = new Float32Array(n), p = 60 / bpm;
        const sonar = (t, largo, v, f) => {
            const a = Math.round(t * sr), m = Math.min(n - a, Math.round(largo * sr));
            for (let i = 0; i < m; i++) x[a + i] += vol * v * f(i / sr) * Math.exp(-5 * i / (largo * sr)) * Math.min(1, i / 30);
        };
        for (let b = 0; 0.2 + b * p < dur - 2; b++) {
            const t = 0.2 + b * p, parte = t / dur, fuerte = (parte > 0.25 && parte < 0.5) || (parte > 0.65 && parte < 0.92);
            const f = raiz * [1, 1.189, 0.794, 0.891][Math.floor(b / 8) % 4];
            sonar(t, 0.25, 0.6, bombo);
            sonar(t + p / 2, 0.05, 0.08, ruido);
            if (b % 2) sonar(t, 0.15, fuerte ? 0.22 : 0.07, ruido);
            sonar(t + p / 2, p * 0.45, fuerte ? 0.2 : 0.12, sierra(f));
            if (fuerte) for (const m of [2, 3, 4.76]) sonar(t, p * 0.95, 0.06, sierra(f * m));
        }
        const v = new DataView(new ArrayBuffer(44 + n * 2));
        const txt = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
        txt(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); txt(8, 'WAVEfmt '); v.setUint32(16, 16, true);
        v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true);
        v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
        return new File([v.buffer], nombre + '.wav', { type: 'audio/wav' });
    });
}
