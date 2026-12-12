import { createNavigationContainerRef } from '@react-navigation/native';

// Referencia al NavigationContainer para que capas fuera del arbol de
// navegacion (overlay del tour) puedan navegar entre pantallas reales
// sin coordenadas ni hacks: es la navegacion normal de la app.
export const navigationRef = createNavigationContainerRef();

export function navigateRoot(name, params) {
  if (navigationRef.isReady()) {
    navigationRef.navigate(name, params);
  }
}
