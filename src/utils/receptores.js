// Validación de un receptor de Telegram antes de guardarlo (tests/receptores.test.js).

// Devuelve { ok: true, receptor } con los datos limpios, o { ok: false, motivo }.
// Un Chat ID de Telegram es un número entero (negativo si es un grupo).
export const validarReceptor = (lista, nombre, chatId) => {
  const name = String(nombre ?? "").trim();
  const id = String(chatId ?? "").trim();

  if (!name || !id) {
    return { ok: false, motivo: "Datos insuficientes para la vinculación" };
  }

  if (!/^-?\d+$/.test(id)) {
    return {
      ok: false,
      motivo: "El Chat ID debe ser un número (por ejemplo 123456789 o -100123456789)",
    };
  }

  const repetido = (lista || []).find((r) => String(r.id) === id);
  if (repetido) {
    return {
      ok: false,
      motivo: `Ese Chat ID ya está registrado${repetido.name ? ` (${repetido.name})` : ""}`,
    };
  }

  return { ok: true, receptor: { id, name } };
};
