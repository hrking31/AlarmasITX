// Fechas y horas siempre en hora de Colombia, como el servidor y los ESP (las gráficas se
// guardan por día de Bogotá). Si se usara la hora del navegador, quien mire el tablero
// desde otra zona vería «hoy» en otro día y las gráficas saldrían vacías.
// Se prueba en tests/fechas.test.js.

export const ZONA_HORARIA = "America/Bogota";

// "2026-03-09": el día de hoy en Bogotá (o el de la fecha que se pase)
export const fechaBogota = (ahora = new Date()) =>
  ahora.toLocaleDateString("sv-SE", { timeZone: ZONA_HORARIA });

// Hora de una marca de tiempo (ms) en Bogotá. `formato` permite cambiar las
// opciones de visualización (por defecto, hora y minutos).
export const horaBogota = (
  ms,
  formato = { hour: "numeric", minute: "2-digit" },
) =>
  new Date(ms).toLocaleTimeString("es-CO", {
    ...formato,
    timeZone: ZONA_HORARIA,
  });
