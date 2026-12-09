// Lógica de las Cloud Functions (functions/logica.js): umbral de temperatura, ciclo del
// generador y horómetro. Solo lógica, sin Firebase ni red.
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// functions/ usa CommonJS (require/exports), como se despliega al servidor
const require = createRequire(import.meta.url);
const {
  DURACION_DECIMA_HORA,
  esNumero,
  getFechaLocal,
  msAHorometroSBL,
  umbralDeSala,
  decidirAlertaTemperatura,
  duracionCiclo,
  acumularHorometro,
  HISTERESIS,
  puedeEliminarAdmin,
  validarNuevoUsuario,
  decidirCritica,
  INTERVALO_RECORDATORIO_MS,
  MIN_SIN_LECTURA_MS,
  debeRecordar,
  formatoDuracion,
  sensorSinLectura,
  decidirSensor,
  decidirBateria,
  fechasARespaldar,
  fechaLimiteHistorial,
  aplanarRegistros,
  listaReceptores,
  enviarMensajeTelegram,
  resumirEnvios,
} = require("../functions/logica.js");

describe("lectura numérica válida", () => {
  it("acepta números, también el cero y los negativos", () => {
    expect(esNumero(25.3)).toBe(true);
    expect(esNumero(0)).toBe(true);
    expect(esNumero(-4)).toBe(true);
  });

  it("rechaza lo que el sensor manda cuando falla: texto, vacío y valores no finitos", () => {
    expect(esNumero("25.3")).toBe(false);
    expect(esNumero("null")).toBe(false);
    expect(esNumero(null)).toBe(false);
    expect(esNumero(undefined)).toBe(false);
    expect(esNumero(NaN)).toBe(false);
    expect(esNumero(Infinity)).toBe(false);
  });
});

describe("fecha local (Colombia, UTC-5)", () => {
  it("a las 03:00 UTC todavía es el día anterior en Colombia", () => {
    expect(getFechaLocal(0, new Date("2026-03-10T03:00:00Z"))).toBe("2026-03-09");
  });

  it("a mediodía UTC es el mismo día", () => {
    expect(getFechaLocal(0, new Date("2026-03-10T12:00:00Z"))).toBe("2026-03-10");
  });

  it("el ajuste resta días: ayer y hace 60 días", () => {
    const ahora = new Date("2026-03-10T12:00:00Z");
    expect(getFechaLocal(-1, ahora)).toBe("2026-03-09");
    expect(getFechaLocal(-61, ahora)).toBe("2026-01-08");
  });
});

describe("horómetro: milisegundos a décimas de hora", () => {
  it("cada 6 minutos es una décima, con 6 cifras", () => {
    expect(DURACION_DECIMA_HORA).toBe(360_000);
    expect(msAHorometroSBL(0)).toBe("000000");
    expect(msAHorometroSBL(360_000)).toBe("000001");
    expect(msAHorometroSBL(3_600_000)).toBe("000010"); // 1 hora
  });

  it("no redondea hacia arriba: una décima incompleta no cuenta", () => {
    expect(msAHorometroSBL(359_999)).toBe("000000");
    expect(msAHorometroSBL(719_999)).toBe("000001");
  });
});

describe("umbral de temperatura", () => {
  it("usa el de la sala; si no tiene, el global «alto»", () => {
    expect(umbralDeSala({ Sala_1: 25, alto: 28 }, "Sala_1")).toBe(25);
    expect(umbralDeSala({ alto: 28 }, "Sala_2")).toBe(28);
  });

  it("un umbral de 0 °C de la sala se respeta (no cae al global)", () => {
    expect(umbralDeSala({ Sala_3: 0, alto: 28 }, "Sala_3")).toBe(0);
  });

  it("sin ninguno, no hay umbral", () => {
    expect(umbralDeSala({}, "Sala_4")).toBeUndefined();
  });
});

describe("alerta de temperatura", () => {
  it("al pasar el umbral desde normal, entra en alerta", () => {
    expect(decidirAlertaTemperatura(30, 28, "baja")).toBe("alta");
  });

  it("si ya estaba en alerta, no vuelve a avisar", () => {
    expect(decidirAlertaTemperatura(31, 28, "alta")).toBeNull();
  });

  it("al bajar 0,5 °C por debajo del umbral estando en alerta, se normaliza", () => {
    expect(decidirAlertaTemperatura(27.5, 28, "alta")).toBe("baja");
    expect(decidirAlertaTemperatura(27, 28, "alta")).toBe("baja");
  });

  it("entre 27,5 y 28 conserva lo último: sigue en alerta, no avisa", () => {
    expect(decidirAlertaTemperatura(27.9, 28, "alta")).toBeNull();
    expect(decidirAlertaTemperatura(28, 28, "alta")).toBeNull();
  });

  it("justo en el umbral y normal: no se alerta (solo por encima)", () => {
    expect(decidirAlertaTemperatura(28, 28, "baja")).toBeNull();
  });

  it("normal y por debajo del umbral: nada que avisar", () => {
    expect(decidirAlertaTemperatura(22, 28, "baja")).toBeNull();
  });

  it("el margen es 0,5 °C y se puede cambiar", () => {
    expect(HISTERESIS).toBe(0.5);
    expect(decidirAlertaTemperatura(27.9, 28, "alta", 0)).toBe("baja");
  });

  it("lecturas que oscilan en el borde: 2 avisos en vez de 4", () => {
    // 28,1 → 27,9 → 28,2 → 27,8 → 27,4 con umbral 28
    let estado = "baja";
    const avisos = [];
    for (const t of [28.1, 27.9, 28.2, 27.8, 27.4]) {
      const nuevo = decidirAlertaTemperatura(t, 28, estado);
      if (nuevo) {
        avisos.push(nuevo);
        estado = nuevo;
      }
    }
    expect(avisos).toEqual(["alta", "baja"]);
  });
});

describe("sensores de grados enteros (salas 1 a 3) con el margen de 0,5 °C", () => {
  it("umbral 28: entra a 29, se mantiene en 28 y sale a 27", () => {
    expect(decidirAlertaTemperatura(29, 28, "baja")).toBe("alta");
    expect(decidirAlertaTemperatura(28, 28, "alta")).toBeNull();
    expect(decidirAlertaTemperatura(27, 28, "alta")).toBe("baja");
  });

  it("una sala que sube y baja un grado ya no rebota", () => {
    let estado = "baja";
    const avisos = [];
    for (const t of [29, 28, 29, 28, 29, 27]) {
      const nuevo = decidirAlertaTemperatura(t, 28, estado);
      if (nuevo) {
        avisos.push(nuevo);
        estado = nuevo;
      }
    }
    expect(avisos).toEqual(["alta", "baja"]);
  });
});

describe("eliminar un administrador", () => {
  const admins = ["hernando", "ana", "luis"];

  it("un administrador puede eliminar a otro", () => {
    expect(
      puedeEliminarAdmin({ uidSolicitante: "hernando", uidObjetivo: "luis", uidsAdmins: admins }).ok,
    ).toBe(true);
  });

  it("nadie puede eliminar su propia cuenta", () => {
    const r = puedeEliminarAdmin({ uidSolicitante: "ana", uidObjetivo: "ana", uidsAdmins: admins });
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("propia");
  });

  it("no se eliminan cuentas que no son de administrador", () => {
    const r = puedeEliminarAdmin({ uidSolicitante: "ana", uidObjetivo: "otro", uidsAdmins: admins });
    expect(r.ok).toBe(false);
  });

  it("nunca se elimina al último administrador", () => {
    const r = puedeEliminarAdmin({ uidSolicitante: "externo", uidObjetivo: "ana", uidsAdmins: ["ana"] });
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("último");
  });

  it("la cuenta del propietario no la elimina ningún otro administrador", () => {
    const r = puedeEliminarAdmin({
      uidSolicitante: "ana",
      uidObjetivo: "hernando",
      uidsAdmins: admins,
      uidsProtegidos: ["hernando"],
    });
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("protegida");
  });

  it("el propietario sí puede eliminar a otros administradores", () => {
    expect(
      puedeEliminarAdmin({
        uidSolicitante: "hernando",
        uidObjetivo: "luis",
        uidsAdmins: admins,
        uidsProtegidos: ["hernando"],
      }).ok,
    ).toBe(true);
  });

  it("sin cuenta indicada, rechaza", () => {
    expect(puedeEliminarAdmin({ uidSolicitante: "ana", uidObjetivo: "", uidsAdmins: admins }).ok).toBe(false);
    expect(puedeEliminarAdmin({ uidSolicitante: "ana", uidObjetivo: "luis" }).ok).toBe(false);
  });
});

describe("validar una cuenta nueva", () => {
  it("acepta un correo y una contraseña de 8 o más, y limpia el correo", () => {
    expect(validarNuevoUsuario({ email: "  Ana@Correo.COM ", password: "12345678" })).toEqual({
      ok: true,
      email: "ana@correo.com",
      password: "12345678",
    });
  });

  it("rechaza un correo mal escrito", () => {
    expect(validarNuevoUsuario({ email: "ana", password: "12345678" }).ok).toBe(false);
    expect(validarNuevoUsuario({ email: "ana@", password: "12345678" }).ok).toBe(false);
    expect(validarNuevoUsuario({ email: "", password: "12345678" }).ok).toBe(false);
  });

  it("rechaza una contraseña corta", () => {
    expect(validarNuevoUsuario({ email: "ana@correo.com", password: "1234567" }).ok).toBe(false);
  });

  it("sin datos no falla, rechaza", () => {
    expect(validarNuevoUsuario().ok).toBe(false);
    expect(validarNuevoUsuario({}).ok).toBe(false);
  });
});

describe("bandera de alerta para la pantalla", () => {
  it("se enciende al pasar el umbral y se apaga 0,5 °C por debajo", () => {
    expect(decidirCritica(28.1, 28, false)).toBe(true);
    expect(decidirCritica(27.4, 28, true)).toBe(false);
  });

  it("entre los dos límites no cambia (devuelve null)", () => {
    expect(decidirCritica(27.9, 28, true)).toBeNull();
    expect(decidirCritica(27.9, 28, false)).toBeNull();
    expect(decidirCritica(30, 28, true)).toBeNull();
  });

  it("sin bandera previa se trata como apagada", () => {
    expect(decidirCritica(29, 28, undefined)).toBe(true);
    expect(decidirCritica(20, 28, undefined)).toBeNull();
  });

  it("sin lectura numérica o sin umbral, no decide nada", () => {
    expect(decidirCritica("null", 28, true)).toBeNull();
    expect(decidirCritica(30, undefined, false)).toBeNull();
  });

  it("la bandera y el aviso usan la misma regla: mismos cruces", () => {
    let bandera = false;
    let estado = "baja";
    for (const t of [28.1, 27.9, 28.2, 27.8, 27.4, 27.9, 28.3]) {
      const b = decidirCritica(t, 28, bandera);
      if (b !== null) bandera = b;
      const e = decidirAlertaTemperatura(t, 28, estado);
      if (e) estado = e;
      expect(bandera).toBe(estado === "alta");
    }
  });
});

describe("ciclo del generador", () => {
  it("es la diferencia entre la parada y el arranque", () => {
    expect(duracionCiclo(1_000, 3_601_000)).toBe(3_600_000);
  });

  it("un rebote (parada antes o igual que el arranque) no cuenta", () => {
    expect(duracionCiclo(5_000, 5_000)).toBe(0);
    expect(duracionCiclo(5_000, 4_000)).toBe(0);
  });

  it("sin arranque válido, no cuenta", () => {
    expect(duracionCiclo(0, 9_000)).toBe(0);
  });
});

describe("acumular el horómetro", () => {
  it("suma el ciclo y recuerda la parada procesada", () => {
    const nuevo = acumularHorometro({ totalMsAcumulados: 1_000 }, 500, 9_000);
    expect(nuevo.totalMsAcumulados).toBe(1_500);
    expect(nuevo.lastEngineStopProcessed).toBe(9_000);
  });

  it("empieza desde cero si aún no había acumulado", () => {
    expect(acumularHorometro({ Ac: 1 }, 700, 9_000).totalMsAcumulados).toBe(700);
  });

  it("la misma parada no se suma dos veces", () => {
    const una = acumularHorometro({ totalMsAcumulados: 1_000 }, 500, 9_000);
    const dos = acumularHorometro(una, 500, 9_000);
    expect(dos.totalMsAcumulados).toBe(1_500);
  });

  it("no pierde los demás campos de /monitoreo_energia", () => {
    const nuevo = acumularHorometro({ Ac: 1, Planta: 0, engineStartTimestamp: 7 }, 10, 8);
    expect(nuevo).toMatchObject({ Ac: 1, Planta: 0, engineStartTimestamp: 7 });
  });

  it("sin datos (nodo vacío), lo deja como está", () => {
    expect(acumularHorometro(null, 500, 9_000)).toBeNull();
  });
});

describe("recordatorio de temperatura alta", () => {
  const base = { estado: "alta", temp: 30, alto: 28, ahora: 10_000_000, cadaMs: INTERVALO_RECORDATORIO_MS };

  it("se repite cada 30 minutos mientras siga alta", () => {
    expect(INTERVALO_RECORDATORIO_MS).toBe(30 * 60_000);
    expect(debeRecordar({ ...base, ultimoAviso: base.ahora - 29 * 60_000 })).toBe(false);
    expect(debeRecordar({ ...base, ultimoAviso: base.ahora - 30 * 60_000 })).toBe(true);
  });

  it("no recuerda si la sala ya está normal o la temperatura bajó", () => {
    expect(debeRecordar({ ...base, estado: "baja", ultimoAviso: 0 })).toBe(false);
    expect(debeRecordar({ ...base, temp: 27, ultimoAviso: 0 })).toBe(false);
  });

  it("no recuerda si no hay una lectura válida (sensor sin lectura)", () => {
    expect(debeRecordar({ ...base, temp: "null", ultimoAviso: 0 })).toBe(false);
    expect(debeRecordar({ ...base, temp: undefined, ultimoAviso: 0 })).toBe(false);
  });

  it("sin último aviso registrado (alertas anteriores), recuerda de una vez", () => {
    expect(debeRecordar({ ...base, ultimoAviso: undefined })).toBe(true);
  });
});

describe("formato de duración", () => {
  it("minutos, horas y horas con minutos", () => {
    expect(formatoDuracion(30_000)).toBe("menos de 1 min");
    expect(formatoDuracion(45 * 60_000)).toBe("45 min");
    expect(formatoDuracion(60 * 60_000)).toBe("1 h");
    expect(formatoDuracion(80 * 60_000)).toBe("1 h 20 min");
  });
});

describe("sensor sin lectura", () => {
  it("«null» o un estado offline cuentan como sin lectura", () => {
    expect(sensorSinLectura({ temperatura: "null", humedad: "null" })).toBe(true);
    expect(sensorSinLectura({ temperatura: 25, estado: "offline" })).toBe(true);
    expect(sensorSinLectura({ temperatura: NaN })).toBe(true);
  });

  it("con temperatura numérica (y Bluetooth online) hay lectura", () => {
    expect(sensorSinLectura({ temperatura: 25.4 })).toBe(false);
    expect(sensorSinLectura({ temperatura: 25.4, estado: "online" })).toBe(false);
  });

  it("sin datos de la sala no se juzga", () => {
    expect(sensorSinLectura(undefined)).toBe(false);
  });
});

describe("qué hacer con un sensor en cada revisión", () => {
  const ahora = 5_000_000;

  it("la primera vez que falla solo se anota desde cuándo, sin avisar", () => {
    expect(decidirSensor({ sinLectura: true, desde: undefined, avisado: false, ahora })).toBe("marcar");
  });

  it("falla un momento y vuelve antes del tiempo mínimo: se limpia, sin avisos", () => {
    expect(decidirSensor({ sinLectura: false, desde: ahora - 60_000, avisado: false, ahora })).toBe("limpiar");
  });

  it("sigue fallando pero aún no llega al mínimo: espera", () => {
    expect(decidirSensor({ sinLectura: true, desde: ahora - (MIN_SIN_LECTURA_MS - 1), avisado: false, ahora })).toBeNull();
  });

  it("falla el tiempo mínimo: avisa una sola vez", () => {
    expect(decidirSensor({ sinLectura: true, desde: ahora - MIN_SIN_LECTURA_MS, avisado: false, ahora })).toBe("avisar");
    expect(decidirSensor({ sinLectura: true, desde: ahora - 3_600_000, avisado: true, ahora })).toBeNull();
  });

  it("vuelve a dar lecturas tras haber avisado: avisa la recuperación", () => {
    expect(decidirSensor({ sinLectura: false, desde: ahora - 3_600_000, avisado: true, ahora })).toBe("recuperar");
  });

  it("sano y sin historial: nada", () => {
    expect(decidirSensor({ sinLectura: false, desde: undefined, avisado: false, ahora })).toBeNull();
  });
});

describe("batería baja", () => {
  it("avisa al llegar a 20 % y no insiste mientras siga baja", () => {
    expect(decidirBateria(35, false)).toBeNull();
    expect(decidirBateria(20, false)).toBe("avisar");
    expect(decidirBateria(15, true)).toBeNull();
  });

  it("se rearma al subir a 30 % (pila cambiada), no antes", () => {
    expect(decidirBateria(25, true)).toBeNull();
    expect(decidirBateria(30, true)).toBe("rearmar");
    expect(decidirBateria(90, false)).toBeNull();
  });

  it("sin dato válido de batería («null») no hace nada", () => {
    expect(decidirBateria("null", false)).toBeNull();
    expect(decidirBateria(undefined, true)).toBeNull();
  });
});

describe("respaldo del historial", () => {
  const ahora = new Date("2026-03-10T12:00:00Z");

  it("repasa ayer y los 2 días anteriores", () => {
    expect(fechasARespaldar(ahora)).toEqual(["2026-03-09", "2026-03-08", "2026-03-07"]);
  });

  it("lo anterior a 60 días se borra", () => {
    expect(fechaLimiteHistorial(ahora)).toBe("2026-01-09");
  });

  it("aplana por hora, ordena por tiempo y descarta registros sin marca de tiempo", () => {
    const dia = {
      "01": { a: { t: 21, ts: 3000 }, b: { t: 22, ts: 1000 } },
      "00": { c: { t: 20, ts: 2000 }, d: { t: 99 } },
      "02": null,
    };
    expect(aplanarRegistros(dia)).toEqual([
      { t: 22, ts: 1000 },
      { t: 20, ts: 2000 },
      { t: 21, ts: 3000 },
    ]);
  });

  it("una temperatura ausente se guarda como null (Firestore no acepta undefined)", () => {
    expect(aplanarRegistros({ "00": { a: { ts: 5 } } })).toEqual([{ t: null, ts: 5 }]);
  });

  it("sin datos devuelve una lista vacía", () => {
    expect(aplanarRegistros(null)).toEqual([]);
  });
});

describe("lista de receptores", () => {
  it("acepta un arreglo o un objeto con índices, y descarta vacíos", () => {
    const a = { id: "1", name: "A" };
    const b = { id: "2", name: "B" };
    expect(listaReceptores([a, b])).toEqual([a, b]);
    expect(listaReceptores({ 0: a, 2: b })).toEqual([a, b]);
    expect(listaReceptores([a, null, { name: "sin id" }])).toEqual([a]);
    expect(listaReceptores(undefined)).toEqual([]);
  });
});

describe("envío a Telegram", () => {
  const respuesta = (status, cuerpo) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => cuerpo,
  });
  const sinEspera = { esperar: async () => {} };

  it("a la primera, si Telegram lo acepta", async () => {
    const fetchFn = async () => respuesta(200, { ok: true });
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(r).toEqual({ ok: true, intentos: 1 });
  });

  it("un token inválido (401) es fallo real, no éxito, y no se reintenta", async () => {
    let llamadas = 0;
    const fetchFn = async () => {
      llamadas++;
      return respuesta(401, { ok: false, description: "Unauthorized" });
    };
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(r.ok).toBe(false);
    expect(r.motivo).toContain("401");
    expect(r.motivo).toContain("Unauthorized");
    expect(llamadas).toBe(1);
  });

  it("un bot bloqueado por el receptor (403) tampoco se reintenta", async () => {
    let llamadas = 0;
    const fetchFn = async () => {
      llamadas++;
      return respuesta(403, { ok: false, description: "bot was blocked by the user" });
    };
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(r.ok).toBe(false);
    expect(llamadas).toBe(1);
  });

  it("si se cae la red, reintenta: 3 intentos en total y se rinde", async () => {
    let llamadas = 0;
    const fetchFn = async () => {
      llamadas++;
      throw new Error("fetch failed");
    };
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(llamadas).toBe(3);
    expect(r.ok).toBe(false);
    expect(r.intentos).toBe(3);
    expect(r.motivo).toContain("fetch failed");
  });

  it("si falla una vez y luego funciona, llega (a la segunda)", async () => {
    let llamadas = 0;
    const fetchFn = async () => {
      llamadas++;
      if (llamadas === 1) throw new Error("fetch failed");
      return respuesta(200, { ok: true });
    };
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(r).toEqual({ ok: true, intentos: 2 });
  });

  it("un error 500 de Telegram sí se reintenta", async () => {
    let llamadas = 0;
    const fetchFn = async () => {
      llamadas++;
      return llamadas < 3 ? respuesta(500, { ok: false }) : respuesta(200, { ok: true });
    };
    const r = await enviarMensajeTelegram(fetchFn, "T", "1", "hola", sinEspera);
    expect(r).toEqual({ ok: true, intentos: 3 });
  });

  it("el token no aparece en el motivo del fallo", async () => {
    const fetchFn = async () => respuesta(401, { ok: false, description: "Unauthorized" });
    const r = await enviarMensajeTelegram(fetchFn, "TOKEN-SECRETO", "1", "hola", sinEspera);
    expect(r.motivo).not.toContain("TOKEN-SECRETO");
  });

  it("el resumen cuenta quiénes recibieron y quiénes fallaron, con el motivo", () => {
    const receptores = [{ id: "1", name: "Ana" }, { id: "2", name: "Luis" }, { id: "3" }];
    const resultados = [
      { ok: true },
      { ok: false, motivo: "HTTP 403: bot was blocked by the user" },
      { ok: false },
    ];
    expect(resumirEnvios(receptores, resultados)).toEqual({
      entregados: 1,
      fallidos: [
        { id: "2", nombre: "Luis", motivo: "HTTP 403: bot was blocked by the user" },
        { id: "3", nombre: "", motivo: "sin respuesta" },
      ],
    });
  });

  it("si no llegó a nadie, entregados es 0 (por eso no se anota «ya avisé»)", () => {
    const r = resumirEnvios([{ id: "1" }], [{ ok: false, motivo: "x" }]);
    expect(r.entregados).toBe(0);
  });
});
