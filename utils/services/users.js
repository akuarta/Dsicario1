import { CONFIG } from '../../constants/Config';
import { apiCache, API_TTL_MS, gasPost, fetchWholeData, resolveSheetData, getRobustProp, getNextId } from '../apiCore';
import { collapsePresenceKeys, normPresenceKey, pickPresenceValue } from '../presence';

/**
 * Agrega un cliente a la lista negra
 */
export const blacklistUser = async (emailOrId) => {
  try {
    const payload = {
      action: "UPDATE",
      sheet: "usuarios", // Corregido a minúsculas
      idField: "EmailUser",
      data: {
        'EmailUser': emailOrId,
        'activo?': 'FALSE',
        'Blacklist': 'TRUE',
        'Notas': 'Bloqueado por cancelaciones excesivas'
      }
    };
    
    return await gasPost(payload);
  } catch (error) {
    console.error('Error blacklisting user:', error);
    return { success: false };
  }
};

/**
 * Fetch all users
 */
// Sin duplicados por correo (la hoja acumula una fila por cada guardado
// de sesion): se conserva la mejor fila (rol staff, en linea, activa, con ID).
const dedupeUsuarios = (rows) => {
  const norm = (u) => collapsePresenceKeys(u);
  const score = (u) => {
    const r = String(getRobustProp(u, 'UserType') || getRobustProp(u, 'Rol') || '').toLowerCase();
    const staff = ['admin', 'owner', 'administrador', 'cocina', 'cosina', 'cocinero', 'mesero', 'delivery', 'repartidor', 'rider'].some((k) => r.includes(k)) ? 3 : 0;
    const lastSeen = Date.parse(String(pickPresenceValue(u, 'ultima_conexion') || ''));
    const online = ['true', 'si', 'sí', '1'].includes(String(pickPresenceValue(u, 'online') ?? '').toLowerCase().trim())
      && Number.isFinite(lastSeen) ? 2 : 0;
    const activo = ['true', 'si', 'sí', '1'].includes(String(getRobustProp(u, 'activo?') || getRobustProp(u, 'Activo?') || '').toLowerCase().trim()) ? 1 : 0;
    const conId = getRobustProp(u, 'ID_User') ? 1 : 0;
    return staff + online + activo + conId;
  };
  const byKey = new Map();
  for (const u of rows || []) {
    const email = String(getRobustProp(u, 'EmailUser') || getRobustProp(u, 'Email') || getRobustProp(u, 'Correo') || '').trim().toLowerCase();
    const id = String(getRobustProp(u, 'ID_User') || getRobustProp(u, 'ID_Usuario') || getRobustProp(u, 'id') || '').trim().toLowerCase();
    const key = email || id || String(getRobustProp(u, 'NombreUser') || '').trim().toLowerCase();
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev || score(u) > score(prev)) byKey.set(key, norm(u));
  }
  return Array.from(byKey.values());
};

export const fetchAllUsers = async (force = false) => {
  try {
    const now = Date.now();
    // force=true (OwnerHome en vivo) salta el TTL de 45s para que los
    // latidos de OTROS empleados aparezcan en el siguiente ciclo de 15s.
    if (!force && apiCache.users.data.length > 0 && (now - apiCache.users.timestamp) < API_TTL_MS) {
      return apiCache.users.data;
    }
    const data = await fetchWholeData(force, false);
    if (data) {
      const result = dedupeUsuarios(resolveSheetData(data, 'Usuarios'));
      if (result.length > 0) {
        apiCache.users = { data: result, timestamp: now };
        return result;
      }
    }
    const response = await fetch(`${CONFIG.GAS_API_URL}?sheet=Usuarios`, { redirect: 'follow' });
    const responseData = await response.json();
    const result = dedupeUsuarios(resolveSheetData(responseData, 'Usuarios'));
    apiCache.users = { data: result, timestamp: now };
    return result;
  } catch (error) {
    console.warn('[API] Usuarios sin respuesta (se usa caché):', error?.message || error);
    return apiCache.users.data || [];
  }
};

export const fetchUserRoleByEmail = async (email) => {
  try {
    // Use cached users instead of raw fetch (faster, avoids redundant API calls)
    const users = await fetchAllUsers();
    console.log('[DEBUG API] Buscando email:', email);
    console.log('[DEBUG API] Total usuarios en hoja:', users.length);
    if (users.length > 0) console.log('[DEBUG API] Columnas detectadas en Usuarios:', Object.keys(users[0]));

    // Contar cuántos hay de cada tipo para el orden secuencial
    const roleCounts = {};
    users.forEach(u => {
      const r = (getRobustProp(u, 'UserType') || getRobustProp(u, 'Rol') || 'Cliente').toLowerCase();
      roleCounts[r] = (roleCounts[r] || 0) + 1;
    });

    const user = users.find(u => 
      (getRobustProp(u, 'EmailUser') || getRobustProp(u, 'Email') || getRobustProp(u, 'Correo') || '').toLowerCase().trim() === email.toLowerCase().trim()
    );

    if (!user) {
        console.warn('[DEBUG API] No se encontró el usuario en la hoja de Usuarios. Email buscado:', email);
        return { notFound: true, roleCounts: roleCounts };
    }

    const boolOf = (v) => v === true || ['true', 'si', 'sí', '1', 'yes'].includes(String(v ?? '').toLowerCase().trim());
    const disponibleTrabajo = boolOf(getRobustProp(user, 'Disponible_Trabajo') || getRobustProp(user, 'disponible_trabajo'));
    // Modos persistidos en servidor por cuenta (R5): NULL en la fila =
    // aun no registrados desde ningun aparato -> undefined (no pisa lo local).
    const staffModeRaw = getRobustProp(user, 'Staff_Mode') ?? getRobustProp(user, 'staff_mode');
    const clientModeRaw = getRobustProp(user, 'Client_Mode') ?? getRobustProp(user, 'client_mode');

    return {
      id: getRobustProp(user, 'ID_User') || getRobustProp(user, 'ID_Usuario') || getRobustProp(user, 'id_user') || getRobustProp(user, 'id') || '',
      userTypeId: getRobustProp(user, 'ID_UserType') || getRobustProp(user, 'UserTypeId') || '',
      nombre: getRobustProp(user, 'NombreUser') || getRobustProp(user, 'Nombre') || '',
      rol: getRobustProp(user, 'UserType') || getRobustProp(user, 'Rol') ||'Cliente',
      direccion: getRobustProp(user, 'DireccionUser') || getRobustProp(user, 'Direccion') || '',
      telefono: getRobustProp(user, 'TelefonoUser') || getRobustProp(user, 'Telefono') || '',
      activo: getRobustProp(user, 'activo?') === 'TRUE' || getRobustProp(user, 'activo?') === true || getRobustProp(user, 'Activo?') === 'TRUE',
      online: getRobustProp(user, 'Online?') === 'TRUE' || getRobustProp(user, 'Online?') === true,
      disponibleTrabajo,
      ultimaConexion: getRobustProp(user, 'Ultima_Conexion') || getRobustProp(user, 'ultima_conexion') || '',
      fotoUrl: getRobustProp(user, 'Foto_URL') || getRobustProp(user, 'foto_url') || '',
      staffMode: staffModeRaw == null ? undefined : String(staffModeRaw),
      clientMode: clientModeRaw == null ? undefined : boolOf(clientModeRaw),
      metodos_pago: getRobustProp(user, 'Metodos_Pago') || '',
      roleCounts: roleCounts // Pasamos los conteos al contexto
    };
  } catch (error) {
    console.warn('[API] Perfil sin respuesta (se usa caché):', error?.message || error);
    return null;
  }
};

/**
 * Resuelve la identidad real de la persona en la hoja Usuarios sin crear
 * filas nuevas: prefiere el correo (R5) y toma ID/nombre de la caché
 * cuando el llamador solo tiene un UID de Firebase.
 */
const presenceIdentity = (id, email) => {
  const emailNorm = String(email || '').trim().toLowerCase();
  const idRaw = String(id || '').trim();
  const rows = apiCache.users?.data || [];
  const cached = rows.find((u) => {
    const e = String(getRobustProp(u, 'EmailUser') || getRobustProp(u, 'Email') || getRobustProp(u, 'Correo') || '').trim().toLowerCase();
    const uid = String(getRobustProp(u, 'ID_User') || getRobustProp(u, 'ID_Usuario') || getRobustProp(u, 'id_user') || '').trim().toLowerCase();
    return (emailNorm && e === emailNorm) || (idRaw && uid === idRaw.toLowerCase());
  });
  const cachedId = String(
    getRobustProp(cached, 'ID_User') || getRobustProp(cached, 'ID_Usuario') || getRobustProp(cached, 'id_user') || ''
  ).trim();
  const cachedName = String(
    getRobustProp(cached, 'NombreUser') || getRobustProp(cached, 'Nombre') || getRobustProp(cached, 'username') || ''
  ).trim();
  // Un UID de Firebase (largo) no es el ID_User de la hoja.
  const usableId = idRaw && idRaw.length <= 24 ? idRaw : cachedId;
  return { emailNorm, id: usableId, name: cachedName };
};

export const setUserOnlineStatus = async (correctUserId, isOnline, email = null, name = null) => {
  console.log(`[USER_PRESENCE] 🚀 Iniciando setUserOnlineStatus: UserId=${correctUserId}, Online=${isOnline}, Email=${email}, Name=${name}`);

  const identity = presenceIdentity(correctUserId, email);
  if (!identity.emailNorm && !identity.id) return { success: false };
  const stamp = new Date().toISOString();
  
  try {
    // El latido es de cualquier persona (no solo riders). Se actualiza
    // por correo cuando existe (R5: una persona = una fila) y se guarda
    // la hora para que el Owner pueda distinguir señal reciente de una
    // sesión vieja que quedó en TRUE.
    const payload = {
      action: "UPSERT",
      sheet: "Usuarios",
      idField: identity.emailNorm ? "EmailUser" : "ID_User",
      data: {
        'Online?': isOnline ? 'TRUE' : 'FALSE',
        'online': isOnline ? 'TRUE' : 'FALSE',
        'Ultima_Conexion': stamp,
        'ultima_conexion': stamp
      }
    };

    if (identity.emailNorm) payload.data['EmailUser'] = identity.emailNorm;
    if (identity.id) payload.data['ID_User'] = identity.id;
    // Se conserva el nombre de la hoja (la caché manda) para que el
    // latido no lo sobrescriba con el displayName de Firebase.
    const displayName = String(identity.name || name || '').trim();
    if (displayName) payload.data['NombreUser'] = displayName;

    console.log(`[USER_PRESENCE] 📤 Enviando payload:`, JSON.stringify(payload));
    
    const result = await gasPost(payload);
    console.log(`[USER_PRESENCE] 📡 Respuesta del servidor (Usuarios):`, JSON.stringify(result));
    
    return { success: result.success, result };
  } catch (e) {
    console.warn(`[USER_PRESENCE] No se pudo actualizar estado online:`, e.message);
    return { success: false, error: e.message };
  }
};

/**
 * Cambia una bandera de trabajo por correo, sin crear filas nuevas.
 * En línea = latido; Disponible = switch personal; Activo = autorización
 * del Owner. Son tres datos distintos.
 */
const setUserWorkFlag = async (field, value, email, userId = null, name = null, rawValue = false) => {
  const identity = presenceIdentity(userId, email);
  if (!identity.emailNorm && !identity.id) return { success: false };

  try {
    const payload = {
      action: "UPSERT",
      sheet: "Usuarios",
      idField: identity.emailNorm ? "EmailUser" : "ID_User",
      data: {
        [field]: rawValue ? String(value ?? '') : (value ? 'TRUE' : 'FALSE')
      }
    };
    if (identity.emailNorm) payload.data['EmailUser'] = identity.emailNorm;
    if (identity.id) payload.data['ID_User'] = identity.id;
    const displayName = String(identity.name || name || '').trim();
    if (displayName) payload.data['NombreUser'] = displayName;

    const result = await gasPost(payload);
    return { success: !!result?.success, result };
  } catch (e) {
    console.warn(`[USER_PRESENCE] No se pudo actualizar ${field}:`, e.message);
    return { success: false, error: e.message };
  }
};

// Disponible = switch PERSONAL del empleado.
export const setUserAvailability = (email, isAvailable, userId = null, name = null) =>
  setUserWorkFlag('Disponible_Trabajo', isAvailable, email, userId, name);

// Modo de empleado activo persistido en servidor por cuenta (R5):
// '' = sin modulo, 'cocina' | 'mesero' | 'repartidor'.
export const setUserStaffMode = (email, mode, userId = null, name = null) =>
  setUserWorkFlag('Staff_Mode', mode || '', email, userId, name, true);

// Modo cliente persistido en servidor por cuenta (R5).
export const setUserClientMode = (email, isClient, userId = null, name = null) =>
  setUserWorkFlag('Client_Mode', isClient, email, userId, name);

export const saveUser = async (userData) => {
  try {
    // Una persona = una fila por correo (R5): buscar la fila existente
    // y actualizar ESA misma, nunca crear otra con el mismo correo.
    const emailNorm = String(userData.email || userData.emailuser || userData.EmailUser || userData.Email || userData.correo || '').trim().toLowerCase();
    if (emailNorm) {
      const existing = (apiCache.users?.data || []).find((u) =>
        String(getRobustProp(u, 'EmailUser') || getRobustProp(u, 'Email') || getRobustProp(u, 'Correo') || '').trim().toLowerCase() === emailNorm
      );
      if (existing) {
        const existingId = getRobustProp(existing, 'ID_User') || getRobustProp(existing, 'ID_Usuario') || '';
        userData = { ...existing, ...userData };
        if (existingId) {
          userData.ID_User = existingId;
          userData.id_user = existingId;
          userData.id = existingId;
        }
      }
      userData.email = emailNorm;
      userData.emailuser = emailNorm;
    }
    let finalUserType = userData.id_usertype || userData.ID_UserType;
    if (!finalUserType) {
      const role = (userData.usertype || userData.UserType || userData.role || 'Cliente').toLowerCase();
      let prefix = 'CLN';
      if (role.includes('admin')) prefix = 'ADM';
      else if (role.includes('mesero')) prefix = 'MSR';
      else if (role.includes('cocina')) prefix = 'CCN';
      else if (role.includes('delivery')) prefix = 'DLV';
      
      finalUserType = await getNextId('Usuarios', prefix);
    }

    const payloadData = {
        'ID_User': userData.id || userData.id_user || userData.email || `user_${Date.now()}`,
        'NombreUser': userData.username || userData.nombreuser || 'Usuario',
        'EmailUser': userData.email || userData.emailuser || '',
        'UserType': userData.role || userData.usertype || 'Cliente',
        'ID_UserType': finalUserType,
        'activo?': userData['activo?'] !== undefined ? userData['activo?'] : true,
        'Empleado?': userData['Empleado?'] !== undefined ? userData['Empleado?'] : (userData['empleado?'] !== undefined ? userData['empleado?'] : false),
        'Area_Trabajo': userData.area_trabajo || userData.Area_Trabajo || 'Global',
        'Fecha': new Date().toLocaleDateString('es-DO'),
        'DireccionUser': userData.direccion || userData.DireccionUser || '',
        'TelefonoUser': userData.telefono || userData.TelefonoUser || '',
        'Metodos_Pago': userData.metodos_pago || userData.Metodos_Pago || ''
    };

    // Comisión/incentivo por empleado: solo se envía cuando el llamador
    // la trae explícita (edición del Owner). Así los guardados de sesión
    // que no la incluyen no borran el switch ni el porcentaje.
    if (userData['Comision_Activa'] !== undefined) payloadData['Comision_Activa'] = userData['Comision_Activa'];
    if (userData['Comision_Porcentaje'] !== undefined) payloadData['Comision_Porcentaje'] = userData['Comision_Porcentaje'];
    if (userData['Foto_URL'] !== undefined) payloadData['Foto_URL'] = userData['Foto_URL'];
    else if (userData['foto_url'] !== undefined) payloadData['Foto_URL'] = userData['foto_url'];

    const payload = {
      action: "UPSERT",
      sheet: "Usuarios",
      idField: "EmailUser",
      data: payloadData
    };
    
    console.log('[API] Enviando usuario a Excel:', payload);

    const result = await gasPost(payload);
    console.log('[API] Respuesta de Excel:', result);
    return result;
  } catch (error) {
    console.error('Error saving user to sheets:', error);
    return { success: false, error: error.message };
  }
};

/**
 * Delete a user by email/id
 */
export const deleteUser = async (email) => {
  try {
    return await gasPost({
        action: 'DELETE',
        sheet: 'usuarios',
        idField: 'Email',
        data: { Email: email }
      });
  } catch (error) {
    console.error('Error deleting user:', error);
    return { success: false, error: error.message };
  }
};
