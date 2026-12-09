import { useCallback, useEffect, useState } from "react";
import { FaTrashAlt, FaUsersCog } from "react-icons/fa";
import { httpsCallable } from "firebase/functions";
import { functions } from "../../Firebase/Firebase";
import { useAuth } from "../../Context/AuthContext";
import { useNotificationContext } from "../../Context/NotificationContext";

const fecha = (texto) =>
  texto
    ? new Date(texto).toLocaleDateString("es-CO", {
        timeZone: "America/Bogota",
      })
    : "—";

// Lista de administradores con botón para eliminar. Lo hace el servidor (eliminarUsuario):
// cierra las sesiones de la cuenta y la borra. Nadie puede eliminar su propia cuenta, el
// propietario está protegido y siempre queda al menos un administrador (el servidor lo
// vuelve a comprobar). `recarga` cambia cuando se crea una cuenta nueva, para volver a
// leer la lista. Mismo diseño que la tarjeta de receptores.
export default function ListaAdministradores({ recarga }) {
  const { user } = useAuth();
  const { showNotif, confirmAction } = useNotificationContext();
  const [admins, setAdmins] = useState(null);
  const [eliminando, setEliminando] = useState("");

  const cargar = useCallback(async () => {
    try {
      const listar = httpsCallable(functions, "listarAdministradores");
      const { data } = await listar();
      setAdmins(data?.administradores || []);
    } catch (error) {
      console.error(error);
      setAdmins([]);
      showNotif(
        "error",
        error?.message || "No se pudo leer la lista de administradores",
      );
    }
  }, [showNotif]);

  useEffect(() => {
    cargar();
  }, [cargar, recarga]);

  const eliminar = async (cuenta) => {
    const seguro = await confirmAction(
      `Se eliminará la cuenta de ${cuenta.email} y perderá el acceso. ¿Continuar?`,
    );
    if (!seguro) return;

    setEliminando(cuenta.uid);
    try {
      const borrar = httpsCallable(functions, "eliminarUsuario");
      await borrar({ uid: cuenta.uid });
      showNotif("success", `Cuenta eliminada: ${cuenta.email}`);
      await cargar();
    } catch (error) {
      console.error(error);
      showNotif("error", error?.message || "No se pudo eliminar la cuenta");
    } finally {
      setEliminando("");
    }
  };

  return (
    <section className="bg-white dark:bg-slate-900/30 border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col shadow-sm overflow-hidden col-span-12 min-[700px]:order-7 min-[1100px]:order-none min-[700px]:col-span-6 min-[1100px]:col-span-4 min-[700px]:h-full min-[700px]:min-h-0">
      <div className="bg-slate-100 dark:bg-slate-800/50 px-6 py-3 border-b border-slate-200 dark:border-slate-800 flex justify-between items-center">
        <h3 className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
          <FaUsersCog className="text-[20px] text-emerald-500" />
          Administradores
        </h3>

        <span
          className={`px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-500 text-[9px] font-mono font-bold border border-emerald-500/20 ${
            admins?.length > 0 ? "animate-pulse" : ""
          }`}
        >
          {admins?.length ?? 0} registrados
        </span>
      </div>

      <div className="flex flex-col overflow-y-auto scrollbar-custom divide-y divide-slate-100 dark:divide-slate-800/50 max-h-72 min-[700px]:max-h-none min-[700px]:flex-1 min-[700px]:min-h-0">
        {admins === null && (
          <p className="p-4 text-xs uppercase tracking-widest font-bold text-slate-400">
            Cargando...
          </p>
        )}

        {admins?.length === 0 && (
          <p className="p-4 text-xs uppercase tracking-widest font-bold text-slate-400">
            Sin datos
          </p>
        )}

        {admins?.map((cuenta) => {
          const esPropia = cuenta.uid === user?.uid;
          return (
            <div
              key={cuenta.uid}
              className="flex items-center justify-between px-6 py-4 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors group"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 shrink-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-center font-black text-emerald-600 dark:text-emerald-500 text-xs shadow-sm uppercase">
                  {cuenta.email.charAt(0)}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-700 dark:text-slate-200">
                    {cuenta.email}
                    {esPropia && (
                      <span className="ml-2 text-[9px] font-black uppercase text-emerald-500">
                        tú
                      </span>
                    )}
                    {cuenta.propietario && (
                      <span className="ml-2 text-[9px] font-black uppercase text-amber-500">
                        propietario
                      </span>
                    )}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                    Creada {fecha(cuenta.creado)} · Último ingreso{" "}
                    {fecha(cuenta.ultimoAcceso)}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => eliminar(cuenta)}
                disabled={
                  esPropia || cuenta.propietario || eliminando === cuenta.uid
                }
                title={
                  cuenta.propietario
                    ? "Cuenta protegida: no se puede eliminar"
                    : esPropia
                      ? "No puedes eliminar tu propia cuenta"
                      : "Eliminar cuenta"
                }
                className="p-2.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-xl transition-all disabled:opacity-30 disabled:hover:text-slate-400 disabled:hover:bg-transparent"
              >
                <FaTrashAlt className="text-sm" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
