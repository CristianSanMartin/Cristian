/**
 * GS Prime ERP — configuración general y esquema de datos.
 *
 * Cada tabla es una hoja de la planilla vinculada. La primera fila es el
 * encabezado; las columnas se leen por nombre, así que pueden reordenarse,
 * pero los nombres deben coincidir con los definidos aquí.
 *
 * Convención de Apps Script: solo las funciones globales SIN guion bajo final
 * son invocables desde el navegador (google.script.run). Toda la lógica vive
 * en objetos (Db, Auth, Preventas, ...) que no son invocables directamente;
 * el único punto de entrada del cliente es api() en Api.js.
 *
 * Diseño funcional completo: erp/DISENO.md
 */

const APP = {
  nombre: 'GS Prime ERP',
  version: '2.68.0',
  tz: 'America/Santiago',
  iva: 0.19,
};

/** Jerarquía de roles: un rol incluye los permisos de los de menor nivel. */
// Vendedor: está entre lectura y operador; además puede usar las acciones marcadas "vendedor: true" en rutas_()
// (caja, torneos, clientes, Story). No ve costos, márgenes ni finanzas (Snapshot.paraVendedor).
const ROLES = { lectura: 1, vendedor: 1.5, operador: 2, admin: 3 };

/** Campos de auditoría comunes. */
const AUDIT_COLS = { creadoEn: 't', creadoPor: 's', actualizadoEn: 't', actualizadoPor: 's' };

/** Tipos de columna: s = texto, n = número, b = booleano, d = fecha (yyyy-MM-dd), t = fecha y hora. */
const SCHEMA = {
  Usuarios: {
    key: 'email',
    cols: { email: 's', nombre: 's', rol: 's', activo: 'b', creadoEn: 't', creadoPor: 's' },
  },
  Secuencias: {
    key: 'clave',
    cols: { clave: 's', valor: 'n' },
  },
  Proveedores: {
    key: 'id',
    cols: Object.assign({
      id: 's', nombre: 's', rut: 's', contacto: 's', despachoUmbral: 'n', despachoMonto: 'n', activo: 'b', notas: 's',
    }, AUDIT_COLS),
  },
  Productos: {
    key: 'id',
    cols: Object.assign({
      id: 's', nombre: 's', edicion: 's', idioma: 's', tipo: 's', factor: 'n', pvp: 'n', precioVenta: 'n',
      precioManual: 'b', stockMinimo: 'n', imagen: 's', codigoProveedor: 's', activo: 'b', notas: 's',
      // Marca (MARCAS u otra escrita a mano). Vacía = pendiente de asignar.
      marca: 's',
    }, AUDIT_COLS),
  },
  /** Una fila = un producto solicitado a un proveedor (PVI-000001). */
  Preventas: {
    key: 'id',
    cols: Object.assign({
      id: 's', proveedorId: 's', productoId: 's', lanzamiento: 'd', solicitado: 'n', asignado: 'n',
      estado: 's', costoNeto: 'n', notas: 's',
    }, AUDIT_COLS),
  },
  /** Factura de un proveedor (CP-0001). */
  Compras: {
    key: 'id',
    cols: Object.assign({
      id: 's', proveedorId: 's', factura: 's', fecha: 'd', despacho: 'n', notas: 's',
      // Orden de compra del proveedor (ej. Asmodee): mientras no se confirma la factura, el stock queda "en tránsito"
      // (no se puede vender). oc = N° de la OC del proveedor; fechaOc = su fecha (la factura toma la suya al confirmarse).
      oc: 's', pendienteFactura: 'b', fechaOc: 'd',
      // PDF de la factura en Drive (carpeta "Facturas" junto a la planilla): "drive:<id>".
      pdf: 's',
    }, AUDIT_COLS),
  },
  /** Línea de la factura (CPI-000001) = un lote del inventario. despacho = parte prorrateada del despacho. */
  Compras_Lineas: {
    key: 'id',
    cols: Object.assign({
      id: 's', compraId: 's', preventaId: 's', productoId: 's', cantidad: 'n', costoNeto: 'n', despacho: 'n',
    }, AUDIT_COLS),
  },
  Clientes: {
    key: 'id',
    cols: Object.assign({
      id: 's', nombre: 's', idPokemon: 's', telefono: 's', instagram: 's', notas: 's', activo: 'b',
    }, AUDIT_COLS),
  },
  /** Venta (OC-0001). abono = lo pagado al registrarla; lo demás se cobra con Cobros. comision = del medio de pago, al vender. */
  Ventas: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', clienteId: 's', canal: 's', evento: 's', medioPago: 's', boleta: 's',
      abono: 'n', comision: 'n', anulada: 'b', notas: 's',
      // Quién hizo la venta (correo): el que registró el ticket en la caja o quien la creó en Ventas.
      vendedor: 's',
    }, AUDIT_COLS),
  },
  /** Línea de venta: unidades que salen de UN lote (CPI). costo = costo unitario del lote al vender. */
  Ventas_Lineas: {
    key: 'id',
    cols: Object.assign({
      id: 's', ventaId: 's', loteId: 's', productoId: 's', cantidad: 'n', precioLista: 'n', precio: 'n', costo: 'n',
      // Líneas por monto (sin producto del inventario): singles, torneo, bazar, ajuste…
      categoria: 's', descripcion: 's',
      // Singles: de qué juego (Pokémon o MyL). Vacío = Pokémon (todo lo anterior a separarlos).
      juego: 's',
    }, AUDIT_COLS),
  },
  /** Abonos a ventas que quedaron pendientes de pago (cuentas por cobrar). */
  Cobros: {
    key: 'id',
    cols: Object.assign({
      id: 's', ventaId: 's', fecha: 'd', monto: 'n', medioPago: 's', notas: 's',
    }, AUDIT_COLS),
  },
  /** Unidades que salen del stock sin ser venta: premios de torneo, cajas abiertas, uso interno. costo = del lote. */
  Salidas: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', motivo: 's', loteId: 's', productoId: 's', cantidad: 'n', costo: 'n', notas: 's', anulada: 'b',
      // Premio de un torneo: el torneo "compra" la unidad a este precio (con IVA; por defecto el PVP).
      torneoId: 's', precio: 'n',
    }, AUDIT_COLS),
  },
  /**
   * Finanzas: movimientos de caja que no son venta ni factura de compra (aportes de capital,
   * GAV, GOPM, pagos al SII, comisiones, compras por monto como singles o bazar…).
   * tipo: ingreso | egreso. monto siempre positivo.
   */
  Finanzas: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', tipo: 's', categoria: 's', subcategoria: 's', monto: 'n', cuenta: 's', referencia: 's', notas: 's', anulado: 'b',
      // IVA incluido en el monto de un egreso con factura (crédito fiscal). 0 = boleta o sin documento.
      iva: 'n',
      // Comprobante en PDF guardado en Drive ("drive:<id>"), por ejemplo el del pago al SII.
      comprobante: 's',
      // Subcategoría de la lista cerrada CLASES_EGRESO ('' = por clasificar). "subcategoria" sigue siendo el detalle libre.
      clase: 's',
    }, AUDIT_COLS),
  },
  /** Toma de inventario: foto de lo que debería haber, conteo unidad por unidad y cierre con ajustes. */
  Tomas: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', estado: 's', notas: 's', cerradaEn: 't', cerradaPor: 's', resumen: 's',
    }, AUDIT_COLS),
  },
  /**
   * Una fila por lote con stock al iniciar la toma (esperado y marcas: "x" encontrada, "-" no),
   * más una fila por producto con unidades de sobra (loteId vacío, sobrante > 0).
   */
  Tomas_Lineas: {
    key: 'id',
    cols: { id: 's', tomaId: 's', productoId: 's', loteId: 's', esperado: 'n', marcas: 's', sobrante: 'n' },
  },
  /** Migraciones de datos ya aplicadas (ver Respaldos.js). */
  Migraciones: {
    key: 'id',
    cols: { id: 's', descripcion: 's', aplicadaEn: 't', aplicadaPor: 's' },
  },
  /** Pagos a proveedores de una factura de compra (abonos o pago total). */
  Pagos_Facturas: {
    key: 'id',
    cols: Object.assign({
      id: 's', compraId: 's', fecha: 'd', monto: 'n', cuenta: 's', notas: 's', anulado: 'b',
    }, AUDIT_COLS),
  },
  /** Caja del día: una por fecha (CJ-20261012). Se abre, se registran tickets y al cerrarla pasa todo a Ventas y Finanzas. */
  Cajas: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', estado: 's', tuuTotal: 'n', depositoTuu: 'n', comisionTuu: 'n', tuuDocs: 's', cerradaEn: 't', cerradaPor: 's', notas: 's',
      // Respaldo del cierre: saldo disponible del ERP justo al cerrar, y lo real contado después (efectivo del día y saldo total).
      // Como texto: vacío = sin dato (un 0 es un monto).
      saldoCierre: 's', efectivoReal: 's', saldoReal: 's', validadoEn: 't', validadoPor: 's', notasCierre: 's',
    }, AUDIT_COLS),
  },
  /** Tickets de la caja (TK-20261012-01): una atención. Líneas y pagos en JSON; documentos = lo que generó al cerrar. */
  Caja_Tickets: {
    key: 'id',
    cols: Object.assign({
      id: 's', cajaId: 's', tipo: 's', estado: 's', cliente: 's', canal: 's', evento: 's', lineas: 's', pagos: 's', total: 'n', cuenta: 's', documentos: 's', notas: 's',
    }, AUDIT_COLS),
  },
  /** Feriados (Chile): TUU no abona en feriados ni fines de semana. */
  Feriados: {
    key: 'fecha',
    cols: { fecha: 'd', nombre: 's' },
  },
  /**
   * Cuotas de ventas con TUU crédito en cuotas: TUU abona una por mes. ventas = JSON [{ ventaId, monto }]
   * (la cuota repartida entre los documentos del ticket). comision = real (del informe) o estimada.
   */
  Cuotas_TUU: {
    key: 'id',
    cols: Object.assign({
      id: 's', ticketId: 's', cajaId: 's', pago: 'n', numero: 'n', de: 'n', monto: 'n', ventas: 's', fechaEsperada: 'd', estado: 's',
      fechaRecibida: 'd', comisionEstimada: 'n', comision: 'n', comisionReal: 'b', idTransaccion: 's',
    }, AUDIT_COLS),
  },
  /** Transacciones del informe de abonos de TUU ya procesadas (una por transacción y cuota). */
  Abonos_TUU: {
    key: 'id',
    cols: Object.assign({
      id: 's', idTransaccion: 's', fechaVenta: 'd', tipo: 's', monto: 'n', cuota: 'n', de: 'n', montoCuota: 'n', comision: 'n',
      fechaAbono: 'd', abonado: 'n', ticketId: 's', pago: 'n', cuotaId: 's',
    }, AUDIT_COLS),
  },
  /** Torneo (TRN-0001): se crea desde el archivo .tdf de TOM; cada jugador queda como un ticket por cobrar en la caja de ese día. */
  Torneos: {
    key: 'id',
    cols: Object.assign({
      id: 's', fecha: 'd', nombre: 's', formato: 's', inscripcion: 'n', cajaId: 's', ciudad: 's', rondas: 'n', juez: 'n', juezTicket: 's', notas: 's',
      // Sobres sueltos entregados como premio (de booster boxes abiertas; sin control de stock): cantidad y total a PVP.
      sobres: 'n', sobresMonto: 'n',
      // Sobres de participación (uno por jugador, comprados informalmente): cantidad y total al precio torneo.
      participacion: 'n', participacionMonto: 'n',
      // Story del Top 5 y rankings: categoría (Interno, League Challenge, Cup), temporada y tipo de evento que
      // escribe el usuario, y el .tdf original guardado en Drive ("drive:<id>") para poder recalcular.
      categoria: 's', temporada: 's', tipoEvento: 's', tdf: 's',
      // Fondo de la Story IG (FON-0001, vacío = diseño GS Prime) y cuánto se oscurece (0–80 %).
      fondo: 's', oscurecer: 'n',
      // Nombre de la liga en la Story (Liga The Chill, Liga GS Prime u otro que se agregue).
      nombreStory: 's',
      // Pago al juez: quién es, cómo se calcula (fijo o por jugador, $700 por defecto) y si se pagó en efectivo
      // en la caja o quedó como deuda por pagar (Compras_Clientes CCL-0001).
      juezNombre: 's', juezForma: 's', juezPorJugador: 'n', juezPago: 's', juezDeuda: 's',
      // Pago en efectivo registrado directo en Finanzas (cuando se corrige con la caja del torneo ya cerrada).
      juezMov: 's',
      // Colores de las posiciones en la Story ('' = GS Prime, 'navidad', 'playa').
      tema: 's',
    }, AUDIT_COLS),
  },
  /** Jugador de un torneo (TJ-000001): Player ID de Play! Pokémon, cliente, lugar final y si juega sin costo. */
  Torneo_Jugadores: {
    key: 'id',
    cols: Object.assign({
      id: 's', torneoId: 's', popId: 's', nombre: 's', clienteId: 's', lugar: 'n', sinCosto: 'b',
      // Nombre y apellido como vienen en el .tdf, récord (victorias, derrotas, empates) y Pokémon del mazo.
      nombrePila: 's', apellido: 's', w: 'n', l: 'n', t: 'n', principal: 's', secundario: 's',
      // Año de nacimiento (del <birthdate> del .tdf; 0 = sin dato). Para el informe de jugadores.
      nacimiento: 'n',
    }, AUDIT_COLS),
  },
  /** Biblioteca de Pokémon para la Story del Top 5 (POK-0001): nombre e imagen en Drive ("drive:<id>"). */
  Pokemon: {
    key: 'id',
    // juego: '' = Pokémon (Story IG), 'MyL' = biblioteca de Mitos y Leyendas (Story MyL).
    cols: Object.assign({ id: 's', nombre: 's', imagen: 's', juego: 's' }, AUDIT_COLS),
  },
  /**
   * Créditos bancarios (CRE-0001): lo depositado (monto líquido), los gastos iniciales (impuesto, notario) y la deuda
   * de capital (monto del crédito = líquido + gastos). Sus movimientos de Finanzas se crean desde aquí.
   */
  Creditos: {
    key: 'id',
    cols: Object.assign({
      id: 's', banco: 's', operacion: 's', fecha: 'd', montoLiquido: 'n', gastosIniciales: 'n', montoCredito: 'n', tasaMensual: 'n',
      valorCuota: 'n', cuenta: 's', notas: 's', estado: 's', movIngreso: 's', movGasto: 's',
    }, AUDIT_COLS),
  },
  /** Cuotas de un crédito: capital (baja la deuda) + intereses y otros cargos (gasto financiero). */
  Credito_Cuotas: {
    key: 'id',
    cols: Object.assign({
      id: 's', creditoId: 's', numero: 'n', fecha: 'd', total: 'n', capital: 'n', estado: 's', fechaPago: 'd', movCapital: 's', movInteres: 's',
    }, AUDIT_COLS),
  },
  /**
   * Compras de singles a clientes pagadas en abonos (CCL-0001): el total comprado; cada abono es un egreso de
   * Finanzas (Compra · Singles) con referencia a esta compra. Lo que falta es "Por pagar a clientes".
   */
  /** Saldo a favor de clientes (SF-000001): cargas (+, compra de singles con crédito), usos y canjes (−). */
  Saldos_Favor: {
    key: 'id',
    cols: Object.assign({ id: 's', fecha: 'd', clienteId: 's', cliente: 's', tipo: 's', monto: 'n', ticketId: 's', referencia: 's', notas: 's', anulado: 'b' }, AUDIT_COLS),
  },
  Compras_Clientes: {
    key: 'id',
    // tipo: '' = compra de singles; 'juez' = pago al juez de un torneo que quedó como deuda.
    cols: Object.assign({ id: 's', fecha: 'd', clienteId: 's', cliente: 's', total: 'n', detalle: 's', notas: 's', anulada: 'b', tipo: 's' }, AUDIT_COLS),
  },
  /** Fondos para la Story IG (FON-0001): imagen 1080 × 1920 en Drive ("drive:<id>"). */
  Story_Fondos: {
    key: 'id',
    // juego: '' = fondos de la Story Pokémon, 'MyL' = de la Story MyL (bibliotecas separadas).
    cols: Object.assign({ id: 's', nombre: 's', imagen: 's', juego: 's' }, AUDIT_COLS),
  },
  Auditoria: {
    key: null,
    cols: { fecha: 't', usuario: 's', accion: 's', entidad: 's', entidadId: 's', detalle: 's' },
  },
};

/** Hojas de versiones anteriores que instalar() elimina si están vacías (Validaciones: siempre, ya no se usa). */
const HOJAS_OBSOLETAS = ['Pagos', 'Movimientos', 'Preventas_Lineas', 'Validaciones', 'Migracion', 'Migracion_Mapeos', 'Migracion_Caja'];

/** Marcas de productos. Las que se escriban con "Otra" salen de los productos ya guardados. */
const MARCAS = ['Pokémon', 'MyL', 'TopDeck', 'GameGenic'];

const IDIOMAS = ['ENG', 'ESP', 'JPN', 'Otro'];

/** Motivos de salida de stock que no son venta. */
const MOTIVOS_SALIDA = { premio: 'Premio', apertura: 'Caja abierta', interno: 'Uso interno', perdida: 'Pérdida' };
/** Salida de un premio de torneo (se registra desde Torneos). */
const PREMIO_TORNEO = 'premio';

/** Caja del día: medios de pago de un ticket (puede haber varios) y tipos de salida de plata. */
/** Medios de pago que pasan por la máquina TUU (cobran comisión y se abonan en 2 días hábiles). */
const TUU_MEDIOS = ['debito', 'credito'];
const MEDIOS_CAJA = { efectivo: 'Efectivo', transferencia: 'Transferencia', debito: 'TUU débito', credito: 'TUU crédito', saldo: 'Saldo a favor', cartas: 'Pago con cartas', pendiente: 'Pendiente (deuda)' };
const EGRESOS_CAJA = {
  compra_singles: { label: 'Compra de singles', categoria: 'compra', prefijo: 'Singles · ' },
  gav: { label: 'Gasto (GAV)', categoria: 'gav', prefijo: '' },
  gopm: { label: 'Gasto puesta en marcha (GOPM)', categoria: 'gopm', prefijo: '' },
  operacion: { label: 'Operación y venta (premios, ferias, envíos)', categoria: 'torneo', prefijo: '' },
  otro_egreso: { label: 'Por clasificar', categoria: 'otro_egreso', prefijo: '' },
  juez_torneo: { label: 'Pago juez de torneo', categoria: 'torneo', prefijo: 'Juez · ' },
};
/** Formatos de torneo sugeridos (el valor de inscripción por defecto sale del último torneo de ese formato). */
const FORMATOS_TORNEO = ['Torneo The Chill'];
/** Categorías de torneo (Story del Top 5 y rankings). */
const CATEGORIAS_TORNEO = ['Interno', 'League Challenge', 'Cup'];
/** Pokémon con los que parte la biblioteca de la Story (sin imagen: se suben desde la pantalla). */
const POKEMON_INICIALES = ['Archeops', 'Charizard', 'Dragapult', 'Dusknoir', 'Gardevoir', 'Gholdengo', 'Lucario', 'Lugia', 'Mewtwo', 'Ogerpon', 'Pidgeot', 'Pikachu', 'Raging Bolt', 'Snorlax'];
/** PVP de un sobre suelto (premio de torneo sin control de stock). */
const PRECIO_SOBRE_SUELTO = 6000;
/** Precio torneo de un sobre de participación (se entrega uno a cada jugador). */
const PRECIO_SOBRE_PARTICIPACION = 1500;
/** Pago al juez por participante (cuando se calcula por la cantidad de jugadores del .tdf). */
const JUEZ_POR_JUGADOR = 700;

/** Ventas por monto (sin unidades del inventario). Torneo = ingreso por servicio. */
const CATEGORIAS_VENTA = ['Singles', 'Torneo', 'Sobres sueltos', 'Bazar', 'Accesorios', 'Ajuste', 'Otro'];
/** Singles: de qué juego. El primero es el predeterminado (y el de los registros sin juego). */
const JUEGOS_SINGLES = ['Pokémon', 'MyL'];
/** Nombres fijos de la liga en la Story IG; los que se agreguen salen de los torneos ya guardados. */
const LIGAS_STORY = ['Liga The Chill', 'Liga GS Prime'];
/** Temas de colores de la Story IG ('' = GS Prime). */
const TEMAS_STORY = ['', 'navidad', 'playa'];
/** Bazar: qué se vendió. */
const GRUPOS_BAZAR = { Bebidas: ['Agua', 'Bebida', 'Energética'], Snacks: ['Chocolate', 'Chicle', 'Dulces', 'Brownie', 'Papas'] };
const TIPOS_BAZAR = GRUPOS_BAZAR.Bebidas.concat(GRUPOS_BAZAR.Snacks);
/** Precio de cada tipo de bazar (se propone al elegirlo en la venta; se puede cambiar). Los tickets antiguos con "Snack" lo conservan. */
const PRECIOS_BAZAR = { 'Agua': 1000, 'Bebida': 1200, 'Energética': 1600, 'Chocolate': 500, 'Chicle': 300, 'Dulces': 500, 'Brownie': 1000, 'Papas': 1000 };
/**
 * Las OC son solo para productos sellados del inventario. Una venta solo por monto de estas
 * categorías lleva su propio correlativo (SGL-0001, TOR-0001…). Ajuste y Otro siguen como OC.
 */
const PREFIJOS_VENTA = { 'Singles': 'SGL', 'Torneo': 'TOR', 'Sobres sueltos': 'SOB', 'Bazar': 'BAZ', 'Accesorios': 'ACC' };

/**
 * Finanzas: categorías de movimientos (la subcategoría es texto libre: socio, proveedor, concepto).
 * Préstamos sin interés (familiares, socios): el detalle es el nombre de quien prestó; prestado − devuelto
 * es lo que la tienda le debe. No son venta ni gasto: no cambian la ganancia, solo la caja.
 */
const CATEGORIAS_MOVIMIENTO = {
  ingreso: { aporte: 'Patrimonio · aporte de capital', prestamo: 'Préstamo recibido', credito: 'Crédito bancario recibido', devolucion_sii: 'Devolución SII', otro_ingreso: 'Otro ingreso' },
  egreso: {
    compra: 'Mercadería (compra por monto)', torneo: 'Operación y venta', gav: 'GAV', gopm: 'GOPM (puesta en marcha)', activo: 'Equipamiento', garantia: 'Garantías', sii: 'Impuestos', comision: 'Comisión', retiro: 'Socios · retiros y devoluciones', pago_prestamo: 'Préstamos · capital', pago_credito: 'Pago de crédito (capital)', gasto_financiero: 'Gastos financieros', otro_egreso: 'Por clasificar',
    // Devolver en dinero el saldo a favor de un cliente: sale plata, pero no es gasto (la compra ya se contó al cargarlo).
    canje_saldo: 'Canje de saldo a favor',
  },
};
/**
 * Subcategorías de los egresos (lista cerrada, por categoría). Las categorías que no están aquí no se clasifican:
 * los préstamos llevan el nombre de la persona y el crédito se maneja desde Créditos. "comision" ya no se ofrece:
 * sus movimientos pasan a Operación y venta. "otro_egreso" (Por clasificar) debe quedar en cero al cierre.
 */
const CLASES_EGRESO = {
  compra: ['Singles', 'Producto sellado', 'Accesorios', 'Bebidas', 'Snacks', 'Bazar sin detalle'],
  torneo: ['Juez', 'Premios', 'Ferias y eventos', 'Comisiones por venta', 'Embalaje y envíos', 'Diferencias TUU'],
  gav: ['Arriendo', 'Sueldos', 'Servicios básicos', 'Aseo', 'Marketing', 'Software y web', 'Legal y contable', 'Patente y multas', 'Mantención e insumos', 'Transporte', 'Equipo y celebraciones', 'Aportes y propinas'],
  gopm: ['Constitución y trámites', 'Notaría', 'Patente inicial', 'Corretaje del local'],
  activo: ['Muebles', 'Equipos', 'Habilitación del local'],
  garantia: ['Garantía de arriendo', 'Otras garantías'],
  gasto_financiero: ['Intereses', 'Gastos del crédito', 'Comisiones bancarias'],
  retiro: ['Devolución de aportes', 'Retiro de utilidades', 'Otros pagos a socios'],
  sii: ['F29 (IVA y PPM)', 'Renta anual'],
};
/** Egresos que no pasan por el clasificador. */
const EGRESOS_SIN_CLASE = ['pago_prestamo', 'pago_credito', 'canje_saldo'];
// saldo: crédito en tienda del cliente (no es dinero: no suma ni resta al saldo disponible).
// cartas: el cliente paga con cartas (se le compran singles por ese valor): tampoco es dinero.
const CUENTAS = { caja: 'Caja (efectivo)', banco: 'Banco', tuu: 'TUU', saldo: 'Saldo a favor (crédito tienda)', cartas: 'Pago con cartas (sin dinero)' };

/** Ventas: canal (Tienda por defecto) y medios de pago. */
const CANALES = ['Tienda', 'Evento', 'Instagram', 'WhatsApp', 'Otro'];
const MEDIOS_PAGO = { efectivo: 'Efectivo', transferencia: 'Transferencia', debito: 'Débito', credito: 'Crédito', saldo: 'Saldo a favor', cartas: 'Cartas', otro: 'Otro' };
/**
 * Comisión de la máquina POS (TUU, comisión mixta con abono a 2 días): % sobre la venta + monto fijo por venta,
 * más IVA sobre la comisión. Calza con el informe de abonos de TUU: $55.000 → 488 + 93 IVA = $581.
 * Es un gasto (GAV) y se descuenta de la ganancia de la venta.
 */
const COMISIONES_PAGO = {
  debito: { pct: 0.0077, fijo: 65, iva: 0.19 },
  credito: { pct: 0.0077, fijo: 65, iva: 0.19 },
};

/** Tipos de producto y su factor de conversión por defecto (unidades del proveedor por unidad comercial). */
const TIPOS_PRODUCTO = {
  // En orden alfabético, con "Otro" al final (así aparecen en las listas).
  'Accesorios': 1,
  'Battle Deck': 1,
  'Binder Colección': 1,
  'Blister': 1,
  'Booster Box': 36,
  'Booster Bundle': 1,
  'Box': 1,
  'Elite Trainer Box': 1,
  'Poster Collection': 1,
  'Premium Collection': 1,
  'Sobre': 1,
  'Tech Sticker': 1,
  'Tin / Mini Tin': 1,
  'UPC': 1,
  'Otro': 1,
};

/**
 * Estado de una preventa (un producto solicitado):
 * solicitada → asignada (o sin_asignacion si el proveedor asignó 0) → en_compra → recibida.
 */
const ESTADOS_LINEA = ['solicitada', 'asignada', 'sin_asignacion', 'en_compra', 'recibida'];

/** Error de negocio: su mensaje se muestra tal cual al usuario. */
class AppError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'AppError';
    this.code = code || 'VALIDACION';
  }
}
