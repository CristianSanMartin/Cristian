/**
 * Puntos de entrada de la aplicación web.
 *
 * El navegador solo llama a api(accion, datos). Cada ruta declara el rol
 * mínimo y si escribe; las escrituras se serializan con LockService para que
 * dos usuarios no pisen la misma fila, y devuelven la foto actualizada de los
 * datos para que el cliente se refresque sin otra llamada.
 */

/**
 * Ícono de la pestaña del navegador. Apps Script solo acepta un enlace público a una imagen
 * (no una imagen incrustada): por defecto, el círculo GS del logo guardado en el repositorio.
 * Para usar otro, crea la propiedad del script FAVICON_URL con el enlace (terminado en .png).
 */
const FAVICON_URL = 'https://raw.githubusercontent.com/CristianSanMartin/Cristian/claude/erp-proyecto-profesional-sexsdd/erp/assets/favicon.png';

function doGet() {
  const html = HtmlService.createTemplateFromFile('client/index')
    .evaluate()
    .setTitle('GS Prime · ERP')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  try {
    const propia = PropertiesService.getScriptProperties().getProperty('FAVICON_URL');
    html.setFaviconUrl(propia || FAVICON_URL);
  } catch (e) { console.error('No se pudo poner el ícono de la pestaña: ' + e); }
  return html;
}

/** Inserta el contenido de otro archivo HTML del proyecto (usado desde las plantillas). */
function include_(nombre) {
  return HtmlService.createHtmlOutputFromFile(nombre).getContent();
}

function rutas_() {
  return {
    bootstrap: { rol: 'lectura', fn: (p, u) => Snapshot.build(u) },
    // Liviano: la pantalla lo consulta cada tanto para saber si otro usuario guardó algo.
    cambios: { rol: 'lectura', fn: () => ({ cambio: Api.ultimoCambio() }) },
    auditoria: { rol: 'admin', fn: () => Snapshot.auditoria() },
    vaciarAuditoria: { rol: 'admin', write: true, fn: () => { Db.vaciar('Auditoria'); } },

    guardarProveedor: { rol: 'operador', write: true, fn: Proveedores.guardar },
    archivarProveedor: { rol: 'operador', write: true, fn: Proveedores.cambiarActivo },

    fijarMarcas: { rol: 'operador', write: true, fn: Productos.fijarMarcas },
    guardarProducto: { rol: 'operador', write: true, fn: Productos.guardar },
    precioProducto: { rol: 'operador', vendedor: true, write: true, fn: Productos.cambiarPrecio },
    archivarProducto: { rol: 'operador', write: true, fn: Productos.cambiarActivo },
    eliminarProducto: { rol: 'admin', write: true, fn: Productos.eliminar },

    guardarPreventa: { rol: 'operador', write: true, fn: Preventas.guardar },
    guardarPreventas: { rol: 'operador', write: true, fn: Preventas.guardarVarios },
    eliminarPreventa: { rol: 'operador', write: true, fn: Preventas.eliminar },
    registrarAsignacion: { rol: 'operador', write: true, fn: Preventas.registrarAsignacion },
    fijarPreciosVenta: { rol: 'operador', write: true, fn: Productos.fijarPrecios },

    crearCompra: { rol: 'operador', write: true, fn: Compras.crear },
    crearCompraDirecta: { rol: 'operador', write: true, fn: Compras.crearDirecta },
    anularCompra: { rol: 'admin', write: true, fn: Compras.anular },
    quitarLineaCompra: { rol: 'admin', write: true, fn: Compras.quitarLinea },
    editarCompra: { rol: 'admin', write: true, fn: Compras.editar },
    confirmarFacturaOc: { rol: 'operador', write: true, fn: Compras.confirmarFactura },
    pdfCompra: { rol: 'operador', write: true, fn: Compras.guardarPdf },
    crearCredito: { rol: 'admin', write: true, fn: Creditos.crear },
    editarCuotaCredito: { rol: 'admin', write: true, fn: Creditos.editarCuota },
    pagarCuotaCredito: { rol: 'operador', write: true, fn: Creditos.pagarCuota },
    deshacerPagoCredito: { rol: 'admin', write: true, fn: Creditos.deshacerPago },
    anularCredito: { rol: 'admin', write: true, fn: Creditos.anular },
    verPdfCompra: { rol: 'operador', fn: Compras.verPdf },
    agregarLineaCompra: { rol: 'admin', write: true, fn: Compras.agregarLinea },
    registrarPagoCompra: { rol: 'operador', write: true, fn: Compras.registrarPago },
    anularPagoCompra: { rol: 'admin', write: true, fn: Compras.anularPago },
    reenlazarPagoCompra: { rol: 'admin', write: true, fn: Compras.reenlazarPago },
    abrirCaja: { rol: 'operador', vendedor: true, write: true, fn: Cajas.abrir },
    guardarTicket: { rol: 'operador', vendedor: true, write: true, fn: Cajas.guardarTicket },
    anularTicket: { rol: 'operador', write: true, fn: Cajas.anularTicket },
    volverTicket: { rol: 'admin', write: true, fn: Cajas.volverTicket },
    cerrarCaja: { rol: 'admin', write: true, fn: Cajas.cerrar },
    reabrirCaja: { rol: 'admin', write: true, fn: Cajas.reabrir },
    validarCierre: { rol: 'admin', write: true, fn: Cajas.validarCierre },
    conciliarTuuCaja: { rol: 'admin', write: true, fn: Cajas.conciliarTuu },
    importarAbonosTuu: { rol: 'admin', write: true, fn: Cajas.importarAbonos },
    recibirCuotaTuu: { rol: 'admin', write: true, fn: Cajas.recibirCuota },
    guardarFeriado: { rol: 'admin', write: true, fn: Cajas.guardarFeriado },
    quitarFeriado: { rol: 'admin', write: true, fn: Cajas.quitarFeriado },
    registrarSalida: { rol: 'operador', write: true, fn: Salidas.registrar },
    crearTorneo: { rol: 'operador', vendedor: true, write: true, fn: Torneos.crear },
    editarTorneo: { rol: 'operador', vendedor: true, write: true, fn: Torneos.editar },
    tdfTorneo: { rol: 'operador', vendedor: true, write: true, fn: Torneos.subirTdf },
    storyTorneo: { rol: 'operador', vendedor: true, write: true, fn: Torneos.guardarStory },
    agregarPokemon: { rol: 'operador', vendedor: true, write: true, fn: Pokemon.agregar },
    imagenPokemon: { rol: 'operador', vendedor: true, write: true, fn: Pokemon.imagen },
    eliminarPokemon: { rol: 'operador', write: true, fn: Pokemon.eliminar },
    renombrarPokemon: { rol: 'operador', vendedor: true, write: true, fn: Pokemon.renombrar },
    imagenesPokemon: { rol: 'operador', vendedor: true, fn: Pokemon.verImagenes },
    agregarFondo: { rol: 'operador', vendedor: true, write: true, fn: Fondos.agregar },
    eliminarFondo: { rol: 'operador', write: true, fn: Fondos.eliminar },
    editarFondo: { rol: 'operador', vendedor: true, write: true, fn: Fondos.editar },
    imagenFondo: { rol: 'operador', vendedor: true, fn: Fondos.verImagen },
    eliminarTorneo: { rol: 'admin', write: true, fn: Torneos.eliminar },
    vincularJugador: { rol: 'operador', vendedor: true, write: true, fn: Torneos.vincularJugador },
    cobroJugador: { rol: 'operador', vendedor: true, write: true, fn: Torneos.cambiarCobro },
    juezTorneo: { rol: 'operador', write: true, fn: Torneos.guardarJuez },
    premiosTorneo: { rol: 'operador', write: true, fn: Torneos.agregarPremios },
    sobresTorneo: { rol: 'operador', write: true, fn: Torneos.guardarSobres },
    participacionTorneo: { rol: 'operador', write: true, fn: Torneos.guardarParticipacion },
    precioPremio: { rol: 'operador', write: true, fn: Torneos.precioPremio },
    quitarPremio: { rol: 'operador', write: true, fn: Torneos.quitarPremio },
    editarPremio: { rol: 'operador', write: true, fn: Torneos.editarPremio },
    unirTickets: { rol: 'operador', vendedor: true, write: true, fn: Cajas.unirTickets },
    anularSalida: { rol: 'admin', write: true, fn: Salidas.anular },
    editarVenta: { rol: 'admin', write: true, fn: Ventas.editar },
    reclasificarVenta: { rol: 'admin', write: true, fn: Ventas.reclasificar },
    guardarMovimiento: { rol: 'operador', write: true, fn: Finanzas.guardar },
    clasificarEgresos: { rol: 'operador', write: true, fn: Finanzas.clasificar },
    dividirMovimiento: { rol: 'operador', write: true, fn: Finanzas.dividir },
    abonarPrestamo: { rol: 'operador', write: true, fn: Finanzas.abonarPrestamo },
    canjearSaldo: { rol: 'operador', write: true, fn: SaldosFavor.canjear },
    crearCompraCliente: { rol: 'operador', vendedor: true, write: true, fn: ComprasClientes.crear },
    anularCompraCliente: { rol: 'admin', write: true, fn: ComprasClientes.anular },
    abonarCompraCliente: { rol: 'operador', write: true, fn: ComprasClientes.abonar },
    anularMovimiento: { rol: 'admin', write: true, fn: Finanzas.anular },
    movimientoACobroVenta: { rol: 'admin', write: true, fn: Finanzas.aCobroVenta },
    movimientoAPagoFactura: { rol: 'admin', write: true, fn: Finanzas.aPagoFactura },
    comprobanteMovimiento: { rol: 'operador', write: true, fn: Finanzas.guardarComprobante },
    verComprobante: { rol: 'operador', fn: Finanzas.verComprobante },
    iniciarToma: { rol: 'operador', write: true, fn: Tomas.iniciar },
    guardarToma: { rol: 'operador', write: true, fn: Tomas.guardar },
    cerrarToma: { rol: 'admin', write: true, fn: Tomas.cerrar },
    anularToma: { rol: 'admin', write: true, fn: Tomas.anular },

    crearVenta: { rol: 'operador', write: true, fn: Ventas.crear },
    registrarCobro: { rol: 'operador', write: true, fn: Ventas.registrarCobro },
    abonarCliente: { rol: 'operador', write: true, fn: Ventas.abonarCliente },
    anularVenta: { rol: 'admin', write: true, fn: Ventas.anular },
    liberarNumeroVenta: { rol: 'admin', write: true, fn: Ventas.liberarNumero },
    eliminarVenta: { rol: 'admin', write: true, fn: Ventas.eliminar },
    guardarCliente: { rol: 'operador', vendedor: true, write: true, fn: Clientes.guardar },
    eliminarCliente: { rol: 'admin', write: true, fn: Clientes.eliminar },
    unirClientes: { rol: 'admin', write: true, fn: Clientes.unir },

    respaldos: { rol: 'admin', fn: () => Respaldos.estado() },
    crearRespaldo: { rol: 'admin', write: true, fn: (p, u) => Respaldos.crear('manual', u) },
    exportarDemo: { rol: 'admin', fn: Respaldos.exportarDemo },


    guardarUsuario: { rol: 'admin', write: true, fn: Usuarios.guardar },
    eliminarUsuario: { rol: 'admin', write: true, fn: Usuarios.eliminar },
  };
}

function api(accion, datos) {
  try {
    const ruta = rutas_()[accion];
    if (!ruta) throw new AppError('Acción desconocida: ' + accion);
    Db.reset();
    const user = Auth.current();
    if (!(user.rol === 'vendedor' && ruta.vendedor)) Auth.require(user, ruta.rol);
    const payload = datos && typeof datos === 'object' ? datos : {};

    const t0 = Date.now();
    if (!ruta.write) {
      const data = ruta.fn(payload, user);
      Api.medir(accion, t0, { total: Date.now() - t0 });
      return { ok: true, data: data };
    }

    const lock = LockService.getScriptLock();
    if (!lock.tryLock(20000)) throw new AppError('El sistema está ocupado con otra operación. Intenta de nuevo en unos segundos.', 'OCUPADO');
    const tLock = Date.now();
    let result;
    let tFn, tFlush;
    try {
      result = ruta.fn(payload, user);
      Api.marcarCambio(user);
      tFn = Date.now();
      SpreadsheetApp.flush();
      tFlush = Date.now();
    } finally {
      lock.releaseLock();
    }
    // La caché ya quedó al día con lo escrito: la foto de datos reutiliza lo leído (no vuelve a leer todo).
    const data = Snapshot.build(user);
    const tFin = Date.now();
    Api.medir(accion, t0, { espera: tLock - t0, accion: tFn - tLock, flush: tFlush - tFn, foto: tFin - tFlush, total: tFin - t0 });
    return { ok: true, result: result == null ? null : JSON.parse(JSON.stringify(result)), data: data };
  } catch (err) {
    if (!(err instanceof AppError)) console.error(accion, err && err.stack ? err.stack : err);
    return {
      ok: false,
      code: err instanceof AppError ? err.code : 'ERROR_INTERNO',
      error: err instanceof AppError ? err.message : 'Error inesperado: ' + (err && err.message ? err.message : err),
    };
  }
}

const Api = {
  /** Sello del último guardado (cualquier usuario): las otras pantallas abiertas lo comparan para refrescarse solas. */
  marcarCambio(user) {
    try { PropertiesService.getScriptProperties().setProperty('ULTIMO_CAMBIO', Date.now() + '|' + user.email); } catch (e) { /* no es crítico */ }
  },
  ultimoCambio() {
    try { return PropertiesService.getScriptProperties().getProperty('ULTIMO_CAMBIO') || ''; } catch (e) { return ''; }
  },

  /**
   * Tiempos de cada llamada en los registros de ejecución de Apps Script (Ejecuciones → registros):
   * espera del candado, la acción, el guardado en la planilla (flush), la foto de datos que vuelve a la
   * pantalla, y qué hojas se leyeron (veces, filas y milisegundos). Las llamadas de más de 3 s se marcan.
   */
  medir(accion, t0, ms) {
    const st = Db.stats;
    const hojas = Object.keys(st.tablas).sort((a, b) => st.tablas[b].ms - st.tablas[a].ms).slice(0, 6)
      .map((t) => t + ' ' + st.tablas[t].lecturas + '×' + st.tablas[t].filas + ' filas ' + st.tablas[t].ms + 'ms').join(' · ');
    const linea = '[tiempos] ' + accion + ' ' + JSON.stringify(ms) + ' lecturas=' + st.lecturas + ' (' + st.filas + ' filas, ' + st.msLectura + 'ms) escrituras=' + st.escrituras + ' | ' + hojas;
    if (ms.total > 3000) console.warn(linea); else console.log(linea);
  },
};

/**
 * Prepara la planilla: crea o actualiza las hojas, registra a quien lo ejecuta
 * como primer administrador y carga el proveedor Asmodee. Se ejecuta desde el
 * editor de Apps Script (o el menú "GS Prime ERP" de la planilla). Es idempotente:
 * nunca borra datos; las hojas vacías quedan con el encabezado de esta versión.
 */
function instalar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Ejecuta instalar() desde el proyecto de Apps Script vinculado a la planilla del ERP.');
  PropertiesService.getScriptProperties().setProperty('SPREADSHEET_ID', ss.getId());
  Db._ss = ss;
  Db.reset();
  const mensaje = [];

  // v2.1 usaba "Preventas" como encabezado de proforma. Si tiene datos, se respalda antes de crear la nueva.
  const antigua = ss.getSheetByName('Preventas');
  if (antigua && antigua.getLastRow() > 1) {
    const enc = antigua.getRange(1, 1, 1, antigua.getLastColumn()).getValues()[0].map(String);
    if (enc.indexOf('productoId') === -1) {
      antigua.setName('Preventas_v2_1');
      mensaje.push('La hoja "Preventas" de la versión anterior se renombró a "Preventas_v2_1" como respaldo.');
    }
  }
  // Si la planilla ya tiene datos, primero se respalda (así cualquier cambio de estructura se puede deshacer).
  const conDatos = ['Preventas', 'Compras', 'Ventas'].some((t) => { const h = ss.getSheetByName(t); return h && h.getLastRow() > 1; });
  if (conDatos) {
    const r = Respaldos.crear('antes de instalar v' + APP.version);
    mensaje.push('Respaldo creado: "' + r.nombre + '".');
  }
  Object.keys(SCHEMA).forEach((t) => Db.ensureSheet(t));

  HOJAS_OBSOLETAS.concat(['Hoja 1', 'Sheet1']).forEach((nombre) => {
    const hoja = ss.getSheetByName(nombre);
    if (hoja && (hoja.getLastRow() <= 1 || nombre === 'Validaciones') && ss.getSheets().length > 1) {
      ss.deleteSheet(hoja);
      if (HOJAS_OBSOLETAS.indexOf(nombre) !== -1) mensaje.push('Se eliminó la hoja "' + nombre + '" de la versión anterior.');
    }
  });

  // Solo se crea un administrador cuando todavía no hay usuarios: evita que
  // alguien con acceso a la app se autoasigne permisos llamando a instalar().
  const email = Auth.email();
  if (Db.all('Usuarios').length === 0) {
    if (!email) throw new Error('No se pudo leer tu correo de Google para registrarte como administrador.');
    Db.insert('Usuarios', { email: email, nombre: email.split('@')[0], rol: 'admin', activo: true, creadoEn: Util.ahora(), creadoPor: 'instalar' });
    mensaje.push(email + ' quedó registrado como administrador.');
  }
  const sistema = { email: email || 'instalar' };
  if (Db.all('Proveedores').length === 0) {
    Db.insert('Proveedores', Object.assign({
      id: Util.siguienteId('PRV', 3), nombre: 'Asmodee', rut: '', contacto: '',
      despachoUmbral: 1000000, despachoMonto: 15000, activo: true, notas: 'Despacho gratis desde $1.000.000 neto; si no, $15.000 neto.',
    }, Util.sello(sistema, true)));
    mensaje.push('Proveedor Asmodee creado con su regla de despacho.');
  }
  if (Pokemon.sembrar(sistema)) mensaje.push('Biblioteca de Pokémon creada para la Story del Top 5 (súbeles imagen desde Story Top 5).');
  const migradas = Migraciones.ejecutar(sistema, { respaldar: conDatos });   // planilla vacía: nada que respaldar
  if (migradas.length) mensaje.push('Migraciones aplicadas: ' + migradas.join(', ') + '.');
  if (Respaldos.programar()) mensaje.push('Respaldo automático programado todas las noches (se guardan los de los últimos ' + Respaldos.DIAS + ' días).');
  if (Imagenes.preparar()) mensaje.push('Se creó la carpeta "' + Imagenes.NOMBRE_CARPETA + '" en tu Google Drive para las imágenes de productos.');
  Audit.log(sistema, 'instalar', 'Sistema', '', { version: APP.version });
  mensaje.push('Hojas listas (versión ' + APP.version + '): ' + Object.keys(SCHEMA).join(', ') + '.');
  return mensaje.join(' ');
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('GS Prime ERP')
    .addItem('Instalar / actualizar hojas', 'instalarDesdeMenu')
    .addToUi();
}

function instalarDesdeMenu() {
  SpreadsheetApp.getUi().alert(instalar());
}

/** Foto completa de los datos visibles para el usuario, con los cálculos ya hechos. */
const Snapshot = {
  build(user) {
    const proveedores = Db.all('Proveedores');
    const productos = Db.all('Productos');
    const preventas = Preventas.vista(productos, proveedores);
    const clientes = Db.all('Clientes');
    const ventas = Ventas.vista(productos, clientes);
    // Ventas con TUU de la caja del día: por abonar hasta que llega el informe de TUU.
    const abonos = Cajas.estadoAbonos();
    ventas.ventas.forEach((v) => { if (abonos[v.id]) v.tuuAbono = abonos[v.id]; });
    const compras = Compras.vista(productos, proveedores, ventas.porLote);
    // Factura en la que quedó cada preventa recibida.
    const facturaDe = {};
    compras.lotes.forEach((l) => { facturaDe[l.preventaId] = { compraId: l.compraId, factura: l.factura }; });
    preventas.forEach((pv) => Object.assign(pv, facturaDe[pv.id] || { compraId: '', factura: '' }));

    // Último costo neto conocido de cada producto (de su pedido más reciente: ver Preventas.fechaRef).
    const ultimoCosto = {};
    preventas.forEach((pv) => {
      const prev = ultimoCosto[pv.productoId];
      if (!prev || pv.fechaRef >= prev.fecha) ultimoCosto[pv.productoId] = { fecha: pv.fechaRef, costo: pv.costoNeto };
    });
    const prods = productos.map((p) => {
      const costo = ultimoCosto[p.id] ? ultimoCosto[p.id].costo : 0;
      const e = Economia.unidad(costo, Productos.precio(p));
      return Object.assign(p, {
        nombreCompleto: Productos.nombreCompleto(p),
        precio: Productos.precio(p),
        ultimoCosto: costo,
        gananciaUnidad: costo ? e.ganancia : null,
        margen: costo ? e.margen : null,
      });
    });

    // Ficha de cada cliente: compras, total gastado, deuda y última compra (ventas no anuladas).
    const clis = clientes.map((c) => {
      const suyas = ventas.ventas.filter((v) => v.clienteId === c.id && !v.anulada);
      return Object.assign(c, {
        compras: suyas.length,
        totalGastado: suyas.reduce((t, v) => t + v.total, 0),
        deuda: suyas.reduce((t, v) => t + v.saldo, 0),
        ultimaCompra: suyas.reduce((m, v) => (v.fecha > m ? v.fecha : m), ''),
      });
    });

    return Snapshot.compactar({
      app: { nombre: APP.nombre, version: APP.version, iva: APP.iva },
      hoy: Util.hoy(),
      cambio: Api.ultimoCambio(),
      user: { email: user.email, nombre: user.nombre, rol: user.rol },
      catalogos: {
        idiomas: IDIOMAS, marcas: MARCAS, tipos: TIPOS_PRODUCTO, canales: CANALES, mediosPago: MEDIOS_PAGO, comisiones: COMISIONES_PAGO,
        categoriasVenta: CATEGORIAS_VENTA, motivosSalida: MOTIVOS_SALIDA, mediosCaja: MEDIOS_CAJA, egresosCaja: EGRESOS_CAJA, categoriasMovimiento: CATEGORIAS_MOVIMIENTO, clasesEgreso: CLASES_EGRESO, egresosSinClase: EGRESOS_SIN_CLASE, cuentas: CUENTAS, formatosTorneo: FORMATOS_TORNEO, categoriasTorneo: CATEGORIAS_TORNEO, tiposBazar: TIPOS_BAZAR, gruposBazar: GRUPOS_BAZAR, preciosBazar: PRECIOS_BAZAR, juegosSingles: JUEGOS_SINGLES, ligasStory: LIGAS_STORY, precioSobre: PRECIO_SOBRE_SUELTO, precioParticipacion: PRECIO_SOBRE_PARTICIPACION, juezPorJugador: JUEZ_POR_JUGADOR,
      },
      proveedores: proveedores,
      productos: prods,
      preventas: preventas,
      compras: compras.compras,
      lotes: compras.lotes,
      tomas: Tomas.vista(),
      movimientos: Finanzas.vista(),
      creditos: Creditos.vista(),
      comprasClientes: ComprasClientes.vista(),
      saldosFavor: SaldosFavor.vista(),
      pagosFacturas: Compras.pagos(),
      salidas: Salidas.vista(),
      torneos: Torneos.vista(ventas.ventas, clis),
      pokemon: Pokemon.vista(),
      fondos: Fondos.vista(),
      cajas: Cajas.vista(),
      tuu: {
        esperados: Cajas.abonosEsperados(),
        cuotas: Db.all('Cuotas_TUU').map((c) => Object.assign({}, c, { ventas: undefined })),
        abonos: Db.all('Abonos_TUU').slice(-200),
        feriados: Db.all('Feriados').sort((a, b) => String(a.fecha).localeCompare(String(b.fecha))),
      },
      ventas: ventas.ventas,
      clientes: clis,
      usuarios: Auth.puede(user, 'admin') ? Db.all('Usuarios') : [],
    }, user);
  },

  /**
   * Foto de datos de un vendedor: sin finanzas, compras, créditos ni costos o márgenes (no viajan al navegador).
   * Ve lo que necesita para vender: caja, productos con stock y precio, torneos, clientes y sus deudas.
   */
  paraVendedor(foto) {
    ['movimientos', 'creditos', 'comprasClientes', 'pagosFacturas', 'compras', 'preventas', 'tomas', 'salidas'].forEach((k) => { foto[k] = []; });
    const COSTO = ['costo', 'costoNeto', 'valorUnitario', 'valorInventario', 'ganancia', 'gananciaUnidad', 'gananciaProyectada', 'gananciaAcumulada', 'credito', 'debito', 'pagoSii', 'ventaNeta', 'despachoUnidad', 'margen', 'proveedor', 'factura'];
    const limpiar = (o) => { COSTO.forEach((k) => { if (k in o) delete o[k]; }); return o; };
    foto.lotes.forEach((l) => { limpiar(l); delete l.unidadesVendidas; });
    foto.ventas.forEach((v) => { (v.lineas || []).forEach(limpiar); delete v.comision; delete v.ganancia; });
    foto.torneos.forEach((t) => {
      (t.premios || []).forEach((x) => { delete x.costo; });
      const r = t.resultado || {};
      t.resultado = { jugadores: r.jugadores, pagan: r.pagan, inscripciones: r.inscripciones, porCobrar: r.porCobrar };
    });
    (foto.productos || []).forEach((p) => { ['ultimoCosto', 'costoPromedio', 'margen'].forEach((k) => { delete p[k]; }); });
    (foto.cajas || []).forEach((c) => { ['comisionTuu', 'depositoTuu', 'saldoCierre', 'saldoReal', 'efectivoReal', 'notasCierre'].forEach((k) => { delete c[k]; }); });
    foto.tuu = { esperados: [], cuotas: [], abonos: [], feriados: foto.tuu.feriados };
    return foto;
  },

  /**
   * Achica la foto de datos que viaja al navegador en cada carga y en cada guardado:
   * - los productos de cada factura no se repiten (ya vienen en "lotes"; la pantalla los vuelve a unir);
   * - quién y cuándo creó o modificó cada registro solo va donde se muestra (tickets de la caja,
   *   usuarios, tomas y torneos);
   * - los montos con decimales (1 o más: costos con despacho prorrateado, ganancias…) se redondean a
   *   2 decimales; las tasas y porcentajes (menores que 1, como la comisión 0,0077) y los catálogos no se tocan.
   */
  compactar(foto, user) {
    if (user && user.rol === 'vendedor') Snapshot.paraVendedor(foto);
    const CON_AUDITORIA = { cajas: true, usuarios: true, tomas: true, torneos: true };
    const AUDITORIA = { creadoEn: true, creadoPor: true, actualizadoEn: true, actualizadoPor: true };
    foto.compras.forEach((c) => { delete c.lineas; });
    Object.keys(foto).forEach((k) => {
      if (k === 'catalogos' || k === 'app') return;
      const conAud = CON_AUDITORIA[k];
      foto[k] = JSON.parse(JSON.stringify(foto[k], (clave, v) => {
        if (!conAud && AUDITORIA[clave]) return undefined;
        return typeof v === 'number' && !Number.isInteger(v) && Math.abs(v) >= 1 ? Math.round(v * 100) / 100 : v;
      }));
    });
    return foto;
  },

  auditoria() {
    return Db.all('Auditoria').slice(-300).reverse();
  },
};
