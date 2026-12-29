// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Viaje 3D: la sesión convertida en un camino que se recorre a golpe de pedal. Cada aro cruza la
// cámara con una pedalada, el color es la zona de esfuerzo que viene y las paredes son el espectro
// de la música. Con esfuerzo el camino es un túnel; al recuperar, se abre a cielo descubierto.
// WebGL2 sin bibliotecas.

if (typeof module !== 'undefined') Object.assign(globalThis, require('./mezclador.js'), require('./sesion.js'));

const CUARTOS = 4;          // cortes del camino por pedalada
const CORTES = 128;         // cortes visibles: 32 pedaladas por delante
const SECTORES = 24, BANDAS = 12;

// Cómo son las curvas según el tramo: largo en pedaladas, lo cerradas que son y la recta que las separa.
const CURVAS = {
    valle: { largo: [26, 44], fuerza: [0.010, 0.018], recta: [0, 6] },
    rodar: { largo: [22, 38], fuerza: [0.014, 0.022], recta: [0, 8] },
    subida: { largo: [11, 17], fuerza: [0.028, 0.038], recta: [2, 6] },      // horquillas
    ataque: { largo: [26, 40], fuerza: [0.002, 0.006], recta: [6, 14] }      // casi recto
};

// Trazado propio de la sesión: curvatura lateral de cada pedalada y giro del túnel en el gran final.
function trazarCurvas(esfuerzo, rpm, total, semilla) {
    const azar = azarCon(semilla), entre = ([a, b]) => a + azar() * (b - a), n = esfuerzo.length;
    for (let i = 0; i < 8; i++) azar();
    const curva = new Float32Array(n), giro = new Float32Array(n), espiral = new Float32Array(n);
    const tipo = i => esfuerzo[i] < 60 ? 'valle' : esfuerzo[i] >= 80 ? 'ataque' : rpm[i] < 72 ? 'subida' : 'rodar';
    let lado = azar() < 0.5 ? -1 : 1;
    for (let a = 0, b; a < n; a = b) {
        const c = CURVAS[tipo(a)];
        for (b = a + 1; b < n && tipo(b) === tipo(a);) b++;
        // Cada curva nace y muere recta, así que los tramos encajan sin tirones.
        for (let p = a + Math.min(entre(c.recta), (b - a) / 4); b - p >= 4;) {
            let largo = entre(c.largo);
            if (b - p - largo < c.largo[0] * 0.6) largo = b - p;
            const fuerza = entre(c.fuerza) * Math.min(1, largo / c.largo[0]) * lado;
            for (let i = Math.ceil(p); i < p + largo && i < b; i++) curva[i] = fuerza * Math.sin(Math.PI * (i - p) / largo) ** 2;
            p += largo + entre(c.recta);
            if (azar() < 0.8) lado = -lado;
        }
    }
    // Gran final: el último tramo al máximo de la sesión, si es lo bastante duro para ir en túnel.
    let max = 0, fin = total - 1;
    for (let i = 0; i < total; i++) max = Math.max(max, esfuerzo[i]);
    while (fin > 0 && esfuerzo[fin] < max - 2) fin--;
    let ini = fin;
    while (ini > 0 && esfuerzo[ini - 1] >= max - 2) ini--;
    const largo = fin + 1 - ini;
    if (max < 70 || largo < 16) return { curva, giro, espiral, final: null };
    // Vueltas enteras, para que el túnel acabe derecho antes de salir al valle.
    const vueltas = Math.max(1, Math.round(largo / 22)), marcha = i => { const u = limitar(Math.min(i, largo - i) / (largo * 0.25), 0, 1); return u * u * (3 - 2 * u); };
    let suma = 0, hecho = 0;
    for (let i = 0; i < largo; i++) suma += marcha(i + 0.5);
    for (let i = ini; i < n; i++) {
        giro[i] = lado * 2 * Math.PI * vueltas * Math.min(1, hecho / suma);
        if (i < ini + largo) { espiral[i] = marcha(i - ini); hecho += marcha(i - ini + 0.5); }
    }
    return { curva, giro, espiral, final: { ini, fin: ini + largo, vueltas } };
}

// Esfuerzo de cada pedalada de la sesión, pedalada en la que empieza cada canción, las que van de pie y las de las metas volantes.
function trazarViaje(sesion, ratos = [], metas = []) {
    const esfuerzo = [], rpm = [], inicio = [];
    for (const c of sesion.canciones) {
        const f = factorCadencia(c), g = c.golpes, f0 = fase(g, c.entrada);
        const n = Math.max(1, Math.round((fase(g, c.salida) - f0) * f));
        inicio.push(esfuerzo.length);
        for (let j = 0, k = 0; j < n; j++) {
            const q = limitar(f0 + (j + 0.5) / f, 0, g.length - 1.001), i = Math.floor(q), t = g[i] + (q - i) * (g[i + 1] - g[i]);
            while (k < c.tramos.length - 1 && t >= c.tramos[k].b) k++;
            esfuerzo.push(c.tramos[k].esfuerzo);
            rpm.push(c.tramos[k].rpm ? c.tramos[k].rpm[0] : cadencia(c) * c.tempo);
        }
    }
    const total = esfuerzo.length;
    for (let i = 0; i < 40; i++) esfuerzo.push(45);     // más allá de la meta, camino abierto
    // Versión suave, para que el camino se abra y se cierre poco a poco.
    const suave = esfuerzo.map((_, i) => { let s = 0, n = 0; for (let k = Math.max(0, i - 3); k <= Math.min(esfuerzo.length - 1, i + 3); k++) { s += esfuerzo[k]; n++; } return s / n; });
    // La misma sesión da siempre el mismo camino.
    let semilla = (sesion.op && sesion.op.semilla) || 1;
    for (const x of [...sesion.canciones.map(c => c.nombre), total, sesion.media].join('|')) semilla = Math.imul(semilla ^ x.charCodeAt(0), 16777619);
    const traza = { esfuerzo, suave, inicio, total, ...trazarCurvas(esfuerzo, rpm, total, semilla) };
    traza.dePie = ratos.map(r => { const c = sesion.canciones[r.cancion], en = t => Math.round(pedalada(traza, c, r.cancion, t)); return { ini: en(r.a), fin: en(r.b) }; });
    traza.metas = metas.map(m => Math.round(pedalada(traza, sesion.canciones[m.cancion], m.cancion, m.s)));
    return traza;
}

// Pedaladas recorridas en el instante t de una canción de la sesión.
function pedalada(traza, c, indice, t) {
    return Math.max(0, traza.inicio[indice] + (fase(c.golpes, t) - fase(c.golpes, c.entrada)) * factorCadencia(c));
}

function crearViaje(lienzo) {
    const gl = lienzo.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return null;

    const COMUN = `#version 300 es
    precision highp float;
    uniform highp sampler2D datos;      // fila 0: centro y apertura; fila 1: color y giro del túnel; fila 2: postura
    uniform float banda[${BANDAS}];
    uniform vec2 escala;                // proyección horizontal y vertical
    uniform vec4 cam;                   // desplazamiento x, y; giro; golpe de pedal
    uniform float primero, energia, tiempo;
    const float PI = 3.14159265;
    float azar(vec2 p) { p = fract(p * vec2(.1031, .11369)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    float nota(float ang) { float x = (.5 - .5 * cos(ang)) * ${BANDAS - 1}.; int i = int(x); return mix(banda[i], banda[min(i + 1, ${BANDAS - 1})], fract(x)); }
    // Punto de la pared: corte k, ángulo (0 = suelo, ±PI = techo). dentro acerca el punto al centro.
    vec3 pared(int k, float ang, float dentro) {
        vec4 c = texelFetch(datos, ivec2(k, 0), 0);
        float n = primero + float(k);
        float a = ang + texelFetch(datos, ivec2(k, 1), 0).a;
        vec2 tubo = vec2(sin(a), -cos(a)) * (1. - dentro) * (1. - .1 * nota(ang) * energia);
        float lado = abs(ang) / PI, s = sign(ang);
        // A cielo abierto, la misma pared se desenrolla: calzada llana y montañas a los lados.
        float monte = pow(max(0., lado - .16) / .84, 1.35) * (.45 + 1.25 * azar(vec2(floor(n / 2.) , floor(ang * 5.) + 40.)));
        monte *= 1.15 + .5 * nota(ang) * energia;
        vec2 campo = vec2(s * (lado * 1.1 + lado * lado * 4.6), -1. + monte + dentro);
        return vec3(c.xy + mix(tubo, campo, c.w), c.z);
    }
    vec4 proyectar(vec3 p) {
        p.xy -= cam.xy;
        float a = cam.z; p.xy = mat2(cos(a), sin(a), -sin(a), cos(a)) * p.xy;
        return vec4(p.xy * escala, 0., p.z);
    }
    float niebla(float z) { return exp(-max(z, 0.) * .062) * smoothstep(.0, 1.3, z) * smoothstep(${(CORTES * 0.6 - 1).toFixed(1)}, ${(CORTES * 0.42).toFixed(1)}, z); }
    `;
    const PINTAR = `#version 300 es
    precision mediump float;
    uniform sampler2D cartel;
    in vec4 tinta; in vec2 uv; out vec4 color;
    void main() {`;

    const PROGRAMAS = {
        // Aros: uno brillante por pedalada y tres tenues entre medias.
        aros: [`out vec4 tinta; out vec2 uv;
        void main() {
            int k = gl_InstanceID; float n = primero + float(k), mayor = mod(n, ${CUARTOS}.) < .5 ? 1. : 0.;
            float ang = (float(gl_VertexID / 2) / 72. * 2. - 1.) * PI, v = float(gl_VertexID % 2) * 2. - 1.;
            vec4 c = texelFetch(datos, ivec2(k, 0), 0), t = texelFetch(datos, ivec2(k, 1), 0);
            // Postura: x, de pie; y, arco para levantarse; z, arco para sentarse.
            vec4 m = texelFetch(datos, ivec2(k, 2), 0);
            float arco = max(m.y, m.z), ancho = mix(.022, .06, mayor) + .15 * m.y + .06 * m.z;
            vec3 p = pared(k, ang, (v + 1.) * ancho);
            gl_Position = proyectar(p);
            float borde = mix(1., smoothstep(1., .72, abs(ang) / PI), c.w);
            float luz = mix(.1, .85 + .35 * cam.w, mayor) * niebla(p.z) * borde * mix(1., .6, c.w);
            // Los arcos se ven venir desde lejos y laten con cada pedalada.
            luz = mix(luz, (1.1 + .5 * cam.w) * sqrt(niebla(p.z)), arco);
            tinta = vec4(mix(t.rgb, vec3(1), max(mayor * mix(.12, .75, m.x), arco)), luz); uv = vec2(0, v);
        }`, `float d = abs(uv.y); color = vec4((tinta.rgb * exp(-d * d * 5.) + vec3(.7) * smoothstep(.22, .0, d)) * tinta.a, 1); }`],
        // Losetas: el ecualizador, repartido por las paredes.
        losetas: [`out vec4 tinta; out vec2 uv;
        void main() {
            int k = gl_InstanceID / ${SECTORES}, s = gl_InstanceID % ${SECTORES};
            vec2 e = vec2(gl_VertexID % 2, gl_VertexID / 2); float n = primero + float(k);
            float paso = 2. * PI / ${SECTORES}., ang = -PI + (float(s) + mix(.09, .91, e.x)) * paso, medio = -PI + (float(s) + .5) * paso;
            vec3 a = pared(k, ang, .0), b = pared(min(k + 1, ${CORTES - 1}), ang, .0);
            vec3 p = mix(a, b, mix(.1, .9, e.y));
            vec4 c = texelFetch(datos, ivec2(k, 0), 0), t = texelFetch(datos, ivec2(k, 1), 0);
            float r = azar(vec2(n, float(s))), nivel = nota(medio);
            float luz = smoothstep(1. - nivel * .95, 1.15 - nivel * .95, r) * (.18 + .6 * nivel) + .025;
            luz *= mix(1., .55 * smoothstep(1., .75, abs(medio) / PI), c.w);
            gl_Position = proyectar(p);
            vec3 violeta = vec3(.42, .33, .95);
            tinta = vec4(mix(t.rgb * (.7 + .6 * azar(vec2(n * .7, float(s)))), violeta, step(.88, azar(vec2(float(s), n * 1.7)))), luz * niebla(p.z) * energia); uv = e * 2. - 1.;
        }`, `vec2 d = smoothstep(vec2(1.), vec2(.6), abs(uv)); color = vec4(tinta.rgb * tinta.a * (.55 + .45 * d.x * d.y), 1); }`],
        // Raíles: líneas a lo largo del camino.
        railes: [`out vec4 tinta; out vec2 uv;
        void main() {
            int k = gl_VertexID / 2; float v = float(gl_VertexID % 2) * 2. - 1.;
            float paso = 2. * PI / ${SECTORES}., a0 = -PI + float(gl_InstanceID) * paso;
            bool calzada = gl_InstanceID == ${SECTORES / 2 - 2} || gl_InstanceID == ${SECTORES / 2 + 2};
            vec4 c = texelFetch(datos, ivec2(k, 0), 0), t = texelFetch(datos, ivec2(k, 1), 0);
            vec3 p = pared(k, a0 + v * (calzada ? .02 : .009), .0);
            gl_Position = proyectar(p);
            // Donde el túnel gira se encienden más raíles, para que se vea la espiral.
            float vuelta = min(1., 12. * abs(texelFetch(datos, ivec2(min(k + 1, ${CORTES - 1}), 1), 0).a - t.a));
            float luz = (calzada ? .75 : .17 + (gl_InstanceID % 4 == 0 ? .55 * vuelta : 0.)) * niebla(p.z) * mix(1., smoothstep(1.02, .7, abs(a0) / PI), c.w);
            tinta = vec4(mix(t.rgb, vec3(1), calzada ? .35 : .1), luz); uv = vec2(0, v);
        }`, `color = vec4(tinta.rgb * tinta.a * exp(-uv.y * uv.y * 2.), 1); }`],
        // Estrellas fijas en el cielo y polvo que pasa.
        puntos: [`uniform float recorrido, giro, punto; out vec4 tinta; out vec2 uv;
        void main() {
            float i = float(gl_VertexID), a = azar(vec2(i, 3.)), b = azar(vec2(i, 7.)), d = azar(vec2(i, 11.));
            vec4 aqui = texelFetch(datos, ivec2(6, 0), 0);
            uv = vec2(0);
            if (gl_VertexID < 260) {
                vec3 p = vec3((fract(a + giro) - .5) * 34., b * b * 15. - 1., 9.);
                gl_Position = proyectar(p);
                gl_PointSize = punto * (1. + 1.8 * d * d);
                tinta = vec4(.8, .86, 1., (.25 + .6 * d) * (.75 + .25 * sin(tiempo * (1. + 2. * a) + i)) * mix(.12, 1., aqui.w));
            } else {
                float largo = 26., z = largo * (1. - fract(a + recorrido / largo));
                int k = clamp(int(z / .6 + 2.3), 0, ${CORTES - 1});
                vec4 c = texelFetch(datos, ivec2(k, 0), 0), t = texelFetch(datos, ivec2(k, 1), 0);
                float g = b * 6.2832, r = .35 + .55 * d;
                gl_Position = proyectar(vec3(c.xy + vec2(cos(g), sin(g)) * r * mix(1., 1.8, c.w), z));
                gl_PointSize = punto * clamp(5. / z, .8, 5.);
                tinta = vec4(mix(t.rgb, vec3(1), .5), .5 * niebla(z));
            }
        }`, `vec2 q = gl_PointCoord * 2. - 1.; color = vec4(tinta.rgb * tinta.a * smoothstep(1., .1, dot(q, q)), 1); }`],
        // Estrellas fugaces, cometas y meteoritos. tinta.a: largo de la cola en radios (negativo, cometa).
        fugaz: [`uniform vec4 astro; uniform vec4 brillo; uniform vec2 forma; out vec4 tinta; out vec2 uv;
        void main() {
            vec2 e = vec2(gl_VertexID % 2, gl_VertexID / 2), eje = normalize(astro.zw), lado = vec2(-eje.y, eje.x);
            float w = forma.x, L = forma.y, alto = L < 0. ? 9. : 4.;
            uv = vec2(mix(-abs(L), 4., e.x), (e.y * 2. - 1.) * alto);
            gl_Position = proyectar(vec3(astro.xy + (eje * uv.x + lado * uv.y) * w, 9.));
            tinta = vec4(brillo.rgb * brillo.a, L);
        }`, `float L = abs(tinta.a), s = clamp(-uv.x / L, 0., 1.), r = dot(uv, uv);
            bool cometa = tinta.a < 0.;
            float an = cometa ? .7 + 4.2 * s : 1. - .8 * s, d = uv.y / an;
            float cola = pow(1. - s, cometa ? 1.7 : 2.2) * exp(-d * d) * exp(-2. * pow(max(uv.x, 0.), 2.));
            vec3 c = tinta.rgb * (cola * .75 + exp(-r * .8)) + vec3(length(tinta.rgb) * .75) * exp(-r * 2.6);
            if (cometa) { float q = uv.y + uv.x * .1; c += vec3(.25, .5, 1.) * length(tinta.rgb) * .3 * pow(1. - s, 1.3) * exp(-q * q * 1.4) * step(uv.x, 0.); }
            color = vec4(c, 1); }`],
        // Resplandor de un meteorito al caer tras el horizonte.
        impacto: [`uniform vec4 astro; uniform vec4 brillo; out vec4 tinta; out vec2 uv;
        void main() {
            uv = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2. - 1.;
            gl_Position = proyectar(vec3(astro.xy + uv * vec2(1., .5) * astro.z, 9.));
            tinta = vec4(brillo.rgb * brillo.a, astro.w);
        }`, `float r = length(uv); if (r > 1.) discard;
            float onda = exp(-pow((r - tinta.a) * 16., 2.)) * (1. - tinta.a) * .5;
            color = vec4(tinta.rgb * (pow(1. - r, 2.6) + onda * smoothstep(-.1, .35, uv.y)), 1); }`],
        // Luz al fondo: del color de lo que viene.
        fondo: [`out vec4 tinta; out vec2 uv;
        void main() {
            uv = vec2(gl_VertexID % 2, gl_VertexID / 2) * 2. - 1.;
            vec4 c = texelFetch(datos, ivec2(48, 0), 0), t = texelFetch(datos, ivec2(44, 1), 0);
            gl_Position = proyectar(vec3(c.xy + vec2(0, .9 * c.w) + uv * mix(15., 24., c.w), c.z));
            tinta = vec4(mix(t.rgb, vec3(.39, .4, .95), .45), .5 + .22 * energia);
        }`, `float r = length(uv); if (r > 1.) discard;
            float aro = smoothstep(.93, 1., cos(r * 44.)) * .09 * (1. - r);
            color = vec4(tinta.rgb * tinta.a * (pow(1. - r, 3.2) + .3 * smoothstep(.09, .05, r) + aro), 1); }`]
    };

    // Pórtico de meta: una sola imagen, dibujada aquí mismo, que se coloca de pie en el camino.
    PROGRAMAS.meta = [`uniform vec2 sitio; out vec4 tinta; out vec2 uv;
        void main() {
            uv = vec2(gl_VertexID % 2, gl_VertexID / 2);
            int k = int(sitio.x); vec4 a = texelFetch(datos, ivec2(k, 0), 0), b = texelFetch(datos, ivec2(k + 1, 0), 0);
            vec3 c = mix(a.xyz, b.xyz, sitio.y);
            vec2 p = (uv * 2. - 1.) * vec2(.92, .78) + vec2(0., .04);
            gl_Position = proyectar(vec3(c.xy + p, c.z));
            float n = smoothstep(.3, 1.4, c.z) * (1. - smoothstep(34., 60., c.z));
            tinta = vec4(vec3(.75 + .25 * exp(-c.z * .03) + .25 * cam.w), n);
        }`, `vec4 t = texture(cartel, vec2(uv.x, 1. - uv.y)); color = vec4(t.rgb * tinta.rgb, t.a) * tinta.a; }`];
    function dibujarCartel() {
        const c = document.createElement('canvas'), g = c.getContext('2d'), N = 1024;
        c.width = c.height = N;
        g.shadowColor = '#fff'; g.shadowBlur = 26;
        g.fillStyle = '#fff';
        for (const x of [40, N - 72]) g.fillRect(x, 230, 32, N - 230);
        g.fillRect(24, 60, N - 48, 250);
        g.shadowBlur = 0;
        g.fillStyle = '#020617';
        g.fillRect(36, 116, N - 72, 138);
        for (const y of [60, 254]) for (let i = 0; i < 70; i++) if ((i % 35 + (i / 35 | 0)) % 2) g.fillRect(24 + i % 35 * 28, y + (i / 35 | 0) * 28, Math.min(28, N - 48 - i % 35 * 28), 28);
        g.fillStyle = '#fff';
        g.font = '900 104px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('META VOLANTE', N / 2, 190, N - 130);
        return c;
    }

    const compilar = (tipo, texto) => {
        const s = gl.createShader(tipo);
        gl.shaderSource(s, texto); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s));
        return s;
    };
    let prog, textura, cartel;
    function montar() {
        prog = {};
        for (const [n, [v, f]] of Object.entries(PROGRAMAS)) {
            const p = gl.createProgram(), u = {};
            gl.attachShader(p, compilar(gl.VERTEX_SHADER, COMUN + v));
            gl.attachShader(p, compilar(gl.FRAGMENT_SHADER, PINTAR + f));
            gl.linkProgram(p);
            if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
            for (const x of ['datos', 'banda', 'escala', 'cam', 'primero', 'energia', 'tiempo', 'recorrido', 'giro', 'punto', 'astro', 'brillo', 'forma', 'sitio', 'cartel']) u[x] = gl.getUniformLocation(p, x);
            prog[n] = { p, u };
        }
        cartel = gl.createTexture();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, cartel);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, dibujarCartel());
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.activeTexture(gl.TEXTURE0);
        textura = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, textura);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, CORTES, 3);
        for (const x of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, x, gl.NEAREST);
        gl.bindVertexArray(gl.createVertexArray());
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
    }
    try { montar(); } catch (e) { console.warn('Viaje 3D no disponible:', e.message); return null; }
    lienzo.addEventListener('webglcontextlost', e => e.preventDefault());
    lienzo.addEventListener('webglcontextrestored', () => { try { montar(); } catch { /* se queda en negro */ } });

    const COLOR = ZONAS.map(z => [1, 3, 5].map(i => parseInt(z.color.slice(i, i + 2), 16) / 255));
    const datos = new Float32Array(CORTES * 12), banda = new Float32Array(BANDAS), techo = new Float32Array(BANDAS).fill(120);
    let P = null, tiempo = 0, bytes = null, energia = 0.4, calidad = 1, lentos = 0, cuadros = 0, giro = 0, ladeo = 0, alza = 0;

    // --- El cielo del valle ---
    // Cada astro espera un tiempo al azar y, cumplido, sale con el siguiente golpe de la música.
    const cielo = [], azar = (a, b) => a + Math.random() * (b - a);
    const turno = { fugaz: 2, meteorito: 9, cometa: 5 };
    let agudos = 0, graves = 0, golpeA = false, golpeG = false, abierto = false;

    function lanzar(tipo, hw = 4, hh = 6) {
        const s = Math.random() < 0.5 ? -1 : 1;
        if (tipo === 'fugaz') cielo.push({ tipo, x: s * azar(0.1, 0.9) * hw, y: Math.max(1.6, azar(0.26, 0.5) * hh), vx: -s * azar(5, 9), vy: -azar(1.2, 3), t: 0, dura: azar(0.8, 1.3), w: azar(0.035, 0.05), largo: azar(55, 90), luz: 0.95, rgb: [0.72, 0.85, 1] });
        else if (tipo === 'meteorito') {
            const dura = azar(1.5, 2.1), x = -s * azar(0.15, 0.7) * hw, vx = -s * azar(1.4, 2.4), vy = -azar(0.4, 0.5) * hh / dura;
            cielo.push({ tipo, x: x - vx * dura, y: 0.55 - vy * dura, vx, vy, t: 0, dura, w: 0.07, largo: 52, luz: 1, rgb: [1, 0.55, 0.2] });
        } else {
            const dura = azar(13, 18);
            cielo.push({ tipo, x: s * hw * 1.15, y: Math.max(1.7, azar(0.28, 0.42) * hh), vx: -s * hw * 2.5 / dura, vy: -azar(0.04, 0.12), t: 0, dura, w: 0.075, largo: -58, luz: 0.85, rgb: [0.5, 0.95, 0.95] });
        }
    }
    function moverCielo(dt, apertura, hw, hh) {
        // Al salir a cielo abierto no se hace esperar demasiado.
        if (apertura > 0.6 && !abierto) { abierto = true; turno.fugaz = azar(0.5, 2.5); turno.meteorito = azar(6, 14); turno.cometa = Math.min(turno.cometa, azar(3, 12)); }
        if (apertura < 0.3) abierto = false;
        for (const tipo in turno) {
            if (!abierto) break;
            turno[tipo] -= dt;
            // Si la música no da un golpe claro en 4 s, sale igualmente.
            const listo = tipo === 'cometa' || turno[tipo] < -4 || (tipo === 'fugaz' ? golpeA : golpeG);
            if (turno[tipo] > 0 || !listo) continue;
            lanzar(tipo, hw, hh);
            turno[tipo] = tipo === 'fugaz' ? azar(1.5, 8) : tipo === 'meteorito' ? azar(12, 30) : azar(30, 70);
        }
        for (let i = cielo.length - 1; i >= 0; i--) {
            const a = cielo[i];
            a.t += dt; a.x += (a.vx || 0) * dt; a.y += (a.vy || 0) * dt;
            if (a.t < a.dura) continue;
            cielo.splice(i, 1);
            if (a.tipo === 'meteorito') cielo.push({ tipo: 'impacto', x: a.x, y: 0.45, t: 0, dura: 2.6 });
        }
    }
    function pintarCielo(usar, apertura) {
        for (const a of cielo) {
            const x = a.t / a.dura, u = usar(a.tipo === 'impacto' ? 'impacto' : 'fugaz');
            if (a.tipo === 'impacto') {
                gl.uniform4f(u.astro, a.x, a.y, 1.5 + 3 * Math.sqrt(x), 0.15 + 0.85 * Math.sqrt(x));
                gl.uniform4f(u.brillo, 1, 0.6, 0.3, 0.6 * Math.min(1, x * 9) * (1 - x) ** 2 * apertura);
            } else {
                // Aparece y se apaga con suavidad; el meteorito, en cambio, llega encendido al suelo.
                const luz = Math.min(1, x * 6) * (a.tipo === 'meteorito' ? 1 : Math.min(1, (1 - x) * 3));
                gl.uniform4f(u.astro, a.x, a.y, a.vx, a.vy);
                gl.uniform4f(u.brillo, ...a.rgb, a.luz * luz * apertura);
                gl.uniform2f(u.forma, a.w, a.largo * Math.min(1, 0.25 + x * 3));
            }
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        }
    }

    // Niveles de 0 a 1 por banda, relativos a lo más alto reciente: da igual el volumen de la canción.
    function escuchar(esp, dt) {
        if (!esp) return;
        bytes ??= new Uint8Array(esp.frequencyBinCount);
        esp.getByteFrequencyData(bytes);
        const hz = esp.context.sampleRate / esp.fftSize;
        let suma = 0;
        for (let b = 0; b < BANDAS; b++) {
            const a = Math.floor(45 * 2 ** (b * 0.68) / hz), z = Math.max(a + 1, Math.floor(45 * 2 ** ((b + 1) * 0.68) / hz));
            let m = 0;
            for (let i = a; i < z; i++) m = Math.max(m, bytes[i]);
            techo[b] = Math.max(90, m, techo[b] - dt * 1.2);
            const v = limitar((m / techo[b] - 0.55) / 0.45, 0, 1) ** 1.6;
            banda[b] += (v - banda[b]) * Math.min(1, dt * (v > banda[b] ? 30 : 7));
            suma += m;
        }
        // Un golpe es una banda que sube de pronto respecto a su nivel reciente.
        const g = (banda[0] + banda[1] + banda[2]) / 3, a = (banda[6] + banda[7] + banda[8] + banda[9]) / 4;
        golpeG = g > graves + 0.16; golpeA = a > agudos + 0.12;
        graves += (g - graves) * Math.min(1, dt * 3); agudos += (a - agudos) * Math.min(1, dt * 3);
        energia += (limitar(suma / BANDAS / 185, 0.25, 1.1) - energia) * Math.min(1, dt * 2.5);
    }

    function medir() {
        const d = Math.min(devicePixelRatio || 1, 1.75) * calidad, w = Math.max(1, Math.round(lienzo.clientWidth * d)), h = Math.max(1, Math.round(lienzo.clientHeight * d));
        if (lienzo.width !== w || lienzo.height !== h) { lienzo.width = w; lienzo.height = h; }
        return d;
    }

    // traza: camino de la sesión; meta: pedaladas recorridas; ritmo: pedaladas por segundo.
    function pintar(traza, meta, ritmo, dt, espectro) {
        if (gl.isContextLost()) return;
        // Si el dispositivo no llega, se baja la resolución antes que la fluidez.
        if (dt > 0.026) lentos++;
        if (++cuadros === 90) { if (lentos > 45 && calidad > 0.45) calidad *= 0.75; cuadros = lentos = 0; }
        const densidad = medir();
        dt = Math.min(dt, 0.1);
        tiempo += dt;
        escuchar(espectro, dt);
        // Se avanza al ritmo del pedal y se corrige el resto; un salto de canción se recorre a toda velocidad.
        if (P === null || Math.abs(meta - P) > 600) P = meta;
        const antesP = P;
        P += ritmo * dt;
        const falta = meta - P;
        P += limitar(falta * Math.min(1, dt * 6), -dt * 0.5, dt * 90);

        // Al cruzar una meta, el cielo que se abre lo celebra.
        if (traza.metas.some(m => antesP < m && P >= m && P - antesP < 2)) { turno.fugaz = 0; turno.meteorito = 3; turno.cometa = 1.5; }

        const q = P * CUARTOS, primero = Math.floor(q) - 4, L = 0.6, max = traza.esfuerzo.length - 1;
        const leer = (v, a) => { const x = limitar(a / CUARTOS, 0, max), i = Math.floor(x); return v[i] + (v[Math.min(max, i + 1)] - v[i]) * (x - i); };
        const suave = a => leer(traza.suave, a), rosca = a => leer(traza.espiral, a) * 0.011;
        // En el gran final, el camino se enrosca como un sacacorchos además de girar.
        const curvaX = a => leer(traza.curva, a) + rosca(a) * Math.sin(leer(traza.giro, a));
        // Con esfuerzo el camino se empina; al recuperar, baja.
        const curvaY = a => limitar((suave(a) - 66) / 30, -0.7, 1) * 0.0095 - rosca(a) * Math.cos(leer(traza.giro, a));
        let hx = 0, hy = 0, x = 0, y = 0, antes = q;
        for (let k = 0; k < CORTES; k++) {
            const a = primero + k, d = a - antes, o = k * 4, c = (CORTES + k) * 4;
            if (a > q) { hx += curvaX(a) * d; hy += curvaY(a) * d; x += hx * d * L; y += hy * d * L; antes = a; }
            const j = (CORTES * 2 + k) * 4, ciclo = a / CUARTOS;
            datos[j] = datos[j + 1] = datos[j + 2] = 0;
            for (const r of traza.dePie) if (ciclo >= r.ini && ciclo <= r.fin) { datos[j] = 1; datos[j + 1] = +(ciclo === r.ini); datos[j + 2] = +(ciclo === r.fin); }
            const s = suave(a), e = traza.esfuerzo[limitar(Math.floor(a / CUARTOS), 0, max)], rgb = COLOR[indiceZona(e)];
            const ab = 1 - limitar((s - 55) / 9, 0, 1);
            datos[o] = x; datos[o + 1] = y; datos[o + 2] = (a - q) * L + 1;     // +1: el aro sale de cuadro justo con el golpe
            datos[o + 3] = ab * ab * (3 - 2 * ab);
            datos[c] = rgb[0]; datos[c + 1] = rgb[1]; datos[c + 2] = rgb[2]; datos[c + 3] = leer(traza.giro, a);
        }
        // La mirada se adelanta en las curvas, más cuanto más estrecha es la pantalla.
        const w = lienzo.width, h = lienzo.height, m = 34 * 4, mira = limitar(1.15 - 0.45 * w / h, 0.5, 0.9);
        const mx = datos[m] / datos[m + 2] * mira, my = datos[m + 1] / datos[m + 2] * 0.45;
        for (let k = 0; k < CORTES; k++) { const o = k * 4; datos[o] -= mx * datos[o + 2]; datos[o + 1] -= my * datos[o + 2]; }
        giro += curvaX(q) * ritmo * CUARTOS * dt * 0.1;
        ladeo += (-curvaX(q + 10) * 7 - ladeo) * Math.min(1, dt * 2);
        // De pie, la cabeza sube y el cuerpo se balancea más.
        alza += ((traza.dePie.some(r => P >= r.ini && P < r.fin) ? 1 : 0) - alza) * Math.min(1, dt * 2.5);
        const golpe = (1 - (P - Math.floor(P))) ** 4;
        const zoom = 0.62 * Math.max(w, h * 0.92);

        gl.viewport(0, 0, w, h);
        gl.clearColor(0.008, 0.024, 0.09, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.bindTexture(gl.TEXTURE_2D, textura);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CORTES, 3, gl.RGBA, gl.FLOAT, datos);
        const usar = n => {
            const { p, u } = prog[n];
            gl.useProgram(p);
            gl.uniform1i(u.datos, 0);
            gl.uniform1fv(u.banda, banda);
            gl.uniform2f(u.escala, zoom * 2 / w, zoom * 2 / h);
            // El vaivén de quien pedalea: un lado por pierna.
            gl.uniform4f(u.cam, (0.035 + 0.035 * alza) * Math.sin(P * Math.PI * 2), -0.3 + 0.27 * alza + (0.012 + 0.012 * alza) * Math.cos(P * Math.PI * 4), ladeo, golpe);
            gl.uniform1f(u.primero, primero); gl.uniform1f(u.energia, energia); gl.uniform1f(u.tiempo, tiempo);
            return u;
        };
        usar('fondo'); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        const u = usar('puntos');
        gl.uniform1f(u.recorrido, q * L % 26); gl.uniform1f(u.giro, giro); gl.uniform1f(u.punto, 1.6 * densidad);
        gl.drawArrays(gl.POINTS, 0, 380);
        const apertura = datos[27];
        moverCielo(dt, apertura, w / 2 / zoom * 9, h / 2 / zoom * 9);
        pintarCielo(usar, apertura);
        usar('losetas'); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, (CORTES - 1) * SECTORES);
        usar('railes'); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CORTES * 2, SECTORES);
        usar('aros'); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 146, CORTES);
        for (const m of traza.metas) {
            const k = m * CUARTOS - primero;
            if (k < 1 || k > CORTES * 0.6) continue;
            // Tapa lo que tiene detrás, para que se lea.
            const u = usar('meta');
            gl.uniform1i(u.cartel, 1);
            gl.uniform2f(u.sitio, k, 0);
            gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            gl.blendFunc(gl.ONE, gl.ONE);
        }
    }

    return { pintar, lanzar, cielo, olvidar() { P = null; }, get calidad() { return calidad; }, get posicion() { return P; }, gl };
}

if (typeof module !== 'undefined') module.exports = { trazarViaje, pedalada, CURVAS };
