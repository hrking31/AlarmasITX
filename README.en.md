[Español](README.md) · **English**

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/logo-oscuro.svg">
    <img alt="Alarmas ITX" src="docs/logo/logo-claro.svg" width="420">
  </picture>
</h1>

<p align="center">Real-time temperature and power monitoring for technical rooms</p>

<p align="center">
  <a href="https://alarmas-itx.web.app/"><strong>Visit the site →</strong></a>
</p>

Alarmas ITX watches the temperature, humidity and power supply of 4 telecom technical rooms. It receives data from ESP32 sensors and sends Telegram alerts when something goes out of range. It has a real-time dashboard with a dark, neon look.

<p align="center">
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19">
  <img src="https://img.shields.io/badge/Vite-7-646CFF?logo=vite&logoColor=white" alt="Vite 7">
  <img src="https://img.shields.io/badge/Tailwind_CSS-4-38B2AC?logo=tailwindcss&logoColor=white" alt="Tailwind CSS 4">
  <img src="https://img.shields.io/badge/Firebase-FFCA28?logo=firebase&logoColor=black" alt="Firebase">
  <img src="https://img.shields.io/badge/Telegram-Bot_API-26A5E4?logo=telegram&logoColor=white" alt="Telegram Bot API">
  <img src="https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white" alt="Installable PWA">
</p>

![Deploy to Firebase Hosting](https://img.shields.io/badge/Deploy_to-Firebase_Hosting-FFCA28?logo=firebase&logoColor=black)

## Screenshots

<p align="center">
  <img src="docs/capturas/pc.jpg" alt="Dashboard on a computer: grid, generator with hour meter, comparison chart and the 4 rooms" width="100%">
</p>

<p align="center">
  <img src="docs/capturas/dashboard.webp" alt="Dashboard with temperature and humidity of the 4 rooms, the grid and the generator, on a phone" width="28%">
  &nbsp;&nbsp;
  <img src="docs/capturas/grafica.webp" alt="Temperature chart of a room with its threshold, on a phone" width="28%">
  &nbsp;&nbsp;
  <img src="docs/capturas/horometro.webp" alt="Dialog to update the generator hour meter, on a phone" width="28%">
</p>

## Features

| | |
|---|---|
| 🌡️ **Temperature and humidity** | Instant readings from the 4 rooms |
| 📡 **Connection status** | Health of sensors, Bluetooth proxies and battery of wireless devices |
| ⚡ **Power** | Grid and generator, with a run-hours meter |
| 📈 **Charts** | A per-room chart by day with a 60-day history, and a comparison of all rooms on large screens |
| 🔔 **Telegram alerts** | High temperature (with a 0.5 °C margin to avoid repeated alerts and a reminder every 30 min), power cuts, generator, disconnected devices, sensors without readings and low battery |
| ⚙️ **Settings** | Telegram token with a test message, recipients, per-room threshold and visible hours of the comparison chart (1 to 24 h) |
| 🔐 **Access** | The dashboard is visible without signing in; the settings panel only opens for admins, with account recovery |
| 👥 **Admins** | Create, list and delete admin accounts from the panel; the owner account cannot be deleted and at least one admin always remains |
| 📲 **Installable** | Installs on a phone as an app and shows a notice when a new version is available |

## Technologies

JavaScript · React 19 · Vite · Tailwind CSS 4 · Recharts · Firebase (Realtime Database, Firestore, Auth, Cloud Functions) · Telegram Bot API · ESPHome

## How it works

1. ESP32 and ESP8266 sensors send their readings and a heartbeat to Firebase every 60 seconds.
2. Nine Cloud Functions watch the data, send Telegram alerts and manage accounts:
   - `notificarTemperatura`: alerts when the threshold is crossed and when it returns to normal (0.5 °C below it), and stores in the database whether the room is in alert; the dashboard reads that flag to paint it red.
   - `notificarEnergia`: alerts on grid cuts and generator start or stop, with a 20 s filter against relay bounce, and adds the hours to the hour meter even if Telegram is not configured.
   - `verificarConexionSensores`: every 5 minutes it reports devices with no heartbeat (over 5 minutes), sensors without readings and low battery, and repeats the alert every 30 minutes while a room stays too hot.
   - `respaldarHistorialDiario`: at 00:01 it compacts the previous day into Firestore, plus the 2 days before it if any was missing.
   - `limpiarGraficaHistorica`: at 03:00 it clears what is already backed up and deletes anything older than 60 days.
   - `enviarPruebaTelegram`: sends a test message to the recipients from the settings panel, only for a signed-in admin.
   - `crearUsuario`, `listarAdministradores` and `eliminarUsuario`: create, list and delete admin accounts, admins only.

   If Telegram rejects a message it is retried, and the alert is not treated as sent until it reaches at least one recipient.
3. The dashboard reads the live state from the database in real time. For past dates it queries the history in Firestore.

The sensor configuration is in [EspHomeRey](https://github.com/hrking31/EspHomeRey/tree/main/AlarmasItx).

## Run locally

Requires Node.js and your own Firebase project.

```bash
npm install
npm run dev
```

For the cloud functions, from the `functions/` folder: `npm install` and `npm run serve` (emulator).

## Environment variables

Create a `.env` file in the root with your Firebase project data:

| Variable |
|---|
| `VITE_FIREBASE_API_KEY` |
| `VITE_FIREBASE_AUTH_DOMAIN` |
| `VITE_FIREBASE_PROJECT_ID` |
| `VITE_FIREBASE_STORAGE_BUCKET` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` |
| `VITE_FIREBASE_APP_ID` |
| `VITE_FIREBASE_DATABASE_URL` |

## Tests

They cover the logic, with no Firebase or browser needed: in the Cloud Functions (temperature threshold and margin, generator cycle, hour meter and admin rules) and in the dashboard (hour meter count and each room's connection rule).

| Command | What it does |
|---|---|
| `npm test` | Runs all tests once |
| `npm run test:watch` | Re-runs them when you save changes |

## License

The code is released under the [MIT](LICENSE) license. © 2026 Hernando Rey.

---

<p align="center">
  <a href="https://hernandorey-31.web.app/en">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/firma-en-oscuro.svg">
      <img alt="Hernando Rey, Full Stack Developer and Electronics Engineer" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/firma-en-claro.svg" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://hernandorey-31.web.app/en"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-portfolio-oscuro.svg"><img alt="Portfolio" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-portfolio-claro.svg" height="41"></picture></a>
  <a href="https://www.linkedin.com/in/hernandorey/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-linkedin-oscuro.svg"><img alt="LinkedIn" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-linkedin-claro.svg" height="41"></picture></a>
  <a href="https://github.com/hrking31"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-github-oscuro.svg"><img alt="GitHub" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-github-claro.svg" height="41"></picture></a>
  <a href="https://mail.google.com/mail/?view=cm&amp;fs=1&amp;to=hrking31@gmail.com"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-correo-oscuro.svg"><img alt="hrking31@gmail.com" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-correo-claro.svg" height="41"></picture></a>
</p>
