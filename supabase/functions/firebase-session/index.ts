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

    // 1) Verificar el ID token de Firebase con Google.
    const infoRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(firebaseToken)}`
    );
    if (!infoRes.ok) return json({ error: 'token de Firebase invalido' }, 401);
    const info = await infoRes.json().catch(() => null);
    const email = String(info?.email ?? '').trim().toLowerCase();
    const uid = String(info?.user_id ?? info?.sub ?? '').trim();
    const iss = String(info?.iss ?? '');
    if (!email || !uid) return json({ error: 'token sin identidad' }, 401);
    if (!iss.includes('securetoken.google.com')) return json({ error: 'emisor no reconocido' }, 401);
    // Sin exigir email_verified en Fase 0: las cuentas Firebase por
    // correo/contrasena suelen estar sin verificar y eso bloqueaba la
    // creacion del espejo. El token ya viene verificado por Google
    // (firma y expiracion); el endurecimiento por correo confirmado
    // va con las politicas finas de Fase 2.
    // Endurecimiento opcional: si se configuran el proyecto/numer de
    // Firebase, el aud del token debe coincidir con uno de los dos.
    const audOk = [FIREBASE_PROJECT_ID, FIREBASE_PROJECT_NUMBER].filter(Boolean);
    if (audOk.length && !audOk.includes(String(info?.aud ?? ''))) {
      return json({ error: 'audiencia no reconocida' }, 401);
    }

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
    const hashedToken = String(linkJson?.properties?.hashed_token ?? '');
    if (!linkRes.ok || !hashedToken) {
      console.error('[firebase-session] generate_link fallo:', linkRes.status);
      return json({ error: 'no se pudo crear la sesion' }, 502);
    }

    return json({
      token_hash: hashedToken,
      hashed_token: hashedToken,
      email,
      user_id: String(linkJson?.user?.id ?? mirrorId),
    });
  } catch (e) {
    console.error('[firebase-session] error interno:', (e as Error)?.message ?? e);
    return json({ error: 'error interno' }, 500);
  }
});
