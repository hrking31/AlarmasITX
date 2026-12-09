// Regla de conexión de las salas en el tablero (src/utils/conexion.js).
import { describe, expect, it } from "vitest";
import { UMBRAL_HEARTBEAT_MS, conexionSala, espEnLinea } from "../src/utils/conexion";

const AHORA = 1_000_000_000_000;

describe("ESP en línea (heartbeat reciente)", () => {
  it("el umbral es 90 s: 1,5 veces el intervalo de 60 s de los ESP", () => {
    expect(UMBRAL_HEARTBEAT_MS).toBe(90_000);
  });

  it("un heartbeat de hace 60 s (uno normal) está en línea", () => {
    expect(espEnLinea(AHORA - 60_000, AHORA)).toBe(true);
  });

  it("justo en el umbral ya no cuenta como en línea", () => {
    expect(espEnLinea(AHORA - 89_999, AHORA)).toBe(true);
    expect(espEnLinea(AHORA - 90_000, AHORA)).toBe(false);
  });

  it("sin heartbeat, está fuera de línea (y devuelve false, no 0 ni undefined)", () => {
    expect(espEnLinea(undefined, AHORA)).toBe(false);
    expect(espEnLinea(null, AHORA)).toBe(false);
    expect(espEnLinea(0, AHORA)).toBe(false);
  });
});

describe("conexión de una sala", () => {
  const reciente = AHORA - 30_000;
  const viejo = AHORA - 300_000;

  it("Salas 1 a 3: basta con el ESP, el Bluetooth no importa", () => {
    for (const sala of ["Sala_1", "Sala_2", "Sala_3"]) {
      expect(conexionSala(sala, reciente, undefined, AHORA).conexionTotalOk).toBe(true);
      expect(conexionSala(sala, reciente, "offline", AHORA).conexionTotalOk).toBe(true);
      expect(conexionSala(sala, viejo, "online", AHORA).conexionTotalOk).toBe(false);
    }
  });

  it("Sala 4: necesita el ESP y además el Bluetooth en línea", () => {
    expect(conexionSala("Sala_4", reciente, "online", AHORA).conexionTotalOk).toBe(true);
    expect(conexionSala("Sala_4", reciente, "offline", AHORA).conexionTotalOk).toBe(false);
    expect(conexionSala("Sala_4", reciente, undefined, AHORA).conexionTotalOk).toBe(false);
  });

  it("Sala 4 con el ESP caído: fuera de línea aunque el último estado diga «online»", () => {
    const r = conexionSala("Sala_4", viejo, "online", AHORA);
    expect(r.espOnline).toBe(false);
    expect(r.bluetoothOK).toBe(false);
    expect(r.conexionTotalOk).toBe(false);
  });

  it("solo la Sala 4 se marca como la del Bluetooth", () => {
    expect(conexionSala("Sala_4", reciente, "online", AHORA).esSala4).toBe(true);
    expect(conexionSala("Sala_1", reciente, "online", AHORA).esSala4).toBe(false);
  });
});
