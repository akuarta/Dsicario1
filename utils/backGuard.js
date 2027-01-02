// Decisión pura del botón atrás: el drawer siempre pasa ANTES de salir.
// Tanto web como nativo usan esta misma regla; la UI solo ejecuta la
// acción devuelta (abrir/cerrar drawer, confirmar salida o dejar el pop
// normal de una pantalla interna del stack).
export const decideBackAction = ({
  leaf = null,
  stackCanPop = false,
  drawerOpen = false,
  now = Date.now(),
  lastExitPress = 0,
} = {}) => {
  if (drawerOpen) return { action: 'close-drawer', armExit: true };
  if (stackCanPop) return { action: 'default', armExit: false };
  // Pantalla raíz del drawer (Inicio o Inventario): el atrás abre el
  // menú, nunca abandona la app directamente.
  if (leaf === 'InicioTab' && now - lastExitPress < 2000) {
    return { action: 'exit', armExit: false };
  }
  return { action: 'open-drawer', armExit: false };
};

// ¿Sigue siendo una señal reciente? En línea = latido + Online dentro
// del TTL; sin latido o con Online=false no cuenta como en línea.
// Se tolera hasta 1 minuto de reloj adelantado para no falsar el estado.
export const isPresenceFresh = (online, lastSeenMs, nowMs, ttlMin = 5) => {
  if (!online || lastSeenMs === null || lastSeenMs === undefined || !Number.isFinite(lastSeenMs)) return false;
  const ttl = Number.isFinite(Number(ttlMin)) ? Math.min(30, Math.max(1, Number(ttlMin))) : 5;
  const age = nowMs - lastSeenMs;
  return age >= -60000 && age <= ttl * 60000;
};
