// Navegacion del Drawer compartida: el contenido del drawer
// (ProfileDrawerContent) registra aqui su `navigation` (que si trae
// openDrawer/closeDrawer) para que el handler global de atras y
// cualquier pantalla puedan abrir/cerrar el menu sin importar la
// jerarquia Stack > Drawer > Tabs.
export const drawerNavRef = { current: null };
