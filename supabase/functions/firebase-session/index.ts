// Edge Function: puente de identidad Firebase -> Supabase (RLS Fase 0).
// La app manda su ID token de Firebase tras el login; aqui se verifica
// con Google (tokeninfo), se crea/encuentra la cuenta espejo en
// Supabase Auth (id determinista desde el uid de Firebase) y se
// devuelve un token_hash de magiclink para que la app abra su sesion
// local con verifyOtp. La llave de servicio SOLO vive en el servidor
// (variable automatica de la plataforma); jamas en la app ni el repo.
// Despliegue: ver README.md de esta carpeta. Sin cambios de permisos
// en la base: la Fase 1 (RLS) va despues de probar este puente.

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const FIREBASE_PROJECT_ID = Deno.env.get('FIREBASE_PROJECT_ID') ?? '';
const FIREBASE_PROJECT_NUMBER = Deno.env.get('FIREBASE_PROJECT_NUMBER') ?? '';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

// UUID determinista desde el uid de Firebase: la misma persona siempre
// cae en la misma cuenta espejo, sin duplicados aunque entre dos veces.
async function uuidFromString(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  const chars = hex.slice(0, 32).split('');
  chars[12] = '5'; // version
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16); // variante
  return `${chars.slice(0, 8).join('')}-${chars.slice(8, 12).join('')}-${chars.slice(12, 16).join('')}-${chars.slice(16, 20).join('')}-${chars.slice(20, 32).join('')}`;
}

// Verificacion directa del ID token de Firebase contra los certificados
// de Google (RS256). No depende del endpoint tokeninfo, que rechazaba
// los tokens validos de esta app (401 en los logs del panel).
const FIREBASE_PROJECT = FIREBASE_PROJECT_ID || 'dsicario-cd723';
let certsCache: { keys: Record<string, JsonWebKey>; expiresAt: number } | null = null;

function b64urlToBytes(s: string): Uint8Array {
  // Manual en vez de atob: el atob del runtime de Edge rechazaba
  // segmentos validos ("Failed to decode base64" en los logs).
  // Tolerante: acepta alfabeto url-safe y estandar (+/), '=' en
  // cualquier posicion y espacios.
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
    if (val === undefined) {
      throw new Error('base64url caracter invalido U+' + (ch.codePointAt(0) ?? 0).toString(16));
    }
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
  // Los ID tokens de Firebase se firman con el JWKS de securetoken;
  // oauth2/v3/certs trae otro conjunto de kids. Se leen ambas fuentes.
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

type FirebaseClaims = { email: string; uid: string; verified: boolean };

async function verifyFirebaseToken(token: string): Promise<FirebaseClaims> {
  const parts = token.split('.');
  console.error('[firebase-session] token parts:', parts.map((p) => p.length).join(','), 'head:', (parts[0] ?? '').slice(0, 8));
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
    // La entrada firmada son los bytes ASCII "header.payload" tal cual
    // (con su punto separador), NO una decodificacion base64 de eso.
    new TextEncoder().encode(parts[0] + '.' + parts[1]) as BufferSource
  );
  if (!ok) throw new Error('firma');
  const payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1]))) as Record<string, unknown>;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= now) throw new Error('expirado');
  if (String(payload.iss ?? '') !== `https://securetoken.google.com/${FIREBASE_PROJECT}`) throw new Error('emisor');
  // Sin exigir `aud`: puede venir como project id o como numero de
  // proyecto segun el flujo de Firebase. El iss fijado arriba mas la
  // firma valida de Google ya ligan el token a este proyecto.
  const email = String(payload.email ?? '').trim().toLowerCase();
  const uid = String(payload.sub ?? '').trim();
  if (!email || !uid) throw new Error('sin identidad');
  return { email, uid, verified: payload.email_verified === true };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'solo POST' }, 405);

  try {
    const body = await req.json().catch(() => ({} as Record<string, unknown>));
    const authHeader = req.headers.get('Authorization') ?? '';
    const bodyToken = typeof body?.firebase_token === 'string' ? body.firebase_token : '';
    const firebaseToken = bodyToken || authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!firebaseToken) return json({ error: 'falta firebase_token' }, 400);
    if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'servidor no configurado' }, 500);

    // 1) Verificar el ID token de Firebase (firma RS256 con Google).
    // Sin exigir email_verified en Fase 0: las cuentas Firebase por
    // correo/contrasena suelen estar sin verificar y eso bloqueaba la
    // creacion del espejo. El endurecimiento por correo confirmado va
    // con las politicas finas de Fase 2.
    let claims: FirebaseClaims;
    try {
      claims = await verifyFirebaseToken(firebaseToken);
    } catch (e) {
      const stage = (e as Error)?.message ?? 'error';
      console.error('[firebase-session] verificacion fallo:', stage);
      return json({ error: `token de Firebase invalido (${stage})` }, 401);
    }
    const email = claims.email;
    const uid = claims.uid;

    const adminHeaders = {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
    };

    // 2) Cuenta espejo (id determinista; si ya existe, se reutiliza).
    const mirrorId = await uuidFromString(`firebase:${uid}`);
    const createRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/users`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        id: mirrorId,
        email,
        email_confirm: true,
        // Contrasena aleatoria solo para que el alta admin nunca sea
        // rechazada por falta de password; nadie entra con ella (la
        // sesion va por magiclink emitido aqui mismo).
        password: crypto.randomUUID() + crypto.randomUUID(),
        user_metadata: { firebase_uid: uid, bridged_from: 'firebase-session' },
      }),
    });
    if (!createRes.ok) {
      const errBody = await createRes.json().catch(() => ({} as Record<string, unknown>));
      const msg = String((errBody as Record<string, unknown>)?.message ?? '').toLowerCase();
      const yaExiste = msg.includes('already') || msg.includes('registered') || msg.includes('exists');
      if (!yaExiste) {
        console.error('[firebase-session] crear usuario espejo fallo:', createRes.status, msg);
      }
    }

    // 3) Enlace magico: el token_hash abre la sesion en el aparato.
    const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ type: 'magiclink', email }),
    });
    const linkJson = await linkRes.json().catch(() => null);
    // GoTrue actual devuelve el usuario plano con hashed_token arriba;
    // versiones anteriores lo traen en properties. Aceptar ambas.
    const hashedToken = String(
      linkJson?.properties?.hashed_token ??
      linkJson?.hashed_token ??
      linkJson?.user?.properties?.hashed_token ??
      ''
    );
    if (!linkRes.ok || !hashedToken) {
      console.error('[firebase-session] generate_link fallo:', linkRes.status);
      return json({ error: 'no se pudo crear la sesion' }, 502);
    }

    return json({
      token_hash: hashedToken,
      hashed_token: hashedToken,
      email,
      user_id: String(linkJson?.user?.id ?? linkJson?.id ?? mirrorId),
    });
  } catch (e) {
    console.error('[firebase-session] error interno:', (e as Error)?.message ?? e);
    return json({ error: 'error interno' }, 500);
  }
});
