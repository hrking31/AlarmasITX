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

There is no automated test suite in either package.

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

### Cloud Functions (`functions/index.js`) — all 5 are the only backend logic, no REST API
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

### Frontend gotchas
- `src/Views/index.js` aliases `ViewDashboard` straight to `Components/Dashboard/Dashboard.jsx` — `src/Views/ViewDashboard/ViewDashboard.jsx` is dead code, not part of the routing.
- `src/pruebas.jsx` is an unused scratch file, not imported anywhere.
- `ProtectedRoute` (`Components/ProtectedRoutes/ProtectedRoutes.jsx`) redirects unauthenticated users to `/` (the public dashboard), not to `/ViewLogin` — there's no dedicated "please log in" route.
- `Sala_4` is the only room wired to a Bluetooth sensor in addition to its ESP32 proxy; connectivity for it requires both `espOnline` (heartbeat) and `estado === "online"` (BT), whereas `Sala_1..3` only need the heartbeat. This asymmetry is hardcoded in `Dashboard.jsx`, not derived from data.
- Cloud Functions use CommonJS (`require`/`exports`) with double-quote/Google-style ESLint rules; the frontend uses ESM with the default `eslint:recommended` + React config. Don't mix conventions across the two packages.

### Conventions
- UI copy, in-code comments, and commit messages are in Spanish; commits follow Conventional Commits (`feat:`, `fix:`, `refactor:`).
- Design language is a dark-mode-first "cyberpunk/neon" aesthetic (`DarkModeContext` persists to `localStorage`, defaults to dark); keep new UI consistent with the existing glassmorphism/neon-border Tailwind patterns rather than introducing a different visual style.
