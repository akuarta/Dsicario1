/**
 * Skin de botones DSicario — REGLA DE BOTONES:
 * 1. Toda fila de botones va dentro de <ButtonRow> (envuelve y centra).
 *    NUNCA justifyContent:'space-between' con botones de texto: se salen
 *    de la pantalla en anchos pequeños.
 * 2. Anchos intrínsecos (sin width fijo de pantalla), flexShrink:1.
 * 3. Alturas táctiles: sm=38, md=44. El gap lo pone ButtonRow (8).
 * 4. Etiqueta corta, una línea, centrada. Icono opcional a la izquierda.
 * 5. Color semántico por acción: primary=principal, success=avanzar/
 *    recibir, warning=atención/recibo, error=cancelar/eliminar.
 * Ver skill `dsicario-ui` (.opencode/skills/dsicario-ui/SKILL.md).
 */
import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import { FontAwesome5, MaterialCommunityIcons } from '@expo/vector-icons';
import { useThemeMode } from '../../contexts/ThemeContext';
import { getThemeColors, spacing, typography, borders } from '../../theme/theme';
import CuttingKnifeLoader from './CuttingKnifeLoader';

const AppButton = ({
  title,
  icon,
  iconLib = 'fa5',
  onPress,
  variant = 'primary',
  solid = false,
  size = 'md',
  loading = false,
  disabled = false,
  style,
  textStyle,
}) => {
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const variantColors = {
    primary: colors.primary,
    success: colors.success,
    warning: colors.warning,
    error: colors.error,
    neutral: colors.text.secondary,
  };
  const color = variantColors[variant] || colors.primary;
  const textColor = solid ? '#FFFFFF' : color;
  const isSm = size === 'sm';

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={disabled || loading}
      activeOpacity={0.7}
      style={[
        styles.base,
        {
          minHeight: isSm ? 38 : 44,
          paddingHorizontal: isSm ? spacing.sm : spacing.md,
          borderRadius: borders.radius.md,
          backgroundColor: solid ? color : color + '15',
          borderColor: solid ? 'transparent' : color,
          opacity: disabled ? 0.55 : 1,
        },
        style,
      ]}
    >
      {loading ? (
        <CuttingKnifeLoader size={isSm ? 16 : 19} color={textColor} />
      ) : icon ? (
        iconLib === 'mci'
          ? <MaterialCommunityIcons name={icon} size={isSm ? 15 : 17} color={textColor} />
          : <FontAwesome5 name={icon} size={isSm ? 13 : 15} color={textColor} />
      ) : null}
      {!!title && (
        <Text
          numberOfLines={1}
          style={[
            styles.text,
            { color: textColor, fontSize: isSm ? typography.sizes.xs : typography.sizes.sm, fontWeight: typography.weights.bold },
            textStyle,
          ]}
        >
          {title}
        </Text>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
    borderWidth: 1,
    flexShrink: 1,
  },
  text: {
    textAlign: 'center',
    flexShrink: 1,
  },
});

export default AppButton;
