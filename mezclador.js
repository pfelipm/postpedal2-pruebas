// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Reproductor de dos platos: retoca el tempo sin cambiar el tono y funde canciones a compás.
// Usa elementos <audio> (el navegador estira el audio y no hay que descomprimir
// canciones enteras en memoria), conectados a Web Audio para volumen y graves.

const MAX_CASAR = 0.08;   // diferencia de tempo hasta la que se casan los golpes
const PREVIO = 3;         // segundos que el plato entrante gira en silencio para cuadrarse

// Al estirar el audio, Chrome no lo hace sonar justo cuando indica currentTime.
// Valores medidos grabando la salida (unos 22 ms antes al ralentizar y 5 ms después al acelerar).
const ES_CHROMIUM = /Chrome\//.test(navigator.userAgent);
const adelanto = v => !ES_CHROMIUM || Math.abs(v - 1) < 0.001 ? 0 : v < 1 ? 0.022 : -0.005;
// Segundo de la canción que se está oyendo de verdad en un plato.
const oido = p => p.el.currentTime + adelanto(p.el.playbackRate) * p.el.playbackRate;

const limitar = (v, a, b) => Math.max(a, Math.min(b, v));

// Vueltas de pedal por cada golpe de la música: una o, si va más rápida, media (un golpe por pierna).
// Manda lo que se haya elegido para la canción; si no, la opción que cae entre 50 y 100 RPM.
function factorCadencia(c) {
    if (c.vueltas) return c.vueltas;
    let f = 1;
    while (c.bpm * f >= 100) f /= 2;
    while (c.bpm * f < 50) f *= 2;
    return f;
}
const cadencia = c => c.bpm * factorCadencia(c);
// La otra forma razonable de pedalear la misma canción, al doble o a la mitad, si la hay.
function otraCadencia(c) {
    const n = cadencia(c), k = [2, 0.5].find(k => n * k >= 45 && n * k <= 120);
    return k ? { rpm: n * k, vueltas: factorCadencia(c) * k } : null;
}
// La música generada cambia de tempo por dentro: en las uniones cuenta el de cada extremo.
const alSalir = c => c.bpmFin ? { ...c, bpm: c.bpmFin } : c;
const alEntrar = c => c.bpmInicio ? { ...c, bpm: c.bpmInicio } : c;

// Posición continua en la rejilla de golpes: 12.25 = un cuarto después del golpe 12.
function fase(golpes, t) {
    const n = golpes.length;
    if (n < 2) return 0;
    let a = 0, b = n - 1;
    if (t <= golpes[0]) return (t - golpes[0]) / (golpes[1] - golpes[0]);
    if (t >= golpes[b]) return b + (t - golpes[b]) / (golpes[b] - golpes[b - 1]);
    while (b - a > 1) { const m = (a + b) >> 1; if (golpes[m] <= t) a = m; else b = m; }
    return a + (t - golpes[a]) / (golpes[b] - golpes[a]);
}

// Con un tempo que varía o un pulso mal detectado, casar golpes sonaría peor que no hacerlo.
const pulsoFirme = c => !(c.estable < 0.7) || !!c.corregida;

// Cómo pasar de una canción a otra: velocidad que necesita la entrante para igualar a la saliente.
function planTransicion(a, b) {
    const ca = cadencia(alSalir(a)) * a.tempo, cb = cadencia(alEntrar(b));
    const r = [ca / cb, ca / cb * 2, ca / cb / 2].sort((x, y) => Math.abs(x - 1) - Math.abs(y - 1))[0];
    const dif = Math.abs(r - 1);
    return { ritmo: r, dif, casa: dif <= MAX_CASAR && pulsoFirme(a) && pulsoFirme(b) };
}

class Mezclador {
    constructor() {
        this.ctx = null;
        this.platos = [];
        this.activo = 0;
        this.lista = [];
        this.indice = -1;
        this.sonando = false;
        this.trans = null;
        this.pedaladas = 8;
        this.casar = true;
        this.clic = false;
        this.ultimoClic = null;
        this.alCambiar = () => { };
        this.alAcabar = () => { };
        this.registro = [];
        this.reintentos = 0;
    }

    // Debe llamarse desde un toque del usuario.
    preparar() {
        if (this.ctx) return;
        this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
        this.salida = this.ctx.createDynamicsCompressor();
        this.salida.threshold.value = -4;
        this.salida.knee.value = 4;
        this.salida.ratio.value = 12;
        this.salida.attack.value = 0.003;
        this.salida.release.value = 0.2;
        this.salida.connect(this.ctx.destination);
        // La música pasa por aquí para poder apartarse mientras habla la voz.
        this.musica = this.ctx.createGain();
        this.musica.connect(this.salida);
        // Para el viaje 3D: qué suena en cada momento.
        this.espectro = this.ctx.createAnalyser();
        this.espectro.fftSize = 2048;
        this.espectro.smoothingTimeConstant = 0.55;
        this.salida.connect(this.espectro);
        this.platos = [0, 1].map(() => {
            const el = new Audio();
            el.preservesPitch = el.webkitPreservesPitch = el.mozPreservesPitch = true;
            el.preload = 'auto';
            const graves = this.ctx.createBiquadFilter();
            graves.type = 'lowshelf';
            graves.frequency.value = 180;
            const vol = this.ctx.createGain();
            vol.gain.value = 0;
            this.ctx.createMediaElementSource(el).connect(graves).connect(vol).connect(this.musica);
            const p = { el, graves, vol, cancion: null };
            el.addEventListener('ended', () => this.alTerminar(p));
            return p;
        });
        this.reloj = setInterval(() => this.tic(), 100);
    }

    get ultima() { return this.indice === this.lista.length - 1; }
    get plato() { return this.platos[this.activo]; }
    get otro() { return this.platos[1 - this.activo]; }
    get actual() { return this.lista[this.indice] || null; }
    // Solo cuenta como siguiente una canción ya analizada.
    get siguiente() {
        const c = this.indice >= 0 && this.lista[this.indice + 1];
        return c && c.url ? c : null;
    }

    poner(p, c, t, ritmo) {
        p.cancion = c;
        if (p.url !== c.url) { p.el.src = p.url = c.url; }
        p.el.currentTime = Math.max(0, t);
        this.velocidad(p, ritmo);
    }

    velocidad(p, v) {
        if (Math.abs((p.v || 0) - v) < 0.0008 && p.el.playbackRate === p.v) return;
        p.el.defaultPlaybackRate = p.el.playbackRate = p.v = v;
        p.v = p.el.playbackRate;
    }

    fijar(param, v) {
        param.cancelScheduledValues(0);
        param.setValueAtTime(v, this.ctx.currentTime);
    }

    async tocar(i, t) {
        this.preparar();
        await this.ctx.resume();
        this.cancelar();
        this.adios = 0;
        this.indice = i;
        const c = this.actual;
        this.poner(this.plato, c, t ?? c.entrada ?? c.energia.inicio, c.tempo);
        this.fijar(this.plato.graves.gain, 0);
        this.fijar(this.plato.vol.gain, c.ganancia);
        await this.plato.el.play();
        this.sonando = true;
        this.ultimoClic = null;
        this.alCambiar();
    }

    async alternar() {
        if (this.indice < 0) return this.lista.length ? this.tocar(0) : undefined;
        if (this.sonando) {
            this.sonando = false;
            this.platos.forEach(p => p.el.pause());
            await this.ctx.suspend();   // congela también los fundidos programados
        } else {
            await this.ctx.resume();
            await this.plato.el.play();
            if (this.trans) this.otro.el.play().catch(() => { });      // si no arranca, no debe frenar a la que suena
            this.sonando = true;
        }
        this.alCambiar();
    }

    cancelar() {
        if (!this.trans) return;
        this.trans = null;
        this.otro.el.pause();
        this.fijar(this.otro.vol.gain, 0);
    }

    parar() {
        this.cancelar();
        this.platos.forEach(p => p.el.pause());
        this.sonando = false;
        this.indice = -1;
        this.alCambiar();
    }

    irA(t) {
        if (this.indice < 0) return;
        this.cancelar();
        this.adios = 0;
        this.fijar(this.plato.vol.gain, this.actual.ganancia);
        this.fijar(this.plato.graves.gain, 0);
        this.plato.el.currentTime = limitar(t, 0, this.actual.dur - 1);
        this.ultimoClic = null;
        this.alCambiar();
    }

    segundosFundido(c = this.actual) { return this.pedaladas * 60 / (cadencia(alSalir(c)) * c.tempo); }

    // Segundo de la canción saliente en que empieza a oírse la entrante.
    puntoSalida(c = this.actual) {
        const largo = this.segundosFundido(c) * c.tempo;
        // En una sesión, la salida la fija el plan; si no, se apura hasta el final.
        const t = c.salida ?? Math.max(c.energia.inicio + 4, c.energia.fin - largo - 1);
        return c.golpes.find(g => g >= t - 0.01) ?? t;
    }

    irATransicion() {
        if (this.siguiente && !this.trans) this.irA(this.puntoSalida() - (PREVIO + 5) * this.actual.tempo);
    }

    // Segundos que el plato entrante va por detrás (+) o por delante (-) del saliente.
    desfase() {
        const A = this.plato, B = this.otro;
        const pa = 60 / alSalir(A.cancion).bpm / A.cancion.tempo, pb = 60 / alEntrar(B.cancion).bpm / this.trans.plan.ritmo;
        const k = 2 ** Math.round(Math.log2(pb / pa));
        let fa = fase(A.cancion.golpes, oido(A)), fb = fase(B.cancion.golpes, oido(B));
        if (k >= 1) fb *= k; else fa /= k;
        let d = (fa - fb) % 1;
        if (d > 0.5) d -= 1;
        if (d < -0.5) d += 1;
        return d * Math.min(pa, pb);
    }

    empezarTransicion() {
        const a = this.actual, b = this.siguiente;
        const plan = planTransicion(a, b);
        plan.casa = plan.casa && this.casar;
        if (!plan.casa) plan.ritmo = b.tempo;
        this.trans = { plan, estado: 'previo', b, intentos: 0 };
        this.fijar(this.otro.vol.gain, 0);
        this.fijar(this.otro.graves.gain, plan.casa ? -16 : 0);
        this.arrancarEntrante();
        this.alCambiar();
    }

    arrancarEntrante() {
        const t = this.trans, { plan, b, intentos } = t;
        t.desde = this.ctx.currentTime;
        t.espera = Math.min(6 + 2 * intentos, 10);
        this.poner(this.otro, b, (b.entrada ?? b.energia.inicio) - PREVIO * plan.ritmo, plan.ritmo);
        // Si el navegador se niega, no hace falta esperar tanto para volver a intentarlo.
        this.otro.el.play().catch(() => { if (this.trans === t && t.intentos === intentos) t.espera = 1; });
    }

    get entranteLista() {
        const { el } = this.otro;
        return !el.paused && !el.seeking && el.readyState >= 3 && el.currentTime > 0;
    }

    // A veces una canción no arranca. Mientras tanto sigue sonando la anterior, y aquí se vuelve a intentar:
    // primero tal cual y después cargándola de nuevo, cada vez con algo más de paciencia.
    vigilarEntrante() {
        const t = this.trans;
        if (this.ctx.currentTime - t.desde < t.espera) return;
        t.intentos++;
        this.reintentos++;
        this.otro.el.pause();
        if (t.intentos > 1) this.otro.url = null;
        this.arrancarEntrante();
    }

    fundir() {
        const t = this.trans, ahora = this.ctx.currentTime + 0.02;
        const dur = t.dur = Math.min(this.segundosFundido(),
            Math.max(2, (this.actual.dur - this.plato.el.currentTime) / this.actual.tempo - 0.3));
        const curva = f => Float32Array.from({ length: 65 }, (_, i) => f(i / 64 * Math.PI / 2));
        const A = this.plato, B = this.otro;
        A.vol.gain.cancelScheduledValues(0);
        B.vol.gain.cancelScheduledValues(0);
        A.vol.gain.setValueCurveAtTime(curva(x => Math.cos(x) * A.cancion.ganancia), ahora, dur);
        B.vol.gain.setValueCurveAtTime(curva(x => Math.sin(x) * B.cancion.ganancia), ahora, dur);
        if (t.plan.casa) {
            // Relevo de graves a mitad del fundido, como haría un DJ.
            const m = ahora + dur / 2;
            for (const [p, de, a] of [[A, 0, -16], [B, -16, 0]]) {
                p.graves.gain.cancelScheduledValues(0);
                p.graves.gain.setValueAtTime(de, m - 0.4);
                p.graves.gain.linearRampToValueAtTime(a, m + 0.4);
            }
        }
        t.estado = 'fundido';
        t.fin = ahora + dur;
        t.errores = [];
        this.alCambiar();
    }

    terminarFundido() {
        const t = this.trans;
        this.plato.el.pause();
        this.fijar(this.plato.vol.gain, 0);
        if (t.plan.casa && t.errores.length) {
            const e = t.errores.map(Math.abs).sort((x, y) => x - y);
            this.registro.push({ de: this.actual.nombre, a: t.b.nombre, ms: Math.round(e[Math.floor(e.length * 0.9)] * 1000) });
        }
        this.activo = 1 - this.activo;
        this.indice++;
        this.trans = null;
        this.ultimoClic = null;
        this.alCambiar();
    }

    alTerminar(p) {
        if (p !== this.plato || !this.sonando) return;
        if (this.trans && this.trans.estado === 'previo' && !this.entranteLista) {
            // Se acabó la canción y la siguiente sigue sin arrancar: se prueba en este plato, que sí funcionaba.
            // Si tampoco, se descarta y entra la que venga detrás.
            const i = this.indice + 1;
            this.reintentos++;
            Promise.race([this.tocar(i), new Promise((_, no) => setTimeout(no, 5000))]).catch(() => {
                if (!this.sonando || this.indice !== i || !p.el.paused && p.el.currentTime > 0 && p.el.readyState >= 3) return;
                this.lista.splice(i, 1);
                this.indice = i - 1;
                this.alCambiar();
                this.alTerminar(p);
            });
        } else if (this.trans) {
            if (this.trans.estado === 'previo') this.fundir();
            this.terminarFundido();
        } else if (this.siguiente) this.tocar(this.indice + 1);
        else if (this.ultima) this.acabar();
        else setTimeout(() => this.alTerminar(p), 300);   // la siguiente aún se está preparando
    }

    acabar() {
        this.parar();
        this.alAcabar();
    }

    // Adelanta el paso a la siguiente canción sin cortar: fija la salida a unos segundos vista.
    saltar() {
        if (this.trans || !this.siguiente) return;
        this.actual.salida = this.plato.el.currentTime + (PREVIO + 0.3) * this.actual.tempo;
    }

    // Canción que manda ahora mismo: durante el fundido, ya es la entrante.
    get visible() {
        const f = this.trans && this.trans.estado === 'fundido';
        const p = f ? this.otro : this.plato;
        return { indice: this.indice + (f ? 1 : 0), cancion: f ? this.trans.b : this.actual, t: p.el.currentTime, v: f ? this.trans.plan.ritmo : p.el.playbackRate };
    }

    tic() {
        if (!this.sonando || this.indice < 0 || this.ctx.state !== 'running') return;
        const A = this.plato, B = this.otro, c = this.actual;
        const t = A.el.currentTime;

        if (!this.trans) {
            // Tras un fundido, la canción se desliza poco a poco hacia su tempo elegido.
            const v = A.el.playbackRate;
            if (Math.abs(v - c.tempo) > 0.001) this.velocidad(A, v + limitar(c.tempo - v, -0.0015, 0.0015));
            const s = this.puntoSalida();
            if (this.siguiente && t >= s - PREVIO * c.tempo) this.empezarTransicion();
            else if (this.ultima && c.salida !== undefined && t >= c.salida) {
                // Última canción de la sesión: se apaga poco a poco.
                if (!this.adios) {
                    this.adios = this.ctx.currentTime + 4;
                    A.vol.gain.setTargetAtTime(0, this.ctx.currentTime, 1);
                } else if (this.ctx.currentTime >= this.adios) { this.acabar(); return; }
            }
        } else {
            const { plan, estado } = this.trans;
            const listo = this.entranteLista, b = this.trans.b;
            // Tras un reintento hay que darle el mismo rato en silencio para cuadrarse.
            const cuadrada = !this.trans.intentos || B.el.currentTime >= (b.entrada ?? b.energia.inicio) - 0.2;
            if (plan.casa && listo) {
                // En silencio se corrige con decisión; al oírse, con retoques imperceptibles.
                const d = this.desfase(), tope = estado === 'previo' ? 0.3 : 0.02;
                const mult = Math.abs(d) < 0.006 ? 1 : 1 + limitar(d * (estado === 'previo' ? 1.6 : 0.5), -tope, tope);
                this.velocidad(B, plan.ritmo * mult);
                this.trans.d = d;
                if (estado === 'fundido') this.trans.errores.push(d);
            }
            if (listo) this.trans.desde = this.ctx.currentTime;
            if (estado === 'previo' && !listo) this.vigilarEntrante();
            else if (estado === 'previo' && t >= this.puntoSalida() && cuadrada) this.fundir();
            else if (estado === 'fundido' && this.ctx.currentTime >= this.trans.fin) this.terminarFundido();
        }
        if (this.clic) this.programarClics();
    }

    programarClics() {
        const { el, cancion: c } = this.plato;
        const ahora = this.ctx.currentTime + 0.005, t = oido(this.plato), v = el.playbackRate;
        let i = Math.max(0, Math.ceil(fase(c.golpes, t)));
        if (this.ultimoClic !== null && i <= this.ultimoClic) i = this.ultimoClic + 1;
        for (; i < c.golpes.length; i++) {
            const cuando = ahora + (c.golpes[i] - t) / v;
            if (cuando > ahora + 0.28) break;
            const o = this.ctx.createOscillator(), g = this.ctx.createGain();
            o.frequency.value = 1900;
            g.gain.setValueAtTime(0.5, cuando);
            g.gain.exponentialRampToValueAtTime(0.001, cuando + 0.045);
            o.connect(g).connect(this.ctx.destination);
            o.start(cuando);
            o.stop(cuando + 0.05);
            this.ultimoClic = i;
        }
    }
}

if (typeof module !== 'undefined') module.exports = { limitar, factorCadencia, cadencia, otraCadencia, fase, planTransicion, pulsoFirme, Mezclador };
