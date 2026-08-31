const {onValueUpdated} = require("firebase-functions/v2/database");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const admin = require("firebase-admin");

admin.initializeApp();

// FUNCION FECHA LOCAL
function getFechaLocal(diasAjuste = 0) {
  const fecha = new Date();
  fecha.setHours(fecha.getHours() - 5);
  fecha.setDate(fecha.getDate() + diasAjuste);

  return fecha.toISOString().split("T")[0]; // Retorna "2026-02-06"
}

// CONSTANTE DE TIEMPO
const DURACION_DECIMA_HORA = 6 * 60 * 1000; // 6 minutos = 0.1h

// FUNCIÓN PARA CONVERTIR TIEMPO
const msAHorometroSBL = (ms) => {
  const totalDecimas = Math.floor(ms / DURACION_DECIMA_HORA);
  return totalDecimas.toString().padStart(6, "0");
};

// FUNCIÓN DE TELEGRAM
const enviarTelegram = async (botToken, receptores, texto) => {
  const fechaHoraTexto = new Date().toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    hour12: true,
  });
  const mensajeFinal = `${texto}\n⏰ ${fechaHoraTexto}`;

  return Promise.all(
      receptores.map((r) =>
        fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({
            chat_id: r.id,
            text: mensajeFinal,
            parse_mode: "Markdown",
          }),
        }).catch((e) => console.error(`Error enviando a ${r.id}:`, e)),
      ),
  );
};

// MONITOREO DE TEMPERATURA
exports.notificarTemperatura = onValueUpdated(
    "/sensores/{salaId}/temperatura",
    async (event) => {
      const db = admin.database();
      const salaId = event.params.salaId;
      const salasPermitidas = ["Sala_1", "Sala_2", "Sala_3", "Sala_4"];

      if (!salasPermitidas.includes(salaId)) return;

      // OBTENCIÓN DE DATOS Y FILTRO DE CAMBIO
      const tempActual = event.data.after.val();
      const tempPrevia = event.data.before.val();

      // Si no es una sala, no hay datos o la temperatura no cambió, salimos
      if (tempActual === null || tempActual === tempPrevia) {
        return null;
      }

      // CARGA EN PARALELO (Configuración y Estado de Alerta)
      const [configSnap, umbralSnap, alertasSnap] = await Promise.all([
        db.ref("/configuracion/telegram").get(),
        db.ref("/configuracion/umbral").get(),
        db.ref(`/alertas/${salaId}`).get(),
      ]);

      const configTelegram = configSnap.val() || {};
      const {botToken, receptores} = configTelegram;
      const umbralData = umbralSnap.val() || {};
      // Umbral propio de la sala; si aún no se ha configurado uno individual,
      // se usa el valor global "alto" como respaldo (compatibilidad hacia atrás)
      const alto = umbralData[salaId] ?? umbralData.alto;

      if (!botToken || !receptores || typeof alto !== "number") return null; // Si no hay Telegram, umbral configurado, salimos

      const estadoAnterior = alertasSnap.exists() ?
      alertasSnap.val().estado :
      "baja";
      const nombreSala = salaId.replace("_", " ");

      // LÓGICA TEMPERATURA
      // Entra en Alerta
      if (tempActual > alto && estadoAnterior !== "alta") {
        const mensaje = `⚠️ *ALERTA TEMP. ALTA*\n📍 *${nombreSala}*\n🌡️ *${tempActual.toFixed(
            1,
        )}°C*`;

        await Promise.all([
          enviarTelegram(botToken, receptores, mensaje),
          db.ref(`/alertas/${salaId}`).update({
            estado: "alta",
          }),
        ]);
      // Normalización (Al bajar del umbral)
      } else if (tempActual <= alto && estadoAnterior === "alta") {
        const mensaje = `✅ *TEMP. NORMALIZADA*\n📍 *${nombreSala}*\n🌡️ *${tempActual.toFixed(
            1,
        )}°C*`;

        await Promise.all([
          enviarTelegram(botToken, receptores, mensaje),
          db.ref(`/alertas/${salaId}`).update({
            estado: "baja",
          }),
        ]);
      }

      return null;
    },
);

// MONITOREO DE ENERGÍA (AC Y GENERADOR)
//
// ANTI-REBOTE (arreglo provisional del lado del servidor)
// El relé que informa el estado de la planta rebota al abrir y al cerrar, y el
// arranque del motor mete ruido eléctrico. El ESP envía cada uno de esos
// falsos flancos (1 → 0 → 1 en milisegundos) y antes cada uno generaba su
// propia notificación: "encendida" y "apagada" casi al mismo tiempo.
//
// Aquí se espera a que la señal se estabilice y solo se notifica si el estado
// real terminó siendo distinto del último ya confirmado, que se guarda en
// /estado_confirmado. Los cambios legítimos están separados por unos 5 minutos
// (la planta arranca 5 min después del corte y se apaga 5 min después de que
// vuelve la red), así que esta espera no puede perder ningún evento real.
//
// La solución de fondo es filtrar el rebote en el ESP (filters: delayed_on /
// delayed_off en el binary_sensor). Esto lo cubre mientras tanto y no estorba
// cuando se haga.
const DEBOUNCE_MS = 20 * 1000;

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Marca un cambio como "ya notificado", de forma atómica.
// Devuelve true solo para la ejecución que gana la transición: si varios
// rebotes lanzaron varias ejecuciones a la vez, únicamente una notifica.
const confirmarCambio = async (db, campo, valor) => {
  const res = await db
      .ref(`/estado_confirmado/${campo}`)
      .transaction((confirmado) => {
        if (confirmado === valor) return; // otra ejecución ya lo notificó
        return valor;
      });

  return res.committed;
};

exports.notificarEnergia = onValueUpdated(
    {
      ref: "/monitoreo_energia",
      timeoutSeconds: 120, // debe superar DEBOUNCE_MS con margen
    },
    async (event) => {
      const antes = event.data.before.val();
      const despues = event.data.after.val();
      const db = admin.database();

      // FILTRO RÁPIDO: si no cambió ni Ac ni Planta salimos sin esperar.
      // También corta el re-disparo que provoca esta misma función cuando
      // actualiza el horómetro más abajo.
      const cambioAc = antes?.Ac !== despues?.Ac;
      const cambioPlanta = antes?.Planta !== despues?.Planta;

      if (!cambioAc && !cambioPlanta) return null;

      // ESPERA DE ESTABILIZACIÓN (deja pasar el rebote)
      await esperar(DEBOUNCE_MS);

      // Se relee el estado YA estabilizado, no el que traía el evento
      const [actualSnap, confirmadoSnap, configSnap] = await Promise.all([
        db.ref("/monitoreo_energia").get(),
        db.ref("/estado_confirmado").get(),
        db.ref("/configuracion/telegram").get(),
      ]);

      const actual = actualSnap.val() || {};
      const {botToken, receptores} = configSnap.val() || {};

      if (!botToken || !receptores) return null;

      // PRIMERA EJECUCIÓN: se toma como referencia el estado previo al evento,
      // así este primer cambio también se notifica con normalidad.
      let confirmado = confirmadoSnap.val();

      if (!confirmado) {
        const res = await db.ref("/estado_confirmado").transaction((cur) => {
          if (cur) return; // otra ejecución ya lo creó
          return {
            Ac: antes?.Ac ?? 0,
            Planta: antes?.Planta ?? 0,
            engineStartTimestamp: antes?.engineStartTimestamp || 0,
          };
        });

        confirmado = res.snapshot.val() || {};
      }

      const acActual = actual.Ac ?? 0;
      const plantaActual = actual.Planta ?? 0;

      try {
        // RED ELÉCTRICA (AC)
        // Se notifica por separado de la planta: entre un evento y el otro
        // pasan unos 5 minutos, nunca deben salir juntos en un mismo mensaje.
        if (acActual !== confirmado.Ac && await confirmarCambio(db, "Ac", acActual)) {
          const mensajeAc = acActual === 0 ?
            `✅ *ENERGÍA ELÉCTRICA RESTABLECIDA*\n🔌 Status: *AC ONLINE*` :
            `⚠️ *CORTE DE ENERGÍA ELÉCTRICA*\n🔌 Status: *AC OFFLINE*`;

          await enviarTelegram(botToken, receptores, mensajeAc);
        }

        // PLANTA ELÉCTRICA
        if (plantaActual !== confirmado.Planta && await confirmarCambio(db, "Planta", plantaActual)) {
          if (plantaActual === 1) {
            // Se guarda aparte la hora de arranque confirmada. Un rebote
            // durante el apagado hace que el ESP pise engineStartTimestamp con
            // la hora del rebote; si midiéramos el ciclo con ese valor, el
            // horómetro registraría segundos en lugar de horas.
            await db
                .ref("/estado_confirmado/engineStartTimestamp")
                .set(actual.engineStartTimestamp || Date.now());

            await enviarTelegram(
                botToken,
                receptores,
                `⚠️ *PLANTA ELÉCTRICA ENCENDIDA*\n⚙️ Status: *GENERADOR ACTIVO*`,
            );
          } else {
            const stop = actual.engineStopTimestamp || Date.now();
            const start = confirmado.engineStartTimestamp || actual.engineStartTimestamp || 0;
            const duracion = start > 0 && stop > start ? stop - start : 0;

            await enviarTelegram(
                botToken,
                receptores,
                `✅ *PLANTA ELÉCTRICA APAGADA*\n⏱️ Ciclo: *${msAHorometroSBL(duracion)}*\n⚙️ Status: *REPOSO*`,
            );

            // HORÓMETRO
            if (duracion > 0) {
              await db.ref("/monitoreo_energia").transaction((current) => {
                if (!current) return current;

                // Evita duplicar si esta misma parada ya se acumuló
                if (current.lastEngineStopProcessed === stop) return current;

                current.totalMsAcumulados = (current.totalMsAcumulados || 0) + duracion;
                current.lastEngineStopProcessed = stop;

                return current;
              });
            }

            await db.ref("/estado_confirmado/engineStartTimestamp").set(0);
          }
        }
      } catch (error) {
        console.error("❌ Error general:", error);
      }

      return null;
    },
);

// VERIFICACIÓN DE CONEXIÓN (SCHEDULER)
exports.verificarConexionSensores = onSchedule(
    "every 5 minutes",
    async () => {
      const db = admin.database();
      const ahora = Date.now();
      const MARGEN_TIEMPO = 5 * 60 * 1000; // 5 minutos: evita notificar caídas cortas de wifi

      const [heartbeatSnap, configSnap] = await Promise.all([
        db.ref("heartbeat").get(),
        db.ref("configuracion/telegram").get(),
      ]);

      const config = configSnap.val() || {};
      const {botToken, receptores} = config;
      if (!botToken || !receptores) return; // Si no hay Telegram configurado, salimos

      const sensores = heartbeatSnap.val() || {};
      const updates = {};
      const promesasTelegram = []; // Para almacenar las promesas de envío de Telegram

      for (const salaId in sensores) {
        if (salaId.startsWith("Sala_")) {
          const ultimoUpdate = sensores[salaId].timestamp || 0;
          const estaOnlineAhora = ahora - ultimoUpdate < MARGEN_TIEMPO;
          const estadoPrevioOnline = sensores[salaId]?.online !== false;

          if (!estaOnlineAhora && estadoPrevioOnline) {
          // Se desconectó
            promesasTelegram.push(
                enviarTelegram(
                    botToken,
                    receptores,
                    `🔴 *DISPOSITIVO DESCONECTADO*\n📍 *${salaId.replace(
                        "_",
                        " ",
                    )}*\n⚠️ El sensor no ha reportado datos durante aproximadamente 5 minutos.`,
                ),
            );
            updates[`${salaId}/online`] = false;
          } else if (estaOnlineAhora && !estadoPrevioOnline) {
          // Se reconectó
            promesasTelegram.push(
                enviarTelegram(
                    botToken,
                    receptores,
                    `🟢 *DISPOSITIVO RECONECTADO*\n📍 *${salaId.replace(
                        "_",
                        " ",
                    )}*\n✅ El sensor volvió a reportar datos.`,
                ),
            );
            updates[`${salaId}/online`] = true;
          }
        }
      }

      if (Object.keys(updates).length > 0 || promesasTelegram.length > 0) {
        await Promise.all([
          ...promesasTelegram,
          db.ref("heartbeat").update(updates),
        ]);
      }
    },
);

// LIMPIEZA DE GRÁFICA HISTÓRICA
exports.limpiarGraficaHistorica = onSchedule(
    {
      schedule: "0 3 * * *", // 3:00 AM todos los días
      timeZone: "America/Bogota",
      region: "us-central1",
    },
    async () => {
      const db = admin.database();
      const store = admin.firestore();
      const fechaAyer = getFechaLocal(-1); // Día anterior en RTDB
      const fechaABorrar = getFechaLocal(-61); // Calcula exactamente hace 60 días
      const salas = ["Sala_1", "Sala_2", "Sala_3", "Sala_4"];
      let salasLimpiadas = 0;

      try {
        for (const sala of salas) {
        // Si existe la copia en Firestore?
          const docSnap = await store
              .collection("historicos")
              .doc(`${sala}_${fechaAyer}`)
              .get();

          // Existe en Firestore, es seguro borrar de RTDB
          if (docSnap.exists) {
            await db.ref(`grafica/${sala}/${fechaAyer}`).remove();
          }

          // Limpieza de Firestore (61 días)
          const docRefViejo = store
              .collection("historicos")
              .doc(`${sala}_${fechaABorrar}`);
          const docSnapViejo = await docRefViejo.get();

          if (docSnapViejo.exists) {
            await docRefViejo.delete();
            salasLimpiadas++;
          }
        }

        if (salasLimpiadas > 0) {
          const configSnap = await db.ref("configuracion/telegram").get();
          const configTelegram = configSnap.val() || {};
          const {botToken, receptores} = configTelegram;

          if (botToken && receptores) {
            await enviarTelegram(
                botToken,
                receptores,
                `🧹 *Limpieza de Historial*\nSe eliminó el día: *${fechaABorrar}*\nSalas procesadas: *${salasLimpiadas}*`,
            );
          }
        }
      } catch (error) {
        console.error("Error en la función de limpieza:", error);
      }
      return null;
    },
);

// HISTÓRICO DIARIO EN FIRESTORE
exports.respaldarHistorialDiario = onSchedule(
    {
      schedule: "1 0 * * *", // Se ejecuta a las 00:05 AM todos los días
      timeZone: "America/Bogota",
      region: "us-central1",
    },
    async () => {
      const db = admin.database();
      const store = admin.firestore();
      const fechaAyer = getFechaLocal(-1); // Obtener la fecha del dia que termino (ayer)
      const salas = ["Sala_1", "Sala_2", "Sala_3", "Sala_4"];

      for (const salaId of salas) {
        try {
        // Se lee el nodo del día anterior en RTDB
          const snapshot = await db
              .ref(`grafica/${salaId}/${fechaAyer}`)
              .once("value");
          const dataDia = snapshot.val();

          if (dataDia) {
            const arrayAplanado = [];

            // Entrar en cada hora y saca los registros
            Object.values(dataDia).forEach((horaNode) => {
              if (horaNode) {
                Object.values(horaNode).forEach((registro) => {
                  arrayAplanado.push({
                    t: registro.t,
                    ts: registro.ts,
                  });
                });
              }
            });

            // Ordenar por timestamp
            arrayAplanado.sort((a, b) => a.ts - b.ts);

            // Guarda en Firestore como un solo documento
            await store
                .collection("historicos")
                .doc(`${salaId}_${fechaAyer}`)
                .set({
                  sensorId: salaId,
                  fecha: fechaAyer,
                  lecturas: arrayAplanado, // array listo
                  creadoEn: admin.firestore.FieldValue.serverTimestamp(),
                });

            console.log(`Respaldo exitoso: ${salaId} - ${fechaAyer}`);
          }
        } catch (error) {
          console.error(`Error procesando ${salaId}:`, error);
        }
      }
      return null;
    },
);

