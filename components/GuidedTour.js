import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  Animated,
  Easing,
  useWindowDimensions,
} from 'react-native';
import Svg, { Defs, Mask, Rect } from 'react-native-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTutorial } from '../contexts/TutorialContext';
import { useCart } from '../contexts/AppContext';
import { navigateRoot } from '../utils/navigationRef';
import { useThemeMode } from '../contexts/ThemeContext';
import { getThemeColors, shadows } from '../theme/theme';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

const normalizeTourText = (s) => String(s || '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toLowerCase()
  .replace(/\s+/g, ' ');

/**
 * Overlay del tour: oscurece la app y deja un hueco sobre el control real
 * (medido en vivo). Alrededor dibuja ondas tipo radar/spotlight (varias
 * capsulas que se expanden y se apagan) para señalar cada boton.
 * No deja pasar toques fuera del tooltip para evitar clics accidentales.
 */
const GuidedTour = () => {
  const {
    active, steps, index, skipFromIndex,
    next, prev, stopTour, completeTour, measureTarget, runAction, interaction,
  } = useTutorial();
  const {
    businessInfo, cart = [], addToCart, removeFromCart, updateCartItemQuantity,
  } = useCart() || {};
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [rect, setRect] = useState(null);
  const [tooltipH, setTooltipH] = useState(0);
  const pulse = useRef(new Animated.Value(0)).current;

  // Pedido de demostracion LOCAL: un producto de ejemplo agregado solo en
  // el telefono para ensenar el carrito. Nunca viaja al servidor y se
  // quita al terminar/saltar el tour (el overlay bloquea toques, asi que
  // la cantidad no puede cambiar mientras dura el tour).
  const demoRef = useRef(null);
  const cartRef = useRef(cart);
  cartRef.current = cart || [];
  const cartFnsRef = useRef({});
  cartFnsRef.current = { addToCart, removeFromCart, updateCartItemQuantity };

  const tourCartSnapshotRef = useRef(null);

  const snapshotTourCart = () => {
    const map = {};
    (cartRef.current || []).forEach((i) => {
      if (i.cartItemId) map[i.cartItemId] = i.quantity || 0;
    });
    tourCartSnapshotRef.current = map;
  };

  const cleanupDemo = () => {
    const fns = cartFnsRef.current || {};
    const snap = tourCartSnapshotRef.current;
    if (snap) {
      (cartRef.current || []).forEach((item) => {
        if (!item.cartItemId) return;
        const before = snap[item.cartItemId] || 0;
        if (item.quantity === before) return;
        if (before > 0) fns.updateCartItemQuantity?.(item.cartItemId, before);
        else fns.removeFromCart?.(item.cartItemId);
      });
      tourCartSnapshotRef.current = null;
    }
    const demo = demoRef.current;
    if (!demo) return;
    demoRef.current = null;
    const item = (cartRef.current || []).find((i) => i.cartItemId === demo.cartItemId);
    if (!item) return;
    if (demo.beforeQty > 0) fns.updateCartItemQuantity?.(demo.cartItemId, demo.beforeQty);
    else fns.removeFromCart?.(demo.cartItemId);
  };

  const addDemo = (product) => {
    if (!product || demoRef.current) return;
    const prodId = product.id || product.ID_Producto || product.id_producto;
    if (!prodId) return;
    const cartItemId = `${prodId}_norm_`;
    const existing = (cartRef.current || []).find((i) => i.cartItemId === cartItemId);
    demoRef.current = { cartItemId, beforeQty: existing?.quantity || 0 };
    cartFnsRef.current.addToCart?.({ ...product, quantity: 1, orderNote: '' });
  };

  const prevActiveRef = useRef(false);
  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (active && !wasActive) {
      snapshotTourCart();
      // Nunca arrancar el tour con el drawer abierto (p. ej. estado
      // restaurado): taparia los controles de Inicio medidos.
      try { runAction('close-drawer'); } catch {}
      return;
    }
    if (active || !wasActive) return;
    cleanupDemo();
    try { runAction('close-drawer'); } catch {}
    // Salida por auto-salto/fallo tambien vuelve a Inicio: nunca dejar
    // al cliente atrapado en una pantalla del tour sin tarjeta visible.
    try {
      navigateRoot('Main', { screen: 'MainTabs', params: { screen: 'InicioTab' } });
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const step = active ? steps[index] : null;
  const total = steps.length;
  const isLast = index >= total - 1;
  const canSkip = index >= skipFromIndex;

  useEffect(() => {
    if (!active || !step?.target) {
      setRect(null);
      return;
    }
    let alive = true;
    let timer = null;
    setRect(null);
    setTooltipH(0);

    // Paso multitapantalla: navegar/actuar primero, medir despues.
    if (step.route) {
      try { navigateRoot(step.route.name, step.route.params); } catch {}
    }
    if (step.action) {
      try { runAction(step.action); } catch {}
    }
    if (step.demoProduct) {
      try { addDemo(step.demoProduct); } catch {}
    }

    const failStep = () => {
      // Objetivo desaparecido (estado vacio, otra pestana, permisos):
      // se salta el paso en vez de senalar una esquina vacia.
      if (index < steps.length - 1) next();
      else stopTour();
    };

    // Reintenta la medicion: la pantalla puede estar terminando de montar
    // (productos, carrusel, barra). Solo se salta si de verdad no aparece.
    const tryMeasure = async (attempt = 0) => {
      if (!alive) return;
      const r = await measureTarget(step.target);
      if (!alive) return;
      const inView = r && r.width >= 4 && r.height >= 4 && r.x > -80 && r.y > -80 && r.x < width && r.y < height;
      if (inView) {
        setRect(r);
        return;
      }
      if (attempt < 6) {
        timer = setTimeout(() => tryMeasure(attempt + 1), 280);
        return;
      }
      failStep();
    };

    const initialDelay = step.delay || (step.route || step.action ? 650 : 220);
    timer = setTimeout(() => tryMeasure(0), initialDelay);

    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
  }, [active, step, index, steps.length, measureTarget, next, stopTour, runAction, width, height]);

  useEffect(() => {
    if (!active || !rect) return;
    pulse.setValue(0);
    const loop = Animated.loop(
      Animated.timing(pulse, {
        toValue: 1,
        duration: 1700,
        easing: Easing.out(Easing.quad),
        useNativeDriver: false,
      })
    );
    loop.start();
    return () => {
      loop.stop();
      pulse.setValue(0);
    };
  }, [active, index, rect, pulse]);

  // Pasos interactivos: avanzan SOLO cuando el cliente ejecuta la
  // accion real (notifyInteraction desde la pantalla). Al cambiar de
  // paso se consume la secuencia actual para que la misma accion no
  // cuente dos veces seguidas.
  const handledSeqRef = useRef(0);
  useEffect(() => {
    handledSeqRef.current = interaction?.seq || 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index]);

  useEffect(() => {
    if (!active || !step?.interact) return;
    if (!interaction || interaction.seq === 0 || interaction.seq === handledSeqRef.current) return;
    if (step.expect) {
      const expected = normalizeTourText(step.expect);
      const typed = normalizeTourText(interaction.value);
      const matched = interaction.type === 'search'
        && typed.length >= 3
        && (typed === expected || typed.includes(expected));
      if (!matched) return;
    }
    handledSeqRef.current = interaction.seq;
    next();
  }, [interaction, active, step, next]);

  const txt = businessInfo?.texts || {};

  const hole = useMemo(() => {
    if (!rect) return null;
    const pad = 8;
    const x = Math.max(6, rect.x - pad);
    const y = Math.max(6, rect.y - pad);
    return {
      x,
      y,
      w: Math.max(0, Math.min(rect.width + pad * 2, width - x - 6)),
      h: Math.max(0, Math.min(rect.height + pad * 2, height - y - 6)),
    };
  }, [rect, width, height]);

  const goHome = () => {
    try {
      navigateRoot('Main', { screen: 'MainTabs', params: { screen: 'InicioTab' } });
    } catch {}
  };
  const handleSkip = () => {
    cleanupDemo();
    try { runAction('close-drawer'); } catch {}
    goHome();
    stopTour();
  };
  const handleDone = () => {
    cleanupDemo();
    try { runAction('close-drawer'); } catch {}
    goHome();
    completeTour();
  };

  if (!active || !step) return null;

  const tooltipW = Math.min(width - 32, 360);
  const estimatedH = tooltipH || 220;
  const safeTop = insets.top + 12;
  const safeBottom = height - insets.bottom - 12;

  let top;
  if (hole) {
    const below = hole.y + hole.h + 14;
    const above = hole.y - estimatedH - 14;
    if (below + estimatedH <= safeBottom) top = below;
    else if (above >= safeTop) top = above;
    else top = Math.max(safeTop, Math.min(below, safeBottom - estimatedH));
  } else {
    top = Math.max(safeTop, (height - estimatedH) / 2);
  }

  const left = hole
    ? Math.max(16, Math.min(hole.x + hole.w / 2 - tooltipW / 2, width - tooltipW - 16))
    : (width - tooltipW) / 2;

  // La tarjeta siempre dentro de la ventana (anti-bloqueo visual).
  const clampedTop = Math.max(safeTop, Math.min(top, Math.max(safeTop, safeBottom - estimatedH)));

  const rx = hole ? Math.min(20, hole.h / 2) : 0;

  // Onda animada: la capsula crece desde el borde del hueco hacia afuera.
  const waveX = hole ? pulse.interpolate({ inputRange: [0, 1], outputRange: [hole.x, hole.x - 34] }) : 0;
  const waveY = hole ? pulse.interpolate({ inputRange: [0, 1], outputRange: [hole.y, hole.y - 34] }) : 0;
  const waveW = hole ? pulse.interpolate({ inputRange: [0, 1], outputRange: [hole.w, hole.w + 68] }) : 0;
  const waveH = hole ? pulse.interpolate({ inputRange: [0, 1], outputRange: [hole.h, hole.h + 68] }) : 0;
  const waveOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] });

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      {step.interact && hole ? (
        <>
          <Pressable style={[styles.strip, { top: 0, left: 0, right: 0, height: hole.y }]} onPress={() => {}} accessible={false} />
          <Pressable style={[styles.strip, { top: hole.y + hole.h, left: 0, right: 0, bottom: 0 }]} onPress={() => {}} accessible={false} />
          <Pressable style={[styles.strip, { top: hole.y, left: 0, width: hole.x, height: hole.h }]} onPress={() => {}} accessible={false} />
          <Pressable style={[styles.strip, { top: hole.y, left: hole.x + hole.w, width: Math.max(0, width - hole.x - hole.w), height: hole.h }]} onPress={() => {}} accessible={false} />
        </>
      ) : (
        <Pressable style={StyleSheet.absoluteFill} onPress={() => {}} accessible={false} />
      )}

      <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <Mask id="dsicario-tour-hole">
            <Rect x={0} y={0} width={width} height={height} fill="#FFFFFF" />
            {hole ? (
              <Rect x={hole.x} y={hole.y} width={hole.w} height={hole.h} rx={rx} fill="#000000" />
            ) : null}
          </Mask>
        </Defs>

        <Rect
          x={0}
          y={0}
          width={width}
          height={height}
          fill="rgba(0,0,0,0.78)"
          mask="url(#dsicario-tour-hole)"
        />

        {/* Ondas radar: tres capsulas alrededor del control. */}
        {hole ? (
          <>
            {[10, 22, 34].map((grow, i) => (
              <Rect
                key={`echo-${i}`}
                x={hole.x - grow}
                y={hole.y - grow}
                width={hole.w + grow * 2}
                height={hole.h + grow * 2}
                rx={rx + grow}
                fill="none"
                stroke="#FFFFFF"
                strokeWidth={1.5}
                opacity={0.34 - i * 0.09}
              />
            ))}
            <AnimatedRect
              x={waveX}
              y={waveY}
              width={waveW}
              height={waveH}
              rx={rx + 6}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2}
              opacity={waveOpacity}
            />
            <Rect
              x={hole.x}
              y={hole.y}
              width={hole.w}
              height={hole.h}
              rx={rx}
              fill="none"
              stroke="#FFFFFF"
              strokeWidth={2}
            />
          </>
        ) : null}
      </Svg>

      <View
        style={[
          styles.tooltip,
          {
            left,
            top: clampedTop,
            width: tooltipW,
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h > 0 && Math.abs(h - tooltipH) > 1) setTooltipH(h);
        }}
      >
        <View style={styles.header}>
          <Text style={[styles.counter, { color: colors.primary }]}>
            {index + 1} / {total}
          </Text>
          {canSkip ? (
            <TouchableOpacity onPress={handleSkip} accessibilityRole="button" hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Text style={[styles.skip, { color: colors.text.secondary }]}>
                {txt.tourSkip || 'Saltar'}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={{ width: 44 }} />
          )}
        </View>

        <Text style={[styles.title, { color: colors.text.primary }]}>{step.title}</Text>
        <Text style={[styles.body, { color: colors.text.secondary }]}>{step.body}</Text>

        <View style={styles.dots}>
          {steps.map((s, i) => (
            <View
              key={s.target || i}
              style={[
                styles.dot,
                {
                  backgroundColor: i === index ? colors.primary : colors.border,
                  width: i === index ? 18 : 6,
                },
              ]}
            />
          ))}
        </View>

        <View style={styles.actions}>
          {index > 0 ? (
            <TouchableOpacity
              onPress={prev}
              style={[styles.backBtn, { borderColor: colors.border }]}
              accessibilityRole="button"
            >
              <Text style={[styles.backText, { color: colors.text.primary }]}>
                {txt.tourBack || 'Atrás'}
              </Text>
            </TouchableOpacity>
          ) : <View />}
          {step.interact ? (
            <Text style={[styles.interactHint, { color: colors.primary }]}>
              {txt.tourInteractHint || 'Toca el control iluminado para continuar'}
            </Text>
          ) : (
            <TouchableOpacity
              onPress={isLast ? handleDone : next}
              style={[styles.nextBtn, { backgroundColor: colors.primary }]}
              accessibilityRole="button"
            >
              <Text style={styles.nextText}>
                {isLast ? (txt.tourDone || 'Listo') : (txt.tourNext || 'Siguiente')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 99999,
    elevation: 99999,
  },
  strip: { position: 'absolute' },
  interactHint: { fontSize: 12, fontWeight: '800', textAlign: 'right', flexShrink: 1 },
  tooltip: {
    position: 'absolute',
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    ...shadows.large,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  counter: { fontSize: 12, fontWeight: '800', letterSpacing: 0.4 },
  skip: { fontSize: 12, fontWeight: '700' },
  title: { fontSize: 18, fontWeight: '900', marginBottom: 6 },
  body: { fontSize: 13, lineHeight: 19, marginBottom: 10 },
  dots: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 14 },
  dot: { height: 6, borderRadius: 3 },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  backBtn: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1 },
  backText: { fontSize: 13, fontWeight: '700' },
  nextBtn: { paddingVertical: 10, paddingHorizontal: 18, borderRadius: 10 },
  nextText: { color: '#FFF', fontSize: 13, fontWeight: '800' },
});

export default GuidedTour;
