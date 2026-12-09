// Cuándo una sala se ve «fuera de rango» en el tablero (tests/temperatura.test.js).
// Igual que el aviso por Telegram del servidor: solo es crítico por ENCIMA del umbral;
// con la temperatura justo en el umbral (28 y umbral 28) todavía es normal.

// ¿Se pinta la sala en rojo? Manda la bandera que deja el servidor en
// /alertas/{sala} (con histéresis: entra al pasar del umbral y sale 0,5 °C por debajo),
// para que pantalla y Telegram digan siempre lo mismo. Si la bandera aún no existe
// (la sala nunca ha cruzado, o la app no tiene permiso para leerla), se usa la regla
// simple de arriba. Sin una lectura numérica nunca es crítica.
export const salaCritica = (alerta, temperatura, umbral) => {
  if (typeof temperatura !== "number" || !Number.isFinite(temperatura)) {
    return false;
  }
  if (alerta && typeof alerta.critica === "boolean") return alerta.critica;
  if (alerta && (alerta.estado === "alta" || alerta.estado === "baja")) {
    return alerta.estado === "alta";
  }
  return esCritico(temperatura, umbral);
};

export const esCritico = (temperatura, umbral) =>
  typeof temperatura === "number" &&
  Number.isFinite(temperatura) &&
  typeof umbral === "number" &&
  Number.isFinite(umbral) &&
  temperatura > umbral;
