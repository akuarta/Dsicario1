// Edge Function: verificacion de transferencias (R2) del lado del servidor.
// La app es solo monitor: aqui se decide y se escribe en las fuentes.
//  - Solo Owner/Admin (rol leido de usuarios por el email del token).
//  - Valida ANTES de mutar: sin propuesta con items no se toca nada.
//  - Aprobada: nace el PED formal (Supabase + espejo GAS), el trato
//    queda aceptado/ligado, la propuesta se borra y el cliente recibe
//    push de confirmacion. Idempotente si ya estaba formalizada.
//  - Rechazada: la transferencia queda rechazada, el trato cancelado
//    y la propuesta borrada. Jamas se formaliza sin verificacion.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const GAS_API_URL =
  Deno.env.get('GAS_API_URL') ??
  'https://script.google.com/macros/s/AKfycbyRC-Iu2QT1ZFQmYfwOPvAO_RIVuNo7TO_h3rcRtKa1eNX2aW8frhapjUN3ahD7chEh/exec';
const FIREBASE_PROJECT_ID = Deno.env.get('FIREBASE_PROJECT_ID') ?? '';
const FIREBASE_PROJECT_NUMBER = Deno.env.get('FIREBASE_PROJECT_NUMBER') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
const fail = (error: string, status = 200) => json({ success: false, error }, status);

// ── Verificacion del ID token de Firebase (firma RS256, certs de Google) ──
const FIREBASE_PROJECT = FIREBASE_PROJECT_ID || 'dsicario-cd723';
let certsCache: { keys: Record<string, JsonWebKey>; expiresAt: number } | null = null;

function b64urlToBytes(s: string): Uint8Array {
  const clean = s.replace(/\s+/g, '').replace(/=/g, '');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const lookup: Record<string, number> = {};
  for (let i = 0; i < alphabet.length; i++) lookup[alphabet[i]] = i;
  lookup['+'] = 62;
  lookup['/'] = 63;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    const val = lookup[ch];
    if (val === undefined) throw new Error('base64url caracter invalido U+' + (ch.codePointAt(0) ?? 0).toString(16));
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

async function getGoogleCerts(): Promise<Record<string, JsonWebKey>> {
  if (certsCache && certsCache.expiresAt > Date.now()) return certsCache.keys;
  const keys: Record<string, JsonWebKey> = {};
  let ttlMs = 3600000;
  const urls = [
    'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com',
    'https://www.googleapis.com/oauth2/v3/certs',
  ];
  for (const u of urls) {
    const res = await fetch(u).catch(() => null);
    if (!res?.ok) continue;
    const jwks = await res.json().catch(() => null);
    for (const k of (jwks?.keys ?? [])) { if (k?.kid) keys[k.kid] = k; }
    const cc = res.headers.get('cache-control') ?? '';
    const m = cc.match(/max-age=(\d+)/);
    if (m) ttlMs = Math.min(ttlMs, parseInt(m[1], 10) * 1000);
  }
  if (!Object.keys(keys).length) throw new Error('certs vacios');
  certsCache = { keys, expiresAt: Date.now() + ttlMs };
  return keys;
}

async function verifyFirebaseToken(token: string): Promise<{ email: string; uid: string }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('formato');
  const header = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[0]))) as Record<string, unknown>;
  const kid = String(header.kid ?? '');
  if (String(header.alg ?? '') !== 'RS256' || !kid) throw new Error('header');
  const certs = await getGoogleCerts();
  const jwk = certs[kid];
  if (!jwk) throw new Error('certificado no encontrado');
  const key = await crypto.subtle.importKey(
    'jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']
  );
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key,
    b64urlToBytes(parts[2]) as BufferSource,
    new TextEncoder().encode(parts[0] + '.' + parts[1]) as BufferSource
  );
  if (!ok) throw new Error('firma');
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as Record<string, unknown>;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new Error('expirado');
  if (String(payload.iss ?? '') !== `https://securetoken.google.com/${FIREBASE_PROJECT}`) throw new Error('emisor');
  const email = String(payload.email ?? '').trim().toLowerCase();
  const uid = String(payload.sub ?? '').trim();
  if (!email || !uid) throw new Error('sin identidad');
  return { email, uid };
}

// ── Helpers de datos ──
const sbHeaders = () => ({ apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' });

async function sbGet(path: string): Promise<unknown> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: sbHeaders() });
  return r.json().catch(() => null);
}
async function sbSend(method: string, path: string, body: unknown): Promise<{ status: number; json: unknown }> {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: { ...sbHeaders(), Prefer: 'return=representation' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => null);
  return { status: r.status, json: j };
}
async function gasGet(sheet: string): Promise<Record<string, unknown>[]> {
  const r = await fetch(`${GAS_API_URL}?sheet=${encodeURIComponent(sheet)}`, { redirect: 'follow' });
  const d = await r.json().catch(() => null);
  if (Array.isArray(d)) return d as Record<string, unknown>[];
  if (d && typeof d === 'object') {
    const hit = Object.entries(d as Record<string, unknown>).find(
      ([k, v]) => k.toLowerCase() === sheet.toLowerCase() && Array.isArray(v)
    );
    return (hit?.[1] as Record<string, unknown>[]) ?? [];
  }
  return [];
}
async function gasPost(payload: Record<string, unknown>): Promise<unknown> {
  const r = await fetch(GAS_API_URL, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload),
  });
  return r.json().catch(() => null);
}
const norm = (k: unknown) => String(k ?? '').toLowerCase().replace(/[_\s]/g, '');
const lowMap = (row: Record<string, unknown>) => {
  const m: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) m[norm(k)] = v;
  return m;
};
function setKey(row: Record<string, unknown>, name: string, value: unknown) {
  const k = Object.keys(row).find((x) => x.toLowerCase() === name.toLowerCase());
  if (k) row[k] = value;
}
const eqVal = (a: unknown, b: string) =>
  String(a ?? '').split('.')[0].trim().toLowerCase() === b.split('.')[0].trim().toLowerCase();

async function sbInsertPedido(row: Record<string, unknown>): Promise<{ ok: boolean; status: number }> {
  // Quitar columnas que Supabase aun no tenga (mismo criterio que la app).
  const body: Record<string, unknown> = { ...row };
  for (let i = 0; i < 20; i++) {
    const { status, json: j } = await sbSend('POST', 'pedidos', body);
    if (status >= 200 && status < 300) return { ok: true, status };
    const m = String((j as { message?: string })?.message ?? '').match(/'([^']+)' column/);
    if (m && m[1] in body) { delete body[m[1]]; continue; }
    return { ok: false, status };
  }
  return { ok: false, status: 500 };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ success: false, error: 'solo POST' }, 405);

  try {
    if (!SUPABASE_URL || !SERVICE_KEY) return fail('servidor no configurado', 500);
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const orderId = String(body?.orderId ?? '').split('.')[0].trim();
    const approved = body?.approved === true || body?.approved === 'true';
    if (!orderId) return fail('orderId requerido', 400);

    // Autorizacion del ejecutor: token Firebase + rol Owner/Admin en
    // usuarios (leido aqui, del servidor). La llave de servicio solo
    // la usan llamadas internas del sistema (pruebas/operacion).
    const authz = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    let isServiceCaller = authz === SERVICE_KEY;
    if (!isServiceCaller && authz.split('.').length === 3) {
      try {
        const p = JSON.parse(new TextDecoder().decode(b64urlToBytes(authz.split('.')[1]))) as Record<string, unknown>;
        isServiceCaller = p?.role === 'service_role';
      } catch { isServiceCaller = false; }
    }
    if (!isServiceCaller) {
      const fbToken = String(body?.firebase_token ?? body?.token ?? '');
      if (!fbToken) return fail('falta token de sesion', 401);
      let claims: { email: string; uid: string };
      try {
        claims = await verifyFirebaseToken(fbToken);
      } catch (e) {
        console.error('[verify-transfer] verificacion fallo:', (e as Error)?.message ?? e);
        return fail('token de Firebase invalido', 401);
      }
      const me = (await sbGet(
        `usuarios?select=usertype&emailuser=eq.${encodeURIComponent(claims.email)}&limit=1`
      )) as Record<string, unknown>[] | null;
      const rol = String(me?.[0]?.usertype ?? '').toLowerCase();
      if (!['owner', 'admin', 'administrador'].includes(rol)) {
        return fail('Solo Owner/Admin pueden verificar transferencias', 403);
      }
    }

    // 1) Transferencia en la hoja (fuente de la decision).
    const tRows = await gasGet('Transferencias');
    const trow = tRows.find((r) => eqVal(r.ID_Pedido ?? r.id_pedido, orderId));
    if (!trow) return fail('Transferencia no encontrada para ' + orderId);

    const markTransfer = async (pagadoV: string, continuarV: string, estadoV: string) => {
      const row: Record<string, unknown> = { ...trow };
      setKey(row, 'Pagado?', pagadoV);
      setKey(row, 'Continuar?', continuarV);
      setKey(row, 'Estado_Verif', estadoV);
      await gasPost({ action: 'UPSERT', sheet: 'Transferencias', idField: 'ID_Pedido', data: row }).catch(() => null);
    };

    // 2) ¿Ya formalizada? (idempotente: reparar marca, nunca duplicar)
    const sbByOrder = (await sbGet(
      `pedidos?select=id_pedido,id_orden&or=(id_pedido.eq.${encodeURIComponent(orderId)},id_orden.eq.${encodeURIComponent(orderId)})`
    )) as Record<string, unknown>[] | null;
    const existingFormal = (sbByOrder ?? []).find((r) => /^PED/i.test(String(r.id_pedido ?? '')));
    if (existingFormal) {
      const formalId = String(existingFormal.id_pedido);
      if (!approved) {
        return fail('Este pedido ya esta formalizado como ' + formalId + '; no se puede rechazar');
      }
      await markTransfer('SI', 'SI', 'aprobada');
      return json({ success: true, approved: true, formalId, already: true, message: 'Ya estaba formalizado como ' + formalId });
    }

    // 3) Propuesta con items: Supabase primero, espejo GAS despues.
    //    Sin propuesta NO se muta nada (la transferencia queda pendiente).
    const propSbRows = (await sbGet(
      `pedidos?select=*&id_pedido=eq.${encodeURIComponent(orderId)}&limit=1`
    )) as Record<string, unknown>[] | null;
    const propSb = Array.isArray(propSbRows) && propSbRows[0] ? propSbRows[0] : null;
    const gasPedRows = await gasGet('Pedidos');
    const propGas = gasPedRows.find((r) => eqVal(r.ID_Pedido ?? r.id_pedido, orderId)) ?? null;
    if (!propSb && !propGas) {
      if (!approved) {
        // Rechazo sin propuesta: igual queda constancia en el servidor
        // y la transferencia sale de pendientes (sin tocar ningun pedido).
        await markTransfer('RECHAZADO', 'NO', 'rechazada');
        await sbSend('PATCH', `tratos?id_pedido=eq.${encodeURIComponent(orderId)}`, { estado: 'cancelado' }).catch(() => null);
        return json({ success: true, approved: false, message: 'Transferencia rechazada; pedido no formalizado' });
      }
      return fail('Propuesta no encontrada; no se formaliza sin items');
    }
    const src = lowMap((propSb ?? propGas ?? {}) as Record<string, unknown>);

    const tratoCancelSb = async () => {
      await sbSend('PATCH', `tratos?id_pedido=eq.${encodeURIComponent(orderId)}`, { estado: 'cancelado' }).catch(() => null);
    };
    const tratoFormalSb = async (formalId: string) => {
      await sbSend('PATCH', `tratos?id_pedido=eq.${encodeURIComponent(orderId)}`, { estado: 'aceptado', id_pedido_formal: formalId }).catch(() => null);
    };
    const deleteProp = async () => {
      await sbSend('DELETE', `pedidos?id_pedido=eq.${encodeURIComponent(orderId)}`, {}).catch(() => null);
      await gasPost({ action: 'DELETE', sheet: 'Pedidos', idField: 'ID_Pedido', data: { ID_Pedido: orderId } }).catch(() => null);
    };

    if (!approved) {
      await markTransfer('RECHAZADO', 'NO', 'rechazada');
      await tratoCancelSb();
      await deleteProp();
      return json({ success: true, approved: false, message: 'Transferencia rechazada; pedido no formalizado' });
    }

    // 4) Aprobada: nace el PED formal (max en ambas fuentes).
    let pedMax = 0;
    const scanMax = (ids: unknown[]) => {
      for (const raw of ids) {
        const m = String(raw ?? '').match(/^PED0*(\d+)$/i);
        if (m) pedMax = Math.max(pedMax, parseInt(m[1], 10));
      }
    };
    scanMax(((await sbGet('pedidos?select=id_pedido')) as Record<string, unknown>[] | null ?? []).map((r) => r.id_pedido));
    scanMax(gasPedRows.map((r) => r.ID_Pedido ?? r.id_pedido));
    const formalId = 'PED' + String(pedMax + 1).padStart(2, '0');

    const SB_COLS = [
      'cliente', 'pedido_items', 'precio', 'entrada', 'direccion', 'area_actual', 'total', 'fecha',
      'salida', 'pagado', 'delivery', 'tiempo_estimado', 'completado', 'id_usuario', 'email',
      'id_rider', 'id_delivery', 'id_repartidor', 'whatsapp', 'metodo', 'notas', 'id_mesa',
      'pagado_2', 'devuelta', 'ref_pago', 'delivery_2', 'tipo', 'envio', 'costo_envio',
      'propina_monto', 'propina_pct', 'propina_para', 'id_mesero', 'inventario_descontado',
    ];
    const formalSb: Record<string, unknown> = { id_pedido: formalId, id_orden: orderId, estado: 'Pendiente' };
    for (const c of SB_COLS) {
      const v = src[norm(c)];
      if (v !== undefined && v !== null && v !== '') formalSb[c] = v;
    }
    if (!formalSb.pagado) formalSb.pagado = 'SI';
    if (!formalSb.pagado_2) formalSb.pagado_2 = 'SI';
    formalSb.fecha = formalSb.fecha || new Date().toLocaleDateString('es-DO');
    const ins = await sbInsertPedido(formalSb);
    if (!ins.ok) {
      console.error('[verify-transfer] crear formal en Supabase fallo:', ins.status);
      return fail('No se pudo crear el pedido formal en el servidor');
    }

    // Detalle: del JSON de la propuesta o de las filas GAS de detalle.
    try {
      const rawItems = String(src['pedidoitems'] ?? '');
      const parsed = rawItems.trim().startsWith('[') ? (JSON.parse(rawItems) as Record<string, unknown>[]) : [];
      const lines: { nombre: string; cantidad: string }[] = parsed.map((it) => ({
        nombre: String(it.nombre ?? it.name ?? 'Producto'),
        cantidad: String(it.cantidad ?? it.quantity ?? 1),
      }));
      if (!lines.length) {
        const detGas = await gasGet('pedido detalle');
        for (const d of detGas) {
          if (eqVal(d.ID_Pedido ?? d.id_pedido, orderId)) {
            lines.push({
              nombre: String(d.Pedido_Items ?? d.pedido_items ?? 'Producto'),
              cantidad: String(d.Cantidad ?? d.cantidad ?? 1),
            });
          }
        }
      }
      for (const ln of lines) {
        await sbSend('POST', 'pedido_detalle', {
          id_pedido: formalId, pedido_items: ln.nombre, cantidad: ln.cantidad, id_producto: '', estado: 'Pendiente',
        }).catch(() => null);
      }
    } catch (e) {
      console.error('[verify-transfer] detalle fallo (formal ya creado):', (e as Error)?.message ?? e);
    }

    // Espejo GAS del formal (mismos headers de la hoja).
    try {
      const tmpl = (gasPedRows[0] ?? {}) as Record<string, unknown>;
      const grow: Record<string, unknown> = {};
      for (const h of Object.keys(tmpl)) {
        const v = src[norm(h)];
        grow[h] = v === undefined || v === null ? '' : v;
      }
      setKey(grow, 'ID_Pedido', formalId);
      setKey(grow, 'ID_Orden', orderId);
      setKey(grow, 'Estado', 'Pendiente');
      setKey(grow, 'Pagado?', 'SI');
      await gasPost({ action: 'UPSERT', sheet: 'Pedidos', idField: 'ID_Pedido', data: grow });
    } catch (e) {
      console.error('[verify-transfer] espejo GAS fallo (SB ya formalizo):', (e as Error)?.message ?? e);
    }

    await markTransfer('SI', 'SI', 'aprobada');
    await tratoFormalSb(formalId);
    await deleteProp();

    // Aviso al cliente: pedido confirmado con su codigo formal.
    try {
      const clientEmail = String(src['email'] ?? '').trim().toLowerCase();
      const clientId = String(src['idusuario'] ?? '').trim();
      let clientToken = '';
      const look = async (col: string, val: string) => {
        if (!val) return '';
        const rows = (await sbGet(`usuarios?select=pushtoken&${col}=eq.${encodeURIComponent(val)}&limit=1`)) as Record<string, unknown>[] | null;
        return rows?.[0]?.pushtoken ? String(rows[0].pushtoken).trim() : '';
      };
      clientToken = await look('emailuser', clientEmail);
      if (!clientToken) clientToken = await look('id_user', clientId);
      if (clientToken.startsWith('ExponentPushToken[')) {
        await fetch('https://exp.host/--/api/v2/push/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify([{
            to: clientToken,
            title: 'Pedido confirmado ✅',
            body: `Tu pago fue verificado. Pedido #${formalId} confirmado y en preparación.`,
            sound: 'default',
            data: { type: 'order_confirmed', orderId: formalId },
          }]),
        });
      }
    } catch (e) {
      console.error('[verify-transfer] aviso al cliente fallo:', (e as Error)?.message ?? e);
    }

    return json({
      success: true, approved: true, formalId,
      message: 'Pedido formalizado como ' + formalId,
    });
  } catch (e) {
    console.error('[verify-transfer] error interno:', (e as Error)?.message ?? e);
    return fail('error interno', 500);
  }
});
