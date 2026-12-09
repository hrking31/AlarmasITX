import { useState } from "react";
import { FaUserShield } from "react-icons/fa";
import { httpsCallable } from "firebase/functions";
import { functions } from "../../Firebase/Firebase";
import { useNotificationContext } from "../../Context/NotificationContext";

// Alta de cuentas nuevas. Solo la ve un administrador, y quien la crea nace con los
// mismos permisos (administrador). La cuenta la crea el servidor (crearUsuario): si la
// app la creara sola, Firebase iniciaría sesión con la cuenta nueva y sacaría al
// administrador actual. Mismo diseño que la tarjeta «Nuevo receptor».
export default function CrearCuenta({ onCreada }) {
  const { showNotif, confirmAction } = useNotificationContext();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [creando, setCreando] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (!email.trim() || password.length < 8) {
      showNotif(
        "warning",
        "Escribe un correo y una contraseña de al menos 8 caracteres",
      );
      return;
    }

    const seguro = await confirmAction(
      `Se creará una cuenta de ADMINISTRADOR para ${email.trim()}. Tendrá los mismos permisos que tú. ¿Continuar?`,
    );
    if (!seguro) return;

    setCreando(true);
    try {
      const crear = httpsCallable(functions, "crearUsuario");
      const { data } = await crear({ email, password });
      showNotif("success", `Cuenta creada: ${data.email}`);
      setEmail("");
      setPassword("");
      onCreada?.();
    } catch (error) {
      console.error(error);
      showNotif("error", error?.message || "No se pudo crear la cuenta");
    } finally {
      setCreando(false);
    }
  };

  return (
    <section className="flex flex-col col-span-12 min-[700px]:order-5 min-[1100px]:order-none min-[700px]:col-span-6 min-[1100px]:col-span-4 min-[700px]:h-full min-[700px]:min-h-0 bg-white dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 p-5 rounded-2xl shadow-sm hover:border-blue-500/30 transition-all">
      <div className="flex items-center gap-3 mb-2">
        <FaUserShield className="text-blue-500" />
        <h2 className="font-black uppercase tracking-widest text-xs text-slate-500 dark:text-slate-400">
          Nuevo administrador
        </h2>
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex flex-col flex-1 justify-evenly gap-2"
      >
        <div className="space-y-2 min-[1100px]:space-y-6">
          <input
            id="admin-correo"
            name="admin-correo"
            type="email"
            autoComplete="off"
            placeholder="Correo"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm text-slate-600 dark:text-slate-300 focus:outline-none"
          />
          <input
            id="admin-clave"
            name="admin-clave"
            type="password"
            autoComplete="new-password"
            placeholder="Contraseña (mínimo 8)"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-2 min-[1100px]:p-4 text-sm font-mono text-blue-600 dark:text-blue-400 focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-4">
          <button
            type="submit"
            disabled={creando}
            className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-black py-2 min-[1100px]:py-4 rounded-lg text-[10px] uppercase tracking-widest"
          >
            {creando ? "Creando..." : "Crear cuenta"}
          </button>
        </div>
      </form>
    </section>
  );
}
