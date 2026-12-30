// Puente de refresco del catálogo entre providers.
//
// DataSyncProvider (realtime) envuelve a ProductsProvider en App.js,
// así que no puede llamar directamente a su checkForUpdates. Este
// módulo registra el handler que ProductsProvider expone y permite a
// DataSync dispararlo cuando Supabase reporta cambios en el servidor.
let handler = null;

export const registerProductsRefreshHandler = (fn) => {
  handler = typeof fn === 'function' ? fn : null;
  return () => {
    if (handler === fn) handler = null;
  };
};

export const hasProductsRefreshHandler = () => typeof handler === 'function';

export const triggerProductsRefresh = async () => {
  if (!handler) return false;
  await handler();
  return true;
};
