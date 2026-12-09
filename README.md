**Español** · [English](README.en.md)

<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/logo-oscuro.svg">
    <img alt="Alarmas ITX" src="docs/logo/logo-claro.svg" width="420">
  </picture>
</h1>

<p align="center">Monitoreo en tiempo real de temperatura y energía para salas técnicas</p>

<p align="center">
  <a href="https://alarmas-itx.web.app/"><strong>Visitar el sitio →</strong></a>
</p>

Alarmas ITX vigila la temperatura, la humedad y el suministro eléctrico de 4 salas técnicas de telecomunicaciones. Recibe datos de sensores ESP32 y avisa por Telegram cuando algo sale de rango. Tiene un tablero en tiempo real con estética oscura y neón.

[![Revisar](https://github.com/hrking31/AlarmasITX/actions/workflows/ci.yml/badge.svg)](https://github.com/hrking31/AlarmasITX/actions/workflows/ci.yml)
![License](https://img.shields.io/badge/license-MIT-blueviolet)
![React](https://img.shields.io/badge/React-20232A?logo=react&logoColor=61DAFB)
![Firebase](https://img.shields.io/badge/Firebase-039BE5?logo=firebase&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwind-css&logoColor=white)

## Capturas

<p align="center">
  <img src="docs/capturas/dashboard.webp" alt="Tablero con la temperatura y humedad de las 4 salas, la red comercial y el generador, en un celular" width="28%">
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <img src="docs/capturas/configuracion.webp" alt="Configuración de Telegram, umbral de temperatura y receptores, en un celular" width="28%">
</p>

<details>
<summary><b>Ver capturas de horómetro y gráficas</b></summary>

<p align="center">
  <img src="docs/capturas/horometro.webp" alt="Ventana para actualizar el horómetro del generador, en un celular" width="28%">
  &nbsp;&nbsp;
  <img src="docs/capturas/grafica.webp" alt="Gráfica de temperatura de una sala con su umbral, en un celular" width="28%">
</p>

</details>

## Funciones

| | |
|---|---|
| 🌡️ **Temperatura y humedad** | Lectura instantánea de las 4 salas |
| 📡 **Estado de conexión** | Salud de sensores, proxies Bluetooth y batería de los dispositivos inalámbricos |
| ⚡ **Energía** | Red comercial y generador, con horómetro de horas de uso |
| 📈 **Gráficas** | Gráfica de cada sala por día, con historial de 60 días, y una comparativa de todas las salas en pantallas grandes |
| 🔔 **Alertas por Telegram** | Temperatura alta (con recordatorio cada 30 min), cortes de energía, generador, dispositivos desconectados, sensores sin lectura y batería baja |
| ⚙️ **Configuración** | Token de Telegram con mensaje de prueba, receptores, umbral por sala y horas visibles de la gráfica comparativa (1 a 24 h) |
| 🔐 **Acceso** | Inicio de sesión de administrador y recuperación de cuenta |
| 📲 **Instalable** | Se instala en el celular como aplicación y avisa cuando hay una versión nueva |

## Tecnologías

React 19 · Vite · Tailwind CSS 4 · Recharts · Firebase (Realtime Database, Firestore, Auth, Cloud Functions) · Telegram Bot API · ESPHome

## Cómo funciona

1. Los sensores ESP32 y ESP8266 envían cada 60 segundos sus lecturas y su señal de vida a Firebase.
2. Seis Cloud Functions vigilan los datos y avisan por Telegram:
   - `notificarTemperatura`: avisa al pasar el umbral y al volver a la normalidad.
   - `notificarEnergia`: avisa cortes de red y encendido o apagado del generador, con un filtro de 20 s contra el rebote del relé, y suma las horas al horómetro aunque Telegram no esté configurado.
   - `verificarConexionSensores`: cada 5 minutos avisa de dispositivos sin señal de vida (más de 5 minutos), sensores sin lectura, batería baja y repite el aviso cada 30 minutos mientras una sala siga con temperatura alta.
   - `respaldarHistorialDiario`: a las 00:01 compacta en Firestore el día anterior y los 2 anteriores si faltaba alguno.
   - `limpiarGraficaHistorica`: a las 03:00 limpia lo ya respaldado y borra lo de más de 60 días.
   - `enviarPruebaTelegram`: envía un mensaje de prueba a los receptores desde el panel de configuración, solo con sesión iniciada.

   Si Telegram rechaza un mensaje, se reintenta y el aviso no se da por hecho hasta que llega al menos a un receptor.
3. El tablero lee el estado vivo de la base de datos en tiempo real. Para fechas pasadas consulta el historial en Firestore.

La configuración de los sensores está en [EspHomeRey](https://github.com/hrking31/EspHomeRey/tree/main/AlarmasItx).

## Probar en local

Requiere Node.js y un proyecto de Firebase propio.

```bash
npm install
npm run dev
```

Para las funciones de la nube, desde la carpeta `functions/`: `npm install` y `npm run serve` (emulador).

## Variables de entorno

Crea un archivo `.env` en la raíz con los datos de tu proyecto de Firebase:

| Variable |
|---|
| `VITE_FIREBASE_API_KEY` |
| `VITE_FIREBASE_AUTH_DOMAIN` |
| `VITE_FIREBASE_PROJECT_ID` |
| `VITE_FIREBASE_STORAGE_BUCKET` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` |
| `VITE_FIREBASE_APP_ID` |
| `VITE_FIREBASE_DATABASE_URL` |

## Pruebas

Cubren la lógica, sin necesidad de Firebase ni navegador: en las Cloud Functions (umbral de temperatura, ciclo del generador y horómetro) y en el tablero (cuenta del horómetro y regla de conexión de cada sala).

| Comando | Qué hace |
|---|---|
| `npm test` | Corre todas las pruebas una vez |
| `npm run test:watch` | Las vuelve a correr al guardar cambios |

## Licencia

El código se publica bajo la licencia [MIT](LICENSE). © 2026 Hernando Rey.

---

<p align="center">
  <a href="https://hernandorey-31.web.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/firma-es-oscuro.svg">
      <img alt="Hernando Rey, Desarrollador Full Stack e Ingeniero Electrónico" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/firma-es-claro.svg" width="100%">
    </picture>
  </a>
</p>

<p align="center">
  <a href="https://hernandorey-31.web.app/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-portafolio-oscuro.svg"><img alt="Portafolio" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-portafolio-claro.svg" height="41"></picture></a>
  <a href="https://www.linkedin.com/in/hernandorey/"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-linkedin-oscuro.svg"><img alt="LinkedIn" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-linkedin-claro.svg" height="41"></picture></a>
  <a href="https://github.com/hrking31"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-github-oscuro.svg"><img alt="GitHub" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-github-claro.svg" height="41"></picture></a>
  <a href="https://mail.google.com/mail/?view=cm&amp;fs=1&amp;to=hrking31@gmail.com"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-correo-oscuro.svg"><img alt="hrking31@gmail.com" src="https://raw.githubusercontent.com/hrking31/hrking31/main/firma/boton-correo-claro.svg" height="41"></picture></a>
</p>
