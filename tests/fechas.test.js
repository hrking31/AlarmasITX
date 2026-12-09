// Fechas y horas en hora de Colombia (src/utils/fechas.js).
import { describe, expect, it } from "vitest";
import { fechaBogota, horaBogota } from "../src/utils/fechas";

describe("fecha de Bogotá", () => {
  it("a las 03:00 UTC todavía es el día anterior en Colombia (UTC-5)", () => {
    expect(fechaBogota(new Date("2026-03-10T03:00:00Z"))).toBe("2026-03-09");
  });

  it("a las 05:00 UTC ya es el día nuevo", () => {
    expect(fechaBogota(new Date("2026-03-10T05:00:00Z"))).toBe("2026-03-10");
  });

  it("no depende de la zona del equipo: sale igual de bien alrededor de la medianoche", () => {
    expect(fechaBogota(new Date("2026-12-31T04:59:59Z"))).toBe("2026-12-30");
    expect(fechaBogota(new Date("2026-12-31T05:00:00Z"))).toBe("2026-12-31");
  });
});

describe("hora de Bogotá", () => {
  it("convierte una marca de tiempo a la hora de Colombia", () => {
    // 15:30 UTC son las 10:30 de la mañana en Bogotá
    expect(horaBogota(Date.parse("2026-03-10T15:30:00Z"))).toContain("10:30");
  });

  it("acepta otro formato de visualización", () => {
    const texto = horaBogota(Date.parse("2026-03-10T20:05:00Z"), {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    expect(texto).toBe("15:05");
  });
});
