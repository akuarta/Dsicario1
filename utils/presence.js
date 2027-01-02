// Normalización de claves de presencia entre Supabase y GAS (R13):
// 'Online?' (GAS) y 'online' (Supabase) son el MISMO dato. Sin quitar
// el signo '?', el merge dejaba ambas columnas y la vieja de Google
// podia tapar el latido fresco del servidor.
export const normPresenceKey = (key) =>
  String(key ?? '').toLowerCase().replace(/[_\s?]/g, '');

// Unifica las dos grafias del mismo dato en una fila ya fusionada:
// Supabase trae `online` y Google `Online?`; si la canonica dice FALSE
// (salida de la app), la heredada no puede revivirla como TRUE (R13).
export const collapsePresenceKeys = (row) => {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  const online = pickPresenceValue(out, 'online');
  const lastSeen = pickPresenceValue(out, 'ultima_conexion');
  if (online !== undefined) {
    Object.keys(out).forEach((k) => {
      if (k !== 'online' && normPresenceKey(k) === 'online') delete out[k];
    });
    out.online = online;
  }
  if (lastSeen !== undefined) {
    Object.keys(out).forEach((k) => {
      if (k !== 'ultima_conexion' && normPresenceKey(k) === 'ultimaconexion') delete out[k];
    });
    out.ultima_conexion = lastSeen;
  }
  return out;
};

// Supabase manda en las columnas comunes; la clave heredada de GAS
// ('Online?') solo se usa si la columna canonica no vino del servidor.
export const pickPresenceValue = (row, canonicalKey) => {
  if (!row || typeof row !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(row, canonicalKey)) return row[canonicalKey];
  const key = normPresenceKey(canonicalKey);
  const own = Object.keys(row).find((k) => normPresenceKey(k) === key);
  return own !== undefined ? row[own] : undefined;
};
