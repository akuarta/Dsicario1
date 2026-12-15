/**
 * DSicario Global Configuration
 */

export const CONFIG = {
  // Google Apps Script Master URL
  GAS_API_URL: 'https://script.google.com/macros/s/AKfycbyRC-Iu2QT1ZFQmYfwOPvAO_RIVuNo7TO_h3rcRtKa1eNX2aW8frhapjUN3ahD7chEh/exec',

  // Transporte de datos: 'supabase' = primario (REST), Google = respaldo
  // (espejo en escrituras + fallback si Supabase falla). 'sheets' = solo Google.
  DATA_SOURCE: 'supabase',
  SUPABASE_URL: 'https://jiwvsomdgdkmaaeivsjy.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_uLO8n3FoeD7nM_5I92ZPww_pKovh5Dc',
  
  // App settings
  APP_NAME: 'DSicarioApp',
  COMPANY_NAME: 'DSicario',
  
  // API settings
  API_TIMEOUT: 30000,

  // Owner configuration (para admin/owner detection)
  OWNER_EMAIL: 'hairoman28@gmail.com',
  OWNER_RIDER_ID: 'DS01',
  
  // VAPID Keys para Web Push Notifications
  VAPID_PUBLIC_KEY: 'BH5kWZBL9T2ZzA5SLF6SgxX_dAkfXZCKQvJhdUBNV3BKH5yZAviSBXS4YVwUyz6qmtwrJ99L-5sxpTfkcYNePxo',
  // La llave PRIVADA de VAPID nunca va en el cliente ni en el repo:
  // vive solo en Script Properties del servidor (Code.gs). La que
  // estuvo aqui ya es publica por el historial: hay que rotarla.

  // GOOGLE MAPS API KEY (Necesaria para rutas y mapas reales)
  GOOGLE_MAPS_API_KEY: 'AIzaSyBTOwNNoRVgVpDmnGvWOZNCSLbJPCV9mZw', 

  // UBICACIÓN DEL LOCAL (Punto de partida de todos los deliveries)
  STORE_LOCATION: {
    latitude: 18.516585651702265,
    longitude: -69.89132026210427,
    address: 'Calle Diagonal 1ª 29, Santo Domingo Este 11905'
  }
};
