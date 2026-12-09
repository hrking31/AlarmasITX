import { Navigate } from "react-router-dom";
import { useAuth } from "../../Context/AuthContext";
import Loading from "../Loading/Loading";

// El panel solo se abre a administradores (sesión con la marca "admin" que pone el
// servidor). Cualquier otra persona vuelve al tablero público.
export const ProtectedRoute = ({ children }) => {
  const { user, esAdmin, verificando, loading } = useAuth();

  if (loading || verificando) return <Loading text="Cargando sistema..." />;

  // Sin sesión, o con sesión pero sin ser administrador: al tablero público
  if (!user || !esAdmin) {
    return <Navigate to="/" />;
  }

  return children;
};
