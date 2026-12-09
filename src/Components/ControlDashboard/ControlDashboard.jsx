import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { database, functions } from "../../Firebase/Firebase";
import { ref, update, onValue } from "firebase/database";
import { httpsCallable } from "firebase/functions";
import { validarReceptor } from "../../utils/receptores";
import {
  FaTelegramPlane,
  FaKey,
  FaUserPlus,
  FaTrashAlt,
  FaRegLightbulb,
  FaTemperatureHigh,
  FaUsers,
  FaChartLine,
} from "react-icons/fa";
import { useAuth } from "../../Context/AuthContext.jsx";
import { useNotificationContext } from "../../Context/NotificationContext";
import { useDarkMode } from "../../Context/DarkModeContext";
import { IoShieldCheckmarkSharp } from "react-icons/io5";
import Loading from "../Loading/Loading.jsx";
import Footer from "../../Components/Footer/Footer.jsx";
import CrearCuenta from "../CrearCuenta/CrearCuenta.jsx";
import ListaAdministradores from "../ListaAdministradores/ListaAdministradores.jsx";

const SALAS = ["Sala_1", "Sala_2", "Sala_3", "Sala_4"];

// Fuera del componente para que React no la recree (y pierda estado) en cada render
function UsersList({ chatList, onRemove }) {
  return (
    <div className="overflow-y-auto scrollbar-custom divide-y divide-slate-100 dark:divide-slate-800/50">
      {chatList.length > 0 ? (
        chatList.map((chat) => (
          <div
            key={chat.id}
            className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors group"
          >
            <div className="flex items-center gap-4">
              <div className="w-10 h-10 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-center font-black text-emerald-600 dark:text-emerald-500 text-xs shadow-sm">
                {chat.name.charAt(0)}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  {chat.name}
                </p>
                <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                  ID: {chat.id}
                </p>
              </div>
            </div>
            <button
              onClick={() => onRemove(chat)}
              className="p-2.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-xl transition-all"
            >
              <FaTrashAlt className="text-sm" />
            </button>
          </div>
        ))
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
          <p className="text-xs uppercase tracking-widest font-bold p-4">
            Sin receptores configurados
          </p>
        </div>
      )}
    </div>
  );
}

export default function ControlDashboard() {
  const navigate = useNavigate();
  const { showNotif, confirmAction } = useNotificationContext();
  const { logout, esAdmin } = useAuth();
  const { darkMode, setDarkMode } = useDarkMode();
  const [token, setToken] = useState("");
  const [isTokenSaved, setIsTokenSaved] = useState(false);
  const [chatName, setChatName] = useState("");
  const [chatId, setChatId] = useState("");
  const [chatList, setChatList] = useState([]);
  const [salaSeleccionada, setSalaSeleccionada] = useState(SALAS[0]);
  const [tempPorSala, setTempPorSala] = useState({});
  const [horasMax, setHorasMax] = useState("");
  const [loading, setLoading] = useState(true);
  const [probando, setProbando] = useState(false);
  // Cambia al crear una cuenta, para que la lista de administradores se vuelva a leer
  const [recargaAdmins, setRecargaAdmins] = useState(0);

  const handlerLogout = async () => {
    await logout();
  };

  // Cargar configuración inicial desde realtime database
  useEffect(() => {
    const configRef = ref(database, "configuracion");

    const unsubscribe = onValue(configRef, (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        if (data.telegram?.botToken) {
          setIsTokenSaved(true);
        } else {
          setIsTokenSaved(false);
        }
        setChatList(data.telegram?.receptores || []);
        // Umbral propio de cada sala; si aún no se ha configurado uno individual,
        // se muestra el valor global "alto" como punto de partida (compatibilidad hacia atrás)
        const nuevoTempPorSala = {};
        SALAS.forEach((sala) => {
          nuevoTempPorSala[sala] = data.umbral?.[sala] ?? data.umbral?.alto ?? "";
        });
        setTempPorSala(nuevoTempPorSala);
        setHorasMax(data.horas?.visible || "");
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Guardar Token
  const handleSaveToken = async (e) => {
    e.preventDefault();
    if (!token.trim()) {
      showNotif("warning", "El campo del Token está vacío");
      return;
    }
    const seguro = await confirmAction(
      "¿Actualizar Token? Esto cambiará la vinculación del Bot de Telegram"
    );
    if (!seguro) return;
    try {
      await update(ref(database, "configuracion/telegram"), {
        botToken: token,
      });

      showNotif("success", "Protocolo: Token de acceso actualizado");
      setToken("");
    } catch (error) {
      console.error(error);
      showNotif("error", "Error de red: No se pudo sincronizar el Token");
    }
  };

  // Añadir Receptor ID Chat
  const handleAddChat = async (e) => {
    e.preventDefault();

    // Nombre y Chat ID completos, el ID numérico y no repetido (utils/receptores.js)
    const validacion = validarReceptor(chatList, chatName, chatId);

    if (!validacion.ok) {
      showNotif("warning", validacion.motivo);
      return;
    }

    const nuevaLista = [...chatList, validacion.receptor];
    try {
      await update(ref(database, "configuracion/telegram"), {
        receptores: nuevaLista,
      });

      showNotif(
        "success",
        `Terminal: Receptor ${validacion.receptor.name} vinculado`,
      );

      setChatName("");
      setChatId("");
    } catch (error) {
      console.error(error);
      showNotif("error", "Fallo en la sincronización de protocolo");
    }
  };

  // Envía un mensaje de prueba a todos los receptores (lo manda el servidor, por el
  // mismo camino que una alerta real) y muestra quién lo recibió y quién no
  const handleTestTelegram = async () => {
    const seguro = await confirmAction(
      `Se enviará un mensaje de prueba a ${chatList.length} receptor(es). ¿Continuar?`,
    );
    if (!seguro) return;

    setProbando(true);
    try {
      const enviarPrueba = httpsCallable(functions, "enviarPruebaTelegram");
      const { data } = await enviarPrueba();
      const resultados = data?.resultados || [];
      const fallidos = resultados.filter((r) => !r.ok);

      if (fallidos.length === 0) {
        showNotif(
          "success",
          `Prueba enviada: ${resultados.length} de ${resultados.length} receptores lo recibieron`,
        );
      } else {
        const detalle = fallidos
          .map((r) => `${r.nombre || r.id} (${r.motivo})`)
          .join("; ");
        showNotif(
          "warning",
          `Prueba: ${resultados.length - fallidos.length} de ${resultados.length} lo recibieron. Fallaron: ${detalle}`,
        );
      }
    } catch (error) {
      console.error(error);
      showNotif(
        "error",
        error?.message || "No se pudo enviar la prueba de Telegram",
      );
    } finally {
      setProbando(false);
    }
  };

  // Eliminar Receptor
  const removeChat = async (chatObj) => {
    const seguro = await confirmAction(
      `¿Deseas eliminar a ${chatObj.name || "este contacto"} del sistema?`
    );

    if (!seguro) return;

    const nuevaLista = chatList.filter((c) => c.id !== chatObj.id);

    try {
      // Actualizar base de datos
      await update(ref(database, "configuracion/telegram"), {
        receptores: nuevaLista,
      });

      showNotif("success", "Protocolo: Receptor eliminado correctamente");
    } catch (error) {
      console.error(error);
      showNotif(
        "error",
        "Error crítico: No se pudo actualizar la base de datos"
      );
    }
  };

  // Guardar Umbral de la sala seleccionada
  const handleSaveThreshold = async (e) => {
    e.preventDefault();
    if (tempPorSala[salaSeleccionada] === "") {
      showNotif("warning", "El campo del umbral está vacío");
      return;
    }
    try {
      await update(ref(database, "configuracion/umbral"), {
        [salaSeleccionada]: Number(tempPorSala[salaSeleccionada]),
      });

      showNotif(
        "success",
        `Protocolo: Umbral de ${salaSeleccionada.replace("_", " ")} actualizado correctamente`,
      );
    } catch (error) {
      console.error(error);
      showNotif("error", "Fallo en la conexión con la base de datos");
    }
  };

  // Guardar Horas visibles
  const handleSaveHours = async (e) => {
    e.preventDefault();
    if (horasMax === "") {
      showNotif("warning", "El campo de horas está vacío");
      return;
    }
    try {
      await update(ref(database, "configuracion/horas"), {
        visible: Number(horasMax),
      });

      showNotif("success", "Protocolo: Horas visibles actualizado correctamente");
    } catch (error) {
      console.error(error);
      showNotif("error", "Fallo en la conexión con la base de datos");
    }
  };

  if (loading) return <Loading text="CARGANDO PROTOCOLOS..." />;

  return (
    <div className="h-svh flex flex-col overflow-y-auto scrollbar-custom bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-500">
      {/* HEADER */}
      <header className="sticky top-0 z-20 pb-2 min-[700px]:static min-[700px]:pb-0 w-full mx-auto px-4 pt-2 min-[700px]:px-10 flex justify-between items-center shrink-0 min-[700px]:py-6 bg-slate-50 dark:bg-slate-950 transition-colors duration-500">
        <div className="flex items-center gap-2 min-[700px]:gap-4">
          <button
            className="bg-blue-500/10 dark:bg-blue-500/20 p-2 min-[700px]:p-3 rounded-xl border border-blue-500/20 dark:border-blue-500/30 transition-transform active:scale-95 shadow-sm"
            onClick={() => {
              handlerLogout();
              navigate("/");
            }}
          >
            <FaTelegramPlane className="text-xl min-[700px]:text-2xl text-blue-500 dark:text-blue-400" />
          </button>

          <div>
            <h1 className="text-lg min-[700px]:text-2xl font-black uppercase italic tracking-tighter leading-none dark:text-white text-slate-800">
              Control <span className="text-emerald-500">Notificaciones</span>
            </h1>
            <p className="text-[9px] min-[700px]:text-[10px] font-bold text-slate-400 dark:text-slate-500 uppercase tracking-[0.2em]">
              Módulo de enlace Telegram
            </p>
          </div>
        </div>

        <button
          onClick={() => setDarkMode(!darkMode)}
          className="p-2 min-[700px]:p-3 rounded-xl bg-white dark:bg-slate-900 shadow-md border border-slate-200 dark:border-slate-800 active:scale-90 transition-all hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <FaRegLightbulb
            className={`w-4 h-4 min-[700px]:w-5 min-[700px]:h-5 ${
              !darkMode ? "text-amber-500" : "text-emerald-500"
            }`}
          />
        </button>
      </header>

      {/* ÁREA DE CONFIGURACIÓN */}
      {/* Una sola cuadrícula con todas las tarjetas. Celular: apiladas a todo el
          ancho (la página se desplaza). Tablet (desde 700 px): 4 filas de igual alto
          que llenan la pantalla sin desplazarla. Pantalla grande (desde 1100 px):
          2 filas, 4 tarjetas arriba y 3 abajo. Si la ventana es más baja que el
          mínimo, la página se desplaza en vez de cortar las tarjetas. */}
      <div className="grid grid-cols-12 w-full mx-auto px-4 pt-4 pb-4 min-[700px]:px-6 min-[800px]:px-10 gap-4 min-[700px]:flex-1 min-[700px]:min-h-[640px] min-[800px]:min-h-[1000px] min-[1100px]:min-h-[560px] min-[700px]:items-stretch min-[700px]:auto-rows-[minmax(0,1fr)] min-[800px]:grid-rows-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.8fr)] min-[1100px]:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* SECCIÓN TOKEN */}
        <section className="flex flex-col min-[700px]:min-h-0 min-[700px]:h-full col-span-12 min-[700px]:col-span-4 min-[1100px]:col-span-3 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl shadow-sm hover:border-emerald-500/30 transition-all">
          <div className="flex items-center gap-3 mb-2">
            <FaKey className="text-emerald-500" />
            <h2 className="font-black uppercase tracking-widest text-xs text-slate-500 dark:text-slate-400">
              Bot API Token
            </h2>
          </div>
          {!isTokenSaved ? (
            <form
              onSubmit={handleSaveToken}
              className="flex flex-col flex-1 justify-evenly gap-2"
            >
              <div className="flex gap-4">
                <input
                  id="bot-token"
                  name="bot-token"
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Paste Token..."
                  className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm font-mono text-emerald-600 dark:text-emerald-400 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <div className="flex flex-col ">
                <button className="w-full bg-emerald-600 hover:bg-emerald-500 text-white dark:text-slate-950 font-black py-2 min-[1100px]:py-4 rounded-lg text-[10px] uppercase tracking-widest transition-all">
                  Vincular
                </button>
              </div>
            </form>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center gap-3">
              <div className="bg-emerald-500/5 border border-emerald-500/20 rounded-xl p-3 flex items-center justify-between w-full max-w-sm">
                <div className="flex items-center gap-2">
                  <IoShieldCheckmarkSharp className="text-xl text-emerald-500 animate-pulse" />
                  <p className="text-[10px] font-black uppercase text-emerald-600 dark:text-emerald-500">
                    Enlace Activo
                  </p>
                </div>
                <button
                  onClick={() => setIsTokenSaved(false)}
                  className="text-[9px] font-bold text-slate-400 hover:text-red-500 uppercase"
                >
                  Reset
                </button>
              </div>

              <button
                type="button"
                onClick={handleTestTelegram}
                disabled={probando || chatList.length === 0}
                className="w-full max-w-sm bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white dark:text-slate-950 font-black py-2 rounded-lg text-[10px] uppercase tracking-widest transition-all"
              >
                {probando ? "Enviando..." : "Enviar mensaje de prueba"}
              </button>
            </div>
          )}
        </section>

        {/* SECCIÓN ALERTAS TEMPERATURA */}
        <section className="flex flex-col min-[700px]:min-h-0 min-[700px]:h-full col-span-12 min-[700px]:col-span-4 min-[1100px]:col-span-3 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl shadow-sm hover:border-blue-500/30 transition-all">
          <div className="flex items-center gap-3 mb-2">
            <FaTemperatureHigh className="text-orange-500" />
            <h2 className="font-black uppercase tracking-widest text-xs text-slate-500 dark:text-slate-400">
              Alertas Temp.
            </h2>
          </div>

          {/* Selector de sala: cada una tiene su propio umbral */}
          <div className="grid grid-cols-4 gap-1 mb-2">
            {SALAS.map((sala, i) => (
              <button
                key={sala}
                type="button"
                onClick={() => setSalaSeleccionada(sala)}
                className={`py-1.5 rounded-lg text-[10px] font-black uppercase transition-all ${
                  salaSeleccionada === sala
                    ? "bg-orange-600 text-white"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                }`}
              >
                {i + 1}
              </button>
            ))}
          </div>

          <form
            onSubmit={handleSaveThreshold}
            className="flex flex-col flex-1 justify-evenly gap-2"
          >
            <div className="flex gap-4">
              <input
                id="umbral-alto"
                name="umbral-alto"
                type="number"
                value={tempPorSala[salaSeleccionada] ?? ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (/^\d*\.?\d*$/.test(val)) {
                    setTempPorSala((prev) => ({
                      ...prev,
                      [salaSeleccionada]: val,
                    }));
                  }
                }}
                placeholder={`Máx °C — ${salaSeleccionada.replace("_", " ")}`}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm font-mono text-orange-600 dark:text-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-500"
              />
            </div>

            <div className="flex flex-col ">
              <button className="mt-auto w-full bg-orange-600 hover:bg-orange-500 text-white font-black py-2 min-[1100px]:py-4 rounded-lg text-[10px] uppercase tracking-widest">
                Actualizar {salaSeleccionada.replace("_", " ")}
              </button>
            </div>
          </form>
        </section>

        {/* SECCIÓN VISUALIZACIÓN GRÁFICA */}
        <section className="flex flex-col min-[700px]:min-h-0 min-[700px]:h-full col-span-12 min-[700px]:col-span-4 min-[1100px]:col-span-3 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl shadow-sm hover:border-blue-500/30 transition-all">
          <div className="flex items-center gap-3 mb-2">
            <FaChartLine className="text-yellow-500" />
            <h2 className="font-black uppercase tracking-widest text-xs text-slate-500 dark:text-slate-400">
              Horas vis.
            </h2>
          </div>

          <form
            onSubmit={handleSaveHours}
            className="flex flex-col flex-1 justify-evenly gap-2"
          >
            <div className="flex gap-4">
              <input
                id="horas-visibles"
                name="horas-visibles"
                type="number"
                value={horasMax}
                onChange={(e) => {
                  const value = e.target.value;

                  // Permitir borrar el input
                  if (value === "") {
                    setHorasMax("");
                    return;
                  }

                  let val = Number(value);

                  if (val < 1) val = 1;
                  if (val > 24) val = 24;

                  setHorasMax(val);
                }}
                min={1}
                max={24}
                step={1}
                placeholder="Horas"
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm font-mono text-orange-600 dark:text-orange-400 focus:outline-none focus:ring-1 focus:ring-orange-500"
              />
            </div>

            <div className="flex flex-col ">
              <button className="mt-auto w-full bg-yellow-600 hover:bg-yellow-500 text-white font-black py-2 min-[1100px]:py-4 rounded-lg text-[10px] uppercase tracking-widest">
                Actualizar Horas
              </button>
            </div>
          </form>
        </section>

        {/* SECCIÓN NUEVO RECEPTOR */}
        <section className="flex flex-col min-[700px]:min-h-0 min-[700px]:h-full col-span-12 min-[700px]:order-4 min-[1100px]:order-none min-[700px]:col-span-6 min-[1100px]:col-span-3 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl shadow-sm hover:border-blue-500/30 transition-all">
          <div className="flex items-center gap-3 mb-2">
            <FaUserPlus className="text-blue-500" />
            <h2 className="font-black uppercase tracking-widest text-xs text-slate-500 dark:text-slate-400">
              Nuevo Receptor
            </h2>
          </div>
          <form
            onSubmit={handleAddChat}
            className="flex flex-col flex-1 justify-evenly gap-2"
          >
            <div className="space-y-2 min-[1100px]:space-y-6">
              <input
                id="receptor-nombre"
                name="receptor-nombre"
                type="text"
                placeholder="Responsable"
                value={chatName}
                onChange={(e) => setChatName(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm text-slate-600 dark:text-slate-300 focus:outline-none"
              />
              <input
                id="receptor-chat-id"
                name="receptor-chat-id"
                type="text"
                placeholder="Chat ID"
                value={chatId}
                onChange={(e) => setChatId(e.target.value)}
                className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm font-mono text-blue-600 dark:text-blue-400 focus:outline-none"
              />
            </div>

            <div className="flex flex-col gap-4">
              <button className="w-full bg-blue-600 hover:bg-blue-500 text-white font-black py-2 min-[1100px]:py-4 rounded-lg text-[10px] uppercase tracking-widest">
                Registrar ID
              </button>
            </div>
          </form>
        </section>

        {/* LISTA DE NODOS DE RECEPCIÓN */}
      <div className="col-span-12 min-[700px]:order-6 min-[1100px]:order-none min-[700px]:col-span-6 min-[1100px]:col-span-4 min-[700px]:h-full min-[700px]:min-h-0">
        <section className="bg-white dark:bg-slate-900/30 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col shadow-sm overflow-hidden min-[700px]:h-full">
          <div className="bg-slate-100 dark:bg-slate-800/50 px-6 py-3 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center">
            <h3 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
              <FaUsers className="text-[20px] text-blue-500" />
              Nodos de Recepción
            </h3>

            <span
              className={`px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-500 text-[9px] font-mono font-bold border border-emerald-500/20 ${
                chatList.length > 0 ? "animate-pulse" : ""
              }`}
            >
              {chatList.length} registrados
            </span>
          </div>

          <div className="min-[700px]:flex flex-col overflow-y-auto max-h-72 min-[700px]:max-h-none min-[700px]:flex-1 min-[700px]:min-h-0">
            <UsersList chatList={chatList} onRemove={removeChat} />
          </div>
        </section>
      </div>

      {/* ADMINISTRADORES: crear cuentas y lista (visible en todos los tamaños) */}
      {esAdmin && (
        <>
          <CrearCuenta onCreada={() => setRecargaAdmins((n) => n + 1)} />
          <ListaAdministradores recarga={recargaAdmins} />
        </>
      )}
      </div>

      <Footer />
    </div>
  );
}
