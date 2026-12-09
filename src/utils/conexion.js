// Regla de conexión de cada sala, sin React ni Firebase (se prueba en tests/conexion.test.js).
// Solo es visual: el aviso por Telegram lo decide el servidor (verificarConexionSensores).

// 90 s = 1,5 veces el intervalo de heartbeat (60 s) de los ESP
export const UMBRAL_HEARTBEAT_MS = 90_000;

// El ESP está en línea si su último heartbeat es reciente
export const espEnLinea = (heartbeatTimestamp, ahora) =>
  Boolean(heartbeatTimestamp) && ahora - heartbeatTimestamp < UMBRAL_HEARTBEAT_MS;

// Sala 4: necesita el ESP y además el sensor Bluetooth («estado» === "online").
// Salas 1 a 3: solo el ESP. Esta diferencia está fijada por el nombre de la sala.
export const conexionSala = (sala, heartbeatTimestamp, estadoBluetooth, ahora) => {
  const espOnline = espEnLinea(heartbeatTimestamp, ahora);
  const esSala4 = sala === "Sala_4";
  const bluetoothOK = espOnline && estadoBluetooth === "online";

  return {
    espOnline,
    esSala4,
    bluetoothOK,
    conexionTotalOk: esSala4 ? bluetoothOK : espOnline,
  };
};
