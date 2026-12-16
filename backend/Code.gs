const SETTINGS = { DEFAULT_BUSINESS_NAME: "D'SICARIO" };

function doGet(e) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const params = e?.parameter || {};
  const action = (params.action || "").toUpperCase();
  
  if (action === 'GETREVIEWS') return handleGetReviews(ss, params.id);
  if (action === 'GET_ROUTE') return handleGetRoute(params.origin, params.destination, params.key);
  
  const result = { success: true };
  let targetSheetName = params.sheet;
  let sheets;
  if (targetSheetName) {
    let sheet = ss.getSheetByName(targetSheetName);
    if (!sheet) {
      const sheetsList = ss.getSheets();
      sheet = sheetsList.find(s => s.getName().toLowerCase().trim() === targetSheetName.toLowerCase().trim());
    }
    sheets = sheet ? [sheet] : [null];
  } else {
    sheets = ss.getSheets();
  }

  sheets.forEach(s => {
    if (!s) return;
    const name = s.getName();
    result[name] = resolveSheetData(name);
  });
  return createJsonResponse(result);
}

function resolveSheetData(sheetName) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName(sheetName);
  if (!sheet) return [];
  
  const data = sheet.getDataRange().getValues();
  if (data.length < 2) return [];
  
  const headers = data[0];
  const rows = data.slice(1);
  
  return rows.map(r => {
    const obj = {};
    headers.forEach((h, i) => {
      if (h) obj[h] = r[i];
    });
    return obj;
  });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const action = (body.action || "").toUpperCase();
    const sheetName = body.sheet;
    const data = body.data || body.item || body;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    
    // Handle specific actions that don't require a target data sheet first
    if (action === "GENERATE_PDF") return generateRealPDF(body);
    if (action === "GET_ROUTE") {
      const routeData = body.data || body;
      return handleGetRoute(routeData.origin, routeData.destination, routeData.key);
    }
    if (action === "CREATE_SHEET") {
      const newName = body.sheet || body.name;
      if (!newName) return createJsonResponse({ success: false, message: "Nombre de hoja no proporcionado" });
      if (ss.getSheetByName(newName)) return createJsonResponse({ success: false, message: "La hoja '" + newName + "' ya existe" });
      ss.insertSheet(newName);
      return createJsonResponse({ success: true, message: "Hoja '" + newName + "' creada correctamente" });
    }
    if (action === "DELETE_SHEET") {
      const target = ss.getSheetByName(body.sheet);
      if (!target) return createJsonResponse({ success: false, message: "Hoja no encontrada" });
      if (ss.getSheets().length <= 1) return createJsonResponse({ success: false, message: "No puedes eliminar la única hoja" });
      ss.deleteSheet(target);
      return createJsonResponse({ success: true, message: "Hoja eliminada" });
    }

    if (action === "SET_PROPERTY") {
      const propKey = body.key;
      const propValue = body.value;
      if (!propKey) return createJsonResponse({ success: false, message: "Property key required" });
      PropertiesService.getScriptProperties().setProperty(propKey, propValue);
      return createJsonResponse({ success: true, message: "Property '" + propKey + "' saved" });
    }

    if (action === "GET_PROPERTY") {
      const propKey = body.key;
      if (!propKey) return createJsonResponse({ success: false, message: "Property key required" });
      const value = PropertiesService.getScriptProperties().getProperty(propKey);
      return createJsonResponse({ success: true, key: propKey, value: value || null });
    }

    // R2: verificacion del propietario sobre una transferencia en
    // espera. Solo aqui se formaliza: mismo flujo de una vez, sin
    // endpoint publico paralelo. La identidad/verificacion vive en
    // los datos de la fila; el llamador debe ser el propietario (la
    // accion llega por el canal autenticado de la app del dueno).
    if (action === "VERIFY_TRANSFER") {
      try {
        return createJsonResponse(verificarTransferencia_(ss, body));
      } catch (err) {
        return createJsonResponse({ success: false, message: err.message });
      }
    }

    if (action === "SEND_FCM") {
      const rawToken = body.token || '';
      const title = body.title || 'DSicario';
      const msgBody = body.body || '';
      const dataPayload = body.data || {};
      const fcmToken = rawToken.replace(/^\{FCM\}/, '');
      try {
        var result = sendFcmV1_(fcmToken, title, msgBody, dataPayload);
        return createJsonResponse({ success: result.success, fcmResponse: result.response });
      } catch (err) {
        return createJsonResponse({ success: false, message: err.message });
      }
    }

    if (action === "SEND_EXPO_PUSH") {
      const rawToken = body.token || '';
      const title = body.title || 'DSicario';
      const msgBody = body.body || '';
      const dataPayload = body.data || {};
      try {
        const payload = [{
          to: rawToken,
          sound: 'default',
          title: title,
          body: msgBody,
          data: dataPayload,
          priority: 'high',
          channelId: 'rider-orders',
          badge: 1,
        }];
        const options = {
          method: 'post',
          contentType: 'application/json',
          payload: JSON.stringify(payload),
          muteHttpExceptions: true
        };
        const response = UrlFetchApp.fetch('https://exp.host/--/api/v2/push/send', options);
        const result = JSON.parse(response.getContentText());
        
        let success = false;
        let errorMessage = "Unknown error";
        
        // El resultado normal para un array es: { data: [{ status: 'ok' }] } o { data: [{ status: 'error', message: '...' }] }
        if (result && result.data && Array.isArray(result.data) && result.data[0]) {
          success = result.data[0].status === 'ok';
          if (!success) {
            errorMessage = result.data[0].message || JSON.stringify(result.data[0].details);
          }
        } else if (result && result.errors) {
          errorMessage = JSON.stringify(result.errors);
        }
        
        return createJsonResponse({ 
          success: success, 
          expoResponse: result,
          errorMessage: errorMessage
        });
      } catch (err) {
        return createJsonResponse({ success: false, message: err.message });
      }
    }

    // Publica (ANYONE_WITH_LINK) las imágenes del catálogo ya existentes en
    // Drive: la app no puede cargarlas sin cuenta de Google si son privadas.
    // Solo actúa sobre IDs que ya estén en la hoja 'productos'.
    if (action === "MAKE_PRODUCT_IMAGES_PUBLIC") {
      try {
        const prodSheet = ss.getSheetByName('productos');
        if (!prodSheet) {
          return createJsonResponse({ success: false, message: "Hoja 'productos' no encontrada" });
        }
        const values = prodSheet.getDataRange().getValues();
        const headers = values[0].map(h => String(h).toLowerCase().trim());
        const imgIdx = headers.indexOf('imagen');
        if (imgIdx < 0) {
          return createJsonResponse({ success: false, message: "Columna 'imagen' no encontrada" });
        }
        let total = 0;
        let ok = 0;
        const errors = [];
        const seen = {};
        for (let r = 1; r < values.length; r++) {
          const u = String(values[r][imgIdx] || '');
          const m = u.match(/[?&]id=([a-zA-Z0-9_-]+)/) || u.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || u.match(/googleusercontent\.com\/d\/([a-zA-Z0-9_-]+)/);
          if (!m || seen[m[1]]) continue;
          seen[m[1]] = true;
          total++;
          try {
            DriveApp.getFileById(m[1]).setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
            ok++;
          } catch (e) {
            errors.push({ id: m[1], error: String(e.message || e) });
          }
        }
        return createJsonResponse({ success: true, message: "Imagenes de productos publicadas", total: total, ok: ok, failed: errors.length, errors: errors.slice(0, 10) });
      } catch (err) {
        return createJsonResponse({ success: false, message: String(err.message || err) });
      }
    }

    if (action === "UPLOAD_IMAGE") {
      try {
        const base64Data = body.base64Data || body.data;
        const fileName = body.fileName || ("Upload_" + Date.now() + ".jpg");
        if (!base64Data) {
          return createJsonResponse({ success: false, message: "No se proporcionaron datos de imagen" });
        }
        const cleanBase64 = base64Data.replace(/^data:image\/\w+;base64,/, '');
        const decoded = Utilities.base64Decode(cleanBase64);
        const blob = Utilities.newBlob(decoded, "image/jpeg", fileName);
        
        let folder;
        const folders = DriveApp.getFoldersByName("Dsicario_Vouchers");
        if (folders.hasNext()) {
          folder = folders.next();
        } else {
          folder = DriveApp.createFolder("Dsicario_Vouchers");
        }
        
        const file = folder.createFile(blob);
        file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
        
        // Direct download URL format
        const downloadUrl = "https://docs.google.com/uc?export=download&id=" + file.getId();
        return createJsonResponse({ 
          success: true, 
          url: downloadUrl,
          fileId: file.getId()
        });
      } catch (err) {
        return createJsonResponse({ success: false, message: "Error al guardar en Google Drive: " + err.message });
      }
    }

    // Determine the target sheet for CRUD operations
    let sheet = null;
    if (sheetName) {
      sheet = ss.getSheetByName(sheetName);
      if (!sheet) {
        const sheetsList = ss.getSheets();
        sheet = sheetsList.find(s => s.getName().toLowerCase().trim() === sheetName.toLowerCase().trim());
      }
    }
    if (!sheet) {
      if (!sheetName || sheetName === "Data") {
        sheet = ss.getSheetByName("Data") || ss.insertSheet("Data");
      } else {
        sheet = ss.insertSheet(sheetName);
      }
    }
    
    // Mandatory validation for USUARIOS sheet
    if (sheetName && sheetName.toUpperCase() === "USUARIOS" && (action === "UPSERT" || action === "ADD")) {
      const hasId = data.ID_User || data.id_user || data.id;
      const hasName = data.NombreUser || data.nombreuser || data.username;
      
      if (!hasId || !hasName) {
        return createJsonResponse({ 
          success: false, 
          message: "Error de Validación: No se permite agregar usuarios sin ID_User y NombreUser." 
        });
      }
    }
    
    let headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
    if (headers[0] === "" && Object.keys(data).length > 0) {
      headers = Object.keys(data);
      sheet.appendRow(headers);
    }
    
    let lowerHeaders = headers.map(h => String(h).toLowerCase().trim());

    // --- ACCIONES DE ADMINISTRACIÓN DE ESTRUCTURA ---
    
    if (action === "DELETE_COLUMN") {
      const colName = body.columnName || body.column;
      const headers = sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0];
      const colIdx = headers.indexOf(colName);
      if (colIdx === -1) return createJsonResponse({ success: false, message: "Columna '" + colName + "' no encontrada" });
      sheet.deleteColumn(colIdx + 1);
      return createJsonResponse({ success: true, message: "Columna eliminada" });
    }

    if (action === "LIST_SHEETS") {
      const names = ss.getSheets().map(s => s.getName());
      return createJsonResponse({ success: true, sheets: names });
    }

    // --- ACCIONES DE DATOS (UPSERT, ADD, UPDATE, DELETE) ---

    if (action === "UPSERT" || action === "ADD") {
      for (let k in data) {
        const kl = k.toLowerCase().trim();
        if (!lowerHeaders.includes(kl)) {
          const nextCol = sheet.getLastColumn() + 1;
          sheet.getRange(1, nextCol).setValue(k);
          headers.push(k);
          lowerHeaders.push(kl);
        }
      }

      const idField = (body.idField || "ID_Pedido").toLowerCase().trim();
      const idToFind = data[body.idField] || data["ID_Pedido"] || data.id || data.orderId;
      const lastRow = getSafeLastRow(sheet);
      let foundIndex = -1;
      const idCol = lowerHeaders.indexOf(idField);
      let oldEstado = null;

      // R5 (servidor): una persona = una fila por correo en Usuarios.
      // Manda el correo normalizado sobre el ID: si ya hay fila con ese
      // correo (en EmailUser o Email), se actualiza ESA misma y se
      // conserva su ID_User existente.
      if (String(sheetName || '').toUpperCase() === 'USUARIOS') {
        var emailNormU = String(data.EmailUser || data.Email || data.email || '').trim().toLowerCase();
        if (emailNormU) {
          data.EmailUser = emailNormU;
          if (lastRow >= 2) {
            var eColsU = [lowerHeaders.indexOf('emailuser'), lowerHeaders.indexOf('email')].filter(function(c) { return c >= 0; });
            for (var ciU = 0; ciU < eColsU.length && foundIndex === -1; ciU++) {
              var valsU = sheet.getRange(2, eColsU[ciU] + 1, lastRow - 1, 1).getValues();
              for (var riU = 0; riU < valsU.length; riU++) {
                if (String(valsU[riU][0] || '').trim().toLowerCase() === emailNormU) {
                  foundIndex = riU + 2;
                  var idColU = lowerHeaders.indexOf('id_user');
                  if (idColU !== -1) {
                    var existingIdU = sheet.getRange(foundIndex, idColU + 1).getValue();
                    if (existingIdU) data.ID_User = existingIdU;
                  }
                  break;
                }
              }
            }
          }
        }
      }

      if (foundIndex === -1 && idCol !== -1 && lastRow >= 2) {
        const vals = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
        const idToFindSub = String(idToFind).trim().toLowerCase();
        for (let i = 0; i < vals.length; i++) { 
          if (String(vals[i][0]).trim().toLowerCase() === idToFindSub) { 
            foundIndex = i + 2; 
            break; 
          } 
        }
      }

      if (foundIndex !== -1) {
        // Leer estado anterior antes de sobreescribir
        const estadoCol = lowerHeaders.indexOf('estado');
        if (estadoCol !== -1) {
          oldEstado = sheet.getRange(foundIndex, estadoCol + 1).getValue();
        }
        headers.forEach((h, ci) => {
          const hl = h.toLowerCase().trim();
          for (let k in data) { if (k.toLowerCase().trim() === hl) { sheet.getRange(foundIndex, ci + 1).setValue(data[k]); break; } }
        });
        // Notificar cambio de estado (solo si realmente cambió)
        if (oldEstado !== null && data.estado && String(oldEstado).toLowerCase() !== String(data.estado).toLowerCase()) {
          try {
            notifyOrderStatusChange_(ss, data, oldEstado, sheetName);
          } catch (notifErr) {
            console.error('Error notificando cambio estado:', notifErr.message);
          }
        }
        return createJsonResponse({ success: true, message: "OK" });
      } else {
        const nr = headers.map(h => {
          const hl = h.toLowerCase().trim();
          for (let k in data) { if (k.toLowerCase().trim() === hl) return data[k]; }
          return "";
        });
        sheet.appendRow(nr);
        // R10: comprobante nuevo en espera -> aviso inmediato al dueno.
        if (String(sheetName || '').toLowerCase().trim() === 'transferencias'
          && String(data.Estado_Verif || data.estado_verif || '').toLowerCase() === 'esperando') {
          try { avisarComprobanteAlPropietario_(ss, data); } catch (e) { console.warn('[R10] disparo fallo: ' + e.message); }
        }
        return createJsonResponse({ success: true, message: "OK" });
      }
    }

    if (action === "UPDATE") {
      const idField = (body.idField || "ID_Pedido").toLowerCase().trim();
      const idToFind = data[body.idField] || data["ID_Pedido"] || data.id;
      const lastRow = getSafeLastRow(sheet);
      const idCol = lowerHeaders.indexOf(idField);
      let foundIndex = -1;
      let oldEstado = null;

      if (idCol !== -1 && lastRow >= 2) {
        const vals = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
        const idToFindStr = String(idToFind).trim().toLowerCase();
        for (let i = 0; i < vals.length; i++) {
          if (String(vals[i][0]).trim().toLowerCase() === idToFindStr) {
            foundIndex = i + 2;
            break;
          }
        }
      }

      if (foundIndex !== -1) {
        const estadoCol = lowerHeaders.indexOf('estado');
        if (estadoCol !== -1) {
          oldEstado = sheet.getRange(foundIndex, estadoCol + 1).getValue();
        }
        headers.forEach((h, ci) => {
          const hl = h.toLowerCase().trim();
          for (let k in data) {
            if (k.toLowerCase().trim() === hl) {
              sheet.getRange(foundIndex, ci + 1).setValue(data[k]);
              break;
            }
          }
        });
        if (oldEstado !== null && data.estado && String(oldEstado).toLowerCase() !== String(data.estado).toLowerCase()) {
          try {
            notifyOrderStatusChange_(ss, data, oldEstado, sheetName);
          } catch (notifErr) {
            console.error('Error notificando cambio estado:', notifErr.message);
          }
        }
        return createJsonResponse({ success: true, updated: foundIndex });
      } else {
        return createJsonResponse({ success: false, message: "Fila no encontrada para UPDATE" });
      }
    }

    if (action === "DELETE_MANY") {
      const normIdMany_ = function(v) { var s = String(v).trim().toLowerCase(); return s.replace(/\.0+$/, ''); };
      const idFieldMany = (body.idField || "ID_Pedido").toLowerCase().trim();
      const idColMany = lowerHeaders.indexOf(idFieldMany);
      if (idColMany === -1) return createJsonResponse({ success: false, message: "Columna de ID no encontrada" });
      const wantedMany = {};
      ((body.data && body.data.ids) || body.ids || []).forEach(function(x) { wantedMany[normIdMany_(x)] = true; });
      const lastRowMany = getSafeLastRow(sheet);
      if (lastRowMany < 2) return createJsonResponse({ success: true, deleted: 0, message: "Eliminados 0 registros" });
      const valsMany = sheet.getRange(2, idColMany + 1, lastRowMany - 1, 1).getValues();
      const toDeleteMany = [];
      for (let i = 0; i < valsMany.length; i++) {
        if (wantedMany[normIdMany_(valsMany[i][0])]) toDeleteMany.push(i + 2);
      }
      toDeleteMany.sort(function(a, b) { return b - a; }).forEach(function(r) { sheet.deleteRow(r); });
      return createJsonResponse({ success: true, deleted: toDeleteMany.length, message: "Eliminados " + toDeleteMany.length + " registros" });
    }

    if (action === "DELETE") {
      const idField = (body.idField || "id").toLowerCase().trim();
      const idToFind = data[body.idField] || data.id || data.ID;
      const lastRow = getSafeLastRow(sheet);
      const idCol = lowerHeaders.indexOf(idField);

      if (idCol !== -1 && lastRow >= 2) {
        const vals = sheet.getRange(2, idCol + 1, lastRow - 1, 1).getValues();
        const normId_ = function(v) { var s = String(v).trim().toLowerCase(); return s.replace(/\.0+$/, ''); };
        const idToFindStr = normId_(idToFind);
        for (let i = 0; i < vals.length; i++) {
          if (normId_(vals[i][0]) === idToFindStr) {
            sheet.deleteRow(i + 2);
            return createJsonResponse({ success: true, message: "Eliminado correctamente" });
          }
        }
      }
      return createJsonResponse({ success: false, message: "No se encontro el registro para eliminar" });
    }

    return createJsonResponse({ success: false, message: "Accion no reconocida" });
  } catch (err) { return createJsonResponse({ success: false, message: err.message }); }
}

// ─────────────────────────────────────────────
// 🔐 FCM v1 — Service Account JWT + OAuth2
// ─────────────────────────────────────────────

/**
 * Obtiene la cuenta de servicio almacenada en Script Properties.
 * El JSON se guarda con la propiedad "FCM_SERVICE_ACCOUNT".
 */
function _getServiceAccount_() {
  var jsonStr = PropertiesService.getScriptProperties().getProperty('FCM_SERVICE_ACCOUNT');
  if (!jsonStr) return null;
  try { return JSON.parse(jsonStr); } catch (e) { return null; }
}

/**
 * Genera un JWT firmado con RSA-SHA256 y lo canjea por un access token
 * para usar con la API FCM v1.
 */
function _getFcmAccessToken_() {
  var sa = _getServiceAccount_();
  if (!sa) throw new Error('FCM_SERVICE_ACCOUNT no configurada');

  var now = Math.floor(Date.now() / 1000);
  var header = { alg: 'RS256', typ: 'JWT' };
  var claim = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  };

  function b64(str) { return Utilities.base64EncodeWebSafe(Utilities.newBlob(JSON.stringify(str)).getBytes()).replace(/=+$/, ''); }
  function b64str(s) { return Utilities.base64EncodeWebSafe(Utilities.newBlob(s).getBytes()).replace(/=+$/, ''); }

  var toSign = b64(header) + '.' + b64(claim);
  var sigBytes = Utilities.computeRsaSha256Signature(toSign, sa.private_key);
  var signed = Utilities.base64EncodeWebSafe(sigBytes).replace(/=+$/, '');
  var jwt = toSign + '.' + signed;

  var resp = UrlFetchApp.fetch('https://oauth2.googleapis.com/token', {
    method: 'post',
    payload: {
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    },
    muteHttpExceptions: true,
  });
  var data = JSON.parse(resp.getContentText());
  if (!data.access_token) throw new Error('Error obteniendo token: ' + JSON.stringify(data));
  return data.access_token;
}

/**
 * Envía una notificación FCM v1 a un dispositivo individual.
 */
function sendFcmV1_(token, title, body, dataPayload) {
  var projectId = 'dsicario-cd723';
  var accessToken = _getFcmAccessToken_();

  var msg = {
    message: {
      token: token,
      notification: { title: title, body: body },
      data: {},
      android: { priority: 'high', ttl: '86400s' },
      apns: { headers: { 'apns-priority': '10' } },
      webpush: { headers: { Urgency: 'high' } },
    },
  };

  // Pasar dataPayload como string properties para FCM
  if (dataPayload && typeof dataPayload === 'object') {
    for (var k in dataPayload) {
      if (dataPayload.hasOwnProperty(k)) {
        msg.message.data[k] = String(dataPayload[k]);
      }
    }
  }

  var opts = {
    method: 'post',
    headers: {
      Authorization: 'Bearer ' + accessToken,
      'Content-Type': 'application/json',
    },
    payload: JSON.stringify(msg),
    muteHttpExceptions: true,
  };

  var response = UrlFetchApp.fetch(
    'https://fcm.googleapis.com/v1/projects/' + projectId + '/messages:send',
    opts
  );
  var result = JSON.parse(response.getContentText());
  var success = !!result.name;
  if (!success) {
    console.error('[FCMv1] Error: ' + JSON.stringify(result));
  }
  return { success: success, response: result };
}

/**
 * Envía una notificación Expo Push desde GAS (sin restricciones CORS).
 * Soporta tokens múltiples separados por coma.
 */
function sendExpoPushToUser_(rawTokens, title, body, dataPayload) {
  if (!rawTokens) return false;
  var tokenList = String(rawTokens).split(',').map(function(t) { return t.trim(); }).filter(Boolean);
  if (tokenList.length === 0) return false;

  var payload = tokenList.map(function(token) {
    return {
      to: token,
      sound: 'default',
      title: title,
      body: body,
      data: dataPayload || {},
      priority: 'high',
      channelId: 'default',
      badge: 1,
    };
  });

  try {
    var options = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    };
    var response = UrlFetchApp.fetch('https://exp.host/--/api/v2/push/send', options);
    var result = JSON.parse(response.getContentText());
    var allOk = result && result.data && result.data.every(function(r) { return r.status === 'ok'; });
    if (!allOk) console.warn('[GAS_ExpoPush] Respuesta parcial/error:', JSON.stringify(result));
    return allOk;
  } catch (e) {
    console.error('[GAS_ExpoPush] Error: ' + e.message);
    return false;
  }
}

/**
 * Notifica al rider Y al cliente cuando cambia el estado de un pedido.
 * Se ejecuta desde el handler UPSERT/UPDATE si detecta cambio de estado.
 */
/**
 * R10: aviso al propietario/encargado cuando un cliente sube un
 * comprobante de transferencia (fila nueva en Transferencias con
 * Estado_Verif='esperando'). Push FCM/Expo al token del dueno desde
 * la hoja Usuarios (usertype Owner/Admin); deduplicado por Id_tranf
 * con CacheService para no repetir si GAS reintenta la escritura.
 * Nunca lanza: si falla, solo se registra y la verificacion sigue
 * disponible en Configuracion > Metodos de Pago.
 */
function avisarComprobanteAlPropietario_(ss, transferData) {
  try {
    var orderId = String(transferData.ID_Pedido || transferData.id_pedido || '').trim();
    var trfId = String(transferData.Id_tranf || transferData.id_tranf || orderId || ''),
      dedupKey = 'aviso_comprobante_' + trfId;
    var cache = CacheService.getScriptCache();
    if (cache.get(dedupKey)) { console.log('[R10] aviso ya enviado para ' + trfId + '; se omite duplicado'); return; }
    cache.put(dedupKey, '1', 3600);

    var total = transferData.Total || transferData.total || '';
    var banco = transferData.Banco || transferData.banco || 'Banco';
    var titulo = '🧾 Comprobante de transferencia';
    var cuerpo = 'Pedido #' + String(orderId).slice(-6) + ' · $' + total + ' (' + banco + '). Verifícalo en Configuración → Métodos de Pago.';

    var usuarios = ss.getSheetByName('Usuarios');
    if (!usuarios) { console.warn('[R10] hoja Usuarios no encontrada'); return; }
    var uHeaders = usuarios.getRange(1, 1, 1, usuarios.getLastColumn()).getValues()[0];
    var uLower = uHeaders.map(function (h) { return String(h).toLowerCase().trim(); });
    var cTipo = uLower.indexOf('usertype');
    var cToken = uLower.indexOf('pushtoken');
    if (cTipo === -1 || cToken === -1) { console.warn('[R10] columnas usertype/pushtoken no encontradas'); return; }
    var lastRowU = usuarios.getLastRow();
    if (lastRowU < 2) return;
    var uVals = usuarios.getRange(2, 1, lastRowU - 1, uHeaders.length).getValues();
    var sa = null;
    try { sa = _getServiceAccount_(); } catch (e) {}
    var enviados = 0;
    for (var i = 0; i < uVals.length; i++) {
      var tipo = String(uVals[i][cTipo] || '').toLowerCase();
      if (tipo !== 'owner' && tipo !== 'admin') continue;
      var tokRaw = String(uVals[i][cToken] || '').trim();
      if (!tokRaw) continue;
      if (tokRaw.indexOf('{FCM}') === 0 && sa) {
        var r = sendFcmV1_(tokRaw.replace(/^\{FCM\}/, ''), titulo, cuerpo, { orderId: orderId, screen: 'ConfigPaymentMethods' });
        if (r && r.success) enviados++;
      } else {
        sendExpoPushToUser_(tokRaw, titulo, cuerpo, { orderId: orderId, screen: 'ConfigPaymentMethods' });
        enviados++;
      }
    }
    console.log('[R10] aviso de comprobante enviado a ' + enviados + ' propietario(s) para ' + orderId);
  } catch (e) {
    console.warn('[R10] aviso fallo (la verificacion sigue en Configuracion): ' + e.message);
  }
}

function notifyOrderStatusChange_(ss, orderData, oldEstado, sheetName) {
  const newEstado = (orderData.estado || '').toLowerCase().trim();
  const estadosNotificables = ['accepted', 'aceptado', 'on_the_way', 'en camino', 'ready', 'listo', 'delivered', 'entregado', 'cancelled', 'cancelado', 'pending', 'pendiente', 'preparing', 'preparando'];
  if (!estadosNotificables.includes(newEstado)) return;

  const orderId = String(orderData.ID_Pedido || orderData.id || '');
  var sa = _getServiceAccount_();

  // ─────────────────────────────────
  // 1. NOTIFICAR AL RIDER
  // ─────────────────────────────────
  const riderId = orderData.ID_Rider || orderData.id_rider || orderData.riderId || '';
  if (riderId) {
    const deliverysSheet = ss.getSheetByName('Deliverys');
    if (deliverysSheet) {
      const dHeaders = deliverysSheet.getRange(1, 1, 1, deliverysSheet.getLastColumn()).getValues()[0];
      const dLower = dHeaders.map(function(h) { return String(h).toLowerCase().trim(); });
      const dIdCol = dLower.indexOf('id_delivery');
      const dPushCol = dLower.indexOf('pushtoken');
      const dWpCol = dLower.indexOf('whatsapp');
      const dKeyCol = dLower.indexOf('callmebotkey');

      var riderData = null;
      var lastRow = deliverysSheet.getLastRow();
      if (lastRow >= 2 && dIdCol !== -1) {
        var vals = deliverysSheet.getRange(2, 1, lastRow - 1, deliverysSheet.getLastColumn()).getValues();
        for (var i = 0; i < vals.length; i++) {
          if (String(vals[i][dIdCol]).trim().toLowerCase() === String(riderId).trim().toLowerCase()) {
            riderData = vals[i];
            break;
          }
        }
      }

      if (riderData) {
        var riderToken = dPushCol !== -1 ? String(riderData[dPushCol] || '') : '';
        var whatsapp = dWpCol !== -1 ? String(riderData[dWpCol] || '') : '';
        var callmebotKey = dKeyCol !== -1 ? String(riderData[dKeyCol] || '') : '';

        var riderTitulos = {
          accepted: '✅ Pedido Aceptado', aceptado: '✅ Pedido Aceptado',
          on_the_way: '🛵 Pedido en Camino', 'en camino': '🛵 Pedido en Camino',
          ready: '🍽️ Pedido Listo', listo: '🍽️ Pedido Listo',
          delivered: '🎉 Pedido Entregado', entregado: '🎉 Pedido Entregado',
          cancelled: '❌ Pedido Cancelado', cancelado: '❌ Pedido Cancelado',
        };
        var riderTitulo = riderTitulos[newEstado] || '🔔 Estado del Pedido';
        var riderCuerpo = 'Pedido #' + orderId.slice(-6) + ': ' + (orderData.cliente || orderData.Nombre || 'Cliente');

        if (riderToken && sa) {
          var rawToken = riderToken.replace(/^\{FCM\}/, '');
          try {
            var fcmResult = sendFcmV1_(rawToken, riderTitulo, riderCuerpo, { orderId: orderId, screen: 'RiderScreen' });
            if (fcmResult.success) console.log('[GAS_FCM] ✅ Rider notificado: ' + riderId);
            else console.warn('[GAS_FCM] ⚠️ Error rider: ' + JSON.stringify(fcmResult.response));
          } catch (e) { console.error('[GAS_FCM] Error: ' + e.message); }
        } else if (riderToken) {
          sendExpoPushToUser_(riderToken, riderTitulo, riderCuerpo, { orderId: orderId, screen: 'RiderScreen' });
        }

        var estadosWhatsApp = ['accepted', 'aceptado', 'cancelled', 'cancelado'];
        if (estadosWhatsApp.includes(newEstado) && whatsapp && callmebotKey) {
          var waBody = encodeURIComponent(riderTitulo + '\n\n📦 Pedido: #' + orderId.slice(-6) + '\n👤 Cliente: ' + (orderData.cliente || 'Desconocido') + '\n💰 Total: $' + (orderData.total || 0));
          try {
            UrlFetchApp.fetch('https://api.callmebot.com/whatsapp.php?phone=' + encodeURIComponent(whatsapp) + '&text=' + waBody + '&apikey=' + encodeURIComponent(callmebotKey));
            console.log('[GAS_WA] WhatsApp enviado a rider ' + riderId);
          } catch (e) { console.error('[GAS_WA] Error: ' + e.message); }
        }
      }
    }
  }

  // ─────────────────────────────────
  // 2. NOTIFICAR AL CLIENTE
  // ─────────────────────────────────
  const clientId = orderData.ID_User || orderData.id_user || orderData.userId || '';
  // Solo notificar al cliente en estados que le importan a él
  const estadosCliente = ['pending', 'pendiente', 'preparing', 'preparando', 'ready', 'listo', 'on_the_way', 'en camino', 'delivered', 'entregado', 'cancelled', 'cancelado', 'accepted', 'aceptado'];
  if (!clientId || !estadosCliente.includes(newEstado)) return;

  const usuariosSheet = ss.getSheetByName('Usuarios');
  if (!usuariosSheet) return;

  const uHeaders = usuariosSheet.getRange(1, 1, 1, usuariosSheet.getLastColumn()).getValues()[0];
  const uLower = uHeaders.map(function(h) { return String(h).toLowerCase().trim(); });
  const uIdCol = uLower.indexOf('id_user');
  const uPushCol = uLower.indexOf('pushtoken');
  if (uIdCol === -1 || uPushCol === -1) return;

  var clientData = null;
  var uLastRow = usuariosSheet.getLastRow();
  if (uLastRow >= 2) {
    var uVals = usuariosSheet.getRange(2, 1, uLastRow - 1, usuariosSheet.getLastColumn()).getValues();
    for (var j = 0; j < uVals.length; j++) {
      if (String(uVals[j][uIdCol]).trim().toLowerCase() === String(clientId).trim().toLowerCase()) {
        clientData = uVals[j];
        break;
      }
    }
  }
  if (!clientData) return;

  // Aviso de cliente solo a clientes: si el pedido lo hizo una cuenta
  // del negocio (admin/staff), no enviar "tu pedido..." a ese token.
  var uRoleCol = uLower.indexOf('usertype');
  if (uRoleCol === -1) uRoleCol = uLower.indexOf('rol');
  if (uRoleCol === -1) uRoleCol = uLower.indexOf('role');
  if (uRoleCol === -1) uRoleCol = uLower.indexOf('tipo');
  if (uRoleCol !== -1) {
    var clientRole = String(clientData[uRoleCol] || '').trim().toLowerCase();
    var staffRoles = ['admin', 'owner', 'staff', 'mesero', 'cocina', 'delivery', 'repartidor', 'employee', 'empleado'];
    if (staffRoles.indexOf(clientRole) !== -1) {
      console.log('[GAS_Client] Pedido de cuenta staff (' + clientRole + '), se omite aviso al cliente.');
      return;
    }
  }

  var clientToken = String(clientData[uPushCol] || '').trim();
  if (!clientToken) {
    console.log('[GAS_Client] Usuario ' + clientId + ' no tiene PushToken, se omite.');
    return;
  }

  var clientTitulos = {
    pending: '📋 ¡Pedido Recibido!', pendiente: '📋 ¡Pedido Recibido!',
    preparing: '🍳 Preparando tu pedido', preparando: '🍳 Preparando tu pedido',
    ready: '✅ ¡Tu pedido está listo!', listo: '✅ ¡Tu pedido está listo!',
    on_the_way: '🛵 Tu pedido va en camino', 'en camino': '🛵 Tu pedido va en camino',
    delivered: '🎉 ¡Pedido entregado!', entregado: '🎉 ¡Pedido entregado!',
    cancelled: '❌ Tu pedido fue cancelado', cancelado: '❌ Tu pedido fue cancelado',
    accepted: '✅ ¡Repartidor aceptó!', aceptado: '✅ ¡Repartidor aceptó!',
  };
  var clientCuerpos = {
    pending: 'Tu pedido #' + orderId.slice(-6) + ' fue recibido correctamente.',
    pendiente: 'Tu pedido #' + orderId.slice(-6) + ' fue recibido correctamente.',
    preparing: 'Estamos preparando tu pedido #' + orderId.slice(-6) + ' con cariño.',
    preparando: 'Estamos preparando tu pedido #' + orderId.slice(-6) + ' con cariño.',
    ready: '¡Tu pedido #' + orderId.slice(-6) + ' está listo para entregar!',
    listo: '¡Tu pedido #' + orderId.slice(-6) + ' está listo para entregar!',
    on_the_way: 'Tu pedido #' + orderId.slice(-6) + ' ya va en camino hacia ti.',
    'en camino': 'Tu pedido #' + orderId.slice(-6) + ' ya va en camino hacia ti.',
    delivered: '¡Tu pedido #' + orderId.slice(-6) + ' fue entregado! Disfrútalo. 😊',
    entregado: '¡Tu pedido #' + orderId.slice(-6) + ' fue entregado! Disfrútalo. 😊',
    cancelled: 'Tu pedido #' + orderId.slice(-6) + ' ha sido cancelado.',
    cancelado: 'Tu pedido #' + orderId.slice(-6) + ' ha sido cancelado.',
    accepted: 'Un repartidor aceptó tu pedido #' + orderId.slice(-6) + '.',
    aceptado: 'Un repartidor aceptó tu pedido #' + orderId.slice(-6) + '.',
  };

  var cTitulo = clientTitulos[newEstado] || '🔔 DSicario';
  var cCuerpo = clientCuerpos[newEstado] || 'El estado de tu pedido #' + orderId.slice(-6) + ' cambió a: ' + newEstado;

  var sent = sendExpoPushToUser_(clientToken, cTitulo, cCuerpo, {
    orderId: orderId, status: newEstado, screen: 'OrdersScreen'
  });
  if (sent) console.log('[GAS_Client] ✅ Cliente ' + clientId + ' notificado: ' + cTitulo);
  else console.warn('[GAS_Client] ⚠️ No se pudo notificar al cliente ' + clientId);
}

function getSafeLastRow(s) {
  const d = s.getDataRange().getValues();
  for (let i = d.length - 1; i >= 0; i--) { if (d[i].some(c => c !== "")) return i + 1; }
  return 0;
}

function handleGetReviews(ss, pid) {
  let s = ss.getSheetByName("Valoraciones");
  if (!s) {
    s = ss.getSheets().find(sh => sh.getName().toLowerCase().trim() === "valoraciones");
  }
  if (!s) return createJsonResponse({ success: true, reviews: [] });
  const d = s.getDataRange().getValues();
  const h = d[0];
  const ci = h.indexOf("ID_Producto");
  return createJsonResponse({ success: true, reviews: d.slice(1).filter(r => String(r[ci]) === String(pid)).map(r => {
    let o = {}; h.forEach((sh, i) => o[sh] = r[i]); return o;
  })});
}

function handleGetRoute(origin, destination, key) {
  try {
    if (!origin || !destination || !key) {
      return createJsonResponse({ success: false, message: "Missing origin, destination, or key." });
    }
    const url = `https://maps.googleapis.com/maps/api/directions/json?origin=${origin}&destination=${destination}&key=${key}&mode=driving`;
    const response = UrlFetchApp.fetch(url);
    const data = JSON.parse(response.getContentText());
    if (data.status !== 'OK') {
      return createJsonResponse({ success: false, message: data.status + ' - ' + (data.error_message || '') });
    }
    const route = data.routes[0];
    const leg = route.legs[0];
    return createJsonResponse({
      success: true,
      distance: leg.distance.text,
      distanceValue: leg.distance.value,
      duration: leg.duration.text,
      durationValue: leg.duration.value,
      polyline: route.overview_polyline.points,
      bounds: route.bounds
    });
  } catch(err) {
    return createJsonResponse({ success: false, message: err.message });
  }
}

function createJsonResponse(d) { return ContentService.createTextOutput(JSON.stringify(d)).setMimeType(ContentService.MimeType.JSON); }

function generateRealPDF(o) {
  const businessName = SETTINGS.DEFAULT_BUSINESS_NAME;
  const orderId = o.idorden || o.id_pedido || o.id || "N/A";
  const date = o.fecha || new Date().toLocaleDateString();
  const client = o.cliente || o.nombreuser || o.username || "Consumidor Final";
  const items = o.items || [];
  const total = o.total || 0;
  const paymentMethod = o.metodo_pago || "Efectivo";

  let itemsHtml = "";
  items.forEach(item => {
    const itemTotal = (item.precio || 0) * (item.cantidad || 1);
    itemsHtml += `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">${item.nombre || item.producto || "Producto"}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: center;">${item.cantidad || 1}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">$${(item.precio || 0).toFixed(2)}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; text-align: right;">$${itemTotal.toFixed(2)}</td>
      </tr>
    `;
  });

  const html = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          body { font-family: 'Helvetica', sans-serif; color: #333; margin: 0; padding: 0; }
          .container { width: 100%; max-width: 800px; margin: auto; padding: 20px; }
          .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #E63946; padding-bottom: 20px; margin-bottom: 20px; }
          .business-info h1 { margin: 0; color: #E63946; font-size: 28px; }
          .order-info { text-align: right; }
          .client-info { margin-bottom: 30px; }
          .client-info h3 { margin-bottom: 5px; color: #555; }
          table { width: 100%; border-collapse: collapse; margin-bottom: 30px; }
          th { background-color: #f8f8f8; color: #333; text-align: left; padding: 12px; border-bottom: 2px solid #ddd; }
          .summary { text-align: right; }
          .summary-item { margin-bottom: 5px; font-size: 16px; }
          .total { font-size: 22px; font-weight: bold; color: #E63946; margin-top: 10px; border-top: 2px solid #eee; padding-top: 10px; }
          .footer { margin-top: 50px; text-align: center; font-size: 12px; color: #999; border-top: 1px solid #eee; padding-top: 20px; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <div class="business-info">
              <h1>${businessName}</h1>
              <p>Expertos en Sabor Sicario</p>
            </div>
            <div class="order-info">
              <h2>FACTURA</h2>
              <p><strong>Orden #:</strong> ${orderId}</p>
              <p><strong>Fecha:</strong> ${date}</p>
            </div>
          </div>

          <div class="client-info">
            <h3>Cliente:</h3>
            <p>${client}</p>
            <p><strong>Método de Pago:</strong> ${paymentMethod}</p>
          </div>

          <table>
            <thead>
              <tr>
                <th style="width: 50%;">Producto</th>
                <th style="text-align: center;">Cant.</th>
                <th style="text-align: right;">Precio</th>
                <th style="text-align: right;">Total</th>
              </tr>
            </thead>
            <tbody>
              ${itemsHtml || '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay productos en esta orden</td></tr>'}
            </tbody>
          </table>

          <div class="summary">
            <div class="summary-item">Subtotal: $${(total / 1.18).toFixed(2)}</div>
            <div class="summary-item">ITBIS (18%): $${(total - (total / 1.18)).toFixed(2)}</div>
            <div class="total">TOTAL: $${parseFloat(total).toFixed(2)}</div>
          </div>

          <div class="footer">
            <p>¡Gracias por su preferencia! Visítenos pronto.</p>
            <p>${new Date().getFullYear()} ${businessName} - San Juan de la Maguana, RD.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  const blob = HtmlService.createHtmlOutput(html).getBlob().getAs('application/pdf');
  blob.setName("Invoice_" + orderId + ".pdf");
  
  return createJsonResponse({
    success: true,
    pdfBase64: Utilities.base64Encode(blob.getBytes()),
    orderId: orderId
  });
}

/**
 * ─── Tratos abandonados (servidor) ───────────────────────────────────
 * Si el cliente pierde el pedido (app cerrada/reinicio sin reanudar), la
 * propuesta ORD-… queda en Propuesta/Aceptado y el rider espera para
 * siempre. Este trigger corre cada 5 minutos AUNQUE ningun app este
 * abierto: vencido el plazo (15 min desde la creacion, sufijo base36
 * del ID), archiva el trato en Tratos (cancelado si ya habia aceptado,
 * vencido si nunca respondio), notifica al rider y borra la propuesta
 * de Pedidos. Solo propuestas ORD-…: un PED formal nunca se toca.
 * Instalar UNA vez desde el editor: ejecutar crearTriggerTratosAbandonados_().
 */
var TRATO_ABANDONO_TTL_MS_ = 15 * 60 * 1000;

function crearTriggerTratosAbandonados_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'cancelarTratosAbandonados_') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('cancelarTratosAbandonados_').timeBased().everyMinutes(5).create();
  return 'Trigger creado: cancelarTratosAbandonados_ cada 5 minutos';
}

function _edadPropuestaMs_(idPedido, fechaVal, entradaVal) {
  var now = Date.now();
  var m = String(idPedido || '').trim().match(/^ORD-([0-9A-Za-z]+)$/i);
  if (m) {
    var ms = parseInt(m[1], 36);
    if (!isNaN(ms) && ms > 946684800000 && ms < now + 5 * 60 * 1000) return now - ms;
  }
  var d = null;
  if (fechaVal instanceof Date && entradaVal instanceof Date) {
    d = new Date(fechaVal.getFullYear(), fechaVal.getMonth(), fechaVal.getDate(),
      entradaVal.getHours(), entradaVal.getMinutes(), entradaVal.getSeconds());
  } else {
    var f = String(fechaVal || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (f) {
      var hh = 0, mm = 0, ss = 0;
      var h = String(entradaVal || '').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?$/i);
      if (h) {
        hh = parseInt(h[1], 10); mm = parseInt(h[2], 10); ss = parseInt(h[3] || '0', 10);
        var mer = String(h[4] || '').toLowerCase();
        if (mer.indexOf('p') === 0 && hh < 12) hh += 12;
        if (mer.indexOf('a') === 0 && hh === 12) hh = 0;
      }
      d = new Date(parseInt(f[3], 10), parseInt(f[2], 10) - 1, parseInt(f[1], 10), hh, mm, ss);
    }
  }
  return d && !isNaN(d.getTime()) && d.getTime() < now + 5 * 60 * 1000 ? now - d.getTime() : null;
}

function _archivarTratoServidor_(ss, pedRow, idPedido, finalEstado) {
  var tratos = ss.getSheetByName('Tratos') || ss.insertSheet('Tratos');
  var headers = tratos.getRange(1, 1, 1, Math.max(1, tratos.getLastColumn())).getValues()[0]
    .map(function (h) { return String(h || ''); });
  var lower = headers.map(function (h) { return h.toLowerCase().trim(); });
  var idPedCol = lower.indexOf('id_pedido');
  var idTratoCol = lower.indexOf('id_trato');
  var estadoCol = lower.indexOf('estado');
  var pedLower = {};
  Object.keys(pedRow || {}).forEach(function (k) { pedLower[String(k).toLowerCase().trim()] = pedRow[k]; });
  var values = headers.map(function (h) {
    var v = pedLower[String(h).toLowerCase().trim()];
    return v === undefined || v === null ? '' : v;
  });
  if (estadoCol !== -1) values[estadoCol] = finalEstado;
  if (idPedCol !== -1) values[idPedCol] = idPedido;
  if (idTratoCol !== -1) values[idTratoCol] = idPedido;

  var existingRow = -1;
  var lastRow = tratos.getLastRow();
  if (lastRow >= 2) {
    var vals = tratos.getRange(2, 1, lastRow - 1, headers.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      var cellPed = idPedCol !== -1 ? String(vals[i][idPedCol] || '') : '';
      var cellTrato = idTratoCol !== -1 ? String(vals[i][idTratoCol] || '') : '';
      if (cellPed.split('.')[0].trim() === idPedido || cellTrato.split('.')[0].trim() === idPedido) { existingRow = i + 2; break; }
    }
  }
  if (existingRow !== -1) tratos.getRange(existingRow, 1, 1, headers.length).setValues([values]);
  else tratos.appendRow(values);
}

/**
 * Espejo Supabase: la tabla pedidos vive primaria en Supabase, asi que
 * el trigger tambien borra la propuesta alli y actualiza/inserta el
 * trato. Requiere Script Properties SUPABASE_URL y SUPABASE_ANON_KEY
 * (accion SET_PROPERTY existente). Si faltan, solo limpia GAS y el
 * watchdog de la app termina el resto al abrir el rider.
 */
function _limpiarSupabasePropuesta_(pedRow, idPedido, finalEstado) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_URL');
  var key = props.getProperty('SUPABASE_ANON_KEY') || props.getProperty('SUPABASE_KEY');
  if (!url || !key) { console.warn('[TratosAbandonados] SUPABASE_URL/KEY no configuradas; se omite espejo'); return; }
  var headers = { 'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' };
  var del = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/pedidos?id_pedido=eq.' + encodeURIComponent(idPedido),
    { method: 'delete', headers: headers, muteHttpExceptions: true });
  if (del.getResponseCode() >= 400) console.warn('[TratosAbandonados] DELETE Supabase ' + idPedido + ' -> ' + del.getResponseCode());

  var patch = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/tratos?id_pedido=eq.' + encodeURIComponent(idPedido),
    { method: 'patch', headers: Object.assign({}, headers, { 'Prefer': 'return=representation' }),
      payload: JSON.stringify({ estado: finalEstado }), muteHttpExceptions: true });
  var patched = [];
  try { patched = JSON.parse(patch.getContentText() || '[]'); } catch (e) { patched = []; }
  if (!Array.isArray(patched) || patched.length === 0) {
    var lower = {};
    Object.keys(pedRow || {}).forEach(function (k) { lower[String(k).toLowerCase().trim().replace(/\?/g, '')] = pedRow[k]; });
    var payload = {
      id_pedido: idPedido, id_trato: idPedido, estado: finalEstado, id_pedido_formal: '',
      id_rider: lower.id_rider || '', cliente: lower.cliente || '', email: lower.email || '',
      total: lower.total || 0, fecha: String(lower.fecha || ''), entrada: String(lower.entrada || ''),
      tipo: lower.tipo || '', direccion: lower.direccion || '', metodo: lower.metodo || lower.método || '',
      notas: lower.notas || '', id_usuario: lower.id_usuario || ''
    };
    var ins = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/tratos',
      { method: 'post', headers: Object.assign({}, headers, { 'Prefer': 'return=minimal,resolution=merge-duplicates' }),
        payload: JSON.stringify(payload), muteHttpExceptions: true });
    if (ins.getResponseCode() >= 400) console.warn('[TratosAbandonados] INSERT trato Supabase ' + idPedido + ' -> ' + ins.getResponseCode() + ' ' + ins.getContentText());
  }
}

function cancelarTratosAbandonados_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var pedSheet = ss.getSheetByName('Pedidos');
  if (!pedSheet) return;
  var pedidos = resolveSheetData('Pedidos');
  // R2: si la propuesta tiene transferencia en espera de verificacion
  // del propietario, el TTL de abandono NO la toca: su confirmacion
  // depende del dueno, no del reloj.
  var enEsperaVerif = {};
  try {
    resolveSheetData('Transferencias').forEach(function (t) {
      var pid2 = String(t.ID_Pedido || t.id_pedido || '').split('.')[0].trim();
      var ev = String(t.Estado_Verif || t.estado_verif || '').toLowerCase();
      if (pid2 && ev === 'esperando') enEsperaVerif[pid2] = true;
    });
  } catch (e) {}

  var candidatas = [];
  pedidos.forEach(function (row, idx) {
    var id = String(row.ID_Pedido || row.id_pedido || '').trim();
    if (!/^ORD-/i.test(id)) return;
    if (enEsperaVerif[id.split('.')[0].trim()]) return;
    var st = String(row.Estado || row.estado || '').toLowerCase().trim();
    if (st !== 'propuesta' && st !== 'proposal' && st !== 'aceptado' && st !== 'accepted') return;
    var age = _edadPropuestaMs_(id, row.Fecha || row.fecha, row.Entrada || row.entrada);
    if (age == null || age <= TRATO_ABANDONO_TTL_MS_) return;
    candidatas.push({ row: row, rowNum: idx + 2, id: id.split('.')[0].trim(), st: st });
  });
  // De atras hacia adelante: deleteRow desplaza las filas siguientes.
  candidatas.sort(function (a, b) { return b.rowNum - a.rowNum; });
  candidatas.forEach(function (c) {
    try {
      var finalEstado = (c.st === 'aceptado' || c.st === 'accepted') ? 'cancelado' : 'vencido';
      _archivarTratoServidor_(ss, c.row, c.id, finalEstado);
      try {
        var copia = {};
        Object.keys(c.row).forEach(function (k) { copia[k] = c.row[k]; });
        copia.estado = 'cancelled';
        copia.ID_Pedido = c.id;
        notifyOrderStatusChange_(ss, copia, c.st, 'Pedidos');
      } catch (e) { console.warn('[TratosAbandonados] notificacion fallo: ' + e.message); }
      pedSheet.deleteRow(c.rowNum);
      try { _limpiarSupabasePropuesta_(c.row, c.id, finalEstado); } catch (e) { console.warn('[TratosAbandonados] espejo Supabase fallo: ' + e.message); }
      console.log('[TratosAbandonados] ' + c.id + ' archivado como ' + finalEstado + ' y removido de Pedidos');
    } catch (e) {
      console.error('[TratosAbandonados] fallo con ' + c.id + ': ' + e.message);
    }
  });
}

/**
 * ─── R2: verificación del propietario sobre la transferencia ────────
 * El cliente solo deja evidencia (Transferencias con Estado_Verif =
 * 'esperando'). Nada se formaliza hasta que el propietario ejecuta
 * VERIFY_TRANSFER aprobado: ahí recién se acuña el PED necesario,
 * se crea el pedido Pendiente visible, se notifica al cliente y se
 * marca la fila Pagado?=SI / Continuar?=SI. Rechazada: el pedido
 * jamás existe y el trato queda cancelado, sin premio por TTL.
 * Espejo Supabase (misma tabla) con la key de Script Properties.
 */
function _sbReq_(method, path, body) {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_URL');
  var key = props.getProperty('SUPABASE_ANON_KEY') || props.getProperty('SUPABASE_KEY');
  if (!url || !key) throw new Error('SUPABASE_URL/KEY no configuradas');
  var opts = {
    method: method,
    headers: { 'apikey': key, 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    muteHttpExceptions: true
  };
  if (body !== undefined) opts.payload = JSON.stringify(body);
  var resp = UrlFetchApp.fetch(url.replace(/\/$/, '') + '/rest/v1/' + path, opts);
  if (resp.getResponseCode() >= 400) throw new Error('Supabase ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 200));
  var txt = resp.getContentText();
  return txt ? JSON.parse(txt) : [];
}

function verificarTransferencia_(ss, body) {
  var orderId = String(body.orderId || '').trim();
  var approved = !!body.approved;
  if (!orderId) return { success: false, message: 'orderId requerido' };

  var sheet = ss.getSheetByName('Transferencias');
  if (!sheet) return { success: false, message: "Hoja 'Transferencias' no encontrada" };
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h || ''); });
  var lower = headers.map(function (h) { return String(h).toLowerCase(); });
  function col(name) { return lower.indexOf(String(name).toLowerCase()); }
  var cIdPedido = col('ID_Pedido');
  var cPagado = col('Pagado?');
  var cContinuar = col('Continuar?');
  var cEstado = col('Estado_Verif');

  var foundRow = -1;
  var found = null;
  if (sheet.getLastRow() >= 2 && cIdPedido !== -1) {
    var vals = sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).getValues();
    for (var i = 0; i < vals.length; i++) {
      if (String(vals[i][cIdPedido] || '').split('.')[0].trim() === orderId.split('.')[0].trim()) {
        foundRow = i + 2; found = vals[i]; break;
      }
    }
  }
  if (foundRow === -1) return { success: false, message: 'Transferencia no encontrada para ' + orderId };

  var estadoIdx = cEstado !== -1 ? cEstado : -1;
  var estadoActual = estadoIdx !== -1 ? String(found[estadoIdx] || '').toLowerCase() : '';
  if (estadoActual === 'aprobada' || estadoActual === 'rechazada') {
    return { success: false, message: 'Ya resuelta (' + estadoActual + '); no se puede reverificar' };
  }

  // 1) Fuente de items PRIMERO: la propuesta ORD-... en pedidos (GAS).
  //    Validar antes de marcar nada: si no hay propuesta, la fila de la
  //    transferencia NO se toca (queda pendiente tal cual estaba).
  var pedidosRows = resolveSheetData('Pedidos');
  var prop = null;
  for (var j = 0; j < pedidosRows.length; j++) {
    var pid = String(pedidosRows[j].ID_Pedido || pedidosRows[j].id_pedido || '').trim();
    if (pid.split('.')[0].trim() === orderId.split('.')[0].trim()) { prop = pedidosRows[j]; break; }
  }
  if (!prop) {
    return { success: false, message: 'Propuesta no encontrada; no se formaliza sin items' };
  }

  // 2) Ya formalizada (reintento o fila marcada tarde): no duplicar.
  var propId = String(prop.ID_Pedido || prop.id_pedido || '').trim();
  if (/^PED/i.test(propId)) {
    if (!approved) {
      return { success: false, message: 'Este pedido ya esta formalizado como ' + propId + '; no se puede rechazar' };
    }
    var rowF = sheet.getRange(foundRow, 1, 1, headers.length).getValues()[0];
    if (cPagado !== -1) rowF[cPagado] = 'SI';
    if (cContinuar !== -1) rowF[cContinuar] = 'SI';
    if (estadoIdx !== -1) rowF[estadoIdx] = 'aprobada';
    sheet.getRange(foundRow, 1, 1, headers.length).setValues([rowF]);
    return { success: true, approved: true, formalId: propId, message: 'Ya estaba formalizado como ' + propId };
  }

  // 3) Con propuesta valida: recien ahora marcar la fila (lo decidido).
  var row = sheet.getRange(foundRow, 1, 1, headers.length).getValues()[0];
  if (cPagado !== -1) row[cPagado] = approved ? 'SI' : 'NO';
  if (cContinuar !== -1) row[cContinuar] = approved ? 'SI' : 'NO';
  if (estadoIdx !== -1) row[estadoIdx] = approved ? 'aprobada' : 'rechazada';
  sheet.getRange(foundRow, 1, 1, headers.length).setValues([row]);

  if (!approved) {
    // Rechazada: el pedido NUNCA se crea; el trato queda cancelado.
    try { _archivarTratoServidor_(ss, prop, orderId, 'cancelado'); } catch (e) {}
    try { _sbReq_('PATCH', 'tratos?id_pedido=eq.' + encodeURIComponent(orderId), { estado: 'cancelado' }); } catch (e) {}
    try { _sbReq_('DELETE', 'pedidos?id_pedido=eq.' + encodeURIComponent(orderId)); } catch (e) {}
    return { success: true, approved: false, message: 'Transferencia rechazada; pedido no formalizado' };
  }

  // 3) Aprobada: recien ahora nace el codigo formal y el pedido visible.
  var pedSheet = ss.getSheetByName('Pedidos') || ss.insertSheet('Pedidos');
  var pedHeaders = pedSheet.getRange(1, 1, 1, pedSheet.getLastColumn()).getValues()[0]
    .map(function (h) { return String(h || ''); });
  var pedMax = 0;
  pedidosRows.forEach(function (r) {
    var id = String(r.ID_Pedido || r.id_pedido || '');
    var m = id.match(/^PED0*(\d+)$/i);
    if (m) pedMax = Math.max(pedMax, parseInt(m[1], 10));
  });
  var formalId = 'PED' + String(pedMax + 1).padStart(2, '0');

  var pLower = {};
  Object.keys(prop).forEach(function (k) { pLower[String(k).toLowerCase().trim()] = prop[k]; });
  var formal = pedHeaders.map(function (h) {
    var v = pLower[String(h).toLowerCase().trim()];
    return v === undefined || v === null ? '' : v;
  });
  var peLower = pedHeaders.map(function (h) { return String(h).toLowerCase(); });
  function setCol(map, name, value) {
    var idx = map.indexOf(String(name).toLowerCase());
    if (idx !== -1) formal[idx] = value;
    return formal;
  }
  setCol(peLower, 'ID_Pedido', formalId);
  setCol(peLower, 'Estado', 'Pendiente');
  setCol(peLower, 'Pagado?', 'SI');
  setCol(peLower, 'Ref_Pago', pLower.ref_pago || 'Voucher verificado');
  pedSheet.appendRow(formal);
  _archivarTratoServidor_(ss, prop, orderId, 'aceptado');
  // Alinear la fila del trato con el formal recien creado.
  try {
    var trSheet = ss.getSheetByName('Tratos');
    if (trSheet) {
      var tHeaders = trSheet.getRange(1, 1, 1, trSheet.getLastColumn()).getValues()[0];
      var tLower = tHeaders.map(function (h) { return String(h).toLowerCase(); });
      var tIdPed = tLower.indexOf('id_pedido');
      var tFormal = tLower.indexOf('id_pedido_formal');
      var tLast = trSheet.getLastRow();
      if (tLast >= 2 && tIdPed !== -1) {
        var tVals = trSheet.getRange(2, 1, tLast - 1, tHeaders.length).getValues();
        for (var k = 0; k < tVals.length; k++) {
          if (String(tVals[k][tIdPed] || '').split('.')[0].trim() === orderId.split('.')[0].trim()) {
            if (tFormal !== -1) tVals[k][tFormal] = formalId;
            trSheet.getRange(k + 2, 1, 1, tHeaders.length).setValues([tVals[k]]);
            break;
          }
        }
      }
    }
  } catch (e) { console.warn('[R2] alinear trato formal fallo: ' + e.message); }

  // 4) Espejo Supabase: crear el pedido formal y archivar la propuesta.
  try {
    var sbLower = {};
    Object.keys(prop).forEach(function (k) { sbLower[String(k).toLowerCase().trim()] = prop[k]; });
    var sbRow = {
      id_pedido: formalId,
      cliente: sbLower.cliente || '',
      pedido_items: sbLower.pedido_items || '',
      entrada: String(sbLower.entrada || ''), estado: 'Pendiente',
      direccion: sbLower.direccion || '', total: sbLower.total || 0,
      fecha: String(sbLower.fecha || ''), id_orden: orderId,
      id_usuario: sbLower.id_usuario || '', email: sbLower.email || '',
      id_rider: sbLower.id_rider || '', id_delivery: sbLower.id_delivery || '',
      id_repartidor: sbLower.id_repartidor || '', metodo: sbLower.metodo || 'Transferencia',
      ref_pago: sbLower.ref_pago || 'Voucher verificado',
      tipo: sbLower.tipo || 'Domicilio', envio: sbLower.envio || 0,
      costo_envio: sbLower.costo_envio || 0
    };
    _sbReq_('POST', 'pedidos', sbRow);
    _sbReq_('PATCH', 'tratos?id_pedido=eq.' + encodeURIComponent(orderId),
      { estado: 'aceptado', id_pedido_formal: formalId });
    _sbReq_('DELETE', 'pedidos?id_pedido=eq.' + encodeURIComponent(orderId));
  } catch (e) {
    console.warn('[R2] espejo Supabase fallo (GAS ya formalizo): ' + e.message);
  }

  // 5) Avisar al cliente que el pedido por fin quedo confirmado.
  try {
    var copia2 = {};
    Object.keys(prop).forEach(function (k) { copia2[k] = prop[k]; });
    copia2.estado = 'pending';
    copia2.ID_Pedido = formalId;
    notifyOrderStatusChange_(ss, copia2, 'aceptado', 'Pedidos');
  } catch (e) { console.warn('[R2] notificacion fallo: ' + e.message); }

  return { success: true, approved: true, formalId: formalId, message: 'Pedido formalizado como ' + formalId };
}
