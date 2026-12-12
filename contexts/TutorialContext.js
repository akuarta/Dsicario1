import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';
import { markTourSeen } from '../utils/tutorialStorage';

/**
 * Tour guiado (spotlight) de DSicario.
 *
 * Las pantallas registran sus anclas reales con registerTarget(id, ref).
 * El overlay mide el ref en vivo (nunca coordenadas fijas) y recorta un
 * hueco sobre el control. El estado del tour vive aqui para que cualquier
 * pantalla pueda abrirlo o cerrarlo.
 *
 * skipFromIndex: los clientes nuevos no pueden saltar hasta ver ese paso
 * (el propietario exige minimo los primeros 4 pasos).
 */

const noop = () => {};
const defaultMeasure = async () => null;

const defaultValue = {
  active: false,
  steps: [],
  index: 0,
  skipFromIndex: 0,
  registerTarget: noop,
  unregisterTarget: noop,
  registerAction: noop,
  unregisterAction: noop,
  runAction: () => false,
  interactionSeq: 0,
  interaction: { seq: 0, type: null, value: null },
  notifyInteraction: noop,
  startTour: noop,
  stopTour: noop,
  completeTour: noop,
  next: noop,
  prev: noop,
  measureTarget: defaultMeasure,
};

const TutorialContext = createContext(defaultValue);

export const TutorialProvider = ({ children }) => {
  const targets = useRef(new Map());
  const actions = useRef(new Map());
  const [active, setActive] = useState(false);
  const [steps, setSteps] = useState([]);
  const [index, setIndex] = useState(0);
  const [skipFromIndex, setSkipFromIndex] = useState(0);

  const registerTarget = useCallback((id, ref) => {
    if (!id) return;
    targets.current.set(id, ref);
  }, []);

  const unregisterTarget = useCallback((id) => {
    if (!id) return;
    targets.current.delete(id);
  }, []);

  // Acciones de pantalla para pasos del tour (abrir/cerrar el drawer,
  // etc.). Las registra la pantalla duena de la accion; el overlay solo
  // las invoca por id, sin conocer navegadores concretos.
  const registerAction = useCallback((id, fn) => {
    if (!id || typeof fn !== 'function') return;
    actions.current.set(id, fn);
  }, []);

  const unregisterAction = useCallback((id) => {
    if (!id) return;
    actions.current.delete(id);
  }, []);

  const runAction = useCallback((id) => {
    const fn = actions.current.get(id);
    if (!fn) return false;
    try {
      fn();
      return true;
    } catch {
      return false;
    }
  }, []);

  // Interaccion real del cliente con un control (pasos interactivos):
  // las pantallas llaman notifyInteraction(tipo, valor) al ejecutar la
  // accion y el overlay avanza solo si cumple el paso (p. ej. terminar
  // de escribir el producto buscado). Sin interaccion valida, no avanza.
  const [interaction, setInteraction] = useState({ seq: 0, type: null, value: null });
  const interactionSeq = interaction.seq;
  const notifyInteraction = useCallback((type = 'tap', value) => {
    setInteraction((prev) => ({ seq: prev.seq + 1, type, value }));
  }, []);

  const measureTarget = useCallback((id) => new Promise((resolve) => {
    const ref = targets.current.get(id);
    const node = ref?.current;
    if (!node) {
      resolve(null);
      return;
    }

    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const fromDomRect = () => {
      if (Platform.OS === 'web' && typeof node.getBoundingClientRect === 'function') {
        const r = node.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) {
          done({ x: r.left, y: r.top, width: r.width, height: r.height });
          return true;
        }
      }
      return false;
    };

    if (typeof node.measureInWindow === 'function') {
      try {
        node.measureInWindow((x, y, width, height) => {
          if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
            done({ x, y, width, height });
            return;
          }
          const dom = node._nativeTag ? null : node;
          if (Platform.OS === 'web' && typeof dom?.getBoundingClientRect === 'function') {
            const r = dom.getBoundingClientRect();
            if (r && r.width > 0) {
              done({ x: r.left, y: r.top, width: r.width, height: r.height });
              return;
            }
          }
          done(null);
        });
        // Si el nodo no responde (transición/oculto), no dejar el tour colgado.
        setTimeout(() => {
          if (!settled && !fromDomRect()) done(null);
        }, 320);
        return;
      } catch {
        // cae al fallback web
      }
    }

    if (fromDomRect()) return;
    done(null);
  }), []);

  const close = useCallback((markSeen) => {
    setActive(false);
    setSteps([]);
    setIndex(0);
    setSkipFromIndex(0);
    if (markSeen) markTourSeen();
  }, []);

  const startTour = useCallback((tourSteps, options = {}) => {
    if (!Array.isArray(tourSteps) || tourSteps.length === 0) return;
    setSteps(tourSteps);
    setIndex(0);
    setSkipFromIndex(Math.max(0, Number(options.skipFromIndex) || 0));
    setActive(true);
  }, []);

  // Saltar: cierra por esta sesión, pero NO marca como visto. Volverá
  // en la próxima apertura hasta completar el recorrido o agotar sesiones.
  const stopTour = useCallback(() => close(false), [close]);

  // Terminar el recorrido completo: ya no se vuelve a mostrar.
  const completeTour = useCallback(() => close(true), [close]);

  const next = useCallback(() => {
    if (index + 1 >= steps.length) {
      close(true);
      return;
    }
    setIndex(index + 1);
  }, [index, steps.length, close]);

  const prev = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1));
  }, []);

  const value = useMemo(() => ({
    active,
    steps,
    index,
    skipFromIndex,
    registerTarget,
    unregisterTarget,
    registerAction,
    unregisterAction,
    runAction,
    interactionSeq,
    interaction,
    notifyInteraction,
    startTour,
    stopTour,
    completeTour,
    next,
    prev,
    measureTarget,
  }), [
    active, steps, index, skipFromIndex,
    registerTarget, unregisterTarget, registerAction, unregisterAction, runAction,
    interactionSeq, interaction, notifyInteraction,
    startTour, stopTour,
    completeTour, next, prev, measureTarget,
  ]);

  return (
    <TutorialContext.Provider value={value}>
      {children}
    </TutorialContext.Provider>
  );
};

export const useTutorial = () => useContext(TutorialContext);
