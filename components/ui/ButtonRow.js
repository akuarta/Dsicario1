/**
 * Fila de botones con regla de simetría: envuelve a la siguiente
 * línea y centra siempre. Ver skill `dsicario-ui`.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/theme';

const ButtonRow = ({ children, style }) => (
  <View style={[styles.row, style]}>{children}</View>
);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.sm,
    width: '100%',
  },
});

export default ButtonRow;
