// useBackOpensDrawer — atrás web en pantallas raíz del Drawer.
//
// Comportamiento (solo Web): al enfocar la pantalla se empuja un
// estado centinela al historial. Al pulsar atrás del navegador, el
// popstate cae en la centinela: se revierte con forward() (la URL y
// la pantalla no cambian) y se abre el drawer. La navegación interna
// (stacks/pestañas) sigue intacta porque NO interceptamos su pop ni
// la URL: solo consumimos el pop de la centinela.
//
// Limitación de Chrome: sin interacción previa con la página, el
// primer atrás puede salir igual — no se hackea, es del navegador.
//
// Uso: solo en pantallas RAÍZ del drawer (MainTabs, Inventory).
// NO usar en pantallas internas de un stack (detalle, editar): ahí
// el atrás debe volver a la pantalla anterior normalmente.
import { useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { drawerNavRef } from '../utils/drawerNav';
import { navigationRef } from '../utils/navigationRef';
import { decideBackAction } from '../utils/backGuard';

export function useBackOpensDrawer() {
  const navigation = useNavigation();
  const suppressRef = useRef(false);
  const lastHandledRef = useRef(0);
  const lastExitPressRef = useRef(0);

  // La navegación del propio Drawer se registra en ProfileDrawerContent
  // (utils/drawerNav). Aquí solo decidimos: abrir con ella si existe.
  const openDrawer = useCallback(() => {
    const nav = drawerNavRef.current || navigation;
    if (typeof nav?.openDrawer === 'function') {
      nav.openDrawer();
      return true;
    }
    if (typeof navigation.getParent?.()?.openDrawer === 'function') {
      navigation.getParent().openDrawer();
      return true;
    }
    return false;
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;

      const sentinel = { __dsBackRoot: true };
      try { window.history.pushState(sentinel, '', window.location.href); } catch (e) {}

      const onPop = (e) => {
        if (suppressRef.current) { suppressRef.current = false; return; }
        // Solo interceptar el pop de NUESTRA centinela. Si el destino
        // es una entrada de React Navigation, dejarlo pasar intacto:
        // revertirlo con forward() deja la web en blanco.
        // (La interceptacion en captura corre ANTES que el listener de
        // RN porque document/window en fase capture van primero.)
        if (!e?.state || !e.state.__dsBackRoot) return;
        const now = Date.now();
        if (now - lastHandledRef.current < 300) return;
        lastHandledRef.current = now;
        const decision = decideBackAction({
          leaf: 'InicioTab',
          now,
          lastExitPress: lastExitPressRef.current,
        });
        suppressRef.current = true;
        e.stopPropagation?.();
        try { window.history.forward(); } catch (err) {}
        // Reponer la centinela para el próximo atrás.
        try { window.history.pushState(sentinel, '', window.location.href); } catch (err) {}
        if (decision.action === 'exit') {
          lastExitPressRef.current = 0;
          window.close();
          return;
        }
        if (decision.armExit) lastExitPressRef.current = now;
        openDrawer();
      };

      // Respaldo NO usado aqui: el hook de la pantalla de origen se
      // desmonta al salir de ella, asi que este listener no sobrevive
      // al pop. El respaldo persistente vive en AppNavigator
      // (useBackOpensDrawerGlobal). Se conserva el codigo por si se
      // quiere re-activarlo localmente.
      const onPopAfter = () => {
        setTimeout(() => {
          const nav = navigationRef.current;
          if (!nav) return;
          const root = nav.getState();
          let s = root?.routes?.[root.index ?? 0]?.state;
          let leaf = null;
          while (s) {
            const r = s.routes?.[s.index ?? 0];
            if (!r) break;
            leaf = r.name;
            s = r.state;
          }
          if (leaf === 'InicioTab') openDrawer();
        }, 80);
      };

      document.addEventListener('popstate', onPop, true);
      window.addEventListener('popstate', onPop, true);
      window.addEventListener('popstate', onPopAfter);
      return () => {
        document.removeEventListener('popstate', onPop, true);
        window.removeEventListener('popstate', onPop, true);
        window.removeEventListener('popstate', onPopAfter);
      };
    }, [openDrawer])
  );

  // Sin foco: nada que limpiar más allá de los listeners de arriba.
  useEffect(() => undefined, []);
}

export default useBackOpensDrawer;
