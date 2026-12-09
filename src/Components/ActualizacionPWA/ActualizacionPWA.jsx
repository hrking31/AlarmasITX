import { useRegisterSW } from "virtual:pwa-register/react";

// Registra el trabajador sin conexión y avisa cuando hay una versión nueva.
export default function ActualizacionPWA() {
  const {
    needRefresh: [hayVersionNueva, setHayVersionNueva],
    updateServiceWorker,
  } = useRegisterSW();

  if (!hayVersionNueva) return null;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-cyan-400/40 bg-slate-900/90 px-4 py-3 text-sm text-slate-100 shadow-lg shadow-cyan-500/20 backdrop-blur"
    >
      <span>Hay una versión nueva</span>
      <span className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => updateServiceWorker(true)}
          className="rounded-lg bg-cyan-400 px-3 py-1 font-semibold text-slate-950 transition hover:bg-cyan-300"
        >
          Actualizar
        </button>
        <button
          type="button"
          onClick={() => setHayVersionNueva(false)}
          aria-label="Cerrar aviso"
          className="px-1 text-slate-400 transition hover:text-slate-100"
        >
          ✕
        </button>
      </span>
    </div>
  );
}
