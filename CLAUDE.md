# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Frontend (run from repo root):
- `npm run dev` — start Vite dev server
- `npm run build` — production build to `dist/`
- `npm run lint` — ESLint over the frontend
- `npm run preview` — preview the production build

Cloud Functions (run from `functions/`):
- `npm run lint` — ESLint (Google style config, separate from the root ESLint config)
- `npm run serve` — Firebase emulator for functions only
- `npm run shell` — interactive functions shell
- `npm run deploy` — `firebase deploy --only functions`
- `npm run logs` — tail deployed function logs

Tests (Vitest, run from repo root; same setup as Corne ZMK Visualizer):
- `npm test` — run once. `npm run test:watch` — watch mode.
- `vite.config.js` sets `test.maxWorkers: 3` on purpose: Vitest's default (one process per thread) filled this PC's memory and caused a reboot (2026-10-22). Don't remove it, and never run the suite without that limit.
- Only unit tests of pure logic, in Node (`tests/*.test.js`). No visual, interaction or coverage tests, on purpose (minimal tests, as in Corne).
- The logic lives in `functions/logica.js` (pure, no Firebase) and `functions/index.js` only calls it. That file ships to the server with every `firebase deploy`; the tests import that same file. Put new pure logic there, not inline in `index.js`.
- CI: `.github/workflows/ci.yml` runs lint, tests and build on push/PR to `main`. It does not deploy.

- Frontend logic is tested the same way: pure code lives in `src/utils/` (`horometro.js`: hour-meter count shown on screen; `conexion.js`: per-room online rule, incl. the Sala_4 Bluetooth asymmetry) and `ContadorPlanta.jsx` / `Dashboard.jsx` only call it. Tests: `tests/horometro.test.js`, `tests/conexion.test.js`. Put new pure frontend logic in `src/utils/`, not inline in components.
- There are no component, rendering or browser tests of the React UI, and `functions/` has no test script of its own (its tests run from the root).

Local dev requires a `.env` with `VITE_FIREBASE_*` keys (API key, auth domain, project id, storage bucket, messaging sender id, app id, database URL) since `src/Firebase/FirebaseConfig.js` reads them via `import.meta.env`.

## Architecture

React 19 SPA (Vite + Tailwind v4) backed entirely by Firebase — Realtime Database (RTDB) for live sensor state, Firestore for compacted daily history, Firebase Auth for the admin login, and Cloud Functions (`functions/index.js`, Node 24) as the only backend logic, deployed to project `alarmas-itx`. The system monitors temperature/humidity/power across 4 rooms fed by ESP32 sensors and notifies via Telegram.

### RTDB shape (the source of truth the whole app reads/writes against)
- `/sensores/{Sala_1..4}/{temperatura,humedad,bateria,estado}` — live sensor readings
- `/heartbeat/{Sala_1..4}/{timestamp,online}` — last-seen liveness per device
- `/monitoreo_energia` — `{Ac, Planta, engineStartTimestamp, engineStopTimestamp, totalMsAcumulados, lastEngineStopProcessed}` for grid/generator state and the hour-meter accumulator
- `/estado_confirmado` — `{Ac, Planta, engineStartTimestamp}`: último estado de energía **ya notificado** por Telegram. Lo escribe solo `notificarEnergia` vía Admin SDK (no requiere reglas de seguridad); la app no lo lee. Es el guardia anti-rebote del relé, ver abajo.
- `/configuracion/telegram` — `{botToken, receptores[]}`
- `/configuracion/umbral/alto` — high-temperature alert threshold
- `/configuracion/horas` — visible hour range for charts
- `/alertas/{salaId}` — last alert state per room, used to avoid duplicate Telegram sends
- `/grafica/{salaId}/{YYYY-MM-DD}/{hora}/{registro}` — today's raw time-series (chart source for the current day)

Firestore mirrors yesterday's `/grafica` node into one compacted doc per room per day: collection `historicos`, doc id `{salaId}_{fecha}`, field `lecturas` (flattened, sorted `{t, ts}` array). Charts read RTDB for the selected date if it's today, Firestore otherwise (`GraficasTiempoReal.jsx`).

### Firmware de los sensores (ESPHome, fuera de este repo)
Los ESP32/ESP8266 que alimentan `/sensores`, `/heartbeat` y `/monitoreo_energia` no viven en este repositorio — sus configuraciones YAML están en `C:\Users\hrkin\Documents\ESPHOME-REY\ESPHOME\AlarmasItx\`:
- `Temperatura1.yaml` — ESP8266 (D1 Mini) con sensor DHT11, por WiFi. Sala 1 (mismo patrón presumiblemente reusado para Sala 2 y 3).
- `AcPlantaSBL.yaml` — ESP8266 (NodeMCU) que lee el estado de la red comercial (AC) y el generador, por WiFi. Escribe en `heartbeat/Sala_sb` y en `/monitoreo_energia` (incluye `engineStartTimestamp`/`engineStopTimestamp`, que se generan en el propio firmware, no en la app ni en las Cloud Functions).
- `ProxyWifiBluetooth.yaml` — ESP32, proxy Bluetooth para Sala 4, por WiFi (no por cable).

**Dato clave para cualquier cambio a los umbrales de "online/offline":** los 4 dispositivos (Sala 1-3, panel eléctrico, y Sala 4) envían su heartbeat a `/heartbeat/{salaId}` cada **60 segundos** (`update_interval`/`interval: 60s` en el YAML), y **todos dependen de WiFi** — ninguno está en cable Ethernet. Las desconexiones por mala señal de WiFi pueden venir de cualquiera de las 4 salas o del panel eléctrico por igual.

### Cloud Functions (`functions/index.js`) — all 6 are the only backend logic, no REST API
Cambios del 2026-12 (la lógica pura está en `functions/logica.js`, con pruebas):
- Telegram: `enviarMensajeTelegram` lee la respuesta real, 3 intentos (reintenta solo red, 429 y 5xx). El «ya avisé» (`/alertas`, `online`, `/estado_confirmado`) se guarda solo si llegó a al menos un receptor; si no, se reintenta con la siguiente lectura/evento.
- `notificarTemperatura`: ignora lecturas no numéricas; `verificarConexionSensores` repite el aviso cada 30 min mientras la sala siga "alta", avisa sensor sin lectura (≥4 min seguidos, solo si el ESP está online, con aviso de recuperación) y batería baja (≤20 %, se rearma a ≥30 %).
- `notificarEnergia`: el horómetro se acumula antes de enviar y no depende de Telegram.
- Respaldo: repasa los últimos 3 días; la limpieza borra de `/grafica` solo días con copia en Firestore y purga `historicos` de más de 60 días en lotes.
- `enviarPruebaTelegram` (`onCall`, exige sesión, enfriamiento de 15 s en `/pruebas/telegram/ultimaPrueba`; NO guardarlo bajo `/estado_confirmado`): lo usa el botón «Enviar mensaje de prueba» de `ControlDashboard`.
- Histéresis de temperatura (opción C, decidida por el usuario): una sala entra en alerta al pasar del umbral y sale al bajar `HISTERESIS` (0,5 °C, `logica.js`) por debajo. El servidor decide y guarda la bandera `/alertas/{sala}/critica` (independiente de Telegram, solo se escribe al cambiar); la app NO compara temperaturas para pintar rojo: lee esa bandera (`salaCritica` en `src/utils/temperatura.js`) y, si no existe o no hay permiso de lectura, usa la regla simple `temp > umbral`. Con el DHT11 (grados enteros) el margen equivale a 1 °C.
- **Despliegue pendiente:** estos cambios del servidor NO están desplegados.
- `notificarTemperatura` — RTDB trigger on `/sensores/{salaId}/temperatura`; alerts on crossing `umbral/alto`, tracks state in `/alertas/{salaId}` to only notify on transitions
- `notificarEnergia` — RTDB trigger on `/monitoreo_energia`; alerts on AC/generator transitions and, on generator-off, folds the completed run into `totalMsAcumulados` via a transaction keyed on `lastEngineStopProcessed` (idempotency guard against duplicate writes). Lleva un anti-rebote de 20 s contra el traqueteo del relé — ver "Anti-rebote del relé de la planta" abajo antes de tocarla
- `verificarConexionSensores` — every 5 min; flags a room offline if its heartbeat is >2 min stale
- `respaldarHistorialDiario` — 00:01 America/Bogota; flattens yesterday's `/grafica` into the Firestore `historicos` doc
- `limpiarGraficaHistorica` — 03:00 America/Bogota; deletes yesterday's RTDB `/grafica` node (only once the Firestore backup exists) and purges `historicos` docs older than 60 days

The hour-meter ("horómetro") is dual-tracked: the Cloud Function accumulates `totalMsAcumulados` only when the generator stops, while the client (`ContadorPlanta.jsx`) extrapolates the live-running value in the UI as `totalMsAcumulados + (Date.now() - engineStartTimestamp)` when the generator is currently on. A manual calibration path exists (`ModalUpdateHorometro` → `handleUpdateMs` in `Dashboard.jsx`) that overwrites `totalMsAcumulados` directly and resets `engineStartTimestamp` to 0.

#### Anti-rebote del relé de la planta (parche del 2026-08-31, provisional)

El relé que informa el estado del generador **rebota** al abrir y al cerrar, y el arranque del motor mete ruido eléctrico. El ESP (`AcPlantaSBL.yaml`) no filtra esos falsos flancos: manda cada uno a `/monitoreo_energia` (`1 → 0 → 1` en milisegundos). Eso causaba **dos notificaciones casi simultáneas** ("ENCENDIDA" y "APAGADA") y además corrompía el horómetro, porque un rebote durante el apagado pisa `engineStartTimestamp` con la hora del rebote y el ciclo terminaba midiéndose en segundos en vez de horas.

`notificarEnergia` lo compensa del lado del servidor:

1. Filtra rápido si no cambió ni `Ac` ni `Planta` (esto además corta el re-disparo que la propia función provoca al escribir el horómetro).
2. Espera `DEBOUNCE_MS` (20 s) a que la señal se estabilice.
3. **Relee** `/monitoreo_energia`: nunca confía en el `after` del evento, que puede ser un rebote.
4. Compara contra `/estado_confirmado` y notifica solo si el estado real cambió, usando una transacción por campo (`confirmarCambio`) para que, de las varias ejecuciones que lanza un mismo rebote, **solo una** envíe el mensaje.
5. Al confirmar el arranque guarda `engineStartTimestamp` en `/estado_confirmado` y mide el ciclo con **ese** valor, no con el que llega del ESP.

**Restricción del sitio (no deducible del código):** el ATS tiene retardo — la planta arranca ~5 min después del corte de red, y se apaga ~5 min después de que la red vuelve. Por eso los avisos de `Ac` y de `Planta` se envían **siempre por separado**, nunca agrupados en un mismo mensaje, y por eso una ventana de 20 s no puede perder ningún evento real. Si se toca `DEBOUNCE_MS`, `timeoutSeconds: 120` del trigger debe seguir siendo bastante mayor.

**Arreglo de fondo pendiente (en el ESP, fuera de este repo):** `filters: delayed_on: 3s` / `delayed_off: 5s` en el `binary_sensor` del GPIO 4 de `AcPlantaSBL.yaml`, comparar contra el global en `on_state` en vez de usar `on_press`/`on_release` (evita reescribir el timestamp de arranque al reiniciarse el ESP), validar `now.is_valid()` antes de usar la hora SNTP, y un condensador de 100 nF entre el pin y GND. Este parche del servidor no estorba cuando eso se haga.

**Estado del despliegue (2026-08-31):** desplegado y activo en producción (`notificarEnergia`, us-central1). **Ojo con la cuenta al desplegar:** solo `hrey0727@gmail.com` tiene acceso al proyecto `alarmas-itx`. Con otra cuenta, `firebase deploy` falla con `Missing permissions ... iam.serviceAccounts.ActAs`, que parece un problema de IAM pero solo significa cuenta equivocada — se comprueba con `firebase projects:list` (si `alarmas-itx` no sale en la lista, es eso). Desplegar con `firebase deploy --only functions --account hrey0727@gmail.com`.

### Reglas de seguridad (guardadas en el repo desde 2026-12-09)
- `database.rules.json` y `firestore.rules`, conectadas en `firebase.json`. **Aún NO desplegadas**: las vigentes son las de la consola, copiadas antes de crear estos archivos. Un `firebase deploy` sin `--only` las desplegaría; desplegar con `--only database` / `--only firestore` y `--account hrey0727@gmail.com`, probándolas antes en el emulador.
- Cambios respecto a las reglas viejas: `configuracion/telegram` (token del bot y receptores) ya no se puede leer sin sesión (solo `umbral` y `horas` son públicos); `alertas` pasa a lectura pública (la app lee la bandera) con escritura cerrada; Firestore `historicos` queda de solo lectura (escribe el servidor).
- El token del bot estuvo legible por cualquiera hasta que se despliegue esto: **regenerarlo en BotFather** y guardarlo de nuevo en el panel.
- **Administradores (2026-12-09):** la app es pública para ver; solo modifica quien lleve la marca `admin` en su sesión (custom claim). `crearUsuario` (`onCall`, solo admin) crea cuentas y las marca como admin, desde la sección «Nuevo administrador» del panel (`CrearCuenta.jsx`). `enviarPruebaTelegram` también exige admin. Las reglas de `configuracion` exigen `auth.token.admin === true`.
- Lista y eliminación de administradores en el panel (`ListaAdministradores.jsx`; funciones `listarAdministradores` y `eliminarUsuario`, solo admin): cierra las sesiones y borra la cuenta; nadie elimina su propia cuenta y siempre queda al menos un admin (`puedeEliminarAdmin`). Las funciones comprueban además que la cuenta siga activa (`exigirAdministrador`); las reglas de la base solo ven la marca de la sesión, que puede durar hasta 1 h tras eliminar la cuenta.
- **Propietario protegido:** la cuenta con la marca `propietario` (solo la pone `hacer-admin.js --propietario`; ninguna función ni pantalla la da o quita) no la puede eliminar ningún otro administrador. Ver `uidsProtegidos` en `puedeEliminarAdmin`. Desde la consola de Firebase el dueño del proyecto siempre puede borrar cuentas: eso no lo controla el código.
- **Orden de despliegue obligatorio:** 1) funciones; 2) marcar a los 2 primeros admin con `node functions/scripts/hacer-admin.js correo` (tu cuenta con `--propietario`) (necesita `gcloud auth application-default login` con hrey0727@gmail.com); 3) que cierren sesión y vuelvan a entrar; 4) recién ahí las reglas. Si las reglas van antes, el panel no puede guardar nada.
- Pendiente: desactivar el registro público de cuentas en Authentication → Configuración (así solo existen las que crea un admin); validar con `.validate` lo que escriben los ESP (día de los ESP).
- Margen de histéresis: 0,5 °C igual para todas las salas (`HISTERESIS` en `logica.js`). Con las lecturas en grados enteros de las salas 1–3 se comporta como 1 °C (umbral 28: entra a 29, sale a 27), así que no hace falta un margen distinto por sala.
- `functions/scripts/hacer-admin.js` es de un solo uso: se borra después de marcar a los dos primeros administradores.
- La app lee `/alertas` (lectura pública en las reglas nuevas). Hasta desplegar las reglas, esa lectura falla en silencio y la tarjeta usa la regla simple. Orden de despliegue: primero las funciones, luego las reglas.

### Pendientes para el día que se tengan los ESP a mano (firmware, fuera de este repo)
- Los ESP de las salas 1–3 solo envían si Δtemp ≥ 0.3 °C o Δhum ≥ 3: retrasa un poco las alertas. Valorar enviar siempre o bajar el delta.
- Si el sensor DHT falla, el ESP sigue mandando heartbeat (la sala figura "online" con `"null"`); por eso el servidor avisa «sensor sin lectura».
- Los ESP escriben en RTDB por REST **sin credenciales**: las reglas permiten escritura sin autenticar. Arreglo: token/secreto en el firmware + endurecer reglas.
- Guardar las reglas de RTDB/Firestore en el repo (hoy no están versionadas).
- Anti-rebote en el ESP (ver sección del relé) sigue pendiente.
- El contador en vivo usa el `engineStartTimestamp` crudo del ESP; si el ESP se reinicia con la planta encendida lo reescribe.
- Mensajes del panel eléctrico aún dicen «Sala sb» (ítem 16, excluido por ahora).
- «Horas visibles» (`configuracion/horas`) solo afecta la gráfica comparativa de pantallas ≥1800 px.

### Frontend gotchas
- `src/Views/index.js` aliases `ViewDashboard` straight to `Components/Dashboard/Dashboard.jsx` — `src/Views/ViewDashboard/ViewDashboard.jsx` is dead code, not part of the routing.
- `src/pruebas.jsx` is an unused scratch file, not imported anywhere.
- `ProtectedRoute` (`Components/ProtectedRoutes/ProtectedRoutes.jsx`) redirects unauthenticated users to `/` (the public dashboard), not to `/ViewLogin` — there's no dedicated "please log in" route.
- `Sala_4` is the only room wired to a Bluetooth sensor in addition to its ESP32 proxy; connectivity for it requires both `espOnline` (heartbeat) and `estado === "online"` (BT), whereas `Sala_1..3` only need the heartbeat. This asymmetry is hardcoded in `Dashboard.jsx`, not derived from data.
- Cloud Functions use CommonJS (`require`/`exports`) with double-quote/Google-style ESLint rules; the frontend uses ESM with the default `eslint:recommended` + React config. Don't mix conventions across the two packages.

### Conventions
- UI copy, in-code comments, and commit messages are in Spanish; commits follow Conventional Commits (`feat:`, `fix:`, `refactor:`).
- Design language is a dark-mode-first "cyberpunk/neon" aesthetic (`DarkModeContext` persists to `localStorage`, defaults to dark); keep new UI consistent with the existing glassmorphism/neon-border Tailwind patterns rather than introducing a different visual style.

### Cabeceras de hosting (2026-12-09, sin desplegar)
- `firebase.json` añade cabeceras de seguridad a todo el sitio (nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, HSTS sin `includeSubDomains`, COOP `same-origin`) y caché `immutable` para `/assets/**` y `/workbox-*.js`. `index.html`, `sw.js` y `manifest.webmanifest` siguen con `no-cache`.
- La política de contenido va en modo AVISO (`Content-Security-Policy-Report-Only`): no bloquea nada. Después de desplegar, abrir la app y el panel con la consola del navegador y revisar que no avise nada; solo entonces cambiar la cabecera a `Content-Security-Policy`.
- Si se edita el script en línea de `index.html` (modo oscuro), hay que recalcular su huella `sha256` en la política.
- Las funciones corren `npm run lint` antes de `firebase deploy` (`predeploy`).
