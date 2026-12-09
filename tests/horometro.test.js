// Cuenta del horómetro que se ve en pantalla (src/utils/horometro.js).
import { describe, expect, it } from "vitest";
import {
  ALTO_CASILLA_PX,
  MS_POR_DECIMA,
  desplazamientoCasillaRoja,
  estaEncendida,
  textoHorometro,
  tiempoAcumuladoMs,
  totalAGuardar,
} from "../src/utils/horometro";

const HORA = 3_600_000;

describe("planta encendida", () => {
  it("acepta 1 y true; todo lo demás es apagada", () => {
    expect(estaEncendida(1)).toBe(true);
    expect(estaEncendida(true)).toBe(true);
    expect(estaEncendida(0)).toBe(false);
    expect(estaEncendida(false)).toBe(false);
    expect(estaEncendida(undefined)).toBe(false);
    expect(estaEncendida(null)).toBe(false);
  });
});

describe("tiempo acumulado", () => {
  it("apagada: solo lo acumulado en el servidor", () => {
    expect(tiempoAcumuladoMs(2 * HORA, 0, 1_000, 5 * HORA)).toBe(2 * HORA);
  });

  it("encendida: lo acumulado más lo que lleva este arranque", () => {
    const arranque = 10 * HORA;
    expect(tiempoAcumuladoMs(2 * HORA, 1, arranque, arranque + HORA)).toBe(3 * HORA);
  });

  it("encendida pero sin hora de arranque: no suma nada (evita un salto enorme)", () => {
    expect(tiempoAcumuladoMs(2 * HORA, 1, 0, 99 * HORA)).toBe(2 * HORA);
    expect(tiempoAcumuladoMs(2 * HORA, 1, undefined, 99 * HORA)).toBe(2 * HORA);
  });

  it("sin acumulado válido, cuenta desde cero", () => {
    expect(tiempoAcumuladoMs(undefined, 0, 0, 1)).toBe(0);
    expect(tiempoAcumuladoMs(null, 0, 0, 1)).toBe(0);
    expect(tiempoAcumuladoMs("abc", 0, 0, 1)).toBe(0);
  });
});

describe("texto del horómetro", () => {
  it("5 cifras de horas y 1 de décima", () => {
    expect(textoHorometro(0)).toBe("000000");
    expect(textoHorometro(MS_POR_DECIMA)).toBe("000001"); // 6 min
    expect(textoHorometro(HORA)).toBe("000010"); // 1 h
    expect(textoHorometro(1.5 * HORA)).toBe("000015"); // 1 h 30 min
  });

  it("una décima incompleta no cuenta todavía", () => {
    expect(textoHorometro(MS_POR_DECIMA - 1)).toBe("000000");
  });

  it("muchas horas: rellena con ceros a la izquierda", () => {
    expect(textoHorometro(1234 * HORA)).toBe("012340");
  });
});

describe("calibrar el horómetro", () => {
  it("con la planta apagada se guarda tal cual lo que se escribió", () => {
    expect(totalAGuardar(105 * HORA, 0, 0, 99 * HORA)).toBe(105 * HORA);
  });

  it("con la planta encendida se descuentan las horas del arranque en curso", () => {
    // Arrancó hace 2 h; el horómetro de la máquina marca 105 h
    const ahora = 10 * HORA;
    const arranque = ahora - 2 * HORA;
    expect(totalAGuardar(105 * HORA, 1, arranque, ahora)).toBe(103 * HORA);
  });

  it("la pantalla muestra lo calibrado y al apagar el servidor suma bien", () => {
    const arranque = 8 * HORA;
    const calibracion = 10 * HORA; // 2 h después del arranque
    const guardado = totalAGuardar(105 * HORA, 1, arranque, calibracion);

    // Justo al calibrar, el contador en pantalla marca lo que se escribió
    expect(tiempoAcumuladoMs(guardado, 1, arranque, calibracion)).toBe(105 * HORA);
    // 2 h después, sigue contando bien
    expect(tiempoAcumuladoMs(guardado, 1, arranque, 12 * HORA)).toBe(107 * HORA);
    // Al apagar a las 12:00 el servidor suma el ciclo completo (8:00 a 12:00): el mismo total
    expect(guardado + (12 * HORA - arranque)).toBe(107 * HORA);
  });

  it("nunca guarda un valor negativo si se pide menos de lo que ya lleva corriendo", () => {
    const ahora = 10 * HORA;
    expect(totalAGuardar(1 * HORA, 1, ahora - 5 * HORA, ahora)).toBe(0);
  });

  it("con la planta encendida pero sin hora de arranque, no descuenta nada", () => {
    expect(totalAGuardar(50 * HORA, 1, 0, 10 * HORA)).toBe(50 * HORA);
  });
});

describe("casilla roja (la de las décimas)", () => {
  it("al empezar una décima está en el número exacto", () => {
    expect(desplazamientoCasillaRoja(0)).toBe(0);
    expect(desplazamientoCasillaRoja(3 * MS_POR_DECIMA)).toBe(3 * ALTO_CASILLA_PX);
  });

  it("a mitad de una décima va a medio camino entre dos números", () => {
    expect(desplazamientoCasillaRoja(3.5 * MS_POR_DECIMA)).toBe(3.5 * ALTO_CASILLA_PX);
  });

  it("después del 9 vuelve a empezar desde el 0", () => {
    expect(desplazamientoCasillaRoja(10 * MS_POR_DECIMA)).toBe(0);
    expect(desplazamientoCasillaRoja(13 * MS_POR_DECIMA)).toBe(3 * ALTO_CASILLA_PX);
  });
});
