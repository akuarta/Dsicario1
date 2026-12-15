# firebase-session — puente de identidad Firebase → Supabase (RLS Fase 0)

La app, tras el login de Firebase, envía su ID token a esta función.
La función lo verifica con Google, crea/encuentra la cuenta espejo en
Supabase Auth (id determinista desde el uid de Firebase: una persona,
una cuenta) y devuelve un `token_hash` de magiclink. La app lo canjea
con `verifyOtp` y guarda su sesión de Supabase en el aparato; desde
ahí `sbRequest` manda el JWT del usuario en vez de la anon key.

**Sin esta función desplegada la app sigue funcionando igual** (el
puente tolera fallos y continúa con la anon key). Nada de permisos de
base cambia en la Fase 0.

## Despliegue (una vez, del propietario)

La plataforma ya inyecta `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY`
en las funciones desplegadas: **no hay que crear secretos**. La llave
de servicio jamás va en la app ni en el repo.

Opción A — panel de Supabase:
1. Proyecto `jiwvsomdgdkmaaeivsjy` → **Edge Functions** → *Create a
   new function*, nombre `firebase-session`.
2. Pega el contenido de `index.ts` y pulsa **Deploy**.

Opción B — CLI (con sesión iniciada):
```bash
supabase functions deploy firebase-session --project-ref jiwvsomdgdkmaaeivsjy
```

Opcional (endurece la verificación de audiencia): variables
`FIREBASE_PROJECT_ID` y/o `FIREBASE_PROJECT_NUMBER` en la función.

## Prueba

1. Despliega la función.
2. Abre la app (web/Metro sirve) e inicia sesión.
3. En Supabase → **Authentication → Users** debe aparecer la cuenta
   espejo con el mismo correo (metadata `bridged_from: firebase-session`).
4. Repetir el login no crea otra cuenta (id determinista).

## Orden obligatorio (no romper)

1. **Fase 0 (esto):** puente funcionando en los aparatos.
2. Instalar la build que trae el puente en **todos** los aparatos.
3. **Fase 1:** correr el SQL de `supabase/RLS-PLAN.md` (activar RLS).
   Antes de tiempo, la app instalada se queda sin ver datos.
4. Verificar el checklist del plan y recién entonces Fase 2.
