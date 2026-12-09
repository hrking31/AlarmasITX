// Cuándo una sala se ve «fuera de rango» en el tablero (src/utils/temperatura.js).
import { describe, expect, it } from "vitest";
import { esCritico, salaCritica } from "../src/utils/temperatura";

describe("rojo según la bandera del servidor", () => {
  it("manda la bandera, aunque la temperatura esté en la zona intermedia", () => {
    // 27,9 con umbral 28: la regla simple diría normal, pero el servidor sigue en alerta
    expect(salaCritica({ critica: true }, 27.9, 28)).toBe(true);
    expect(salaCritica({ critica: false }, 28.1, 28)).toBe(false);
  });

  it("si solo hay el estado anterior al de la bandera, parte de él", () => {
    expect(salaCritica({ estado: "alta" }, 27.9, 28)).toBe(true);
    expect(salaCritica({ estado: "baja" }, 29, 28)).toBe(false);
  });

  it("sin datos del servidor (sin bandera o sin permiso), usa la regla simple", () => {
    expect(salaCritica(undefined, 28.1, 28)).toBe(true);
    expect(salaCritica(null, 27.9, 28)).toBe(false);
    expect(salaCritica({}, 29, 28)).toBe(true);
  });

  it("sin lectura numérica nunca es crítica, aunque la bandera esté encendida", () => {
    expect(salaCritica({ critica: true }, "null", 28)).toBe(false);
    expect(salaCritica({ critica: true }, undefined, 28)).toBe(false);
  });
});

describe("sala crítica en el tablero", () => {
  it("solo por encima del umbral: justo en el umbral todavía es normal", () => {
    expect(esCritico(28.1, 28)).toBe(true);
    expect(esCritico(28, 28)).toBe(false);
    expect(esCritico(27.9, 28)).toBe(false);
  });

  it("sin lectura válida o sin umbral, nunca es crítica", () => {
    expect(esCritico("null", 28)).toBe(false);
    expect(esCritico(undefined, 28)).toBe(false);
    expect(esCritico(NaN, 28)).toBe(false);
    expect(esCritico(30, undefined)).toBe(false);
    expect(esCritico(30, "28")).toBe(false);
  });
});
