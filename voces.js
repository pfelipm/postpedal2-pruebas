// PostPedal 2. Copyright (C) 2026 Pablo Felip Monferrer. Licencia AGPL-3.0, con crédito visible (véase README.md).

// Lo genera voces/montar.py: dónde está cada frase en el audio de su voz, [inicio, duración] en segundos.
const VOCES = {
    femenina: {
        archivo: 'voz-femenina.mp3', huella: '0ea491193e', frases: {
            inicio1: [0.25, 2.533], inicio2: [3.033, 2.96], carga1: [6.243, 1.403], carga2: [7.896, 2.558], carga3: [10.704, 2.929], prepara1: [13.883, 1.953],
            prepara2: [16.086, 0.992], tres1: [17.327, 0.417], dos1: [17.994, 0.49], uno1: [18.735, 0.421], arriba1: [19.405, 0.525], tres2: [20.18, 0.477],
            dos2: [20.907, 0.546], uno2: [21.703, 0.395], arriba2: [22.349, 0.544], animo1: [23.143, 1.933], animo2: [25.327, 2.305], animo3: [27.882, 2.231],
            aguanta1: [30.363, 1.787], aguanta2: [32.4, 1.651], sienta1: [34.301, 0.687], sienta2: [35.237, 1.329], baja1: [36.817, 1.731], baja2: [38.797, 2.811],
            serie1: [41.859, 2.792], serie2: [44.9, 2.329], manten1: [47.48, 1.507], manten2: [49.236, 1.443], segunda1: [50.93, 1.243], tercera1: [52.423, 2.151],
            cuarta1: [54.824, 2.311], quinta1: [57.384, 1.066], ultima1: [58.7, 1.882], finserie1: [60.832, 3.71], finserie2: [64.792, 3.291], minuto2: [68.333, 2.837],
            empuja1: [71.42, 2.595], empuja2: [74.265, 2.392], meta1: [76.907, 3.336], mitad1: [80.493, 2.345], mitad2: [83.088, 2.924], final1: [86.262, 2.825],
            final2: [89.337, 1.876], calma1: [91.463, 3.758], calma2: [95.471, 3.993], fin1: [99.714, 3.192], fin2: [103.156, 2.463], aprieta1: [105.869, 2.176],
            aprieta2: [108.295, 1.92], aprieta3: [110.465, 0.931], suave1: [111.647, 1.556], suave2: [113.453, 2.945], suave3: [116.647, 1.695], rapido1: [118.593, 2.764],
            rapido2: [121.607, 1.752], lento1: [123.609, 2.628], lento2: [126.486, 2.015]
        }
    },
    masculina: {
        archivo: 'voz-masculina.mp3', huella: '95952c57d5', frases: {
            inicio1: [0.25, 2.893], inicio2: [3.393, 2.794], carga1: [6.437, 1.399], carga2: [8.086, 1.605], carga3: [9.941, 1.913], prepara1: [12.104, 1.357],
            prepara2: [13.711, 1.353], tres1: [15.314, 0.466], dos1: [16.03, 0.402], uno1: [16.682, 0.416], arriba1: [17.348, 0.508], tres2: [18.106, 0.347],
            dos2: [18.703, 0.378], uno2: [19.331, 0.361], arriba2: [19.942, 0.471], animo1: [20.663, 2.281], animo2: [23.194, 1.4], animo3: [24.844, 1.488],
            aguanta1: [26.582, 1.814], aguanta2: [28.646, 1.633], sienta1: [30.529, 0.724], sienta2: [31.503, 0.712], baja1: [32.464, 1.936], baja2: [34.65, 1.609],
            serie1: [36.509, 1.795], serie2: [38.554, 1.788], manten1: [40.592, 1.168], manten2: [42.01, 1.259], segunda1: [43.519, 1.169], tercera1: [44.939, 1.204],
            cuarta1: [46.392, 1.044], quinta1: [47.686, 1.048], ultima1: [48.984, 1.454], finserie1: [50.689, 2.61], finserie2: [53.549, 3.16], minuto1: [56.958, 1.172],
            minuto2: [58.38, 1.584], empuja1: [60.214, 2.635], empuja2: [63.1, 2.344], meta1: [65.694, 3.112], meta2: [69.055, 2.69], mitad1: [71.996, 1.241],
            mitad2: [73.487, 2.072], final1: [75.809, 2.817], final2: [78.876, 1.704], calma1: [80.83, 2.52], calma2: [83.601, 2.936], fin1: [86.787, 1.973],
            fin2: [89.01, 2.589], aprieta1: [91.849, 2.183], aprieta2: [94.282, 1.68], aprieta3: [96.213, 1.575], suave1: [98.038, 1.75], suave2: [100.037, 1.931],
            suave3: [102.218, 2.208], rapido1: [104.677, 1.765], rapido2: [106.692, 2.667], lento1: [109.609, 2.283], lento2: [112.143, 1.933]
        }
    }
};

if (typeof module !== 'undefined') module.exports = { VOCES };
