// Cuenta del horómetro del generador, sin React ni Firebase (se prueba en tests/horometro.test.js).
// Una «décima» son 6 minutos (0,1 h): el horómetro muestra 5 cifras de horas y 1 de décima.

export const MS_POR_DECIMA = 6 * 60 * 1000; // 360 000 ms
export const ALTO_CASILLA_PX = 28; // alto de cada número de la cinta de la casilla roja

// La planta puede llegar como 1/0 o true/false
export const estaEncendida = (estado) => estado === true || estado === 1;

// Tiempo total de funcionamiento en ms: lo acumulado en el servidor más, si la planta
// está encendida ahora, lo que lleva en este arranque (el servidor solo suma al apagarse).
export const tiempoAcumuladoMs = (
  totalMsAcumulados,
  estado,
  engineStartTimestamp,
  ahora,
) => {
  let ms = Number(totalMsAcumulados) || 0;

  if (estaEncendida(estado) && engineStartTimestamp) {
    ms += ahora - engineStartTimestamp;
  }

  return ms;
};

// Qué guardar al calibrar. Quien calibra escribe lo que debe MARCAR el horómetro ahora
// (el de la máquina), que en pantalla incluye las horas del arranque en curso. El servidor
// suma el ciclo completo (desde el arranque hasta la parada) al total guardado, así que lo
// guardado debe ser el objetivo menos lo que ya lleva corriendo. Si no, esas horas se
// sumarían dos veces al apagar la planta. Nunca menos de 0.
export const totalAGuardar = (
  objetivoMs,
  estado,
  engineStartTimestamp,
  ahora,
) => {
  const enCurso =
    estaEncendida(estado) && engineStartTimestamp
      ? Math.max(ahora - engineStartTimestamp, 0)
      : 0;

  return Math.max(Math.round(objetivoMs - enCurso), 0);
};

// Texto de 6 cifras: 5 de horas enteras y 1 de décima. Ej.: 1 h 30 min → "000015"
export const textoHorometro = (ms) => {
  const totalDecimas = Math.floor(ms / MS_POR_DECIMA);
  const horasEnteras = Math.floor(totalDecimas / 10)
    .toString()
    .padStart(5, "0");
  const decima = (totalDecimas % 10).toString();

  return `${horasEnteras}${decima}`;
};

// Cuánto sube la cinta de la última casilla (la roja), que avanza de forma continua
// dentro de la décima en curso: parte entera (0–9) más el progreso hacia la siguiente.
export const desplazamientoCasillaRoja = (ms) => {
  const totalDecimas = ms / MS_POR_DECIMA;
  const decimaActual = Math.floor(totalDecimas) % 10;
  const progreso = totalDecimas % 1;

  return (decimaActual + progreso) * ALTO_CASILLA_PX;
};
