import { CONFIG } from '../../constants/Config';
import { Platform } from 'react-native';

const formatDistance = (meters) => {
  if (meters < 1000) return Math.round(meters) + ' m';
  return (meters / 1000).toFixed(1) + ' km';
};

export const geocodeAddress = async (address) => {
  const apiKey = CONFIG.GOOGLE_MAPS_API_KEY;
  if (!apiKey || !address || !address.trim()) return null;

  const cleanAddr = address.replace(/^\d+\.?\d*,\s*-?\d+\.?\d*\s*\|\s*/, '').trim();
  if (!cleanAddr) return null;

  const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(cleanAddr)}&components=country:do&key=${apiKey}`;

  try {
    if (Platform.OS !== 'web') {
      const res = await fetch(url);
      const data = await res.json();
      if (data.status === 'OK' && data.results?.[0]) {
        return {
          latitude: data.results[0].geometry.location.lat,
          longitude: data.results[0].geometry.location.lng
        };
      }
    } else {
      const proxyUrl = CONFIG.GAS_API_URL;
      const res = await fetch(proxyUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({ action: 'GEOCODE', data: { address: cleanAddr, key: apiKey } })
      });
      const data = await res.json();
      if (data.results?.[0]) {
        return {
          latitude: data.results[0].geometry.location.lat,
          longitude: data.results[0].geometry.location.lng
        };
      }
    }
  } catch (e) {
    console.warn('[geocodeAddress] Error:', e.message);
  }
  return null;
};

export const getRouteDetails = async (origin, destination) => {
  const apiKey = CONFIG.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    console.warn('Google Maps API Key no configurada en Config.js');
    return null;
  }

  if (!origin || !destination || !origin.latitude || !destination.latitude) {
    console.warn('getRouteDetails: Origin or Destination invalid', { origin, destination });
    return null;
  }

  const originStr = `${origin.latitude},${origin.longitude}`;
  const destStr = `${destination.latitude},${destination.longitude}`;
  
  const googleUrl = `https://maps.googleapis.com/maps/api/directions/json?origin=${originStr}&destination=${destStr}&mode=driving&key=${apiKey}`;

  try {
    let data;

    // EN NATIVO: Llamada directa (Sin problemas de CORS y para mayor velocidad)
    if (Platform.OS !== 'web') {
      console.log('Fetching route directly (Native)...');
      const response = await fetch(googleUrl);
      if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);
      data = await response.json();
    } else {
      // EN WEB: Usar Proxy GAS para evitar CORS
      console.log('Fetching route via Proxy (Web)...');
      const proxyUrl = CONFIG.GAS_API_URL;
      
      try {
        const response = await fetch(proxyUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain' },
          body: JSON.stringify({
            action: 'GET_ROUTE',
            data: { origin: originStr, destination: destStr, key: apiKey }
          })
        });
        
        data = await response.json();

        // Si el proxy nos devolvió productos en lugar de ruta, es que no soporta action=GET_ROUTE vía POST
        if (data && data.productos && !data.routes) {
          console.warn('Proxy GAS no reconoce GET_ROUTE via POST. Reintentando con GET params...');
          const fallbackUrl = `${proxyUrl}${proxyUrl.includes('?') ? '&' : '?'}action=GET_ROUTE&origin=${originStr}&destination=${destStr}&key=${apiKey}`;
          const res2 = await fetch(fallbackUrl);
          data = await res2.json();
        }
      } catch (e) {
        console.error('Proxy failure, trying direct (might fail due to CORS):', e);
        const res3 = await fetch(googleUrl);
        data = await res3.json();
      }
    }

    if (!data) return null;

    // Normalizar respuesta (Formato Google o Formato Optimizado del Proxy)
    const routes = data.routes || (data.data && data.data.routes);
    const polylineDirect = data.polyline || (data.data && data.data.polyline);

    if (polylineDirect) {
      const r = data.data || data;
      return {
        distance: r.distance || '---',
        distanceValue: r.distanceValue || 0,
        duration: r.duration || '---',
        durationValue: r.durationValue || 0,
        polyline: r.polyline || '',
        bounds: r.bounds || null,
        steps: r.steps || []
      };
    }

    if (routes && routes.length > 0) {
      const route = routes[0];
      const leg = route.legs[0];
      return {
        distance: leg.distance?.value ? formatDistance(leg.distance.value) : '---',
        distanceValue: leg.distance?.value || 0,
        duration: leg.duration?.text || '---',
        durationValue: leg.duration?.value || 0,
        polyline: route.overview_polyline?.points || '',
        bounds: route.bounds,
        steps: leg.steps || []
      };
    }

    console.warn('No se encontró una ruta válida en la respuesta:', data);
    return null;

  } catch (error) {
    console.error('Error fatal en getRouteDetails:', error);
    return null;
  }
};

export const getOptimizedMultiStopRoute = async (origin, destinations) => {
  const apiKey = CONFIG.GOOGLE_MAPS_API_KEY;
  if (!apiKey || destinations.length === 0) return null;

  const originStr = `${origin.latitude},${origin.longitude}`;
  
  // Destination is the last one in the array
  const lastDest = destinations[destinations.length - 1];
  const destStr = `${lastDest.latitude},${lastDest.longitude}`;
  
  let waypointsQuery = '';
  if (destinations.length > 1) {
    const waypoints = destinations.slice(0, -1).map(d => `${d.latitude},${d.longitude}`).join('|');
    waypointsQuery = `&waypoints=optimize:true|${waypoints}`;
  }

  const googleUrl = `https://maps.googleapis.com/maps/api/directions/json?origin=${originStr}&destination=${destStr}${waypointsQuery}&key=${apiKey}&mode=driving`;
  
  try {
    let data;
    if (Platform.OS !== 'web') {
      const response = await fetch(googleUrl);
      if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);
      data = await response.json();
    } else {
      const proxyUrl = CONFIG.GAS_API_URL;
      try {
        const fallbackUrl = `${proxyUrl}${proxyUrl.includes('?') ? '&' : '?'}action=GET_ROUTE&origin=${originStr}&destination=${destStr}&waypoints=${encodeURIComponent(waypointsQuery)}&key=${apiKey}`;
        const res2 = await fetch(fallbackUrl);
        data = await res2.json();
      } catch (e) {
        const res3 = await fetch(googleUrl);
        data = await res3.json();
      }
    }

    const { routes, status, error_message } = data;
    if (status !== 'OK') {
      console.error('Google Maps API Error:', status, error_message);
      return null;
    }

    if (routes && routes.length > 0) {
      const route = routes[0];
      
      let totalDistance = 0;
      let totalDuration = 0;
      route.legs.forEach(leg => {
        totalDistance += leg.distance?.value || 0;
        totalDuration += leg.duration?.value || 0;
      });
      
      return {
        distance: formatDistance(totalDistance),
        distanceValue: totalDistance,
        duration: Math.round(totalDuration / 60) + ' min',
        durationValue: totalDuration,
        polyline: route.overview_polyline?.points || '',
        waypointOrder: route.waypoint_order || [],
        legs: route.legs || []
      };
    }
  } catch (error) {
    console.error('Error fatal en getOptimizedMultiStopRoute:', error);
  }
  return null;
};

export const decodePolyline = (t) => {
  let points = [];
  if (!t) return points;
  for (let i = 0, l = 0, r = 0, n = 0, o = 0, s = 0, a = 0, u = 0, c = 0; i < t.length; ) {
    for (n = 0, o = 0, s = 0; (a = t.charCodeAt(i++) - 63), (s |= (31 & a) << o), (o += 5), a >= 32; );
    u = 1 & s ? ~(s >> 1) : s >> 1, (l += u);
    for (n = 0, o = 0, s = 0; (a = t.charCodeAt(i++) - 63), (s |= (31 & a) << o), (o += 5), a >= 32; );
    c = 1 & s ? ~(s >> 1) : s >> 1, (r += c);
    points.push({ latitude: l / 1e5, longitude: r / 1e5 });
  }
  return points;
};

// ==========================================
// 🔥 FIREBASE BACKUP — Respaldo de productos en Firestore
// ==========================================
