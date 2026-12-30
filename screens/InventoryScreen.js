import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Platform,
  StatusBar,
  Modal,
  ScrollView,
  KeyboardAvoidingView,
  Alert
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FontAwesome5, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useThemeMode } from '../contexts/ThemeContext';
import AppButton from '../components/ui/AppButton';
import ButtonRow from '../components/ui/ButtonRow';
import TopLoadingBar from '../components/ui/TopLoadingBar';
import CuttingKnifeLoader from '../components/ui/CuttingKnifeLoader';
import { getThemeColors, spacing, typography, borders, shadows } from '../theme/theme';
import { showAlert } from '../utils/showAlert';
import { useBackOpensDrawer } from '../hooks/useBackOpensDrawer';
import GlassPanel from '../components/GlassPanel';
import { CameraView, useCameraPermissions } from 'expo-camera';
import {
  fetchAlmacen,
  updateAlmacenItem,
  addAlmacenItem,
  fetchRecetas,
  formatPrice,
  resolveUsoGroup,
  itemStockPool,
  normUsoKey,
  usoTokens,
  normalizeCount,
  buildPhysicalAdjustment,
  saveInventoryAdjustment,
  clearAllCache
} from '../utils/api';
import { useAuth } from '../contexts/AuthContext';
import { useUser } from '../contexts/UserContext';
import AccessDeniedScreen from '../components/AccessDeniedScreen';

const EMPAQUE_OPTIONS = ['Caja', 'Saco', 'Bolsa', 'Paquete', 'Galón', 'Cubeta', 'Bandeja', 'Fardo', 'Otro...'];
const MEDIDA_OPTIONS = ['und', 'kg', 'gr', 'oz', 'lb', 'ml', 'L', 'Otro...'];
const PORCION_OPTIONS = ['porción', 'unidad', 'gramo', 'ml', 'slice', 'onza', 'Otro...'];

const InventoryScreen = ({ navigation }) => {
  useBackOpensDrawer();
  const { darkMode } = useThemeMode();
  const colors = getThemeColors(darkMode);
  const { user } = useAuth();
  const { role } = useUser();
  const isAdmin = role?.toLowerCase() === 'admin' || role?.toLowerCase() === 'owner';

  // El gate de rol va DESPUES de todos los hooks: `role` se resuelve de forma
  // asincrona, y un return temprano hace que el numero de hooks cambie entre
  // renders -> "Rendered more hooks than during the previous render" (pantalla en blanco).
  const [inventory, setInventory] = useState([]);
  const [filteredInventory, setFilteredInventory] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [isAddModalVisible, setIsAddModalVisible] = useState(false);
  const [isRestockModalVisible, setIsRestockModalVisible] = useState(false);
  const [isEditModalVisible, setIsEditModalVisible] = useState(false);
  const [savingAction, setSavingAction] = useState(false);
  const [editData, setEditData] = useState({ stock: '', minimo: '', maximo: '', unidades: '', codigoBarras: '', categoria: 'Directo', uso: '' });
  const [countVisible, setCountVisible] = useState(false);
  const [countDraft, setCountDraft] = useState({});
  const [countSaving, setCountSaving] = useState(false);
  const [countProgress, setCountProgress] = useState('');
  const [scannerVisible, setScannerVisible] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [scanTarget, setScanTarget] = useState('search'); // search | assign | edit | new
  const [scanItemId, setScanItemId] = useState(null);
  const [manualBarcode, setManualBarcode] = useState('');
  const scannedRef = useRef(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [isRecipesDrawerVisible, setIsRecipesDrawerVisible] = useState(false);
  const [activePicker, setActivePicker] = useState(null);
  const [nameExists, setNameExists] = useState(false);
  const [customValue, setCustomValue] = useState('');
  const [isCustomValueActive, setIsCustomValueActive] = useState(false);
  
  const [recipes, setRecipes] = useState([]);
  const [restockData, setRestockData] = useState({
    cantidad: '1',
    precio: '0'
  });
  // Conteo físico al recibir compra: porciones que realmente hay
  // ANTES de sumar la compra nueva. Vacío = no se contó (flujo actual).
  const [conteoFisico, setConteoFisico] = useState('');
  
  // State para nueva materia prima
  const [newItem, setNewItem] = useState({
    nombre: '',
    tipoEmpaque: 'Caja',
    unidadesPorEmpaque: '1',
    cantidadEmpaque: '0',
    cantDeUnd: '0',
    porcionesPorUnidad: '1',
    tipoPorcion: 'porcion',
    tipoMedida: 'und',
    cantPorcion: '0',
    costoPorEmpaque: '0',
    costoUnitario: '0',
    cantEntrada: '0',
    cantSalida: '0',
    stockMinimo: '5',
    codigoBarras: '',
    categoria: 'Directo',
    uso: ''
  });

  // Botones del modal: enfoque al primer campo vacio y ayuda de calculo.
  const nombreRef = useRef(null);
  const cantEmpaqueRef = useRef(null);
  const costoEmpaqueRef = useRef(null);
  // Usos ya registrados (mismo uso = misma aplicacion aunque cambie
  // la marca/version): se ofrecen como sugerencia global al crear/editar.
  const usosExistentes = (() => {
    const m = new Map();
    for (const i of inventory) {
      for (const t of String(i.uso || '').split(/[,;]/).map(s => s.trim()).filter(Boolean)) {
        const k = normUsoKey(t);
        if (!m.has(k)) m.set(k, t);
      }
    }
    return [...m.values()];
  })();
  const focusPrimerCampoVacio = () => {
    if (!String(newItem.nombre || '').trim()) nombreRef.current?.focus();
    else if (!(parseFloat(newItem.cantidadEmpaque) > 0)) cantEmpaqueRef.current?.focus();
    else costoEmpaqueRef.current?.focus();
  };
  // Pie del desplegable de "Usado como": ＋ para agregar un uso nuevo
  // (queda aplicado a este insumo y, al guardar, global para el grupo).
  const agregarNuevoUso = () => {
    const v = String(customValue || '').trim();
    if (!v) return;
    const appendUso = (cur) => {
      const toks = String(cur || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
      if (!toks.some(t => normUsoKey(t) === normUsoKey(v))) toks.push(v);
      return toks.join(', ');
    };
    if (activePicker?.target === 'edit') setEditData(prev => ({ ...prev, uso: appendUso(prev.uso) }));
    else setNewItem(prev => ({ ...prev, uso: appendUso(prev.uso) }));
    setCustomValue('');
    // El picker queda abierto: se pueden marcar varios usos y cerrar con Listo.
  };
  // Casillas visibles de usos: cada uso es una pastilla con su ✕;
  // el botón ＋ abre el desplegable múltiple (con ＋ de uso nuevo al pie).
  const renderUsoChips = (target, dropdownStyle) => {
    const cur = target === 'edit' ? editData.uso : newItem.uso;
    const toks = String(cur || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
    const setUso = (v) => {
      if (target === 'edit') setEditData(prev => ({ ...prev, uso: v }));
      else setNewItem(prev => ({ ...prev, uso: v }));
    };
    return (
      <View>
        {toks.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
            {toks.map((t) => (
              <View key={t} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.primary + '22', borderWidth: 1, borderColor: colors.primary + '55', borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5, marginRight: 8, marginBottom: 6 }}>
                <Text style={{ color: colors.primary, fontSize: 12, fontWeight: '700' }}>{t}</Text>
                <TouchableOpacity onPress={() => setUso(toks.filter(x => normUsoKey(x) !== normUsoKey(t)).join(', '))} style={{ marginLeft: 6, padding: 2 }}>
                  <FontAwesome5 name="times" size={11} color={colors.primary} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}
        <TouchableOpacity
          style={dropdownStyle}
          onPress={() => { setCustomValue(''); setActivePicker({ field: 'uso', target, options: usosExistentes, title: 'Usado como' }); }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: colors.text.secondary }}>{toks.length ? '+ Agregar otro uso' : 'Seleccionar...'}</Text>
            <MaterialCommunityIcons name="chevron-down" size={18} color={colors.textSecondary} />
          </View>
        </TouchableOpacity>
      </View>
    );
  };

  const loadInventory = useCallback(async (showLoading = true) => {
    if (!isAdmin) return;
    if (showLoading) setIsLoading(true);
    try {
      const data = await fetchAlmacen();
      setInventory(data);
      setFilteredInventory(data);
    } catch (error) {
      console.error('Error loading inventory:', error);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadInventory();
    loadRecipes();
  }, [isAdmin]);

  const loadRecipes = async () => {
    if (!isAdmin) return;
    try {
      console.log('🌐 [API] Cargando recetas...');
      const data = await fetchRecetas();
      console.log(`📖 [API] Recetas recibidas: ${data.length} filas`);
      
      if (data.length > 0) {
        console.log('📋 [API] Primer fila de receta:', data[0]);
      }

      // Agrupar recetas por producto (usando 'productos terminados')
      const grouped = data.reduce((acc, curr) => {
        // 1. Buscar producto (con prioridad y luego búsqueda profunda)
        let prod = curr['productos terminados'] || curr['Producto'] || curr['producto'];
        
        if (!prod || prod === '') {
          // Búsqueda profunda: el primer string que no sea vacío y no sea el ID o la unidad
          const values = Object.values(curr);
          prod = values.find(v => 
            typeof v === 'string' && 
            v.trim() !== '' && 
            v !== curr['tipo de porcion'] && 
            v !== String(curr['IDrecetas'])
          ) || 'Desconocido';
        }

        if (!acc[prod]) acc[prod] = [];
        acc[prod].push(curr);
        return acc;
      }, {});
      
      const recipesArray = Object.entries(grouped).map(([name, ingredients]) => ({ name, ingredients }));
      console.log(`✅ [API] Recetas agrupadas: ${recipesArray.length} productos`);
      setRecipes(recipesArray);
    } catch (error) {
      console.error('❌ Error loading recipes:', error);
    }
  };

  useEffect(() => {
    const filtered = inventory.filter(item =>
      item.nombre?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      String(item.uso || '').toLowerCase().includes(searchTerm.toLowerCase())
    );
    setFilteredInventory(filtered);
  }, [searchTerm, inventory]);

  // Validar si el nombre ya existe
  useEffect(() => {
    if (newItem.nombre) {
      const exists = inventory.some(item =>
        normUsoKey(item.nombre) === normUsoKey(newItem.nombre) && normUsoKey(newItem.nombre) !== ''
      );
      setNameExists(exists);
    } else {
      setNameExists(false);
    }
  }, [newItem.nombre, inventory]);

  const onRefresh = () => {
    setIsRefreshing(true);
    loadInventory(false);
  };

  const handleAdjustStock = async (item, amount) => {
    try {
      const newStock = Math.max(0, item.stockActual + amount);
      console.log(`📦 [INVENTARIO] Ajustando stock de ${item.nombre}: ${item.stockActual} -> ${newStock}`);

      const result = await updateAlmacenItem(item.id, {
        'cant. en almacen': newStock
      });

      console.log('📦 [INVENTARIO] Respuesta API:', result);

      if (!result?.success) {
        showAlert('Error', 'No se pudo ajustar el stock.');
        return;
      }
      // Confirmado por el servidor: recién ahora se refleja en pantalla
      setInventory(prev => prev.map(a =>
        a.id === item.id ? { ...a, stockActual: newStock } : a
      ));
      if (selectedItem && selectedItem.id === item.id) {
        setSelectedItem(prev => ({ ...prev, stockActual: newStock }));
      }
    } catch (error) {
      console.error('Error adjusting stock:', error);
      showAlert('Error', 'No se pudo ajustar el stock.');
    }
  };

  // Comparar el codigo contra OTRA materia prima: el mismo escaner
  // sirve en crear, editar y asignar; si el codigo ya pertenece a
  // otro insumo se avisa y no se guarda duplicado.
  const dupBarcodeFor = (code, excludeId = null) => {
    const c = String(code || '').replace(/[\s-]/g, '').toLowerCase();
    if (!c) return null;
    return inventory.find(i =>
      (!excludeId || String(i.id) !== String(excludeId)) &&
      String(i.codigoBarras || '').replace(/[\s-]/g, '').toLowerCase() === c
    ) || null;
  };
  const dupNewBarcode = dupBarcodeFor(newItem.codigoBarras);
  const dupEditBarcode = dupBarcodeFor(editData.codigoBarras, selectedItem?.id);

  // Escaner de codigos de barras (expo-camera + entrada manual en web).
  // Modos: search = buscar la materia por su codigo; assign = guardar el
  // codigo escaneado en esa materia (servidor primero); edit/new = solo
  // rellenar el campo del formulario para guardarlo con el resto.
  const openScanner = async (target, itemId = null) => {
    // Cerrar primero el modal de origen: dos Modals visibles se tapan.
    if (target === 'edit') setIsEditModalVisible(false);
    if (target === 'new') setIsAddModalVisible(false);
    setScanTarget(target);
    setScanItemId(itemId);
    setTorchOn(false);
    setManualBarcode('');
    scannedRef.current = false;
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res?.granted) {
        showAlert('Cámara requerida', 'Permite el acceso a la cámara para escanear, o escribe el código manualmente en la siguiente pantalla.');
      }
    }
    setScannerVisible(true);
  };

  const applyScannedCode = async (rawCode) => {
    const code = String(rawCode || '').trim();
    if (!code || scannedRef.current) return;
    scannedRef.current = true;
    try {
      if (scanTarget === 'assign' && scanItemId) {
        const targetItem = inventory.find((i) => i.id === scanItemId);
        const dup = dupBarcodeFor(code, scanItemId);
        if (dup) {
          scannedRef.current = false;
          showAlert('Código duplicado', `Ese código ya pertenece a "${dup.nombre}". No se guardó.`);
          return;
        }
        const res = await updateAlmacenItem(scanItemId, { 'Codigo de barras': code });
        if (res?.success) {
          setInventory((prev) => prev.map((a) => (a.id === scanItemId ? { ...a, codigoBarras: code } : a)));
          setScannerVisible(false);
          showAlert('✅ Código guardado', `${targetItem?.nombre || 'Materia prima'}: ${code}`);
        } else {
          scannedRef.current = false;
          showAlert('Error', 'No se pudo guardar el código en el servidor.');
        }
        return;
      }
      if (scanTarget === 'edit') {
        setEditData((prev) => ({ ...prev, codigoBarras: code }));
        setScannerVisible(false);
        setIsEditModalVisible(true);
        return;
      }
      if (scanTarget === 'new') {
        setNewItem((prev) => ({ ...prev, codigoBarras: code }));
        setScannerVisible(false);
        setIsAddModalVisible(true);
        return;
      }
      const found = inventory.find((i) =>
        String(i.codigoBarras || '').trim().toLowerCase() === code.toLowerCase() ||
        String(i.id || '').trim().toLowerCase() === code.toLowerCase() ||
        String(i.nombre || '').trim().toLowerCase() === code.toLowerCase()
      );
      setScannerVisible(false);
      if (found) {
        setSelectedItem(found);
        setIsModalVisible(true);
      } else {
        showAlert('Código no encontrado', code, [
          { text: 'Cancelar', style: 'cancel' },
          { text: 'Crear insumo', onPress: () => { setNewItem((prev) => ({ ...prev, codigoBarras: code })); setIsAddModalVisible(true); } },
        ]);
      }
    } catch (e) {
      scannedRef.current = false;
      showAlert('Error', 'No se pudo procesar el código escaneado.');
    }
  };

  // Conteo fisico (hacer inventario): cargar cantidades contadas y
  // reiniciar el stock de cada materia solo tras exito del servidor.
  const openCountInventory = () => {
    const draft = {};
    inventory.forEach((i) => { draft[i.id] = String(i.stockActual ?? ''); });
    setCountDraft(draft);
    setCountProgress('');
    setCountVisible(true);
  };

  const handleApplyCount = async () => {
    const changed = [];
    for (const item of inventory) {
      const raw = String(countDraft[item.id] ?? '').trim();
      const val = parseFloat(raw);
      if (raw === '' || Number.isNaN(val) || val < 0) {
        showAlert('Error', `Cantidad inválida en "${item.nombre}".`);
        return;
      }
      if (val !== item.stockActual) changed.push({ item, val });
    }
    if (changed.length === 0) {
      setCountVisible(false);
      return;
    }
    setCountSaving(true);
    let ok = 0;
    const failed = [];
    for (let idx = 0; idx < changed.length; idx++) {
      const { item, val } = changed[idx];
      setCountProgress(`Guardando ${idx + 1}/${changed.length}: ${item.nombre}…`);
      try {
        const res = await updateAlmacenItem(item.id, {
          'cant. en almacen': val,
          'Coste total': val * (parseFloat(item.costoUnitario) || 0),
        });
        if (res?.success) {
          ok++;
          setInventory((prev) => prev.map((a) => (a.id === item.id ? { ...a, stockActual: val } : a)));
        } else {
          failed.push(item.nombre);
        }
      } catch (e) {
        failed.push(item.nombre);
      }
    }
    setCountSaving(false);
    setCountProgress('');
    if (failed.length === 0) {
      setCountVisible(false);
      showAlert('✅ Inventario actualizado', `Se reiniciaron ${ok} cantidades.`);
      loadInventory(false);
    } else {
      showAlert('Guardado parcial', `Guardados ${ok}. Fallaron: ${failed.slice(0, 5).join(', ')}`);
      loadInventory(false);
    }
  };

  const handleAddMaterial = async () => {
    if (!newItem.nombre) return;
    const dupName = inventory.some(i => normUsoKey(i.nombre) !== '' && normUsoKey(i.nombre) === normUsoKey(newItem.nombre));
    if (dupName) {
      showAlert('Nombre duplicado', `Ya existe una materia prima llamada "${newItem.nombre}". Usa Editar stock para actualizarla en vez de crear otra.`);
      return;
    }
    const dupNew = dupBarcodeFor(newItem.codigoBarras);
    if (dupNew) {
      showAlert('Código duplicado', `Ese código ya pertenece a "${dupNew.nombre}".`);
      return;
    }
    setSavingAction(true);
    try {
      console.log('📦 [INVENTARIO] Añadiendo nueva materia prima:', newItem);
      
      const payload = {
        'Materia prima': newItem.nombre,
        'Tipo de empaque': newItem.tipoEmpaque,
        'Cant. de empaque': parseFloat(newItem.cantidadEmpaque) || 0,
        'Und. x empaque': parseFloat(newItem.unidadesPorEmpaque) || 0,
        'Costo empaque': parseFloat(newItem.costoPorEmpaque) || 0,
        'cant. de und.': parseFloat(newItem.cantDeUnd) || 0,
        'cant. en almacen': parseFloat(newItem.cantDeUnd) || 0,
        'cant. entrada': parseFloat(newItem.cantEntrada) || 0,
        'cant. de salida': parseFloat(newItem.cantSalida) || 0,
        'Porcion x und': parseFloat(newItem.porcionesPorUnidad) || 0,
        'Porcion': newItem.tipoPorcion,
        'Tipo medida': newItem.tipoMedida,
        'cant. porcion': parseFloat(newItem.cantPorcion) || 0,
        'Coste unitario': parseFloat(newItem.costoUnitario) || 0,
        'Coste total': (parseFloat(newItem.cantidadEmpaque) || 0) * (parseFloat(newItem.costoPorEmpaque) || 0),
        'Stock minimo': parseFloat(newItem.stockMinimo) || 5,
        'Codigo de barras': String(newItem.codigoBarras || '').trim(),
        'Categoria': newItem.categoria || 'Directo',
        'Uso': String(newItem.uso || '').trim()
      };

      const newId = `MP${Date.now().toString().slice(-6)}`;
      
      const result = await updateAlmacenItem(newId, payload);
      
      if (result.success) {
        setIsAddModalVisible(false);
        setNewItem({
          nombre: '',
          tipoEmpaque: 'Caja',
          unidadesPorEmpaque: '1',
          cantidadEmpaque: '0',
          cantDeUnd: '0',
          porcionesPorUnidad: '1',
          tipoPorcion: 'porcion',
          tipoMedida: 'und',
          cantPorcion: '0',
          costoPorEmpaque: '0',
          costoUnitario: '0',
          cantEntrada: '0',
          cantSalida: '0',
          stockMinimo: '5',
          codigoBarras: '',
          categoria: 'Directo',
          uso: ''
        });
        loadInventory();
      }
    } catch (error) {
      console.error('Error adding material:', error);
    } finally {
      setSavingAction(false);
    }
  };

  const handleRestock = async () => {
    if (!selectedItem || !restockData.cantidad) return;
    const conteo = conteoFisico.trim() === '' ? null : normalizeCount(conteoFisico);
    if (conteoFisico.trim() !== '' && conteo === null) {
      showAlert('Conteo inválido', 'Escribe cuántas porciones hay físicamente (número mayor o igual a 0).');
      return;
    }
    setSavingAction(true);
    try {
      // 1) Ajuste de conteo PRIMERO (servidor manda): si hay diferencia
      // contra el sistema, se registra la auditoría y se corrige el
      // stock a lo físico antes de sumar la compra. La UI solo refleja
      // el cambio tras respuesta exitosa del servidor.
      let systemPorcionesBase = selectedItem.cantidadPorciones || 0;
      if (conteo !== null) {
        const ajuste = buildPhysicalAdjustment({
          item: selectedItem,
          physicalPorciones: conteo,
          systemPorciones: systemPorcionesBase,
        });
        if (ajuste) {
          const medBase = parseFloat(selectedItem.porcionesPorUnidad) || 1;
          const ajusteRes = await saveInventoryAdjustment(ajuste);
          if (!ajusteRes?.success) {
            showAlert('Error', 'No se pudo registrar el ajuste de conteo en el servidor. La compra no se aplicó.');
            return;
          }
          const stockRes = await updateAlmacenItem(selectedItem.id, {
            'cant. porcion': ajuste.fisico,
            'cant. de und.': Math.floor(ajuste.fisico / medBase),
            'cant. en almacen': Math.floor(ajuste.fisico / medBase / (parseFloat(selectedItem.unidadesPorEmpaque) || 1)),
          });
          if (!stockRes?.success) {
            showAlert('Error', 'El ajuste quedó registrado, pero no se pudo corregir el stock. Revisa Inventario antes de seguir.');
            return;
          }
          systemPorcionesBase = ajuste.fisico;
          setInventory((prev) => prev.map((a) => (a.id === selectedItem.id ? { ...a, cantidadPorciones: ajuste.fisico } : a)));
        }
      }

      // 2) Compra recibida. Sin conteo: cálculo idéntico al histórico
      // (stockActual + cantidad), para no cambiar nada en ese flujo.
      // Con conteo: suma sobre la base ya ajustada a lo físico.
      const addedQty = parseFloat(restockData.cantidad);
      const newPrice = parseFloat(restockData.precio);
      const medBase = parseFloat(selectedItem.unidadesPorEmpaque) || 1;
      const porcBase = parseFloat(selectedItem.porcionesPorUnidad) || 1;
      const payload = conteo !== null
        ? {
            'cant. en almacen': Math.floor(systemPorcionesBase / porcBase / medBase) + addedQty,
            'cant. entrada': (selectedItem.entradas || 0) + addedQty,
            'Coste unitario': newPrice,
            'cant. de und.': Math.floor(systemPorcionesBase / porcBase) + addedQty * medBase,
            'cant. porcion': systemPorcionesBase + addedQty * medBase * porcBase,
          }
        : {
            'cant. en almacen': selectedItem.stockActual + addedQty,
            'cant. entrada': (selectedItem.entradas || 0) + addedQty,
            'Coste unitario': newPrice,
            'cant. de und.': (selectedItem.cantidadUnidades || 0) + addedQty * medBase,
            'cant. porcion': (selectedItem.cantidadPorciones || 0) + addedQty * medBase * porcBase,
          };
      const result = await updateAlmacenItem(selectedItem.id, payload);
      if (result.success) {
        setConteoFisico('');
        setIsRestockModalVisible(false);
        loadInventory();
      } else {
        showAlert('Error', 'No se pudo guardar la compra en el servidor.');
      }
    } catch (error) {
      console.error('Error restocking:', error);
      showAlert('Error', 'No se pudo completar la recepción.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleEditStock = async () => {
    if (!selectedItem) return;
    const stockVal = parseFloat(editData.stock);
    if (Number.isNaN(stockVal) || stockVal < 0) {
      showAlert('Error', 'Ingresa un stock válido.');
      return;
    }
    const dupEdit = dupBarcodeFor(editData.codigoBarras, selectedItem.id);
    if (dupEdit) {
      showAlert('Código duplicado', `Ese código ya pertenece a "${dupEdit.nombre}".`);
      return;
    }
    setSavingAction(true);
    try {
      const updPayload = {
        'cant. en almacen': stockVal,
        'Stock minimo': parseFloat(editData.minimo) || 0,
        'Stock maximo': parseFloat(editData.maximo) || 0,
        'Coste total': stockVal * (parseFloat(selectedItem.costoUnitario) || 0),
        'Codigo de barras': String(editData.codigoBarras || '').trim(),
        'Categoria': editData.categoria || 'Directo',
        'Uso': String(editData.uso || '').trim(),
      };
      const undVal = parseFloat(editData.unidades);
      if (!Number.isNaN(undVal) && String(editData.unidades).trim() !== '') {
        updPayload['cant. de und.'] = undVal;
        updPayload['cant. porcion'] = undVal * (parseFloat(selectedItem.porcionesPorUnidad) || 1);
      }
      const result = await updateAlmacenItem(selectedItem.id, updPayload);
      if (result?.success) {
        // Reflejar al instante en pantalla Y recargar fresco del
        // servidor: sin esto, la cache vieja tapa el cambio al recargar
        // y parece que la edicion no se guardo.
        const minVal = parseFloat(editData.minimo) || 0;
        const maxVal = parseFloat(editData.maximo) || 0;
        const undValOpt = parseFloat(editData.unidades);
        const undUpdate = (!Number.isNaN(undValOpt) && String(editData.unidades).trim() !== '') ? { cantidadUnidades: undValOpt, cantidadPorciones: undVal * (parseFloat(selectedItem.porcionesPorUnidad) || 1) } : {};
        setInventory(prev => prev.map(a => a.id === selectedItem.id ? { ...a, stockActual: stockVal, stockMinimo: minVal, stockMaximo: maxVal, codigoBarras: String(editData.codigoBarras || '').trim(), categoria: editData.categoria || 'Directo', uso: String(editData.uso || '').trim(), ...undUpdate } : a));
        setSelectedItem(prev => (prev ? { ...prev, stockActual: stockVal, stockMinimo: minVal, stockMaximo: maxVal, codigoBarras: String(editData.codigoBarras || '').trim(), categoria: editData.categoria || 'Directo', uso: String(editData.uso || '').trim(), ...undUpdate } : prev));
        setIsEditModalVisible(false);
        await clearAllCache().catch(() => {});
        loadInventory(false);
      } else {
        showAlert('Error', 'No se pudo guardar el stock.');
      }
    } catch (e) {
      showAlert('Error', 'No se pudo guardar el stock.');
    } finally {
      setSavingAction(false);
    }
  };

  // Unidades maximas producibles de una receta segun el stock de sus
  // ingredientes en Almacen (porciones si hay, si no unidades).
  const getRecipeMaxUnits = (recipe) => {
    let min = Infinity;
    for (const ing of recipe.ingredients || []) {
      const ingName = String(ing['ingrediente'] || ing['Ingrediente'] || '').trim().toLowerCase();
      const qty = parseFloat(ing['cant. pocion'] || ing['Cantidad'] || ing['cantidad']) || 0;
      if (!ingName || qty <= 0) continue;
      const grupo = resolveUsoGroup(inventory, ingName);
      if (!grupo.length) return null;
      const avail = grupo.reduce((s, a) => s + itemStockPool(a), 0);
      const units = Math.floor(avail / qty);
      if (units < min) min = units;
    }
    return min === Infinity ? null : min;
  };

  const renderItem = ({ item }) => {
    const minStock = item.stockMinimo > 0 ? item.stockMinimo : 10;
    const isLowStock = item.stockActual < minStock;
    const isOverStock = item.stockMaximo > 0 && item.stockActual > item.stockMaximo;
    const progressMax = item.stockMaximo > 0 ? item.stockMaximo : minStock * 2;
    
    return (
      <View style={{ marginBottom: spacing.md }}>
        <GlassPanel style={styles.card}>
          <TouchableOpacity 
            activeOpacity={0.7}
            onPress={() => {
              console.log('📱 [TOUCH] Card pressed:', item.nombre);
              setSelectedItem(item);
              setIsModalVisible(true);
            }}
          >
            <View style={styles.cardHeader}>
              <View style={styles.iconContainer}>
                <MaterialCommunityIcons 
                  name={item.nombre.toLowerCase().includes('pan') ? 'bread-slice' : 'package-variant-closed'} 
                  size={24} 
                  color={colors.primary} 
                />
              </View>
              <View style={styles.nameContainer}>
                <Text style={[styles.itemName, { color: colors.text.primary }]}>{item.nombre}</Text>
                <Text style={[styles.itemSub, { color: colors.textSecondary }]}>
                  {item.tipoEmpaque}: {item.unidadesPorEmpaque} {item.tipoMedida || 'und'}
                </Text>
                {!!item.uso && (
                  <Text style={{ fontSize: 11, color: colors.primary, fontWeight: '700' }}>Uso: {item.uso}</Text>
                )}
                {(item.stockMinimo > 0 || item.stockMaximo > 0 || item.cantidadUnidades > 0) && (
                  <Text style={{ fontSize: 10, color: colors.textSecondary }}>
                    Min {item.stockMinimo > 0 ? item.stockMinimo : '—'} · Máx {item.stockMaximo > 0 ? item.stockMaximo : '—'}{item.cantidadUnidades > 0 ? ` · ${item.cantidadUnidades} und totales` : ''}
                  </Text>
                )}
              </View>
              {isLowStock ? (
                <View style={styles.lowStockBadge}>
                  <Text style={styles.lowStockText}>STOCK BAJO</Text>
                </View>
              ) : isOverStock ? (
                <View style={[styles.lowStockBadge, { backgroundColor: '#FF8C00' }]}>
                  <Text style={styles.lowStockText}>SOBRE MÁXIMO</Text>
                </View>
              ) : null}
            </View>

            <View style={styles.cardContent}>
              <View style={styles.statBox}>
                <Text numberOfLines={1} style={[styles.statLabel, { color: colors.textSecondary }]}>ALMACÉN</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.statValue, { color: isLowStock ? '#FF4444' : isOverStock ? '#FF8C00' : colors.text.primary }]}>
                  {item.stockActual}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text numberOfLines={1} style={[styles.statLabel, { color: colors.textSecondary }]}>PORCIONES</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.statValue, { color: colors.text.primary }]}>
                  {item.cantidadPorciones}
                </Text>
              </View>
              <View style={styles.statBox}>
                <Text numberOfLines={1} style={[styles.statLabel, { color: colors.textSecondary }]}>COSTO</Text>
                <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.statValue, { color: colors.text.primary }]}>
                  {formatPrice(item.costoUnitario)}
                </Text>
              </View>
            </View>
          </TouchableOpacity>

          <View style={styles.cardFooter}>
            <View style={styles.progressContainer}>
              <View style={[styles.progressBar, { backgroundColor: colors.border }]}>
                <View 
                  style={[
                    styles.progressFill, 
                    { 
                      width: `${Math.min((item.stockActual / progressMax) * 100, 100)}%`,
                      backgroundColor: isLowStock ? '#FF4444' : isOverStock ? '#FF8C00' : colors.primary
                    }
                  ]} 
                />
              </View>
            </View>
            
            <ButtonRow>
              <AppButton size="sm" variant="primary" icon="plus-box" iconLib="mci" title="AÑADIR COMPRA" onPress={() => {
                console.log('📱 [TOUCH] Restock button pressed:', item.nombre);
                setSelectedItem(item);
                setRestockData({
                  cantidad: '1',
                  precio: String(item.costoUnitario)
                });
                setIsRestockModalVisible(true);
              }} />
              <AppButton size="sm" variant="warning" icon="pencil-alt" title="EDITAR STOCK" onPress={() => {
                setSelectedItem(item);
                setEditData({
                  stock: String(item.stockActual ?? ''),
                  minimo: String(item.stockMinimo || ''),
                  maximo: String(item.stockMaximo || ''),
                    unidades: String(item.cantidadUnidades || ''),
                  codigoBarras: String(item.codigoBarras || ''),
                  categoria: item.categoria || 'Directo',
                  uso: String(item.uso || ''),
                });
                setIsEditModalVisible(true);
              }} />
              <AppButton size="sm" variant="success" icon="barcode" title="ESCANEAR" onPress={() => openScanner('assign', item.id)} />
            </ButtonRow>
          </View>
        </GlassPanel>
      </View>
    );
  };

  if (!isAdmin) return <AccessDeniedScreen navigation={navigation} />;

  return (
    <>
    <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['left', 'right', 'bottom']}>
      <StatusBar barStyle={darkMode ? 'light-content' : 'dark-content'} />
      
      <LinearGradient
        colors={darkMode ? ['#1a1a2e', '#16213e'] : ['#F8F9FA', '#E9ECEF']}
        style={styles.header}
      >
        <View style={styles.headerTop}>
          <TouchableOpacity 
            onPress={() => navigation.goBack()} 
            style={styles.backButton}
          >
            <FontAwesome5 name="arrow-left" size={20} color={colors.text.primary} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.text.primary }]}>Inventario</Text>
          <TouchableOpacity
            onPress={() => { setIsRefreshing(true); loadInventory(false); }}
            disabled={isLoading}
            style={styles.backButton}
          >
            <FontAwesome5 name="sync" size={18} color={colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={openCountInventory}
            style={styles.backButton}
          >
            <FontAwesome5 name="clipboard-check" size={20} color={colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => openScanner('search')}
            style={styles.backButton}
          >
            <FontAwesome5 name="barcode" size={20} color={colors.primary} />
          </TouchableOpacity>
          <TouchableOpacity 
            onPress={() => setIsRecipesDrawerVisible(true)} 
            style={styles.backButton}
          >
            <FontAwesome5 name="book-open" size={20} color={colors.primary} />
          </TouchableOpacity>
        </View>

        <View style={styles.searchContainer}>
          <GlassPanel style={styles.searchBar}>
            <FontAwesome5 name="search" size={16} color={colors.primary} style={{ marginRight: 10 }} />
            <TextInput
              style={[styles.searchInput, { color: colors.text.primary }]}
              placeholder="Buscar materia prima..."
              placeholderTextColor={colors.textSecondary}
              value={searchTerm}
              onChangeText={setSearchTerm}
            />
          </GlassPanel>
        </View>
      </LinearGradient>

      <TopLoadingBar visible={isLoading || isRefreshing} />

      {isLoading ? (
        <View style={styles.loadingContainer}>
          <CuttingKnifeLoader size={56} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>Analizando existencias...</Text>
        </View>
      ) : (
        <FlatList
          data={filteredInventory}
          renderItem={renderItem}
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <MaterialCommunityIcons name="package-variant" size={80} color={colors.border} />
              <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No se encontraron materias primas</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
      
      {/* Botón Flotante para Agregar */}
      {/* Modal Hacer Inventario (conteo físico / reiniciar cantidades) */}
      <Modal
        visible={countVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => { if (!countSaving) setCountVisible(false); }}
      >
        <View style={styles.modalOverlay}>
          <GlassPanel style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text.primary }]}>Hacer inventario</Text>
              <TouchableOpacity onPress={() => { if (!countSaving) setCountVisible(false); }} style={styles.closeButton}>
                <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={{ color: colors.textSecondary, marginBottom: 10 }}>
              Cuenta cada materia y escribe su cantidad actual. Al reiniciar solo se guarda lo que cambió, directo al servidor.
            </Text>
            <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1 }}>
              {['Directo', 'Indirecto', 'Servicio', 'Energia'].map((cat) => {
                const group = inventory.filter((i) => (i.categoria || 'Directo') === cat);
                if (group.length === 0) return null;
                return (
                  <View key={cat} style={{ marginBottom: 12 }}>
                    <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '900', marginBottom: 6 }}>
                      {cat === 'Energia' ? 'ENERGÍA' : cat.toUpperCase()}
                    </Text>
                    {group.map((item) => {
                      const draftVal = parseFloat(countDraft[item.id]);
                      const diff = !Number.isNaN(draftVal) ? draftVal - item.stockActual : null;
                      return (
                        <View key={item.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                          <View style={{ flex: 1 }}>
                            <Text style={{ color: colors.text.primary, fontWeight: '700' }} numberOfLines={1}>{item.nombre}</Text>
                            <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
                              {`Actual: ${item.stockActual}${diff !== null && diff !== 0 ? ` · Diferencia: ${diff > 0 ? '+' : ''}${diff}` : ''}`}
                            </Text>
                          </View>
                          <TextInput
                            style={{ width: 92, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 10, color: colors.text.primary, textAlign: 'center' }}
                            keyboardType="numeric"
                            value={String(countDraft[item.id] ?? '')}
                            onChangeText={(v) => setCountDraft((prev) => ({ ...prev, [item.id]: v }))}
                            placeholder={String(item.stockActual ?? '')}
                            placeholderTextColor={colors.textSecondary}
                            editable={!countSaving}
                          />
                        </View>
                      );
                    })}
                  </View>
                );
              })}
            </ScrollView>
            {countProgress ? (
              <Text style={{ color: colors.textSecondary, fontSize: 12, marginBottom: 8 }}>{countProgress}</Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setCountVisible(false)}
                disabled={countSaving}
                style={{ flex: 1, padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}
              >
                <Text style={{ color: colors.text.primary, fontWeight: '700' }}>Cancelar</Text>
              </TouchableOpacity>
              <AppButton variant="primary" solid title="Reiniciar cantidades" loading={countSaving} disabled={countSaving} onPress={handleApplyCount} style={{ flex: 1 }} />
            </View>
          </GlassPanel>
        </View>
      </Modal>

      {/* Escáner de códigos de barras (buscar / asignar / rellenar) */}
      <Modal
        visible={scannerVisible}
        animationType="slide"
        onRequestClose={() => { setTorchOn(false); setScannerVisible(false); }}
      >
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          {cameraPermission?.granted ? (
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              enableTorch={torchOn}
              barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] }}
              onBarcodeScanned={(e) => applyScannedCode(e?.data)}
            />
          ) : (
            <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
              <Text style={{ color: '#FFF', textAlign: 'center', fontSize: 15 }}>
                Sin permiso de cámara. Escribe el código manualmente abajo.
              </Text>
            </View>
          )}
          <View style={{ position: 'absolute', top: 44, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: '#FFF', fontWeight: '900', fontSize: 16, flexShrink: 1 }}>
              {scanTarget === 'search' ? 'Escanear para buscar' : scanTarget === 'assign' ? 'Escanear código de la materia' : 'Escanear código de barras'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TouchableOpacity onPress={() => setTorchOn(prev => !prev)} style={{ backgroundColor: torchOn ? colors.primary : 'rgba(0,0,0,0.6)', borderRadius: 20, padding: 10 }} accessibilityLabel={torchOn ? 'Apagar linterna' : 'Encender linterna'}>
                <MaterialCommunityIcons name={torchOn ? 'flashlight' : 'flashlight-outline'} size={20} color="#FFF" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => { setTorchOn(false); setScannerVisible(false); }} style={{ backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 20, padding: 10 }}>
                <FontAwesome5 name="times" size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
          <View style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: 16, backgroundColor: 'rgba(0,0,0,0.78)' }}>
            <Text style={{ color: '#FFF', fontSize: 12, marginBottom: 8, textAlign: 'center' }}>Apunta al código de barras o escríbelo:</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <TextInput
                style={{ flex: 1, backgroundColor: '#FFF', borderRadius: 12, padding: 12 }}
                placeholder="Código de barras"
                value={manualBarcode}
                onChangeText={setManualBarcode}
                autoCapitalize="none"
              />
              <TouchableOpacity onPress={() => applyScannedCode(manualBarcode)} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' }}>
                <Text style={{ color: '#FFF', fontWeight: '900' }}>Usar</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Modal Editar Stock / Mínimo / Máximo */}
      <Modal
        visible={isEditModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsEditModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <GlassPanel style={[styles.modalContent, { height: '90%' }]}>
            <View style={styles.modalHeader}>
              <Text style={[styles.modalTitle, { color: colors.text.primary }]}>Editar stock</Text>
              <TouchableOpacity onPress={() => setIsEditModalVisible(false)} style={styles.closeButton}>
                <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <Text style={{ color: colors.textSecondary, marginBottom: 12 }}>{selectedItem?.nombre}</Text>
            <ScrollView style={{ flex: 1 }} nestedScrollEnabled={true} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 16 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>STOCK ACTUAL</Text>
            <TextInput
              style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary, width: '100%', marginBottom: 12 }}
              keyboardType="numeric"
              value={editData.stock}
              onChangeText={(v) => setEditData({ ...editData, stock: v })}
              placeholder="0"
              placeholderTextColor={colors.textSecondary}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>STOCK MÍNIMO (alerta bajo)</Text>
            <TextInput
              style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary, width: '100%', marginBottom: 12 }}
              keyboardType="numeric"
              value={editData.minimo}
              onChangeText={(v) => setEditData({ ...editData, minimo: v })}
              placeholder="Sin mínimo"
              placeholderTextColor={colors.textSecondary}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>STOCK MÁXIMO (0 = sin máximo)</Text>
            <TextInput
              style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary, width: '100%', marginBottom: 16 }}
              keyboardType="numeric"
              value={editData.maximo}
              onChangeText={(v) => setEditData({ ...editData, maximo: v })}
              placeholder="Sin máximo"
              placeholderTextColor={colors.textSecondary}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>UNIDADES TOTALES</Text>
            <TextInput
              style={{ backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary, width: '100%', marginBottom: 16 }}
              keyboardType="numeric"
              value={editData.unidades}
              onChangeText={(v) => setEditData({ ...editData, unidades: v })}
              placeholder="Total de unidades"
              placeholderTextColor={colors.textSecondary}
            />
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>CÓDIGO DE BARRAS</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
              <TextInput
                style={{ flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary }}
                value={editData.codigoBarras}
                onChangeText={(v) => setEditData({ ...editData, codigoBarras: v })}
                placeholder="Escanea o escribe el código"
                placeholderTextColor={colors.textSecondary}
                autoCapitalize="none"
              />
              <TouchableOpacity onPress={() => openScanner('edit')} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' }}>
                <FontAwesome5 name="barcode" size={18} color="#FFF" />
              </TouchableOpacity>
            </View>
            {dupEditBarcode && (
              <Text style={{ fontSize: 11, color: '#FF6B6B', fontWeight: 'bold', marginBottom: 8 }}>⚠️ ESE CÓDIGO YA ESTÁ EN: {dupEditBarcode.nombre}</Text>
            )}
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>USADO COMO</Text>
            {renderUsoChips('edit', { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, width: '100%', marginBottom: 16, justifyContent: 'center' })}
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>CATEGORÍA</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
              {['Directo', 'Indirecto', 'Servicio', 'Energia'].map((cat) => (
                <TouchableOpacity key={cat} onPress={() => setEditData((prev) => ({ ...prev, categoria: cat }))} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: editData.categoria === cat ? colors.primary : colors.border, backgroundColor: editData.categoria === cat ? colors.primary + '22' : colors.surface }}>
                  <Text style={{ color: editData.categoria === cat ? colors.primary : colors.textSecondary, fontWeight: '700', fontSize: 12 }}>{cat === 'Energia' ? 'Energía' : cat}</Text>
                </TouchableOpacity>
              ))}
            </View>
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={() => setIsEditModalVisible(false)}
                style={{ flex: 1, padding: 14, borderRadius: 12, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}
              >
                <Text style={{ color: colors.text.primary, fontWeight: '700' }}>Cancelar</Text>
              </TouchableOpacity>
              <AppButton variant="primary" solid title="Guardar" loading={savingAction} disabled={savingAction} onPress={handleEditStock} style={{ flex: 1 }} />
            </View>
          </GlassPanel>
        </View>
      </Modal>

      {/* Modal de Detalles */}
      <Modal
        visible={isModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <View style={styles.modalOverlay}>
            <GlassPanel style={styles.modalContent}>
              <LinearGradient
                colors={darkMode ? ['#1e1e30', '#161625'] : ['#FFFFFF', '#F0F2F5']}
                style={styles.modalGradient}
              >
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.text.primary }]}>Detalle de Insumo</Text>
                <TouchableOpacity onPress={() => setIsModalVisible(false)} style={styles.closeButton}>
                  <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              {selectedItem && (
                <ScrollView 
                  showsVerticalScrollIndicator={false}
                  style={{ flex: 1 }}
                >
                  <View style={styles.modalInfoCard}>
                    <View style={styles.modalIconBox}>
                      <MaterialCommunityIcons 
                        name={selectedItem.nombre.toLowerCase().includes('pan') ? 'bread-slice' : 'package-variant-closed'} 
                        size={40} 
                        color={colors.primary} 
                      />
                    </View>
                    <Text style={[styles.modalItemName, { color: colors.text.primary }]}>{selectedItem.nombre}</Text>
                    <Text style={[styles.modalItemId, { color: colors.textSecondary }]}>ID: {selectedItem.id}</Text>
                  </View>

                  <View style={styles.modalStatsGrid}>
                    <View style={[styles.modalStatItem, { backgroundColor: 'rgba(255,255,255,0.05)' }]}>
                      <Text style={[styles.modalStatLabel, { color: colors.textSecondary }]}>STOCK ACTUAL</Text>
                      <Text style={[styles.modalStatValue, { color: colors.text.primary }]}>{selectedItem.stockActual} {selectedItem.tipoEmpaque}</Text>
                    </View>
                    <View style={[styles.modalStatItem, { backgroundColor: 'rgba(255,255,255,0.05)' }]}>
                      <Text style={[styles.modalStatLabel, { color: colors.textSecondary }]}>PORCIONES</Text>
                      <Text style={[styles.modalStatValue, { color: colors.text.primary }]}>{selectedItem.cantidadPorciones} {selectedItem.tipoMedida}</Text>
                    </View>
                    <View style={[styles.modalStatItem, { backgroundColor: 'rgba(255,255,255,0.05)' }]}>
                      <Text style={[styles.modalStatLabel, { color: colors.textSecondary }]}>COSTE UNIT.</Text>
                      <Text style={[styles.modalStatValue, { color: colors.text.primary }]}>{formatPrice(selectedItem.costoUnitario)}</Text>
                    </View>
                    <View style={styles.modalRow}>
                      <View style={[styles.modalStatItem, { backgroundColor: 'rgba(255,255,255,0.05)' }]}>
                        <Text style={[styles.modalStatLabel, { color: colors.textSecondary }]}>VALOR TOTAL</Text>
                        <Text style={[styles.modalStatValue, { color: colors.primary, fontWeight: '900' }]}>{formatPrice((selectedItem.stockActual || 0) * (selectedItem.costoUnitario || 0))}</Text>
                      </View>
                    </View>
                  </View>

                  <View style={styles.modalActionsSection}>
                    <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>GESTIÓN DE STOCK</Text>
                    <ButtonRow>
                      <AppButton size="sm" variant="primary" icon="plus-box" iconLib="mci" title="REGISTRAR COMPRA" onPress={() => {
                        setIsModalVisible(false);
                        setRestockData({
                          cantidad: '1',
                          precio: String(selectedItem.costoUnitario)
                        });
                        setIsRestockModalVisible(true);
                      }} />
                      <AppButton size="sm" variant="warning" icon="pencil-alt" title="EDITAR STOCK" onPress={() => {
                        setEditData({
                          stock: String(selectedItem.stockActual ?? ''),
                          minimo: String(selectedItem.stockMinimo || ''),
                          maximo: String(selectedItem.stockMaximo || ''),
                          unidades: String(selectedItem.cantidadUnidades || ''),
                          codigoBarras: String(selectedItem.codigoBarras || ''),
                          categoria: selectedItem.categoria || 'Directo',
                          uso: String(selectedItem.uso || ''),
                        });
                        setIsModalVisible(false);
                        setIsEditModalVisible(true);
                      }} />
                      <AppButton size="sm" variant="success" icon="barcode" title="ESCANEAR" onPress={() => { setIsModalVisible(false); openScanner('assign', selectedItem.id); }} />
                    </ButtonRow>
                  </View>

                  <View style={styles.detailsList}>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Empaque:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.tipoEmpaque} ({selectedItem.unidadesPorEmpaque} unds)</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Porción por unidad:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.porcionesPorUnidad} {selectedItem.tipoMedida}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Unidades totales:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.cantidadUnidades || 0} und</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Código de barras:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.codigoBarras || '—'}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Categoría:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.categoria === 'Energia' ? 'Energía' : (selectedItem.categoria || 'Directo')}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Usado como:</Text>
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.uso || '—'}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Entradas totales:</Text>
                      <Text style={[styles.detailValue, { color: '#4ECDC4' }]}>{selectedItem.entradas}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Salidas totales:</Text>
                      <Text style={[styles.detailValue, { color: '#FF6B6B' }]}>{selectedItem.salidas}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Stock mínimo:</Text>
                      <Text style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.stockMinimo > 0 ? selectedItem.stockMinimo : 'Sin definir'}</Text>
                    </View>
                    <View style={styles.detailRow}>
                      <Text style={[styles.detailLabel, { color: colors.textSecondary }]}>Stock máximo:</Text>
                      <Text style={[styles.detailValue, { color: colors.text.primary }]}>{selectedItem.stockMaximo > 0 ? selectedItem.stockMaximo : 'Sin máximo'}</Text>
                    </View>
                  </View>
                </ScrollView>
              )}
            </LinearGradient>
          </GlassPanel>
        </View>
      </KeyboardAvoidingView>
    </Modal>

      {/* Drawer de Recetas */}
      <Modal
        visible={isRecipesDrawerVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsRecipesDrawerVisible(false)}
      >
        <View style={styles.drawerOverlay}>
          <TouchableOpacity 
            style={styles.drawerDismiss} 
            activeOpacity={1} 
            onPress={() => setIsRecipesDrawerVisible(false)} 
          />
          <GlassPanel style={styles.drawerContent}>
            <LinearGradient
              colors={darkMode ? ['#1e1e30', '#161625'] : ['#FFFFFF', '#F0F2F5']}
              style={styles.drawerGradient}
            >
              <View style={styles.modalHeader}>
                <View>
                  <Text style={[styles.modalTitle, { color: colors.text.primary, fontSize: 18 }]}>Libro de Recetas</Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 10 }}>Ingredientes por Producto</Text>
                </View>
                <TouchableOpacity onPress={() => setIsRecipesDrawerVisible(false)} style={styles.closeButton}>
                  <FontAwesome5 name="times" size={18} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
                {recipes.length > 0 ? recipes.map((recipe, idx) => (
                  <View key={idx} style={styles.recipeCard}>
                    <View style={styles.recipeHeader}>
                      <View style={{ backgroundColor: colors.primary + '20', padding: 8, borderRadius: 10 }}>
                        <FontAwesome5 name="hamburger" size={14} color={colors.primary} />
                      </View>
                      <Text style={[styles.recipeName, { color: colors.text.primary }]}>{recipe.name}</Text>
                    </View>
                    {(() => {
                      const maxUnits = getRecipeMaxUnits(recipe);
                      return maxUnits === null ? null : (
                        <Text style={{ color: maxUnits <= 0 ? colors.error : colors.success, fontSize: 12, fontWeight: '700', marginBottom: 6 }}>
                          Puedes preparar: {maxUnits} und
                        </Text>
                      );
                    })()}
                    <View style={styles.ingredientsList}>
                      {recipe.ingredients.map((ing, iidx) => {
                        // Mapeo ultra-robusto para ingredientes
                        let ingName = ing['ingrediente'] || ing['Ingrediente'] || ing['ingredientes'] || ing['Ingredientes'];
                        
                        // Búsqueda profunda si está vacío
                        if (!ingName || ingName === '') {
                          const values = Object.values(ing);
                          ingName = values.find(v => 
                            typeof v === 'string' && 
                            v.trim() !== '' && 
                            v !== ing['tipo de porcion'] && 
                            v !== String(ing['IDrecetas']) &&
                            v !== recipe.name // Que no sea el nombre del producto de nuevo
                          ) || 'Ingrediente';
                        }

                        const ingQty = ing['cant. pocion'] || ing['Cantidad'] || ing['cantidad'] || '0';
                        const ingUnit = ing['tipo de porcion'] || ing['Unidad'] || ing['unidad'] || 'und';
                        
                        return (
                          <View key={iidx} style={styles.ingredientRow}>
                            <Text style={[styles.ingName, { color: colors.textSecondary }]}>• {ingName}</Text>
                            <Text style={[styles.ingQty, { color: colors.text.primary }]}>{ingQty} {ingUnit}</Text>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                )) : (
                  <Text style={{ color: colors.textSecondary, textAlign: 'center', marginTop: 20 }}>Cargando recetas...</Text>
                )}
              </ScrollView>
            </LinearGradient>
          </GlassPanel>
        </View>
      </Modal>

      {/* Modal Selector Personalizado (EMPAQUE / MEDIDA / PORCIÓN) */}
      <Modal
        visible={!!activePicker}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setActivePicker(null)}
      >
        <View style={styles.modalOverlay}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => setActivePicker(null)}
          />
          <GlassPanel style={[styles.modalContent, { height: '62%', maxWidth: 400 }]}>
            <View style={{ padding: 20, paddingTop: 10, flex: 1 }}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.text.primary }]}>
                  {activePicker?.title || 'Seleccionar'}
                </Text>
                <TouchableOpacity onPress={() => setActivePicker(null)} style={styles.closeButton}>
                  <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ flex: 1 }} nestedScrollEnabled={true} showsVerticalScrollIndicator={false}>
                {(activePicker?.options || []).map((opt, idx) => (
                  <TouchableOpacity
                    key={`${opt}-${idx}`}
                    style={{ paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border }}
                    onPress={() => {
                      if (activePicker?.field === 'uso') {
                        // Multiseleccion: una materia puede tener varios usos.
                        const toggleUso = (cur) => {
                          const toks = String(cur || '').split(/[,;]/).map(s => s.trim()).filter(Boolean);
                          const has = toks.some(t => normUsoKey(t) === normUsoKey(opt));
                          const next = has ? toks.filter(t => normUsoKey(t) !== normUsoKey(opt)) : [...toks, opt];
                          return next.join(', ');
                        };
                        if (activePicker.target === 'edit') setEditData(prev => ({ ...prev, uso: toggleUso(prev.uso) }));
                        else setNewItem(prev => ({ ...prev, uso: toggleUso(prev.uso) }));
                        return;
                      }
                      if (activePicker?.field) {
                        if (activePicker.target === 'edit') setEditData(prev => ({ ...prev, [activePicker.field]: opt }));
                        else setNewItem(prev => ({ ...prev, [activePicker.field]: opt }));
                      }
                      setActivePicker(null);
                    }}
                  >
                    <Text style={{ color: (activePicker?.field === 'uso' && usoTokens(activePicker.target === 'edit' ? editData.uso : newItem.uso).includes(normUsoKey(opt))) ? colors.primary : colors.text.primary, fontSize: 16, fontWeight: (activePicker?.field === 'uso' && usoTokens(activePicker.target === 'edit' ? editData.uso : newItem.uso).includes(normUsoKey(opt))) ? '700' : '400' }}>{opt}{(activePicker?.field === 'uso' && usoTokens(activePicker.target === 'edit' ? editData.uso : newItem.uso).includes(normUsoKey(opt))) ? '  ✓' : ''}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {activePicker?.field === 'uso' && (
                  <View style={{ marginTop: 16 }}>
                    <Text style={{ fontSize: 11, fontWeight: '700', color: colors.textSecondary, marginBottom: 8 }}>＋ AGREGAR NUEVO USO</Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <TextInput
                        style={{ flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text.primary }}
                        placeholder="Ej. Freír"
                        placeholderTextColor={colors.textSecondary}
                        value={customValue}
                        onChangeText={setCustomValue}
                      />
                      <TouchableOpacity onPress={agregarNuevoUso} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' }}>
                        <FontAwesome5 name="plus" size={18} color="#FFF" />
                      </TouchableOpacity>
                    </View>
                    <TouchableOpacity onPress={() => setActivePicker(null)} style={{ marginTop: 10, backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 12, alignItems: 'center' }}>
                      <Text style={{ color: '#FFF', fontWeight: '800' }}>Listo</Text>
                    </TouchableOpacity>
                  </View>
                )}
            </View>
          </GlassPanel>
        </View>
      </Modal>

      <TouchableOpacity 
        style={[styles.fab, { backgroundColor: colors.primary }]}
        onPress={() => setIsAddModalVisible(true)}
      >
        <FontAwesome5 name="plus" size={20} color="#FFF" />
      </TouchableOpacity>

      {/* Modal para Agregar Materia Prima */}
      <Modal
        visible={isAddModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setIsAddModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <View style={styles.modalOverlay}>
            <GlassPanel style={[styles.modalContent, { height: '90%' }]}>
              <LinearGradient
                colors={darkMode ? ['#1e1e30', '#161625'] : ['#FFFFFF', '#F0F2F5']}
                style={styles.modalGradient}
              >
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.text.primary }]}>Nueva Materia Prima</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <TouchableOpacity onPress={focusPrimerCampoVacio} accessibilityLabel="Ir al primer campo vacío" style={{ padding: 10, borderRadius: 20, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginRight: 10 }}>
                    <FontAwesome5 name="crosshairs" size={16} color={colors.primary} />
                  </TouchableOpacity>
                  <AppButton size="sm" variant="primary" icon="check" title="Guardar" loading={savingAction} disabled={savingAction} onPress={handleAddMaterial} style={{ marginRight: 15 }} />
                  <TouchableOpacity onPress={() => setIsAddModalVisible(false)} style={styles.closeButton}>
                    <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
                  </TouchableOpacity>
                </View>
              </View>

              <ScrollView
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled={true}
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingBottom: 90 }}
              >
                <View style={styles.formGroup}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>NOMBRE</Text>
                    {nameExists && (
                      <Text style={{ fontSize: 9, color: '#FF6B6B', fontWeight: 'bold' }}>⚠️ YA EXISTE EN INVENTARIO</Text>
                    )}
                  </View>
                  <TextInput
                    ref={nombreRef}
                    style={[
                      styles.modalInput, 
                      { color: colors.text.primary, borderColor: nameExists ? '#FF6B6B' : colors.border },
                      nameExists && { backgroundColor: 'rgba(255, 107, 107, 0.05)' }
                    ]}
                    placeholder="Ej. Harina de Trigo"
                    placeholderTextColor={colors.textSecondary}
                    value={newItem.nombre}
                    onChangeText={(val) => setNewItem(prev => ({...prev, nombre: val}))}
                  />
                  <View style={{ marginTop: 5, minHeight: 28, flexDirection: 'row', flexWrap: 'wrap' }}>
                    {newItem.nombre.length > 1 && !nameExists && inventory
                      .filter(item => item.nombre.toLowerCase().includes(newItem.nombre.toLowerCase()))
                      .slice(0, 3)
                      .map((item, idx) => (
                        <TouchableOpacity 
                          key={idx} 
                          onPress={() => setNewItem(prev => ({...prev, nombre: item.nombre}))}
                          style={{ 
                            backgroundColor: colors.primary + '15', 
                            paddingHorizontal: 10, 
                            paddingVertical: 5, 
                            borderRadius: 15, 
                            marginRight: 8, 
                            marginBottom: 5,
                            borderWidth: 1,
                            borderColor: colors.primary + '30'
                          }}
                        >
                          <Text style={{ color: colors.primary, fontSize: 11 }}>{item.nombre}</Text>
                        </TouchableOpacity>
                      ))
                    }
                  </View>
                </View>

                <View style={styles.formGroup}>
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>CÓDIGO DE BARRAS (OPCIONAL)</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TextInput
                      style={[styles.modalInput, { flex: 1, color: colors.text.primary, borderColor: colors.border }]}
                      placeholder="Escanea o escribe el código"
                      placeholderTextColor={colors.textSecondary}
                      value={newItem.codigoBarras}
                      onChangeText={(val) => setNewItem(prev => ({ ...prev, codigoBarras: val }))}
                      autoCapitalize="none"
                    />
                    <TouchableOpacity onPress={() => openScanner('new')} style={{ backgroundColor: colors.primary, borderRadius: 12, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center' }}>
                      <FontAwesome5 name="barcode" size={18} color="#FFF" />
                    </TouchableOpacity>
                  </View>
                  {dupNewBarcode && (
                    <Text style={{ marginTop: 6, fontSize: 11, color: '#FF6B6B', fontWeight: 'bold' }}>⚠️ ESE CÓDIGO YA ESTÁ EN: {dupNewBarcode.nombre}</Text>
                  )}
                </View>

                <View style={styles.formGroup}>
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>CATEGORÍA</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {['Directo', 'Indirecto', 'Servicio', 'Energia'].map((cat) => (
                      <TouchableOpacity key={cat} onPress={() => setNewItem((prev) => ({ ...prev, categoria: cat }))} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, borderWidth: 1, borderColor: newItem.categoria === cat ? colors.primary : colors.border, backgroundColor: newItem.categoria === cat ? colors.primary + '22' : colors.surface }}>
                        <Text style={{ color: newItem.categoria === cat ? colors.primary : colors.textSecondary, fontWeight: '700', fontSize: 12 }}>{cat === 'Energia' ? 'Energía' : cat}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>

                <View style={styles.formGroup}>
                  <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>USADO COMO</Text>
                  {renderUsoChips('new', [styles.modalInput, { justifyContent: 'center', borderColor: colors.border }])}
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>EMPAQUE</Text>
                    <TouchableOpacity 
                      style={[styles.modalInput, { justifyContent: 'center', borderColor: colors.border }]}
                      onPress={() => setActivePicker({
                        field: 'tipoEmpaque',
                        options: EMPAQUE_OPTIONS,
                        title: 'Seleccionar Empaque'
                      })}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: newItem.tipoEmpaque ? colors.text.primary : colors.textSecondary }}>
                          {newItem.tipoEmpaque || 'Seleccionar...'}
                        </Text>
                        <MaterialCommunityIcons name="chevron-down" size={18} color={colors.textSecondary} />
                      </View>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>UNDS X EMP.</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.unidadesPorEmpaque}
                      onChangeText={(val) => {
                        const undXemp = parseFloat(val) || 0;
                        const cantEmp = parseFloat(newItem.cantidadEmpaque) || 0;
                        const costEmp = parseFloat(newItem.costoPorEmpaque) || 0;
                        
                        const totalUnds = cantEmp * undXemp;
                        const unitCost = undXemp > 0 ? costEmp / undXemp : 0;
                        const porcXund = parseFloat(newItem.porcionesPorUnidad) || 0;

                        setNewItem({
                          ...newItem, 
                          unidadesPorEmpaque: val, 
                          cantDeUnd: String(totalUnds),
                          costoUnitario: unitCost.toFixed(2),
                          cantPorcion: String(totalUnds * porcXund)
                        });
                      }}
                    />
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>CANT. EMPAQUE</Text>
                    <TextInput
                      ref={cantEmpaqueRef}
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.cantidadEmpaque}
                      onChangeText={(val) => {
                        const cantEmp = parseFloat(val) || 0;
                        const undXemp = parseFloat(newItem.unidadesPorEmpaque) || 0;
                        const totalUnds = cantEmp * undXemp;
                        const porcXund = parseFloat(newItem.porcionesPorUnidad) || 0;
                        setNewItem({
                          ...newItem, 
                          cantidadEmpaque: val, 
                          cantDeUnd: String(totalUnds),
                          cantPorcion: String(totalUnds * porcXund)
                        });
                      }}
                    />
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>TOTAL UNIDADES</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border, backgroundColor: 'rgba(255,255,255,0.05)' }]}
                      keyboardType="numeric"
                      editable={false}
                      value={newItem.cantDeUnd}
                    />
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>MEDIDA (und, kg, gr)</Text>
                    <TouchableOpacity 
                      style={[styles.modalInput, { justifyContent: 'center', borderColor: colors.border }]}
                      onPress={() => setActivePicker({
                        field: 'tipoMedida',
                        options: MEDIDA_OPTIONS,
                        title: 'Unidad de Medida'
                      })}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: newItem.tipoMedida ? colors.text.primary : colors.textSecondary }}>
                          {newItem.tipoMedida || 'Seleccionar...'}
                        </Text>
                        <MaterialCommunityIcons name="chevron-down" size={18} color={colors.textSecondary} />
                      </View>
                    </TouchableOpacity>
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>TIPO PORCIÓN (ej: slice)</Text>
                    <TouchableOpacity 
                      style={[styles.modalInput, { justifyContent: 'center', borderColor: colors.border }]}
                      onPress={() => setActivePicker({
                        field: 'tipoPorcion',
                        options: PORCION_OPTIONS,
                        title: 'Tipo de Porción'
                      })}
                    >
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ color: newItem.tipoPorcion ? colors.text.primary : colors.textSecondary }}>
                          {newItem.tipoPorcion || 'Seleccionar...'}
                        </Text>
                        <MaterialCommunityIcons name="chevron-down" size={18} color={colors.textSecondary} />
                      </View>
                    </TouchableOpacity>
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>PORCION X UND</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.porcionesPorUnidad}
                      onChangeText={(val) => {
                        const unds = parseFloat(newItem.cantDeUnd) || 0;
                        const porcXund = parseFloat(val) || 0;
                        setNewItem({...newItem, porcionesPorUnidad: val, cantPorcion: String(unds * porcXund)});
                      }}
                    />
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>TOTAL PORCIONES</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border, backgroundColor: 'rgba(255,255,255,0.05)' }]}
                      keyboardType="numeric"
                      editable={false}
                      value={newItem.cantPorcion}
                    />
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>COSTO EMPAQUE (RD$)</Text>
                    <TextInput
                      ref={costoEmpaqueRef}
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border, backgroundColor: 'rgba(78, 205, 196, 0.05)' }]}
                      keyboardType="numeric"
                      placeholder="0.00"
                      value={newItem.costoPorEmpaque}
                      onChangeText={(val) => {
                        const costEmp = parseFloat(val) || 0;
                        const undXemp = parseFloat(newItem.unidadesPorEmpaque) || 1;
                        const unitCost = costEmp / undXemp;
                        
                        setNewItem({
                          ...newItem, 
                          costoPorEmpaque: val,
                          costoUnitario: unitCost.toFixed(2)
                        });
                      }}
                    />
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>COSTO UNITARIO (RD$)</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border, backgroundColor: 'rgba(255,255,255,0.05)' }]}
                      keyboardType="numeric"
                      editable={false}
                      value={newItem.costoUnitario}
                    />
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>VALOR TOTAL (RD$)</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.primary, borderColor: colors.border, backgroundColor: 'rgba(78, 205, 196, 0.1)', fontWeight: 'bold' }]}
                      keyboardType="numeric"
                      editable={false}
                      value={formatPrice((parseFloat(newItem.cantidadEmpaque) || 0) * (parseFloat(newItem.costoPorEmpaque) || 0))}
                    />
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>STOCK MÍNIMO (Alerta)</Text>
                    <TextInput
                      style={[styles.modalInput, { color: '#FF6B6B', borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.stockMinimo}
                      onChangeText={(val) => setNewItem({...newItem, stockMinimo: val})}
                    />
                  </View>
                </View>

                {/* Resumen de Cálculo en Vivo */}
                <View style={styles.calculationSummary}>
                  <Text style={styles.summaryTitle}>RESUMEN DE CÁLCULO</Text>
                  <View style={styles.summaryRow}>
                    <MaterialCommunityIcons name="calculator" size={14} color={colors.textSecondary} />
                    <Text style={[styles.summaryText, { color: colors.text.secondary }]}>
                      Stock: <Text style={{fontWeight:'bold'}}>{newItem.cantidadEmpaque || 0}</Text> {newItem.tipoEmpaque || 'empaques'} × <Text style={{fontWeight:'bold'}}>{newItem.unidadesPorEmpaque || 0}</Text> unds = <Text style={{color: colors.primary, fontWeight:'bold'}}>{newItem.cantDeUnd || 0} unidades totales</Text>
                    </Text>
                  </View>
                  <View style={styles.summaryRow}>
                    <MaterialCommunityIcons name="chart-pie" size={14} color={colors.textSecondary} />
                    <Text style={[styles.summaryText, { color: colors.text.secondary }]}>
                      Rendimiento: <Text style={{fontWeight:'bold'}}>{newItem.cantDeUnd || 0}</Text> unds × <Text style={{fontWeight:'bold'}}>{newItem.porcionesPorUnidad || 0}</Text> {newItem.tipoPorcion || 'porc.'} = <Text style={{color: '#4ECDC4', fontWeight:'bold'}}>{newItem.cantPorcion || 0} porciones listas</Text>
                    </Text>
                  </View>
                </View>

                <View style={styles.formRow}>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>ENTRADAS</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.cantEntrada}
                      onChangeText={(val) => setNewItem({...newItem, cantEntrada: val})}
                    />
                  </View>
                  <View style={[styles.formGroup, { flex: 1 }]}>
                    <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>SALIDAS</Text>
                    <TextInput
                      style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                      keyboardType="numeric"
                      value={newItem.cantSalida}
                      onChangeText={(val) => setNewItem({...newItem, cantSalida: val})}
                    />
                  </View>
                </View>

              </ScrollView>

            </LinearGradient>
          </GlassPanel>
        </View>
      </KeyboardAvoidingView>
    </Modal>
      {/* Modal para Re-abastecimiento (Restock) */}
      <Modal
        visible={isRestockModalVisible}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setIsRestockModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1 }}
        >
          <View style={styles.modalOverlay}>
            <GlassPanel style={[styles.modalContent, { maxWidth: 400 }]}>
              <LinearGradient
                colors={darkMode ? ['#1e1e30', '#161625'] : ['#FFFFFF', '#F0F2F5']}
                style={styles.modalGradient}
              >
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.text.primary }]}>Registrar Compra</Text>
                <TouchableOpacity onPress={() => setIsRestockModalVisible(false)} style={styles.closeButton}>
                  <FontAwesome5 name="times" size={20} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={{ color: colors.textSecondary, marginBottom: 20, textAlign: 'center' }}>
                Añadiendo stock para: <Text style={{ color: colors.text.primary, fontWeight: 'bold' }}>{selectedItem?.nombre}</Text>
              </Text>

              <View style={styles.formGroup}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>CONTEO FÍSICO ANTES DE LA COMPRA (PORCIONES)</Text>
                <TextInput
                  style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                  keyboardType="numeric"
                  placeholder={`Sistema: ${selectedItem?.cantidadPorciones || 0} porciones`}
                  placeholderTextColor={colors.textSecondary}
                  value={conteoFisico}
                  onChangeText={setConteoFisico}
                />
                <Text style={{ fontSize: 11, color: colors.textSecondary, marginTop: 4 }}>
                  Déjalo vacío si no cuentas. Si escribes el físico, la diferencia se registra y ajusta el stock antes de sumar la compra.
                </Text>
              </View>

              <View style={styles.formGroup}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>CANTIDAD A AÑADIR ({selectedItem?.tipoEmpaque})</Text>
                <TextInput
                  style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                  keyboardType="numeric"
                  value={restockData.cantidad}
                  onChangeText={(val) => setRestockData({...restockData, cantidad: val})}
                  autoFocus
                />
              </View>

              <View style={styles.formGroup}>
                <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>NUEVO PRECIO DE COMPRA (RD$)</Text>
                <TextInput
                  style={[styles.modalInput, { color: colors.text.primary, borderColor: colors.border }]}
                  keyboardType="numeric"
                  placeholder="0.00"
                  value={restockData.precio}
                  onChangeText={(val) => setRestockData({...restockData, precio: val})}
                />
              </View>

              <View style={[styles.calculationSummary, { marginTop: 10 }]}>
                <Text style={[styles.summaryText, { color: colors.text.secondary }]}>
                  Incremento de Valor: <Text style={{color: colors.primary, fontWeight:'bold'}}>{formatPrice((parseFloat(restockData.cantidad) || 0) * (parseFloat(restockData.precio) || 0))}</Text>
                </Text>
              </View>

              <AppButton variant="success" solid title="CONFIRMAR ENTRADA" loading={savingAction} disabled={savingAction} onPress={handleRestock} style={{ width: '100%', marginTop: 10 }} />
            </LinearGradient>
          </GlassPanel>
        </View>
      </KeyboardAvoidingView>
    </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingTop: Platform.OS === 'android' ? 40 : 10,
    paddingHorizontal: 20,
    paddingBottom: 20,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  backButton: {
    padding: 10,
  },
  searchContainer: {
    marginTop: 5,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 15,
    paddingVertical: 12,
    borderRadius: 15,
  },
  searchInput: {
    flex: 1,
    fontSize: 16,
    padding: 0,
  },
  listContent: {
    padding: 20,
    paddingBottom: 100,
  },
  card: {
    marginBottom: 15,
    padding: 18,
    borderRadius: 24,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 15,
  },
  iconContainer: {
    width: 45,
    height: 45,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 15,
  },
  nameContainer: {
    flex: 1,
  },
  itemName: {
    fontSize: 17,
    fontWeight: '700',
  },
  itemSub: {
    fontSize: 12,
    marginTop: 2,
  },
  lowStockBadge: {
    backgroundColor: 'rgba(255, 68, 68, 0.2)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 68, 68, 0.4)',
  },
  lowStockText: {
    color: '#FF4444',
    fontSize: 10,
    fontWeight: '900',
  },
  cardContent: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(255,255,255,0.05)',
    padding: 15,
    borderRadius: 15,
    marginBottom: 15,
  },
  statBox: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  statLabel: {
    fontSize: 9,
    fontWeight: '700',
    marginBottom: 5,
    letterSpacing: 0,
    textAlign: 'center',
  },
  statValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  progressContainer: {
    flex: 1,
    marginRight: 15,
  },
  progressBar: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 3,
  },
  actionsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 1,
    gap: 10,
  },
  restockButton: {
    flexDirection: 'row',
    height: 38,
    paddingHorizontal: 15,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  restockButtonText: {
    fontSize: 11,
    fontWeight: '800',
    marginLeft: 8,
    letterSpacing: 0.5,
  },
  adjustButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 15,
    fontSize: 14,
  },
  emptyContainer: {
    alignItems: 'center',
    marginTop: 50,
  },
  emptyText: {
    marginTop: 15,
    fontSize: 16,
    fontWeight: '600',
  },
  fab: {
    position: 'absolute',
    right: 25,
    bottom: 25,
    width: 60,
    height: 60,
    borderRadius: 30,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 5,
    zIndex: 9999,
  },
  modalRow: {
    width: '100%',
    flexDirection: 'row',
    marginTop: 10,
  },
  modalActionsSection: {
    marginBottom: 25,
    padding: 15,
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 20,
  },
  sectionTitle: {
    fontSize: 10,
    fontWeight: '800',
    marginBottom: 15,
    letterSpacing: 1,
    textAlign: 'center',
  },
  modalButtonsRow: {
    flexDirection: 'row',
    gap: 15,
  },
  modalAdjustButton: {
    flex: 1,
    flexDirection: 'row',
    height: 50,
    borderRadius: 15,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.05)',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    zIndex: 10000,
  },
  modalContent: {
    width: '100%',
    maxWidth: 500,
    maxHeight: '90%',
    // En nativo el ScrollView interno (flex:1) colapsa si el padre no tiene
    // altura explícita y el modal se ve como una franja blanca. En web el
    // layout flex del navegador lo resolvía solo, por eso solo allá se veía bien.
    ...Platform.select({
      web: {},
      default: { height: '85%' },
    }),
    overflow: 'hidden',
    borderRadius: 30,
    elevation: 10,
    zIndex: 10001,
  },
  modalGradient: {
    flex: 1,
    padding: 20,
    paddingTop: 10,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '800',
  },
  closeButton: {
    padding: 5,
  },
  modalInfoCard: {
    alignItems: 'center',
    marginBottom: 25,
  },
  modalIconBox: {
    width: 80,
    height: 80,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.05)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 15,
  },
  modalItemName: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  modalItemId: {
    fontSize: 14,
    marginTop: 5,
  },
  modalStatsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: 25,
  },
  modalStatItem: {
    flex: 1,
    minWidth: '45%',
    padding: 15,
    borderRadius: 15,
    alignItems: 'center',
  },
  modalStatLabel: {
    fontSize: 10,
    fontWeight: '700',
    marginBottom: 5,
  },
  modalStatValue: {
    fontSize: 16,
    fontWeight: '800',
  },
  detailsList: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 15,
    padding: 15,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  detailLabel: {
    fontSize: 14,
    flexShrink: 1,
    marginRight: 8,
  },
  detailValue: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  formGroup: {
    marginBottom: 12,
  },
  formRow: {
    flexDirection: 'row',
    gap: 15,
  },
  inputLabel: {
    fontSize: 10,
    fontWeight: '800',
    marginBottom: 8,
    letterSpacing: 1,
  },
  modalInput: {
    height: 50,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 15,
    fontSize: 16,
    backgroundColor: 'rgba(255,255,255,0.02)',
  },
  saveButton: {
    height: 55,
    borderRadius: 15,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 20,
    marginBottom: 40,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.2,
    shadowRadius: 4,
  },
  saveButtonText: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 1,
  },
  calculationSummary: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 15,
    padding: 15,
    marginTop: 5,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)',
  },
  summaryTitle: {
    fontSize: 9,
    fontWeight: '900',
    color: '#4ECDC4',
    marginBottom: 8,
    letterSpacing: 1,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 5,
  },
  summaryText: {
    fontSize: 11,
    color: 'rgba(255,255,255,0.7)',
    marginLeft: 8,
  },
  drawerOverlay: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  drawerDismiss: {
    flex: 1,
  },
  drawerContent: {
    width: '85%',
    height: '100%',
    borderTopLeftRadius: 30,
    borderBottomLeftRadius: 30,
    overflow: 'hidden',
  },
  drawerGradient: {
    flex: 1,
    padding: 25,
    paddingTop: 50,
  },
  recipeCard: {
    backgroundColor: 'rgba(255,255,255,0.03)',
    borderRadius: 15,
    padding: 15,
    marginBottom: 15,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.05)',
  },
  recipeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },
  recipeName: {
    fontSize: 15,
    fontWeight: '800',
    marginLeft: 10,
  },
  ingredientsList: {
    paddingLeft: 26,
  },
  ingredientRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  ingName: {
    fontSize: 13,
  },
  ingQty: {
    fontSize: 13,
    fontWeight: '600',
  }
});

export default InventoryScreen;
