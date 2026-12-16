// Edge Function: aviso de pedido nuevo a cuentas staff/admin/owner
// cuando la app esta cerrada (webhook INSERT en public.pedidos).
// El aviso al cliente y al rider por cambio de estado sigue en GAS
// (notifyOrderStatusChange_), que recibe el espejo de cada UPDATE.
// Despliegue: ver supabase/EDGE-ORDERS-ALERT.md (pendiente, no activo aun).

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

Deno.serve(async (req) => {
  try {
    const payload = await req.json().catch(() => ({}));
    const headers = { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` };

    // Actualizacion de estado -> avisar al cliente (app cerrada igual).
    if (payload?.type === 'UPDATE' && payload?.table === 'pedidos') {
      const recU = payload.record ?? {};
      const oldU = payload.old_record ?? {};
      const nuevo = String(recU?.estado || '').toLowerCase().trim();
      const viejo = String(oldU?.estado || '').toLowerCase().trim();
      const etiquetas: Record<string, string> = {
        pending: 'Recibido', pendiente: 'Recibido',
        preparing: 'En preparación', preparando: 'En preparación',
        ready: 'Listo', listo: 'Listo',
        on_the_way: 'En camino', 'en camino': 'En camino',
        delivered: 'Entregado', entregado: 'Entregado',
        completed: 'Entregado', cobrado: 'Entregado',
        accepted: 'Pedido aceptado', aceptado: 'Pedido aceptado',
        cancelled: 'Cancelado', cancelado: 'Cancelado', cancelado_cliente: 'Cancelado',
      };
      const etiqueta = etiquetas[nuevo];
      if (!etiqueta || nuevo === viejo) {
        return new Response(JSON.stringify({ ok: true, skipped: 'sin cambio notificable' }), { status: 200 });
      }
      let clientToken = '';
      const lookup = async (col: string, val: string) => {
        if (!val) return '';
        const r = await fetch(`${SUPABASE_URL}/rest/v1/usuarios?select=pushtoken&${col}=eq.${encodeURIComponent(val)}`, { headers });
        const rows = await r.json().catch(() => []);
        return Array.isArray(rows) && rows[0]?.pushtoken ? String(rows[0].pushtoken).trim() : '';
      };
      clientToken = await lookup('emailuser', String(recU?.email || '').trim().toLowerCase());
      if (!clientToken) clientToken = await lookup('id_user', String(recU?.id_usuario || '').trim());
      if (!clientToken.startsWith('ExponentPushToken[')) {
        return new Response(JSON.stringify({ ok: true, sent: 0, reason: 'cliente sin token Expo' }), { status: 200 });
      }
      const pushRes = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify([{
          to: clientToken,
          title: 'Actualización de tu pedido 🔔',
          body: `Pedido #${String(recU?.id_pedido || '')}: ${etiqueta}`,
          sound: 'default',
          data: { type: 'order_status', orderId: String(recU?.id_pedido || ''), estado: nuevo },
        }]),
      });
      const pushJson = await pushRes.json().catch(() => ({}));
      return new Response(JSON.stringify({ ok: true, sent: 1, push: pushJson }), { status: 200 });
    }

    if (payload?.type !== 'INSERT' || payload?.table !== 'pedidos') {
      return new Response(JSON.stringify({ ok: true, skipped: 'solo INSERT/UPDATE en pedidos' }), { status: 200 });
    }

    const rec = payload.record ?? {};
    const estado = String(rec?.estado || '').toLowerCase();
    if (estado.includes('propuesta') || estado.includes('proposal') || estado.includes('borrador')) {
      return new Response(JSON.stringify({ ok: true, skipped: 'propuesta/borrador' }), { status: 200 });
    }

    // Token de quien hizo el pedido (no se auto-avisa como staff)
    let placerToken = '';
    if (rec?.id_usuario) {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/usuarios?select=pushtoken&id_user=eq.${encodeURIComponent(String(rec.id_usuario))}`,
        { headers }
      );
      const rows = await r.json().catch(() => []);
      if (Array.isArray(rows) && rows[0]?.pushtoken) placerToken = String(rows[0].pushtoken).trim();
    }

    const staffRes = await fetch(
      `${SUPABASE_URL}/rest/v1/usuarios?select=pushtoken,usertype&or=(usertype.ilike.%admin%,usertype.ilike.%owner%,usertype.ilike.%administrador%,usertype.ilike.%empleado%,usertype.ilike.%staff%,usertype.ilike.%mesero%,usertype.ilike.%cocina%)&pushtoken=not.is.null`,
      { headers }
    );
    const staff = await staffRes.json().catch(() => []);
    const tokens = (Array.isArray(staff) ? staff : [])
      .map((u: any) => String(u?.pushtoken || '').trim())
      .filter((t: string) => t.startsWith('ExponentPushToken[') && t !== placerToken);

    if (!tokens.length) {
      return new Response(JSON.stringify({ ok: true, sent: 0, reason: 'sin tokens staff' }), { status: 200 });
    }

    const orderId = String(rec?.id_pedido || '');
    const body = tokens.map((to: string) => ({
      to,
      title: '¡Nuevo Pedido! 🔔',
      body: `El pedido #${orderId} acaba de ingresar.`,
      sound: 'default',
      data: { type: 'new_order', orderId },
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
