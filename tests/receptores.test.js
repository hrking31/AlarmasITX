// Validación de receptores de Telegram (src/utils/receptores.js).
import { describe, expect, it } from "vitest";
import { validarReceptor } from "../src/utils/receptores";

const lista = [{ id: "123456789", name: "Ana" }];

describe("validar un receptor nuevo", () => {
  it("acepta un nombre y un Chat ID numérico nuevos, y los limpia", () => {
    const r = validarReceptor(lista, "  Luis ", " 987654321 ");
    expect(r).toEqual({ ok: true, receptor: { id: "987654321", name: "Luis" } });
  });

  it("acepta el ID negativo de un grupo", () => {
    expect(validarReceptor(lista, "Grupo", "-100123456789").ok).toBe(true);
  });

  it("rechaza un Chat ID repetido y dice a quién pertenece", () => {
    const r = validarReceptor(lista, "Otro", "123456789");
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("Ana");
  });

  it("el repetido se detecta aunque el ID guardado sea un número", () => {
    expect(validarReceptor([{ id: 123456789, name: "Ana" }], "Otro", "123456789").ok).toBe(false);
  });

  it("rechaza un Chat ID con letras u otros símbolos", () => {
    expect(validarReceptor(lista, "Luis", "12ab34").ok).toBe(false);
    expect(validarReceptor(lista, "Luis", "@canal").ok).toBe(false);
    expect(validarReceptor(lista, "Luis", "12 34").ok).toBe(false);
  });

  it("rechaza datos incompletos", () => {
    expect(validarReceptor(lista, "", "111").ok).toBe(false);
    expect(validarReceptor(lista, "Luis", "").ok).toBe(false);
    expect(validarReceptor(lista, "   ", "   ").ok).toBe(false);
  });

  it("funciona con la lista vacía o sin definir", () => {
    expect(validarReceptor([], "Luis", "111").ok).toBe(true);
    expect(validarReceptor(undefined, "Luis", "111").ok).toBe(true);
  });
});
