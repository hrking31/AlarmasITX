// Lógica pura de las Cloud Functions: sin Firebase ni red propia, para poder probarla
// (tests/logica.test.js). index.js solo la llama.

// CONSTANTES DE TIEMPO
const DURACION_DECIMA_HORA = 6 * 60 * 1000; // 6 minutos = 0.1h
const MINUTO_MS = 60 * 1000;

// Cada cuánto se repite el aviso mientras una sala siga con temperatura alta
const INTERVALO_RECORDATORIO_MS = 30 * MINUTO_MS;

// Un sensor debe llevar este tiempo sin lectura para avisar (los DHT fallan una
// lectura suelta de vez en cuando). La revisión corre cada 5 min, así que el
// aviso sale entre 5 y 10 min después de la falla.
const MIN_SIN_LECTURA_MS = 4 * MINUTO_MS;

// Batería (Sala 4, sensor Bluetooth): avisa al bajar a BATERIA_BAJA y no vuelve a
// avisar hasta que suba a BATERIA_REARME (pila cambiada).
const BATERIA_BAJA = 20;
const BATERIA_REARME = 30;

// Cuántos días hacia atrás se revisa el respaldo, y cuántos se guarda el historial
const DIAS_RESPALDO = 3;
const DIAS_HISTORIAL = 60;

const esNumero = (valor) => typeof valor === "number" && Number.isFinite(valor);

// FUNCION FECHA LOCAL (Colombia, UTC-5)
// `ahora` solo se pasa en las pruebas.
function getFechaLocal(diasAjuste = 0, ahora = new Date()) {
  const fecha = new Date(ahora);
  fecha.setHours(fecha.getHours() - 5);
  fecha.setDate(fecha.getDate() + diasAjuste);

  return fecha.toISOString().split("T")[0]; // Retorna "2026-02-06"
}

// FUNCIÓN PARA CONVERTIR TIEMPO
const msAHorometroSBL = (ms) => {
  const totalDecimas = Math.floor(ms / DURACION_DECIMA_HORA);
  return totalDecimas.toString().padStart(6, "0");
};

// Umbral propio de la sala; si aún no se ha configurado uno individual,
// se usa el valor global "alto" como respaldo (compatibilidad hacia atrás)
const umbralDeSala = (umbralData, salaId) =>
  umbralData[salaId] ?? umbralData.alto;

// LÓGICA TEMPERATURA
// Histéresis: una sala entra en alerta al pasar del umbral, pero solo sale de
// ella al bajar HISTERESIS grados POR DEBAJO del umbral. Entre los dos límites
// se conserva lo último que se decidió, así una lectura que oscila alrededor del
// umbral no genera una lluvia de mensajes ni parpadeo en la pantalla.
const HISTERESIS = 0.5;

// ¿Se puede eliminar esta cuenta de administrador? Nadie se elimina a sí mismo (así
// nunca se queda sin acceso por un descuido), solo se eliminan cuentas que de verdad
// son de administrador, y siempre debe quedar al menos uno.
// Las cuentas «protegidas» (el propietario) no las puede eliminar ningún otro administrador.
const puedeEliminarAdmin = ({
  uidSolicitante, uidObjetivo, uidsAdmins, uidsProtegidos,
}) => {
  const admins = Array.isArray(uidsAdmins) ? uidsAdmins : [];
  const protegidos = Array.isArray(uidsProtegidos) ? uidsProtegidos : [];

  if (!uidObjetivo) {
    return {ok: false, motivo: "Falta indicar la cuenta."};
  }
  if (protegidos.includes(uidObjetivo)) {
    return {
      ok: false,
      motivo: "Esa cuenta está protegida y no se puede eliminar.",
    };
  }
  if (uidSolicitante === uidObjetivo) {
    return {ok: false, motivo: "No puedes eliminar tu propia cuenta."};
  }
  if (!admins.includes(uidObjetivo)) {
    return {ok: false, motivo: "Esa cuenta no es de administrador."};
  }
  if (admins.length <= 1) {
    return {ok: false, motivo: "No se puede eliminar al último administrador."};
  }
  return {ok: true};
};

// Valida los datos para crear una cuenta (la creación la hace el servidor).
// Devuelve {ok: true, email, password} con el correo limpio, o {ok: false, motivo}.
const validarNuevoUsuario = ({email, password} = {}) => {
  const correo = String(email ?? "").trim().toLowerCase();
  const clave = String(password ?? "");

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
    return {ok: false, motivo: "El correo no es válido."};
  }
  if (clave.length < 8) {
    return {ok: false, motivo: "La contraseña debe tener al menos 8 caracteres."};
  }
  return {ok: true, email: correo, password: clave};
};

// Devuelve el nuevo estado de la sala ("alta" o "baja") solo cuando hay una
// transición que notificar; null si no hay nada que hacer.
const decidirAlertaTemperatura = (
    tempActual, alto, estadoAnterior, histeresis = HISTERESIS,
) => {
  if (tempActual > alto && estadoAnterior !== "alta") return "alta";
  if (tempActual <= alto - histeresis && estadoAnterior === "alta") {
    return "baja";
  }
  return null;
};

// Bandera que lee la pantalla para pintar la tarjeta en rojo (/alertas/{sala}/critica).
// Misma regla que arriba, pero NO depende de que Telegram esté configurado ni de que
// el mensaje llegue: la pantalla debe mostrar la verdad aunque falle el aviso.
// Devuelve true / false solo cuando cambia; null si queda como está.
const decidirCritica = (
    tempActual, alto, criticaAnterior, histeresis = HISTERESIS,
) => {
  if (!esNumero(tempActual) || !esNumero(alto)) return null;
  if (tempActual > alto && criticaAnterior !== true) return true;
  if (tempActual <= alto - histeresis && criticaAnterior === true) return false;
  return null;
};

// ¿Toca repetir el aviso de temperatura alta? Solo si la sala sigue en alerta,
// hay una lectura válida por encima del umbral y pasó el intervalo desde el
// último aviso (alerta o recordatorio).
const debeRecordar = ({estado, temp, alto, ultimoAviso, ahora, cadaMs}) =>
  estado === "alta" &&
  esNumero(temp) &&
  esNumero(alto) &&
  temp > alto &&
  ahora - (ultimoAviso || 0) >= (cadaMs ?? INTERVALO_RECORDATORIO_MS);

// "45 min", "1 h", "1 h 20 min"
const formatoDuracion = (ms) => {
  const minutos = Math.floor(Math.max(ms, 0) / MINUTO_MS);
  if (minutos < 1) return "menos de 1 min";
  if (minutos < 60) return `${minutos} min`;

  const horas = Math.floor(minutos / 60);
  const resto = minutos % 60;
  return resto === 0 ? `${horas} h` : `${horas} h ${resto} min`;
};

// SENSORES SIN LECTURA
// El ESP escribe "null" en lugar de números cuando el sensor falla (DHT en las
// Salas 1 a 3, Bluetooth en la Sala 4, que además marca estado "offline").
const sensorSinLectura = (datosSala) =>
  Boolean(datosSala) &&
  (!esNumero(datosSala.temperatura) || datosSala.estado === "offline");

// Qué hacer con un sensor en esta revisión:
//   "marcar"   → empezó a fallar: anotar desde cuándo (todavía no se avisa)
//   "avisar"   → lleva fallando el tiempo mínimo y no se avisó
//   "recuperar"→ volvió a dar lecturas y se había avisado: avisar recuperación
//   "limpiar"  → falló un momento y volvió antes de avisar: borrar la marca
//   null       → nada
const decidirSensor = ({sinLectura, desde, avisado, ahora, minMs}) => {
  if (sinLectura) {
    if (!desde) return "marcar";
    if (!avisado && ahora - desde >= (minMs ?? MIN_SIN_LECTURA_MS)) {
      return "avisar";
    }
    return null;
  }

  if (avisado) return "recuperar";
  if (desde) return "limpiar";
  return null;
};

// BATERÍA: "avisar" al bajar al límite (una sola vez), "rearmar" al recuperarse
const decidirBateria = (bateria, avisado, bajo = BATERIA_BAJA,
    rearme = BATERIA_REARME) => {
  if (!esNumero(bateria)) return null;
  if (bateria <= bajo && !avisado) return "avisar";
  if (bateria >= rearme && avisado) return "rearmar";
  return null;
};

// Duración de un ciclo del generador. Si no hay arranque válido, o la parada
// no es posterior (rebote del relé), el ciclo no cuenta: 0.
const duracionCiclo = (start, stop) =>
  start > 0 && stop > start ? stop - start : 0;

// HORÓMETRO: suma un ciclo a lo acumulado, sin duplicar la misma parada.
// Recibe el valor actual de /monitoreo_energia y devuelve el nuevo.
const acumularHorometro = (current, duracion, stop) => {
  if (!current) return current;

  // Evita duplicar si esta misma parada ya se acumuló
  if (current.lastEngineStopProcessed === stop) return current;

  return {
    ...current,
    totalMsAcumulados: (current.totalMsAcumulados || 0) + duracion,
    lastEngineStopProcessed: stop,
  };
};

// RESPALDO E HISTORIAL
// Días que se repasan en cada pasada: ayer y los anteriores (por si un día falló)
const fechasARespaldar = (ahora = new Date(), dias = DIAS_RESPALDO) =>
  Array.from({length: dias}, (_, i) => getFechaLocal(-(i + 1), ahora));

// Los respaldos con fecha anterior a esta se borran (se guardan 60 días)
const fechaLimiteHistorial = (ahora = new Date()) =>
  getFechaLocal(-DIAS_HISTORIAL, ahora);

// De /grafica/{sala}/{fecha}/{hora}/{registro} a una lista plana {t, ts}
// ordenada por tiempo. Descarta registros sin marca de tiempo válida.
const aplanarRegistros = (dataDia) => {
  const lista = [];

  Object.values(dataDia || {}).forEach((horaNode) => {
    if (!horaNode) return;

    Object.values(horaNode).forEach((registro) => {
      if (!registro || !esNumero(registro.ts)) return;
      lista.push({t: registro.t ?? null, ts: registro.ts});
    });
  });

  return lista.sort((a, b) => a.ts - b.ts);
};

// RECEPTORES DE TELEGRAM
// Firebase puede devolver la lista como arreglo o como objeto con índices
const listaReceptores = (receptores) => {
  const lista = Array.isArray(receptores) ?
    receptores :
    Object.values(receptores || {});

  return lista.filter((r) => r && r.id !== undefined && r.id !== "");
};

// ENVÍO A TELEGRAM (con reintentos)
const esperarMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Manda un mensaje a un chat y lee la respuesta REAL de Telegram (fetch no falla
// con un 401/403; hay que mirar el estado). Intenta 3 veces como máximo (el
// primero y 2 reintentos) y solo reintenta cuando tiene sentido: caída de red,
// 429 (demasiadas peticiones) o error 5xx de Telegram. Un token inválido, un
// chat inexistente o un bot bloqueado no se arreglan reintentando.
// `fetchFn` y `esperar` se pasan para poder probarla sin red.
const enviarMensajeTelegram = async (fetchFn, botToken, chatId, texto,
    opciones = {}) => {
  const {reintentos = 2, esperasMs = [1000, 2000], esperar = esperarMs} =
    opciones;
  let motivo = "";

  for (let intento = 0; intento <= reintentos; intento++) {
    if (intento > 0) await esperar(esperasMs[intento - 1] ?? 2000);

    try {
      const respuesta = await fetchFn(
          `https://api.telegram.org/bot${botToken}/sendMessage`,
          {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({
              chat_id: chatId,
              text: texto,
              parse_mode: "Markdown",
            }),
            signal: typeof AbortSignal.timeout === "function" ?
              AbortSignal.timeout(8000) :
              undefined,
          },
      );

      let cuerpo = null;
      try {
        cuerpo = await respuesta.json();
      } catch {
        cuerpo = null;
      }

      if (respuesta.ok && cuerpo?.ok !== false) {
        return {ok: true, intentos: intento + 1};
      }

      motivo = `HTTP ${respuesta.status}` +
        (cuerpo?.description ? `: ${cuerpo.description}` : "");

      const sePuedeReintentar = respuesta.status === 429 ||
        respuesta.status >= 500;
      if (!sePuedeReintentar) return {ok: false, intentos: intento + 1, motivo};
    } catch (error) {
      motivo = `sin conexión con Telegram (${error.message})`;
    }
  }

  return {ok: false, intentos: reintentos + 1, motivo};
};

// Junta los resultados por receptor: cuántos recibieron y quiénes fallaron
const resumirEnvios = (receptores, resultados) => {
  const fallidos = [];
  let entregados = 0;

  receptores.forEach((receptor, i) => {
    if (resultados[i]?.ok) {
      entregados++;
    } else {
      fallidos.push({
        id: receptor.id,
        nombre: receptor.name || "",
        motivo: resultados[i]?.motivo || "sin respuesta",
      });
    }
  });

  return {entregados, fallidos};
};

module.exports = {
  DURACION_DECIMA_HORA,
  INTERVALO_RECORDATORIO_MS,
  MIN_SIN_LECTURA_MS,
  BATERIA_BAJA,
  BATERIA_REARME,
  DIAS_RESPALDO,
  DIAS_HISTORIAL,
  esNumero,
  getFechaLocal,
  msAHorometroSBL,
  umbralDeSala,
  HISTERESIS,
  puedeEliminarAdmin,
  validarNuevoUsuario,
  decidirAlertaTemperatura,
  decidirCritica,
  debeRecordar,
  formatoDuracion,
  sensorSinLectura,
  decidirSensor,
  decidirBateria,
  duracionCiclo,
  acumularHorometro,
  fechasARespaldar,
  fechaLimiteHistorial,
  aplanarRegistros,
  listaReceptores,
  enviarMensajeTelegram,
  resumirEnvios,
};
