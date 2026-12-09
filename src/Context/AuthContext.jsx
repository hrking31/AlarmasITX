import { createContext, useContext, useEffect, useState } from "react";
import { auth } from "../Firebase/Firebase";
import {
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut,
} from "firebase/auth";

// eslint-disable-next-line react-refresh/only-export-components -- contexto + hook junto al provider; separarlo obligaría a tocar los imports de varios componentes por una mejora menor de hot-reload en desarrollo
export const AuthContext = createContext();
// eslint-disable-next-line react-refresh/only-export-components -- ver nota arriba
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // true si la sesión lleva la marca de administrador que pone el servidor
  const [esAdmin, setEsAdmin] = useState(false);
  // true mientras se lee la marca de administrador de una sesión recién abierta
  const [verificando, setVerificando] = useState(false);
  const [loading, setLoading] = useState(true);

  // Iniciar sesión
  const login = (email, password) =>
    signInWithEmailAndPassword(auth, email, password);

  // Cerrar sesión
  const logout = () => signOut(auth);

  useEffect(() => {
    // onAuthStateChanged devuelve el usuario si hay sesión o null si no
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setVerificando(Boolean(currentUser));

      // La marca de administrador viaja en la sesión. Se lee antes de dejar de
      // cargar para que la pantalla no muestre un instante de «no eres administrador».
      // Si se acaba de dar la marca, hay que cerrar sesión y volver a entrar.
      try {
        const sesion = currentUser ? await currentUser.getIdTokenResult() : null;
        setEsAdmin(sesion?.claims?.admin === true);
      } catch {
        setEsAdmin(false);
      }

      setVerificando(false);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  return (
    <AuthContext.Provider value={{ login, logout, user, esAdmin, verificando, loading }}>
      {!loading && children}
    </AuthContext.Provider>
  );
}