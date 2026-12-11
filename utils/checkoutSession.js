/**
 * Sesión local de la negociación cliente↔rider (checkout).
 *
 * Si la app del cliente se cierra o se reinicia a mitad del trato, la
 * propuesta ya existe en el servidor pero el estado en memoria se pierde
 * y el repartidor quedaba esperando para siempre. Esta sesión persiste
 * en el aparato (solo tras confirmación del servidor) para reanudar la
 * misma propuesta al reabrir; y acota la negociación a CHECKOUT_TTL_MS:
 * vencida, se archiva en Tratos y sale de Pedidos (watchdog del rider y
 * chequeo al restaurar), nunca queda esperando eterno.
 *
 * Ninguna función lanza: un fallo local se registra con console.warn.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export const CHECKOUT_SESSION_KEY = '@dsicario_checkout_session';
export const CHECKOUT_TTL_MS = 15 * 60 * 1000;

export const saveCheckoutSession = async (partial = {}) => {
  try {
    if (!partial?.internalId && !partial?.externalId) return null;
    const prev = await loadCheckoutSession();
    const sameProposal = prev && partial.internalId && prev.internalId === partial.internalId;
    const session = {
      ...(prev || {}),
      ...partial,
      createdAt: sameProposal ? prev.createdAt : (partial.createdAt || Date.now()),
      updatedAt: Date.now(),
    };
    await AsyncStorage.setItem(CHECKOUT_SESSION_KEY, JSON.stringify(session));
    return session;
  } catch (e) {
    console.warn('[CheckoutSession] save fallo:', e?.message || e);
    return null;
  }
};

export const loadCheckoutSession = async () => {
  try {
    const raw = await AsyncStorage.getItem(CHECKOUT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    console.warn('[CheckoutSession] load fallo:', e?.message || e);
    return null;
  }
};

export const clearCheckoutSession = async () => {
  try {
    await AsyncStorage.removeItem(CHECKOUT_SESSION_KEY);
  } catch (e) {
    console.warn('[CheckoutSession] clear fallo:', e?.message || e);
  }
};

export const isSessionExpired = (session, now = Date.now()) => {
  if (!session?.createdAt) return false;
  // R2: una transferencia en espera de verificacion del propietario
  // nunca vence por TTL; la cierra el dueno, no el reloj.
  if (session.step === 'awaiting_verification') return false;
  return (now - session.createdAt) > CHECKOUT_TTL_MS;
};

export const ownerMatches = (session, userId, email) => {
  const sid = String(session?.userId || '').trim().toLowerCase();
  const sem = String(session?.email || '').trim().toLowerCase();
  const uid = String(userId || '').trim().toLowerCase();
  const em = String(email || '').trim().toLowerCase();
  return (!!sid && !!uid && sid === uid) || (!!sem && !!em && sem === em);
};

/**
 * Edad (ms) de una propuesta: el sufijo del ID ORD-<base36> es el
 * timestamp de creación exacto (verificado contra Fecha/Entrada).
 * Respaldo: parsear Fecha (d/m/yyyy) + Entrada (h:mm:ss a.m./p.m.).
 * Devuelve null si no se puede determinar.
 */
export const getProposalAgeMs = (order, now = Date.now()) => {
  const id = String(order?.id || order?.ID_Pedido || order?.ID_Trato || '').trim();
  const ordMatch = id.match(/^ORD-([0-9A-Za-z]+)$/i);
  if (ordMatch) {
    const ms = parseInt(ordMatch[1], 36);
    if (Number.isFinite(ms) && ms > 946684800000 && ms < now + 5 * 60 * 1000) {
      return now - ms;
    }
  }
  const fecha = String(order?.fecha || order?.Fecha || '').trim();
  const hora = String(order?.hora || order?.Entrada || '').trim();
  const f = fecha.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (f) {
    let hh = 0, mm = 0, ss = 0;
    const h = hora.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i);
    if (h) {
      hh = parseInt(h[1], 10);
      mm = parseInt(h[2], 10);
      ss = parseInt(h[3] || '0', 10);
      const mer = (h[4] || '').toLowerCase();
      if (mer.startsWith('p') && hh < 12) hh += 12;
      if (mer.startsWith('a') && hh === 12) hh = 0;
    }
    const d = new Date(parseInt(f[3], 10), parseInt(f[2], 10) - 1, parseInt(f[1], 10), hh, mm, ss);
    const t = d.getTime();
    if (Number.isFinite(t) && t < now + 5 * 60 * 1000) return now - t;
  }
  return null;
};
