// Edge Function: alerta de stock bajo a cuentas admin/owner cuando un
// insumo cruza de normal a bajo stock (UPDATE en public.almacen).
// Envía Expo Push a los tokens guardados en usuarios.pushtoken.
// Despliegue: ver supabase/EDGE-STOCK-ALERT.md (pendiente, no activo aun).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

const effMin = (v: unknown) => {
  const n = parseFloat(String(v ?? ''));
  return Number.isFinite(n) && n > 0 ? n : 10;
};

Deno.serve(async (req) => {
  try {
    const payload = await req.json().catch(() => ({}));
    const rec = payload?.record ?? {};
    const old = payload?.old_record ?? {};

    const prevStock = parseFloat(String(old?.cant_en_almacen ?? ''));
    const newStock = parseFloat(String(rec?.cant_en_almacen ?? ''));
    if (!Number.isFinite(prevStock) || !Number.isFinite(newStock)) {
      return new Response(JSON.stringify({ ok: true, skipped: 'sin valores comparables' }), { status: 200 });
    }

    const wasNormal = prevStock >= effMin(old?.stock_minimo);
    const nowLow = newStock < effMin(rec?.stock_minimo);
    if (!wasNormal || !nowLow) {
      return new Response(JSON.stringify({ ok: true, skipped: 'sin cruce normal->bajo' }), { status: 200 });
    }

    const usuariosRes = await fetch(
      `${SUPABASE_URL}/rest/v1/usuarios?select=pushtoken,usertype&or=(usertype.ilike.*admin*,usertype.ilike.*owner*,usertype.ilike.*administrador*)&pushtoken=not.is.null`,
      { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } }
    );
    const usuarios = await usuariosRes.json().catch(() => []);
    const tokens = (Array.isArray(usuarios) ? usuarios : [])
      .map((u: any) => String(u?.pushtoken || '').trim())
      .filter((t: string) => t.startsWith('ExponentPushToken['));

    if (!tokens.length) {
      return new Response(JSON.stringify({ ok: true, sent: 0, reason: 'sin tokens admin' }), { status: 200 });
    }

    const nombre = String(rec?.materia_prima || 'Insumo').trim();
    const body = tokens.map((to: string) => ({
      to,
      title: '⚠️ Stock bajo',
      body: `${nombre}: ${newStock} (mínimo ${effMin(rec?.stock_minimo)})`,
      sound: 'default',
      data: { type: 'stock_low', idmp: String(rec?.idmp || '') },
    }));

    const pushRes = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
    const pushJson = await pushRes.json().catch(() => ({}));

    return new Response(JSON.stringify({ ok: true, sent: tokens.length, push: pushJson }), { status: 200 });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e) }), { status: 500 });
  }
});
