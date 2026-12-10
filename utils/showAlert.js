import { Alert, Platform } from 'react-native';

/**
 * Muestra una alerta compatible con web y móvil.
 * @param {string} title - Título de la alerta.
 * @param {string} message - Mensaje de la alerta.
 * @param {Array|Function} [buttons] - Opcional. Botones para Alert.alert en móvil.
 *   También acepta una función suelta, que se trata como un único botón "Aceptar":
 *   alguns call sites la pasaban así y, como no es un array, en nativo no se
 *   renderizaba ningún botón y en web caía al `window.alert` sin acción posible
 *   (el usuario veía el aviso pero no tenía forma de continuar).
 */
export function showAlert(title, message, buttons) {
  if (typeof buttons === 'function') {
    const onPress = buttons;
    buttons = [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Aceptar', onPress },
    ];
  }

  if (Platform.OS === 'web') {
    if (buttons && buttons.length > 0) {
      const actionButtons = buttons.filter(b => b.style !== 'cancel');
      const cancelButton = buttons.find(b => b.style === 'cancel');

      if (typeof window !== 'undefined' && window.confirm) {
        if (actionButtons.length <= 1) {
          // Un solo camino de acción: sí/no clásico alcanza.
          const confirmButton = actionButtons[0];
          if (window.confirm(`${title}\n${message}`)) {
            if (confirmButton && confirmButton.onPress) {
              console.log('✅ [showAlert] Ejecutando:', confirmButton.text);
              confirmButton.onPress();
            }
          } else if (cancelButton && cancelButton.onPress) {
            cancelButton.onPress();
          }
        } else {
          // Varias acciones (p. ej. Solo local vs Mi cuenta): window.confirm
          // solo da sí/no y forzaba siempre la última, sin dejar elegir.
          // Pedir la elección numerada y ejecutar EXACTAMENTE la elegida.
          const lines = actionButtons.map((b, i) => `${i + 1}) ${b.text}`);
          const choice = window.prompt(
            `${title}\n${message}\n\nElige una opción (escribe el número):\n${lines.join('\n')}\n0) ${cancelButton ? cancelButton.text : 'Cancelar'}`,
            '0'
          );
          const idx = parseInt(String(choice ?? '0').trim(), 10);
          if (Number.isFinite(idx) && idx >= 1 && idx <= actionButtons.length) {
            const btn = actionButtons[idx - 1];
            console.log('✅ [showAlert] Ejecutando:', btn.text);
            if (btn.onPress) btn.onPress();
          } else if (cancelButton && cancelButton.onPress) {
            cancelButton.onPress();
          }
        }
      } else {
        // Fallback si por alguna razón no hay window.confirm (raro en web)
        console.warn('window.confirm no disponible');
        const confirmButton = actionButtons[actionButtons.length - 1];
        if (confirmButton && confirmButton.onPress) confirmButton.onPress();
      }
    } else {
      if (typeof window !== 'undefined' && window.alert) {
        window.alert(`${title}\n${message}`);
      }
    }
  } else {
    // En Nativo (Android/iOS) usamos Alert.alert siempre
    Alert.alert(title, message, buttons);
  }
}
