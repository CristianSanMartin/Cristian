/**
 * Respaldos y migraciones.
 *
 * Respaldo = copia completa de la planilla en la carpeta "GS Prime ERP · Respaldos"
 * (junto a la planilla). Hay uno automático cada noche (se conservan los últimos 30),
 * uno antes de cada instalar/migración, y el administrador puede crear uno a mano.
 *
 * Migración = cambio único sobre datos existentes (ej. crear una llave nueva a partir
 * de otra columna). Se declara en MIGRACIONES con un id que nunca cambia; instalar()
 * ejecuta las pendientes, SIEMPRE después de un respaldo, y deja registro en la hoja
 * Migraciones para que ninguna corra dos veces.
 */

/** Migraciones de datos, en orden. Nunca editar ni quitar una ya publicada: se agrega una nueva. */
const MIGRACIONES = [
  // { id: '2026-10-01-ejemplo', descripcion: 'Qué cambia y por qué', fn: (user) => { ... } },
  {
    id: '2026-10-01-tipo-binder',
    descripcion: 'Tipo de producto "Binder / Colección" pasa a llamarse "Binder Colección"',
    fn: () => {
      const cambios = {};
      Db.all('Productos').forEach((p) => { if (p.tipo === 'Binder / Colección') cambios[p.id] = { tipo: 'Binder Colección' }; });
      if (Object.keys(cambios).length) Db.actualizarVarios('Productos', cambios);
    },
  },
  {
    id: '2026-10-03-tipos-producto',
    descripcion: 'Tipos de producto: "Accesorio" pasa a "Accesorios" y "Tin" y "Mini Tin" se unen en "Tin / Mini Tin"',
    fn: () => {
      const nuevo = { 'Accesorio': 'Accesorios', 'Tin': 'Tin / Mini Tin', 'Mini Tin': 'Tin / Mini Tin' };
      const cambios = {};
      Db.all('Productos').forEach((p) => { if (nuevo[p.tipo]) cambios[p.id] = { tipo: nuevo[p.tipo] }; });
      if (Object.keys(cambios).length) Db.actualizarVarios('Productos', cambios);
    },
  },
  {
    id: '2026-10-05-ventas-sin-oc',
    descripcion: 'Singles, torneos, sobres sueltos, bazar y accesorios dejan de usar N° de OC: pasan a SGL-, TOR-, SOB-, BAZ- y ACC-',
    fn: (user) => { Ventas.separarSinOc(user); },
  },
  {
    id: '2026-10-20-auditoria-sin-propietario',
    descripcion: 'La auditoría deja de registrar los cambios del creador del sistema: se borran sus registros anteriores',
    fn: () => {
      const prop = Audit.propietario();
      if (!prop) return;
      const todos = Db.all('Auditoria');
      const resto = todos.filter((x) => x.usuario !== prop);
      if (resto.length === todos.length) return;
      Db.vaciar('Auditoria');
      if (resto.length) Db.insertMany('Auditoria', resto);
    },
  },
  {
    id: '2026-10-06-sin-compra-acciones',
    descripcion: 'Se quita la categoría "compra de acciones / compensación a socio": sus movimientos pasan a "Otro egreso"',
    fn: () => {
      const cambios = {};
      Db.all('Finanzas').forEach((m) => { if (m.categoria === 'compra_acciones') cambios[m.id] = { categoria: 'otro_egreso', subcategoria: ('Compensación socio · ' + (m.subcategoria || '')).slice(0, 120) }; });
      if (Object.keys(cambios).length) Db.actualizarVarios('Finanzas', cambios);
    },
  },
  {
    id: '2026-10-12-feriados-chile',
    descripcion: 'Feriados de Chile 2026 y 2027 (TUU no abona en feriados ni fines de semana); se editan en Caja del día → Abonos TUU',
    fn: () => {
      const lista = [
        ['2026-01-01', 'Año Nuevo'], ['2026-04-03', 'Viernes Santo'], ['2026-04-04', 'Sábado Santo'], ['2026-05-01', 'Día del Trabajo'],
        ['2026-05-21', 'Glorias Navales'], ['2026-06-21', 'Día de los Pueblos Indígenas'], ['2026-06-29', 'San Pedro y San Pablo'],
        ['2026-07-16', 'Virgen del Carmen'], ['2026-08-15', 'Asunción de la Virgen'], ['2026-09-18', 'Independencia Nacional'],
        ['2026-09-19', 'Glorias del Ejército'], ['2026-10-12', 'Encuentro de Dos Mundos'], ['2026-10-31', 'Iglesias Evangélicas y Protestantes'],
        ['2026-11-01', 'Todos los Santos'], ['2026-12-08', 'Inmaculada Concepción'], ['2026-12-25', 'Navidad'],
        ['2027-01-01', 'Año Nuevo'], ['2027-03-26', 'Viernes Santo'], ['2027-03-27', 'Sábado Santo'], ['2027-05-01', 'Día del Trabajo'],
        ['2027-05-21', 'Glorias Navales'], ['2027-06-21', 'Día de los Pueblos Indígenas'], ['2027-06-28', 'San Pedro y San Pablo'],
        ['2027-07-16', 'Virgen del Carmen'], ['2027-08-15', 'Asunción de la Virgen'], ['2027-09-18', 'Independencia Nacional'],
        ['2027-09-19', 'Glorias del Ejército'], ['2027-10-11', 'Encuentro de Dos Mundos'], ['2027-10-31', 'Iglesias Evangélicas y Protestantes'],
        ['2027-11-01', 'Todos los Santos'], ['2027-12-08', 'Inmaculada Concepción'], ['2027-12-25', 'Navidad'],
      ];
      const ya = {};
      Db.all('Feriados').forEach((f) => { ya[f.fecha] = true; });
      const nuevos = lista.filter((x) => !ya[x[0]]).map((x) => ({ fecha: x[0], nombre: x[1] }));
      if (nuevos.length) Db.insertMany('Feriados', nuevos);
    },
  },
  {
    id: '2026-10-12-comision-tuu-iva',
    descripcion: 'Comisión TUU con IVA en las ventas desde el 01-10-2026 que tenían la comisión de la fórmula anterior (sin IVA)',
    fn: () => {
      const cambios = {};
      Db.all('Ventas').forEach((v) => {
        if (v.anulada || v.fecha < '2026-10-01' || TUU_MEDIOS.indexOf(v.medioPago) === -1 || !v.abono) return;
        const r = COMISIONES_PAGO[v.medioPago];
        if (v.comision !== Math.round(v.abono * r.pct + r.fijo)) return;   // ajustada a mano o real: no se toca
        cambios[v.id] = { comision: Economia.comisionPago(v.medioPago, v.abono) };
      });
      if (Object.keys(cambios).length) Db.actualizarVarios('Ventas', cambios);
    },
  },
  {
    id: '2026-11-01-retirar-migracion',
    descripcion: 'Se retira Migración: los pagos de facturas conciliados desde la caja diaria pasan a Pagos de facturas y se borran las hojas de la migración',
    fn: (user) => {
      const ss = Db.ss();
      const hoja = ss.getSheetByName('Migracion_Caja');
      if (hoja && hoja.getLastRow() > 1) {
        // La hoja ya no está en el esquema: se lee con su esquema de entonces (lo que importa: fila, fecha, salidas y migrada).
        SCHEMA.Migracion_Caja = { key: 'id', cols: { id: 's', fila: 'n', fecha: 'd', salidas: 'n', migrada: 's' } };
        let filas;
        try {
          filas = Db.all('Migracion_Caja');
        } finally {
          delete SCHEMA.Migracion_Caja;
          delete Db._cache.Migracion_Caja;
        }
        const pagos = [];
        filas.forEach((f) => {
          const m = /^Pago (\S+)$/.exec(String(f.migrada || '').trim());
          if (m && f.salidas > 0 && Db.get('Compras', m[1])) pagos.push({ compraId: m[1], fecha: f.fecha, monto: f.salidas, fila: f.fila });
        });
        if (pagos.length) {
          const ids = Util.reservarIds('PAG', 5, pagos.length);
          const sello = Util.sello(user, true);
          Db.insertMany('Pagos_Facturas', pagos.map((x, i) => Object.assign({
            id: ids[i], compraId: x.compraId, fecha: x.fecha, monto: x.monto, cuenta: '', anulado: false,
            notas: 'Desde la caja diaria' + (x.fila ? ' (fila ' + x.fila + ')' : ''),
          }, sello)));
        }
      }
      ['Migracion_Caja', 'Migracion', 'Migracion_Mapeos'].forEach((n) => {
        const h = ss.getSheetByName(n);
        if (h && ss.getSheets().length > 1) ss.deleteSheet(h);
      });
      const props = PropertiesService.getScriptProperties();
      ['MIGRACION_CERRADA', 'MIGRACION_IMPORTADA'].forEach((k) => props.deleteProperty(k));
    },
  },
  {
    id: '2026-11-09-comision-cuotas-tuu',
    descripcion: 'Comisión estimada de las cuotas TUU pendientes: la de la venta completa repartida entre sus cuotas (no $65 fijos por cuota)',
    fn: (user) => {
      const grupos = {};
      Db.all('Cuotas_TUU').forEach((c) => { (grupos[c.ticketId + '|' + c.pago] = grupos[c.ticketId + '|' + c.pago] || []).push(c); });
      const cambios = {};
      const ventas = {};
      Object.keys(grupos).forEach((k) => {
        const g = grupos[k];
        const total = g.reduce((s, c) => s + c.monto, 0);
        if (!total) return;
        const com = Economia.comisionPago('credito', total);
        g.filter((c) => c.estado === 'pendiente').forEach((c) => {
          const nueva = Math.round(com * c.monto / total);
          if (nueva === c.comisionEstimada) return;
          cambios[c.id] = { comisionEstimada: nueva };
          let vs = [];
          try { vs = JSON.parse(c.ventas || '[]'); } catch (e) { vs = []; }
          vs.forEach((x) => { if (x.ventaId) ventas[x.ventaId] = true; });
        });
      });
      if (Object.keys(cambios).length) Db.actualizarVarios('Cuotas_TUU', cambios);
      if (Object.keys(ventas).length) Cajas._recalcularComisiones(Object.keys(ventas), user);
    },
  },
  {
    id: '2026-11-11-cuotas-tuu-invertidas',
    descripcion: 'Informes de TUU leídos con las columnas de cuota al revés: la cuota que de verdad llegó queda recibida y la otra vuelve a pendiente',
    fn: (user) => { Cajas.repararCuotasInvertidas(user); },
  },
  {
    id: '2026-11-17-comision-cuotas-al-cobrar',
    descripcion: 'La comisión de las cuotas TUU se descuenta cuando llega cada cuota: se recalculan las ventas en cuotas y sus cajas',
    fn: (user) => {
      const ventas = {};
      Db.all('Cuotas_TUU').forEach((c) => {
        let vs = [];
        try { vs = JSON.parse(c.ventas || '[]'); } catch (e) { vs = []; }
        vs.forEach((x) => { if (x.ventaId) ventas[x.ventaId] = true; });
      });
      Cajas._actualizarComisiones(Object.keys(ventas), user);
    },
  },
  {
    id: '2026-12-01-nacimiento-jugadores',
    descripcion: 'Año de nacimiento de los jugadores de torneos, leído del .tdf guardado en Drive (para el informe de jugadores)',
    fn: (user) => {
      const cambios = {};
      Db.all('Torneos').filter((t) => t.tdf).forEach((t) => {
        let anios = {};
        try { anios = Torneos._nacimientos(DriveApp.getFileById(String(t.tdf).replace(/^drive:/, '')).getBlob().getDataAsString()); } catch (e) { return; }
        Db.all('Torneo_Jugadores').forEach((j) => {
          if (j.torneoId === t.id && !j.nacimiento && anios[j.popId]) cambios[j.id] = Object.assign({ nacimiento: anios[j.popId] }, Util.sello(user));
        });
      });
      if (Object.keys(cambios).length) Db.actualizarVarios('Torneo_Jugadores', cambios);
    },
  },
  {
    id: '2026-12-30-proveedores-imexporta-fenix',
    descripcion: 'Proveedores Imexporta (principal de Pokémon) y Fénix (TopDeck y MyL), si aún no existen',
    fn: (user) => {
      ['Imexporta', 'Fénix'].forEach((nombre) => {
        if (Db.all('Proveedores').some((x) => Util.normalizar(x.nombre).indexOf(Util.normalizar(nombre)) !== -1)) return;
        Db.insert('Proveedores', Object.assign({
          id: Util.siguienteId('PRV', 3), nombre: nombre, rut: '', contacto: '', despachoUmbral: 0, despachoMonto: 0, activo: true, notas: '',
        }, Util.sello(user, true)));
      });
    },
  },
];

const Respaldos = {
  NOMBRE_CARPETA: 'GS Prime ERP · Respaldos',
  /** Días de respaldos que se guardan (los más antiguos se envían a la papelera; siempre queda al menos uno). */
  DIAS: 7,

  /** Carpeta de respaldos: junto a la planilla (ej. "GSPrime WEB"), o en Mi unidad si no tiene carpeta. */
  carpeta() {
    const props = PropertiesService.getScriptProperties();
    const id = props.getProperty('CARPETA_RESPALDOS');
    if (id) {
      try { return DriveApp.getFolderById(id); } catch (e) { /* se recrea abajo */ }
    }
    const archivo = DriveApp.getFileById(Db.ss().getId());
    const padres = archivo.getParents();
    const carpeta = padres.hasNext() ? padres.next().createFolder(Respaldos.NOMBRE_CARPETA) : DriveApp.createFolder(Respaldos.NOMBRE_CARPETA);
    props.setProperty('CARPETA_RESPALDOS', carpeta.getId());
    return carpeta;
  },

  /** Copia completa de la planilla. motivo: "diario", "manual", "antes de instalar v2.5", etc. */
  crear(motivo, user) {
    const ss = Db.ss();
    const nombre = ss.getName() + ' · respaldo ' + Util.ahora().slice(0, 16) + ' · ' + (motivo || 'manual');
    const copia = DriveApp.getFileById(ss.getId()).makeCopy(nombre, Respaldos.carpeta());
    if (user) Audit.log(user, 'respaldo', 'Sistema', copia.getId(), { nombre: nombre });
    return { id: copia.getId(), nombre: nombre };
  },

  listar() {
    const res = [];
    const it = Respaldos.carpeta().getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (/\.json$/.test(f.getName())) continue;   // archivos de datos para la demo
      const d = f.getDateCreated();
      res.push({ id: f.getId(), nombre: f.getName(), fecha: Util.fechaHora(d), ts: d.getTime(), url: 'https://docs.google.com/spreadsheets/d/' + f.getId() });
    }
    return res.sort((a, b) => b.ts - a.ts);
  },

  /**
   * Exporta todas las hojas a un archivo JSON en la carpeta de respaldos, para cargar los
   * datos reales en la vista previa (demo). Las fechas salen como texto; la Auditoría
   * solo con sus últimos 500 registros. Se conserva solo la exportación más reciente.
   */
  exportarDemo(p, user) {
    const ss = Db.ss();
    const tz = ss.getSpreadsheetTimeZone();
    const texto = (v) => {
      if (!(v instanceof Date)) return v;
      const hora = Utilities.formatDate(v, tz, 'HH:mm:ss');
      return Utilities.formatDate(v, tz, 'yyyy-MM-dd') + (hora === '00:00:00' ? '' : ' ' + hora);
    };
    const hojas = ss.getSheets().map((sh) => {
      const filas = sh.getLastRow();
      const cols = sh.getLastColumn();
      let values = filas && cols ? sh.getRange(1, 1, filas, cols).getValues() : [];
      if (sh.getName() === 'Auditoria' && values.length > 501) values = [values[0]].concat(values.slice(-500));
      const formatos = {};
      if (filas > 1 && cols) sh.getRange(2, 1, 1, cols).getNumberFormats()[0].forEach((f, i) => { if (f === '@') formatos[i] = '@'; });
      return { nombre: sh.getName(), values: values.map((r) => r.map(texto)), formatos: formatos };
    });
    const props = PropertiesService.getScriptProperties().getProperties();
    Object.keys(props).forEach((k) => { if (/^CARPETA_/.test(k)) delete props[k]; });   // carpetas de Drive: no aplican en la demo
    const ahora = Util.ahora();
    const datos = { app: 'GS Prime ERP', version: APP.version, exportadoEn: ahora, exportadoPor: user.email, hojas: hojas, props: props };
    const carpeta = Respaldos.carpeta();
    const it = carpeta.getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (/· datos para demo .*\.json$/.test(f.getName())) f.setTrashed(true);
    }
    const nombre = ss.getName() + ' · datos para demo ' + ahora.slice(0, 16).replace(':', '.') + '.json';
    const contenido = JSON.stringify(datos);
    const archivo = carpeta.createFile(nombre, contenido, 'application/json');
    Audit.log(user, 'exportar demo', 'Sistema', archivo.getId(), { nombre: nombre, hojas: hojas.length });
    return { nombre: nombre, kb: Math.round(contenido.length / 1024), url: 'https://drive.google.com/uc?export=download&id=' + archivo.getId() };
  },

  /** Respaldo nocturno (lo llama el activador): uno por día; se guardan solo los de los últimos 7 días. */
  diario() {
    const hoy = Util.hoy();
    const lista = Respaldos.listar();
    if (!lista.some((r) => r.fecha.slice(0, 10) === hoy && /· diario$/.test(r.nombre))) Respaldos.crear('diario');
    Respaldos.limpiar();
  },

  /** Envía a la papelera los respaldos (diarios, manuales o antes de instalar) de más de 7 días; deja siempre el más reciente. */
  limpiar() {
    const limite = Date.now() - Respaldos.DIAS * 24 * 3600 * 1000;
    const it = Respaldos.carpeta().getFiles();
    const copias = [];
    while (it.hasNext()) {
      const f = it.next();
      if (!/\.json$/.test(f.getName())) copias.push(f);
    }
    copias.sort((a, b) => b.getDateCreated() - a.getDateCreated()).slice(1).forEach((f) => { if (f.getDateCreated().getTime() < limite) f.setTrashed(true); });
  },

  /** Crea el activador diario (3 a. m.) si no existe. Lo llama instalar(). */
  programar() {
    const existe = ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'respaldoDiario');
    if (!existe) ScriptApp.newTrigger('respaldoDiario').timeBased().everyDays(1).atHour(3).create();
    return !existe;
  },

  estado() {
    return {
      respaldos: Respaldos.listar(),
      programado: ScriptApp.getProjectTriggers().some((t) => t.getHandlerFunction() === 'respaldoDiario'),
      conservar: Respaldos.DIAS,
      migraciones: Db.all('Migraciones').sort((a, b) => b.aplicadaEn.localeCompare(a.aplicadaEn)),
      pendientes: Migraciones.pendientes().map((m) => ({ id: m.id, descripcion: m.descripcion })),
    };
  },
};

const Migraciones = {
  pendientes() {
    const hechas = Db.all('Migraciones').map((m) => m.id);
    return MIGRACIONES.filter((m) => hechas.indexOf(m.id) === -1);
  },

  /** Ejecuta las pendientes en orden, después de un respaldo. Si una falla, se detiene (las siguientes no corren). */
  ejecutar(user, opts) {
    const pendientes = Migraciones.pendientes();
    if (!pendientes.length) return [];
    if (!opts || opts.respaldar !== false) Respaldos.crear('antes de migrar ' + pendientes.map((m) => m.id).join(', '));
    pendientes.forEach((m) => {
      m.fn(user);
      Db.insert('Migraciones', { id: m.id, descripcion: m.descripcion, aplicadaEn: Util.ahora(), aplicadaPor: user.email || '' });
      Audit.log(user, 'migración', 'Sistema', m.id, { descripcion: m.descripcion });
    });
    return pendientes.map((m) => m.id);
  },
};

/** Activador nocturno (instalar lo programa a las 3 a. m.). */
function respaldoDiario() {
  Respaldos.diario();
}
