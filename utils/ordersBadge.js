import AsyncStorage from '@react-native-async-storage/async-storage';

// Contador de pedidos nuevos para el tab PEDIDOS (tipo WhatsApp):
// cuenta las ordenes en estado nuevo cuyo ID no esta en la lista de
// vistos guardada en este aparato. Al abrir el Centro de Pedidos, sus
// ordenes nuevos se marcan como vistos y el contador se limpia.
export const ORDERS_SEEN_KEY = '@dsicario_orders_seen_v1';

export const NEW_ORDER_STATES = ['pending', 'pendiente', 'nuevo', 'nueva'];

export const getOrderId = (o) => String(o?.ID_Pedido || o?.id || '').trim();

export const getOrderState = (o) =>
  String(o?.estado || o?.Estado || o?.status || '').toLowerCase().trim();

export const isNewOrderState = (o) => NEW_ORDER_STATES.includes(getOrderState(o));

export const isMineOrder = (o, userId, email) => {
  const myEmail = String(email || '').toLowerCase().trim();
  const orderEmail = String(o?.email || o?.Email || '').toLowerCase().trim();
  if (myEmail && orderEmail && myEmail === orderEmail) return true;
  if (!userId) return false;
  const ids = [o?.userId, o?.ID_User, o?.id_user, o?.ID_Usuario];
  return ids.some((v) => v != null && String(v).trim() === String(userId).trim());
};

export const loadSeenOrderIds = async () => {
  try {
    const raw = await AsyncStorage.getItem(ORDERS_SEEN_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map((v) => String(v)) : []);
  } catch (e) {
    return new Set();
  }
};

export const markOrdersSeen = async (orders) => {
  try {
    const seen = await loadSeenOrderIds();
    (orders || []).forEach((o) => {
      const id = getOrderId(o);
      if (id && isNewOrderState(o)) seen.add(id);
    });
    const arr = [...seen].slice(-500);
    await AsyncStorage.setItem(ORDERS_SEEN_KEY, JSON.stringify(arr));
    return new Set(arr);
  } catch (e) {
    return new Set();
  }
};

export const countUnseenNewOrders = (orders, seen) => {
  const seenSet = seen || new Set();
  return (orders || []).filter((o) => {
    const id = getOrderId(o);
    return id && isNewOrderState(o) && !seenSet.has(id);
  }).length;
};
