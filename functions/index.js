const {onValueUpdated} = require("firebase-functions/v2/database");
const {onSchedule} = require("firebase-functions/v2/scheduler");
const {onCall, HttpsError} = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const {
  INTERVALO_RECORDATORIO_MS,
  MIN_SIN_LECTURA_MS,
  esNumero,
  msAHorometroSBL,
  umbralDeSala,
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
} = require("./logica");

admin.initializeApp();

const SALAS = ["Sala_1", "Sala_2", "Sala_3", "Sala_4"];

// FUNCIÓN DE TELEGRAM
// Devuelve {entregados, fallidos}: cuántos receptores lo recibieron y quiénes no
// (con el motivo). Quien llama decide qué hacer si no llegó a nadie.
const enviarTelegram = async (botToken, receptores, texto) => {
  const fechaHoraTexto = new Date().toLocaleString("es-CO", {
    timeZone: "America/Bogota",
    hour12: true,
  });
  const mensajeFinal = `${texto}\n⏰ ${fechaHoraTexto}`;

  const resultados = await Promise.all(
      receptores.map((r) =>
        enviarMensajeTelegram(fetch, botToken, r.id, mensajeFinal),
      ),
  );
  const resumen = resumirEnvios(receptores, resultados);

  resumen.fallidos.forEach((f) =>
    console.error(
        `Telegram: no se pudo enviar a ${f.nombre || "(sin nombre)"} ` +
        `(${f.id}): ${f.motivo}`,
    ),
  );

  return resumen;
};

// Lee el token y los receptores de Telegram
const leerTelegram = async (db) => {
  const snap = await db.ref("/configuracion/telegram").get();
  const config = snap.val() || {};

  return {
    botToken: config.botToken,
    receptores: listaReceptores(config.receptores),
  };
};

// MONITOREO DE TEMPERATURA
exports.notificarTemperatura = onValueUpdated(
    "/sensores/{salaId}/temperatura",
    async (event) => {
      const db = admin.database();
      const salaId = event.params.salaId;

      if (!SALAS.includes(salaId)) return;

      // OBTENCIÓN DE DATOS Y FILTRO DE CAMBIO
      const tempActual = event.data.after.val();
      const tempPrevia = event.data.before.val();

      // Sin lectura válida (el ESP manda "null" si el sensor falla) o sin
      // cambio, salimos. El sensor sin lectura lo avisa verificarConexionSensores.
      if (!esNumero(tempActual) || tempActual === tempPrevia) {
        return null;
      }

      // CARGA EN PARALELO (Configuración y Estado de Alerta)
      const [{botToken, receptores}, umbralSnap, alertasSnap] =
        await Promise.all([
          leerTelegram(db),
          db.ref("/configuracion/umbral").get(),
          db.ref(`/alertas/${salaId}`).get(),
        ]);

      const umbralData = umbralSnap.val() || {};
      const alto = umbralDeSala(umbralData, salaId);

      // Sin umbral no hay nada que comparar
      if (typeof alto !== "number") return null;

      const alerta = alertasSnap.exists() ? alertasSnap.val() : {};

      // BANDERA PARA LA PANTALLA (/alertas/{sala}/critica): la lee la app para
      // pintar la tarjeta en rojo. Se escribe solo cuando cambia (al pasar del
      // umbral o al bajar 0,5 °C por debajo) y no depende de Telegram.
      // Si la sala ya estaba en "alta" antes de existir la bandera, se parte de ahí.
      const criticaAnterior = typeof alerta.critica === "boolean" ?
        alerta.critica :
        alerta.estado === "alta";
      const nuevaCritica = decidirCritica(tempActual, alto, criticaAnterior);

      if (nuevaCritica !== null) {
        await db.ref(`/alertas/${salaId}`).update({critica: nuevaCritica});
      }

      // Si no hay Telegram configurado, no hay a quién avisar
      if (!botToken || receptores.length === 0) return null;

      const estadoAnterior = alerta.estado ?? "baja";
      const nombreSala = salaId.replace("_", " ");

      // LÓGICA TEMPERATURA (la decisión está en logica.js)
      const nuevoEstado = decidirAlertaTemperatura(
          tempActual, alto, estadoAnterior,
      );
      if (!nuevoEstado) return null;

      const mensaje = nuevoEstado === "alta" ?
        `⚠️ *ALERTA TEMP. ALTA*\n📍 *${nombreSala}*\n🌡️ *${tempActual.toFixed(
            1,
        )}°C*` :
        `✅ *TEMP. NORMALIZADA*\n📍 *${nombreSala}*\n🌡️ *${tempActual.toFixed(
            1,
        )}°C*`;

      const resultado = await enviarTelegram(botToken, receptores, mensaje);

      // Solo se anota "ya avisé" si el mensaje llegó al menos a un receptor.
      // Si no, el estado queda como estaba y la próxima lectura lo reintenta.
      if (resultado.entregados === 0) {
        console.error(
            `Alerta de ${salaId} (${nuevoEstado}) sin entregar; ` +
            `se reintentará con la próxima lectura.`,
        );
        return null;
      }

      const ahora = Date.now();
      await db.ref(`/alertas/${salaId}`).update(
        nuevoEstado === "alta" ?
          {estado: "alta", ultimoAviso: ahora, alertaDesde: ahora} :
          {estado: "baja", ultimoAviso: null, alertaDesde: null},
      );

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

// Deshace un "ya notificado" cuando el aviso no llegó a nadie, para que el
// próximo evento vuelva a comparar y lo reintente.
const revertirCambio = async (db, campo, valorNuevo, valorPrevio) => {
  await db
      .ref(`/estado_confirmado/${campo}`)
      .transaction((confirmado) => {
        if (confirmado !== valorNuevo) return; // ya cambió: no tocar
        return valorPrevio;
      });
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
      const [actualSnap, confirmadoSnap, telegram] = await Promise.all([
        db.ref("/monitoreo_energia").get(),
        db.ref("/estado_confirmado").get(),
        leerTelegram(db),
      ]);

      const actual = actualSnap.val() || {};
      const {botToken, receptores} = telegram;

      // Telegram es opcional aquí: sin él no se avisa, pero el estado y el
      // horómetro se registran igual (las horas del generador no pueden
      // depender de que haya a quién avisar).
      const hayTelegram = Boolean(botToken) && receptores.length > 0;

      // Avisa y devuelve si el aviso falló del todo (nadie lo recibió)
      const avisar = async (texto) => {
        if (!hayTelegram) return {fallo: false};

        const resultado = await enviarTelegram(botToken, receptores, texto);
        return {fallo: resultado.entregados === 0};
      };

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

          const {fallo} = await avisar(mensajeAc);
          if (fallo) {
            console.error("Aviso de red eléctrica sin entregar; se reintentará con el próximo evento.");
            await revertirCambio(db, "Ac", acActual, confirmado.Ac);
          }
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

            const {fallo} = await avisar(
                `⚠️ *PLANTA ELÉCTRICA ENCENDIDA*\n⚙️ Status: *GENERADOR ACTIVO*`,
            );
            if (fallo) {
              console.error("Aviso de planta encendida sin entregar; se reintentará con el próximo evento.");
              await revertirCambio(db, "Planta", plantaActual, confirmado.Planta);
            }
          } else {
            const stop = actual.engineStopTimestamp || Date.now();
            const start = confirmado.engineStartTimestamp || actual.engineStartTimestamp || 0;
            const duracion = duracionCiclo(start, stop);

            // HORÓMETRO (primero, no depende de Telegram)
            if (duracion > 0) {
              await db.ref("/monitoreo_energia").transaction((current) =>
                acumularHorometro(current, duracion, stop),
              );
            }

            await db.ref("/estado_confirmado/engineStartTimestamp").set(0);

            const {fallo} = await avisar(
                `✅ *PLANTA ELÉCTRICA APAGADA*\n⏱️ Ciclo: *${msAHorometroSBL(duracion)}*\n⚙️ Status: *REPOSO*`,
            );
            if (fallo) {
              // El horómetro no se duplica al reintentar: acumularHorometro
              // ignora una parada ya procesada.
              console.error("Aviso de planta apagada sin entregar; se reintentará con el próximo evento.");
              await revertirCambio(db, "Planta", plantaActual, confirmado.Planta);
            }
          }
        }
      } catch (error) {
        console.error("❌ Error general:", error);
      }

      return null;
    },
);

// VERIFICACIÓN DE CONEXIÓN Y ESTADO DE LOS SENSORES (SCHEDULER, cada 5 min)
//
// 1. Dispositivos sin heartbeat (ESP desconectado).
// 2. Sensores sin lectura (el ESP vive pero el sensor falla) y batería baja.
// 3. Recordatorio mientras una sala siga con temperatura alta.
const MARGEN_TIEMPO = 5 * 60 * 1000; // 5 minutos: evita notificar caídas cortas de wifi

// Revisa sensores sin lectura, batería y recordatorios de temperatura.
// Cada aviso solo se anota como hecho si llegó al menos a un receptor.
const revisarSensoresYAlertas = async (db, ahora, heartbeat, botToken, receptores) => {
  const [sensoresSnap, alertasSnap, umbralSnap] = await Promise.all([
    db.ref("sensores").get(),
    db.ref("alertas").get(),
    db.ref("configuracion/umbral").get(),
  ]);

  const sensores = sensoresSnap.val() || {};
  const alertas = alertasSnap.val() || {};
  const umbral = umbralSnap.val() || {};
  const cambios = {}; // rutas de /alertas a escribir (null borra)

  const avisar = async (texto) => {
    const r = await enviarTelegram(botToken, receptores, texto);
    return r.entregados > 0;
  };

  for (const sala of SALAS) {
    const datos = sensores[sala];
    if (!datos) continue;

    // Si el propio ESP no reporta, ya lo avisa la revisión de conexión:
    // sus datos están congelados y no tiene sentido juzgar el sensor.
    const ultimoLatido = heartbeat[sala]?.timestamp || 0;
    if (ahora - ultimoLatido >= MARGEN_TIEMPO) continue;

    const alerta = alertas[sala] || {};
    const nombreSala = sala.replace("_", " ");

    // SENSOR SIN LECTURA
    const accionSensor = decidirSensor({
      sinLectura: sensorSinLectura(datos),
      desde: alerta.sinLecturaDesde,
      avisado: alerta.sensorAvisado === true,
      ahora,
      minMs: MIN_SIN_LECTURA_MS,
    });

    if (accionSensor === "marcar") {
      cambios[`${sala}/sinLecturaDesde`] = ahora;
    } else if (accionSensor === "limpiar") {
      cambios[`${sala}/sinLecturaDesde`] = null;
    } else if (accionSensor === "avisar") {
      const causa = datos.estado === "offline" ?
        "El sensor Bluetooth no está respondiendo." :
        "El sensor de temperatura no entrega lecturas.";

      if (await avisar(
          `🔌 *SENSOR SIN LECTURA*\n📍 *${nombreSala}*\n⚠️ ${causa}\n` +
          `Lleva ${formatoDuracion(ahora - alerta.sinLecturaDesde)} sin datos.`,
      )) {
        cambios[`${sala}/sensorAvisado`] = true;
      }
    } else if (accionSensor === "recuperar") {
      if (await avisar(
          `🟢 *SENSOR RECUPERADO*\n📍 *${nombreSala}*\n✅ Volvió a entregar lecturas.`,
      )) {
        cambios[`${sala}/sensorAvisado`] = null;
        cambios[`${sala}/sinLecturaDesde`] = null;
      }
    }

    // BATERÍA BAJA (solo la Sala 4 reporta batería)
    const accionBateria = decidirBateria(
        datos.bateria, alerta.bateriaBaja === true,
    );

    if (accionBateria === "avisar") {
      if (await avisar(
          `🪫 *BATERÍA BAJA*\n📍 *${nombreSala}*\n🔋 *${datos.bateria}%*\n` +
          `Conviene cambiar la pila del sensor.`,
      )) {
        cambios[`${sala}/bateriaBaja`] = true;
      }
    } else if (accionBateria === "rearmar") {
      cambios[`${sala}/bateriaBaja`] = null;
    }

    // RECORDATORIO: la sala sigue con temperatura alta
    if (debeRecordar({
      estado: alerta.estado,
      temp: datos.temperatura,
      alto: umbralDeSala(umbral, sala),
      ultimoAviso: alerta.ultimoAviso,
      ahora,
      cadaMs: INTERVALO_RECORDATORIO_MS,
    })) {
      const desde = alerta.alertaDesde ?
        `\n⏱️ En alerta desde hace ${formatoDuracion(ahora - alerta.alertaDesde)}.` :
        "";

      if (await avisar(
          `🔁 *RECORDATORIO: TEMP. ALTA*\n📍 *${nombreSala}*\n🌡️ *${datos.temperatura.toFixed(1)}°C*${desde}`,
      )) {
        cambios[`${sala}/ultimoAviso`] = ahora;
      }
    }
  }

  if (Object.keys(cambios).length > 0) {
    await db.ref("alertas").update(cambios);
  }
};

exports.verificarConexionSensores = onSchedule(
    "every 5 minutes",
    async () => {
      const db = admin.database();
      const ahora = Date.now();

      const [heartbeatSnap, {botToken, receptores}] = await Promise.all([
        db.ref("heartbeat").get(),
        leerTelegram(db),
      ]);

      // Si no hay Telegram configurado, salimos
      if (!botToken || receptores.length === 0) return;

      const sensores = heartbeatSnap.val() || {};
      const updates = {};

      for (const salaId in sensores) {
        if (salaId.startsWith("Sala_")) {
          const ultimoUpdate = sensores[salaId].timestamp || 0;
          const estaOnlineAhora = ahora - ultimoUpdate < MARGEN_TIEMPO;
          const estadoPrevioOnline = sensores[salaId]?.online !== false;

          if (!estaOnlineAhora && estadoPrevioOnline) {
          // Se desconectó
            const r = await enviarTelegram(
                botToken,
                receptores,
                `🔴 *DISPOSITIVO DESCONECTADO*\n📍 *${salaId.replace(
                    "_",
                    " ",
                )}*\n⚠️ El sensor no ha reportado datos durante aproximadamente 5 minutos.`,
            );
            // Solo se marca como desconectado si el aviso llegó a alguien
            if (r.entregados > 0) updates[`${salaId}/online`] = false;
          } else if (estaOnlineAhora && !estadoPrevioOnline) {
          // Se reconectó
            const r = await enviarTelegram(
                botToken,
                receptores,
                `🟢 *DISPOSITIVO RECONECTADO*\n📍 *${salaId.replace(
                    "_",
                    " ",
                )}*\n✅ El sensor volvió a reportar datos.`,
            );
            if (r.entregados > 0) updates[`${salaId}/online`] = true;
          }
        }
      }

      if (Object.keys(updates).length > 0) {
        await db.ref("heartbeat").update(updates);
      }

      // Estado de los sensores, batería y recordatorios. Un fallo aquí no debe
      // tumbar la revisión de conexión de arriba.
      try {
        await revisarSensoresYAlertas(db, ahora, sensores, botToken, receptores);
      } catch (error) {
        console.error("Error revisando sensores y alertas:", error);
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
      const fechas = fechasARespaldar(); // ayer y los 2 días anteriores
      const fechaLimite = fechaLimiteHistorial(); // más viejo que esto se borra
      let eliminados = 0;

      try {
        // RTDB: se borra cada día solo si ya existe su copia en Firestore
        for (const sala of SALAS) {
          for (const fecha of fechas) {
            const docSnap = await store
                .collection("historicos")
                .doc(`${sala}_${fecha}`)
                .get();

            if (docSnap.exists) {
              await db.ref(`grafica/${sala}/${fecha}`).remove();
            }
          }
        }

        // Firestore: todo lo anterior a 60 días (por lotes)
        for (let vuelta = 0; vuelta < 20; vuelta++) {
          const viejos = await store
              .collection("historicos")
              .where("fecha", "<", fechaLimite)
              .limit(400)
              .get();

          if (viejos.empty) break;

          const lote = store.batch();
          viejos.docs.forEach((doc) => lote.delete(doc.ref));
          await lote.commit();
          eliminados += viejos.size;
        }

        if (eliminados > 0) {
          const {botToken, receptores} = await leerTelegram(db);

          if (botToken && receptores.length > 0) {
            await enviarTelegram(
                botToken,
                receptores,
                `🧹 *Limpieza de Historial*\nSe eliminaron *${eliminados}* registros anteriores a: *${fechaLimite}*`,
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
// Repasa ayer y los 2 días anteriores: si un respaldo falló una noche, la
// siguiente lo completa. Lo que ya está respaldado no se vuelve a escribir.
exports.respaldarHistorialDiario = onSchedule(
    {
      schedule: "1 0 * * *", // Se ejecuta a las 00:01 AM todos los días
      timeZone: "America/Bogota",
      region: "us-central1",
    },
    async () => {
      const db = admin.database();
      const store = admin.firestore();
      const fechas = fechasARespaldar();

      for (const salaId of SALAS) {
        for (const fecha of fechas) {
          try {
            const docRef = store
                .collection("historicos")
                .doc(`${salaId}_${fecha}`);

            // Ya respaldado: nada que hacer
            if ((await docRef.get()).exists) continue;

            // Se lee el nodo del día en RTDB
            const snapshot = await db
                .ref(`grafica/${salaId}/${fecha}`)
                .once("value");
            const dataDia = snapshot.val();
            if (!dataDia) continue;

            // Aplanado y ordenado por timestamp
            const lecturas = aplanarRegistros(dataDia);
            if (lecturas.length === 0) continue;

            // Guarda en Firestore como un solo documento
            await docRef.set({
              sensorId: salaId,
              fecha,
              lecturas, // array listo
              creadoEn: admin.firestore.FieldValue.serverTimestamp(),
            });

            console.log(`Respaldo exitoso: ${salaId} - ${fecha}`);
          } catch (error) {
            console.error(`Error procesando ${salaId} ${fecha}:`, error);
          }
        }
      }
      return null;
    },
);

// ADMINISTRADORES
// Solo los administradores modifican algo (configuración, cuentas). Se reconocen por
// una marca en su sesión (custom claim "admin"), que el servidor pone al crear la
// cuenta con crearUsuario (las dos primeras se marcaron a mano, una sola vez).
// La marca llega en la sesión: tras recibirla hay que cerrar sesión y volver a entrar.
const exigirAdministrador = async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Inicia sesión.");
  }
  if (request.auth.token.admin !== true) {
    throw new HttpsError(
        "permission-denied", "Solo un administrador puede hacer esto.",
    );
  }

  // La marca viaja en la sesión y puede seguir vigente hasta una hora después de
  // eliminar o inhabilitar la cuenta: se confirma que la cuenta aún existe y está activa.
  const cuenta = await admin.auth().getUser(request.auth.uid).catch(() => null);
  if (!cuenta || cuenta.disabled) {
    throw new HttpsError("permission-denied", "Esta cuenta ya no está activa.");
  }
};

// Todas las cuentas que llevan la marca de administrador
const listarAdmins = async () => {
  const admins = [];
  let pagina = await admin.auth().listUsers(1000);

  for (;;) {
    pagina.users
        .filter((u) => u.customClaims && u.customClaims.admin === true)
        .forEach((u) => admins.push({
          uid: u.uid,
          email: u.email || "",
          propietario: u.customClaims.propietario === true,
          creado: u.metadata.creationTime,
          ultimoAcceso: u.metadata.lastSignInTime || null,
        }));

    if (!pagina.pageToken) break;
    pagina = await admin.auth().listUsers(1000, pagina.pageToken);
  }

  return admins;
};

// LISTA DE ADMINISTRADORES (solo administradores)
exports.listarAdministradores = onCall(async (request) => {
  await exigirAdministrador(request);
  return {administradores: await listarAdmins()};
});

// ELIMINAR UN ADMINISTRADOR (solo administradores)
// Cierra sus sesiones y borra la cuenta. No se puede eliminar la propia cuenta
// ni dejar el proyecto sin administradores (ver puedeEliminarAdmin en logica.js).
exports.eliminarUsuario = onCall(async (request) => {
  await exigirAdministrador(request);

  const uid = String(request.data && request.data.uid || "");
  const admins = await listarAdmins();
  const decision = puedeEliminarAdmin({
    uidSolicitante: request.auth.uid,
    uidObjetivo: uid,
    uidsAdmins: admins.map((a) => a.uid),
    // El propietario (marca "propietario", puesta a mano una sola vez; ninguna función la da)
    // no puede ser eliminado por ningún otro administrador.
    uidsProtegidos: admins.filter((a) => a.propietario).map((a) => a.uid),
  });

  if (!decision.ok) {
    throw new HttpsError("failed-precondition", decision.motivo);
  }

  try {
    await admin.auth().revokeRefreshTokens(uid);
    await admin.auth().deleteUser(uid);
  } catch (error) {
    console.error("Error al eliminar la cuenta:", error);
    throw new HttpsError("internal", "No se pudo eliminar la cuenta.");
  }

  console.log(
      `Cuenta eliminada: ${uid} (por ${request.auth.token.email || request.auth.uid})`,
  );
  return {uid};
});

// CREAR CUENTA (solo administradores)
// Cualquier administrador puede dar de alta a otra persona, que nace con los
// mismos permisos (también administradora). La app no puede crear cuentas por su
// cuenta: Firebase iniciaría sesión con la cuenta nueva y sacaría al administrador.
exports.crearUsuario = onCall(async (request) => {
  await exigirAdministrador(request);

  const datos = validarNuevoUsuario(request.data);
  if (!datos.ok) {
    throw new HttpsError("invalid-argument", datos.motivo);
  }

  try {
    const usuario = await admin.auth().createUser({
      email: datos.email,
      password: datos.password,
    });
    await admin.auth().setCustomUserClaims(usuario.uid, {admin: true});

    console.log(
        `Cuenta creada: ${datos.email} (por ${request.auth.token.email || request.auth.uid})`,
    );
    return {uid: usuario.uid, email: datos.email};
  } catch (error) {
    if (error.code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "Ya existe una cuenta con ese correo.");
    }
    console.error("Error al crear la cuenta:", error);
    throw new HttpsError("internal", "No se pudo crear la cuenta.");
  }
});

// MENSAJE DE PRUEBA DE TELEGRAM
// Lo llama el botón «Enviar mensaje de prueba» del panel de configuración.
// Solo para administradores. Recorre el mismo camino que una
// alerta real (servidor → Telegram) y devuelve el resultado por receptor.
const ESPERA_ENTRE_PRUEBAS_MS = 15 * 1000;

exports.enviarPruebaTelegram = onCall(async (request) => {
  await exigirAdministrador(request);

  const db = admin.database();
  const ahora = Date.now();

  const ultimaSnap = await db.ref("/pruebas/telegram/ultimaPrueba").get();
  if (ahora - (ultimaSnap.val() || 0) < ESPERA_ENTRE_PRUEBAS_MS) {
    throw new HttpsError(
        "resource-exhausted",
        "Espera unos segundos antes de enviar otra prueba.",
    );
  }
  await db.ref("/pruebas/telegram/ultimaPrueba").set(ahora);

  const {botToken, receptores} = await leerTelegram(db);

  if (!botToken) {
    throw new HttpsError("failed-precondition", "Aún no hay un token de Telegram guardado.");
  }
  if (receptores.length === 0) {
    throw new HttpsError("failed-precondition", "No hay receptores registrados.");
  }

  const texto = "🧪 *MENSAJE DE PRUEBA*\nAlarmas ITX: la conexión con Telegram funciona. Puedes ignorarlo.";
  const resultados = await Promise.all(
      receptores.map((r) =>
        enviarMensajeTelegram(fetch, botToken, r.id, texto),
      ),
  );

  return {
    resultados: receptores.map((r, i) => ({
      id: String(r.id),
      nombre: r.name || "",
      ok: resultados[i].ok,
      motivo: resultados[i].ok ? null : resultados[i].motivo,
    })),
  };
});
