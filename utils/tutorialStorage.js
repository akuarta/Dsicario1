import AsyncStorage from '@react-native-async-storage/async-storage';

// Tour versionado. "v4" es el recorrido multitapantalla con spotlight/radar
// sobre todas las pantallas del cliente, incluido el drawer. Una clave
// nueva obliga a verlo a los clientes que actualizan la app.
export const TOUR_INICIO_VERSION = 'v4';
export const TOUR_SEEN_KEY = '@dsicario_tour_inicio_v4_seen';
export const TOUR_SESSIONS_KEY = '@dsicario_tour_inicio_v4_sessions';
export const DEFAULT_TOUR_SESSIONS = 4;

// Tipo de instalación persistido: distingue "cliente nuevo" de
// "reinstaló con datos restaurados". Se decide en el primer arranque,
// antes del login, y se conserva aunque el cliente tarde en entrar.
const INSTALL_KIND_KEY = '@dsicario_install_kind_v4';
const PROFILE_KEY = '@dsicario_user_profile';
const USER_KEY = '@dsicario_user';

let installKindPromise = null;

/**
 * - new: instalación limpia (nunca vio la app).
 * - reinstall: había sesión/perfil guardado (backup de Android o datos
 *   restaurados).
 * - known: ya había abierto esta versión antes (actualización).
 */
export const detectInstallKind = () => {
  if (installKindPromise) return installKindPromise;
  installKindPromise = (async () => {
    try {
      const saved = await AsyncStorage.getItem(INSTALL_KIND_KEY);
      if (saved === 'new' || saved === 'reinstall' || saved === 'known') {
        return saved;
      }

      const hasProfile = !!(await AsyncStorage.getItem(PROFILE_KEY));
      const hasUser = !!(await AsyncStorage.getItem(USER_KEY));
      const kind = (hasProfile || hasUser) ? 'reinstall' : 'new';

      await AsyncStorage.setItem(INSTALL_KIND_KEY, kind);
      return kind;
    } catch {
      return 'new';
    }
  })();
  return installKindPromise;
};

export const hasSeenTour = async () => {
  try {
    return (await AsyncStorage.getItem(TOUR_SEEN_KEY)) === 'true';
  } catch {
    return false;
  }
};

export const markTourSeen = async () => {
  try {
    await AsyncStorage.setItem(TOUR_SEEN_KEY, 'true');
  } catch {}
};

export const getTourSessions = async () => {
  try {
    const raw = await AsyncStorage.getItem(TOUR_SESSIONS_KEY);
    const n = parseInt(raw || '0', 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
};

// Una sola sesión por arranque de la app, aunque Inicio se remonte.
let countedThisRun = false;

export const hasRegisteredTourThisRun = () => countedThisRun;

/**
 * Cada apertura del tour cuenta como una sesión. NO se marca como visto
 * al pulsar "Saltar": vuelve a mostrarse hasta completar el recorrido o
 * llegar al máximo de sesiones (3-4), que es lo que pide el propietario.
 */
export const registerTourSession = async () => {
  if (countedThisRun) return getTourSessions();
  countedThisRun = true;
  try {
    const n = (await getTourSessions()) + 1;
    await AsyncStorage.setItem(TOUR_SESSIONS_KEY, String(n));
    return n;
  } catch {
    return 1;
  }
};

export const resetTourProgress = async () => {
  countedThisRun = false;
  installKindPromise = null;
  try {
    await AsyncStorage.multiRemove([
      TOUR_SEEN_KEY,
      TOUR_SESSIONS_KEY,
      INSTALL_KIND_KEY,
    ]);
  } catch {}
};
