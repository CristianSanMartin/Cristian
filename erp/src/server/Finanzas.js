/**
 * Finanzas: movimientos de caja que no son una venta ni una factura de compra.
 * Ingresos: aportes de capital (subcategoría = socio), otros ingresos.
 * Egresos: compras por monto (singles por lote, bazar, mercadería sin inventario),
 * GAV, GOPM, pagos al SII, comisiones, retiros.
 *
 * El resumen mensual (ventas, compras, gastos y resultado) se arma en la pantalla
 * con las ventas, las facturas de compra y estos movimientos.
 */
const Finanzas = {
  validar(p) {
    const tipo = Util.opcion(p.tipo, 'El tipo', Object.keys(CATEGORIAS_MOVIMIENTO));
    const clases = (tipo === 'egreso' && CLASES_EGRESO[p.categoria]) || [];
    return {
      fecha: Util.fecha(p.fecha, 'La fecha', { requerido: true }),
      tipo: tipo,
      categoria: Util.opcion(p.categoria, 'La categoría', Object.keys(CATEGORIAS_MOVIMIENTO[tipo])),
      clase: p.clase && clases.length ? Util.opcion(p.clase, 'La subcategoría', clases) : '',
      subcategoria: Util.texto(p.subcategoria, 'El detalle', { max: 120 }),
      monto: Util.entero(p.monto, 'El monto', { requerido: true, min: 1 }),
      cuenta: p.cuenta ? Util.opcion(p.cuenta, 'La cuenta', Object.keys(CUENTAS)) : '',
      referencia: Util.texto(p.referencia, 'La referencia', { max: 80 }),
      notas: Util.texto(p.notas, 'Las notas', { max: 300 }),
      iva: tipo === 'egreso' && p.iva !== '' && p.iva != null ? Util.entero(p.iva, 'El IVA de la factura', { min: 0, max: Util.entero(p.monto, 'El monto', { requerido: true, min: 1 }) }) : 0,
    };
  },

  /** Préstamos sin interés por persona: { clave: { nombre, prestado, devuelto } } (sin contar el movimiento `sinId`). */
  prestamos(sinId) {
    const res = {};
    Db.all('Finanzas').forEach((m) => {
      if (m.anulado || m.id === sinId || (m.categoria !== 'prestamo' && m.categoria !== 'pago_prestamo')) return;
      const k = Util.normalizar(m.subcategoria);
      const x = res[k] = res[k] || { nombre: m.subcategoria, prestado: 0, devuelto: 0 };
      if (m.categoria === 'prestamo') x.prestado += m.monto; else x.devuelto += m.monto;
    });
    return res;
  },

  /**
   * Cada préstamo de una persona con lo que se le ha pagado: los abonos con referencia a un préstamo (MOV-…) van
   * a ese; los demás (anteriores a separarlos) pagan primero el más antiguo. [{ id, fecha, monto, pagado, saldo }]
   */
  detallePrestamos(nombre) {
    const k = Util.normalizar(nombre);
    const movs = Db.all('Finanzas').filter((m) => !m.anulado && Util.normalizar(m.subcategoria) === k && (m.categoria === 'prestamo' || m.categoria === 'pago_prestamo'));
    const lista = movs.filter((m) => m.categoria === 'prestamo').sort((a, b) => (String(a.fecha) + a.id).localeCompare(String(b.fecha) + b.id))
      .map((m) => ({ id: m.id, fecha: m.fecha, monto: m.monto, pagado: 0, notas: m.notas || '' }));
    const porId = {};
    lista.forEach((x) => { porId[x.id] = x; });
    let libre = 0;
    movs.filter((m) => m.categoria === 'pago_prestamo').forEach((m) => { if (porId[m.referencia]) porId[m.referencia].pagado += m.monto; else libre += m.monto; });
    lista.forEach((x) => { const u = Math.min(libre, Math.max(0, x.monto - x.pagado)); x.pagado += u; libre -= u; });
    return lista.map((x) => Object.assign(x, { saldo: x.monto - x.pagado }));
  },

  /**
   * Abono a lo que se le debe a una persona: a un préstamo en particular o, sin elegir, desde el más antiguo
   * (un movimiento "Devolución de préstamo" por cada préstamo que toca). p: { nombre, prestamoId, monto, fecha, cuenta, notas }
   */
  abonarPrestamo(p, user) {
    const lista = Finanzas.detallePrestamos(p.nombre).filter((x) => x.saldo > 0);
    if (!lista.length) throw new AppError('No hay préstamos por pagar de "' + (p.nombre || '') + '".');
    const debe = lista.reduce((t, x) => t + x.saldo, 0);
    const destino = p.prestamoId ? lista.filter((x) => x.id === String(p.prestamoId)) : lista;
    if (p.prestamoId && !destino.length) throw new AppError('El préstamo ' + p.prestamoId + ' no existe o ya está pagado.');
    const max = destino.reduce((t, x) => t + x.saldo, 0);
    const monto = Util.entero(p.monto, 'El monto', { requerido: true, min: 1, max: max });
    let resto = monto;
    const movs = [];
    destino.forEach((x) => {
      if (!resto) return;
      const parte = Math.min(resto, x.saldo);
      resto -= parte;
      movs.push(Finanzas.guardar({ fecha: p.fecha, tipo: 'egreso', categoria: 'pago_prestamo', subcategoria: p.nombre, monto: parte, cuenta: p.cuenta, referencia: x.id, notas: p.notas }, user).id);
    });
    return { movimientos: movs, debe: debe - monto };
  },

  /** Un préstamo necesita el nombre de quien prestó; una devolución no puede pasar de lo que se le debe. */
  _validarPrestamo(datos, id) {
    if (datos.categoria !== 'prestamo' && datos.categoria !== 'pago_prestamo') return;
    if (!datos.subcategoria) throw new AppError('Escribe en el detalle quién ' + (datos.categoria === 'prestamo' ? 'prestó la plata' : 'recibe la devolución') + '.');
    if (datos.categoria !== 'pago_prestamo') return;
    const x = Finanzas.prestamos(id)[Util.normalizar(datos.subcategoria)];
    const debe = x ? x.prestado - x.devuelto : 0;
    if (!x) throw new AppError('No hay préstamos de "' + datos.subcategoria + '". Escribe el nombre igual que en el préstamo recibido.');
    if (datos.monto > debe) throw new AppError('A ' + x.nombre + ' se le deben ' + ('$' + String(Math.round(debe)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')) + '; la devolución no puede ser mayor.');
    datos.subcategoria = x.nombre;   // mismo nombre que el préstamo, para agruparlos
  },

  guardar(p, user) {
    const datos = Finanzas.validar(p);
    Finanzas._validarPrestamo(datos, p.id ? String(p.id) : '');
    if (p.id) {
      const actual = Finanzas.requerir(p.id);
      if (actual.anulado) throw new AppError('El movimiento ' + actual.id + ' está anulado.');
      // Sin subcategoría en el pedido (otro módulo que edita el movimiento): se conserva mientras no cambie la categoría.
      if (p.clase === undefined && datos.categoria === actual.categoria) datos.clase = actual.clase;
      Audit.log(user, 'editar', 'Movimiento', actual.id, Audit.diff(actual, Object.assign({}, actual, datos)));
      return Db.update('Finanzas', actual.id, Object.assign(datos, Util.sello(user)));
    }
    const mov = Object.assign({ id: Util.siguienteId('MOV', 5), anulado: false }, datos, Util.sello(user, true));
    Db.insert('Finanzas', mov);
    Audit.log(user, 'crear', 'Movimiento', mov.id, { tipo: mov.tipo, categoria: mov.categoria, monto: mov.monto });
    return mov;
  },

  /**
   * Divide un egreso en varios (ej. un pago que juntó arriendo, garantía y notaría). La primera parte se queda con
   * el movimiento original (su id, comprobante y auditoría); las demás son movimientos nuevos con la misma fecha y
   * cuenta, que anotan de cuál salieron. Las partes deben sumar exactamente el monto original: el saldo no cambia.
   * p: { id, partes: [{ monto, categoria, clase, subcategoria }] }
   */
  dividir(p, user) {
    const m = Finanzas.requerir(p.id);
    if (m.anulado) throw new AppError('El movimiento ' + m.id + ' está anulado.');
    if (m.tipo !== 'egreso') throw new AppError('Solo se dividen egresos.');
    if (EGRESOS_SIN_CLASE.indexOf(m.categoria) !== -1 || m.referencia) throw new AppError('El movimiento ' + m.id + ' viene de otro módulo (caja, préstamo, crédito o deuda): corrígelo allí.');
    if (m.iva) throw new AppError('El movimiento ' + m.id + ' tiene IVA de factura: no se puede dividir.');
    const partes = (Array.isArray(p.partes) ? p.partes : []).map((x, i) => {
      const categoria = Util.opcion(x.categoria, 'La categoría de la parte ' + (i + 1), Object.keys(CLASES_EGRESO));
      return {
        monto: Util.entero(x.monto, 'El monto de la parte ' + (i + 1), { requerido: true, min: 1 }), categoria: categoria,
        clase: Util.opcion(x.clase, 'La subcategoría de la parte ' + (i + 1), CLASES_EGRESO[categoria]),
        subcategoria: Util.texto(x.subcategoria == null ? m.subcategoria : x.subcategoria, 'El detalle de la parte ' + (i + 1), { max: 120 }),
      };
    });
    if (partes.length < 2) throw new AppError('Divide en al menos dos partes.');
    const suma = partes.reduce((t, x) => t + x.monto, 0);
    if (suma !== m.monto) throw new AppError('Las partes suman $' + suma + ' y el movimiento es de $' + m.monto + ': deben ser iguales.');
    const nuevos = partes.slice(1).map((x) => Finanzas.guardar({ fecha: m.fecha, tipo: 'egreso', categoria: x.categoria, clase: x.clase, subcategoria: x.subcategoria,
      monto: x.monto, cuenta: m.cuenta, notas: ('Dividido de ' + m.id + (m.notas ? ' · ' + m.notas : '')).slice(0, 300) }, user).id);
    const antes = { monto: m.monto, categoria: m.categoria, clase: m.clase || '' };
    Db.update('Finanzas', m.id, Object.assign({ monto: partes[0].monto, categoria: partes[0].categoria, clase: partes[0].clase, subcategoria: partes[0].subcategoria,
      notas: ((m.notas ? m.notas + ' · ' : '') + 'Dividido en ' + m.id + ', ' + nuevos.join(', ')).slice(0, 300) }, Util.sello(user)));
    Audit.log(user, 'dividir', 'Movimiento', m.id, { antes: antes.monto + ' ' + antes.categoria + '/' + antes.clase, partes: partes.map((x) => x.monto + ' ' + x.categoria + '/' + x.clase).join(', '), nuevos: nuevos.join(', ') });
    return { id: m.id, nuevos: nuevos };
  },

  /**
   * Clasifica varios egresos de una vez: [{ id, categoria, clase }]. Todo o nada. Solo cambia la categoría y la
   * subcategoría: fecha, monto, cuenta y detalle quedan igual (el saldo y el flujo no se mueven).
   */
  clasificar(p, user) {
    const entrada = Array.isArray(p.movimientos) ? p.movimientos : [];
    if (!entrada.length) throw new AppError('No hay egresos para clasificar.');
    const cambios = {};
    const detalle = [];
    entrada.forEach((x) => {
      const m = Finanzas.requerir(x.id);
      if (m.anulado) throw new AppError('El movimiento ' + m.id + ' está anulado.');
      if (m.tipo !== 'egreso' || EGRESOS_SIN_CLASE.indexOf(m.categoria) !== -1) throw new AppError('El movimiento ' + m.id + ' no se clasifica aquí.');
      const categoria = Util.opcion(x.categoria, 'La categoría de ' + m.id, Object.keys(CLASES_EGRESO));
      const clase = Util.opcion(x.clase, 'La subcategoría de ' + m.id, CLASES_EGRESO[categoria]);
      cambios[m.id] = Object.assign({ categoria: categoria, clase: clase }, Util.sello(user));
      detalle.push(m.id + ': ' + m.categoria + (m.clase ? '/' + m.clase : '') + ' → ' + categoria + '/' + clase);
    });
    Db.actualizarVarios('Finanzas', cambios);
    Audit.log(user, 'clasificar egresos', 'Movimiento', Object.keys(cambios).join(', ').slice(0, 200), { cambios: detalle.join(', ') });
    return { cantidad: Object.keys(cambios).length };
  },

  anular(p, user) {
    const mov = Finanzas.requerir(p.id);
    if (mov.anulado) throw new AppError('El movimiento ' + mov.id + ' ya está anulado.');
    Db.update('Finanzas', mov.id, Object.assign({ anulado: true }, Util.sello(user)));
    Audit.log(user, 'anular', 'Movimiento', mov.id, { monto: mov.monto, categoria: mov.categoria });
  },

  /**
   * Un egreso que en realidad fue el pago (total o parcial) de una factura de compra: se registra como
   * pago de esa factura (misma fecha, monto y cuenta) y el movimiento queda anulado, para no contarlo dos veces.
   */
  /**
   * Un ingreso que en realidad fue el abono de una venta con saldo pendiente: se registra como abono de esa
   * venta (misma fecha y monto) y el movimiento queda anulado, para no contarlo dos veces.
   */
  aCobroVenta(p, user) {
    const mov = Finanzas.requerir(p.id);
    if (mov.anulado) throw new AppError('El movimiento ' + mov.id + ' está anulado.');
    if (mov.tipo !== 'ingreso') throw new AppError('Solo un ingreso puede ser el abono de una venta.');
    const v = Ventas.requerir(p.ventaId);
    const saldo = v.anulada ? 0 : Ventas.saldo(v);
    if (saldo <= 0) throw new AppError('La venta ' + v.id + ' no tiene saldo pendiente.');
    if (mov.monto > saldo) throw new AppError('El ingreso es de $' + mov.monto + ' y ' + v.id + ' debe $' + saldo + '.');
    const cobro = Ventas.registrarCobro({
      ventaId: v.id, fecha: mov.fecha, monto: mov.monto, medioPago: { caja: 'efectivo', tuu: 'debito' }[mov.cuenta] || 'transferencia',
      notas: ('Desde ' + mov.id + (mov.subcategoria ? ' · ' + mov.subcategoria : '') + (mov.referencia ? ' · ' + mov.referencia : '')).slice(0, 300),
    }, user);
    const nota = 'Pasado a abono de ' + v.id + ' (' + cobro.id + ')';
    Db.update('Finanzas', mov.id, Object.assign({ anulado: true, notas: [mov.notas, nota].filter(Boolean).join(' · ').slice(-300) }, Util.sello(user)));
    Audit.log(user, 'a abono de venta', 'Movimiento', mov.id, { venta: v.id, cobro: cobro.id, monto: mov.monto });
    return { cobro: cobro.id, ventaId: v.id };
  },

  aPagoFactura(p, user) {
    const mov = Finanzas.requerir(p.id);
    if (mov.anulado) throw new AppError('El movimiento ' + mov.id + ' está anulado.');
    if (mov.tipo !== 'egreso') throw new AppError('Solo un egreso puede ser el pago de una factura.');
    const compra = Compras.requerir(p.compraId);
    const pago = Compras.registrarPago({
      compraId: compra.id, fecha: mov.fecha, monto: mov.monto, cuenta: mov.cuenta,
      notas: ('Desde ' + mov.id + (mov.subcategoria ? ' · ' + mov.subcategoria : '') + (mov.referencia ? ' · ' + mov.referencia : '')).slice(0, 300),
    }, user);
    const nota = 'Pasado a pago de la factura ' + compra.factura + ' (' + compra.id + ', ' + pago.id + ')';
    Db.update('Finanzas', mov.id, Object.assign({ anulado: true, notas: [mov.notas, nota].filter(Boolean).join(' · ').slice(-300) }, Util.sello(user)));
    Audit.log(user, 'a pago de factura', 'Movimiento', mov.id, { compra: compra.id, pago: pago.id, monto: mov.monto });
    return { pago: pago.id, compraId: compra.id };
  },

  requerir(id) {
    const m = Db.get('Finanzas', String(id || ''));
    if (!m) throw new AppError('El movimiento no existe.', 'NO_ENCONTRADO');
    return m;
  },

  /**
   * Sube (o reemplaza) el comprobante en PDF de un movimiento, por ejemplo el del pago al SII.
   * p: { id, archivo: { base64, mime } } o { id, quitar: true }. El archivo anterior va a la papelera de Drive.
   */
  guardarComprobante(p, user) {
    const mov = Finanzas.requerir(p.id);
    if (mov.anulado) throw new AppError('El movimiento ' + mov.id + ' está anulado.');
    const nuevo = p.quitar ? '' : Imagenes.subirPdf(Imagenes.validarPdf(p.archivo), 'Comprobante ' + mov.id + ' · ' + ((CATEGORIAS_MOVIMIENTO[mov.tipo] || {})[mov.categoria] || mov.categoria) + (mov.subcategoria ? ' · ' + mov.subcategoria : ''));
    if (mov.comprobante) Imagenes.papelera(mov.comprobante);
    Db.update('Finanzas', mov.id, Object.assign({ comprobante: nuevo }, Util.sello(user)));
    Audit.log(user, p.quitar ? 'quitar comprobante' : 'subir comprobante', 'Movimiento', mov.id, {});
    return { id: mov.id, comprobante: nuevo };
  },

  /** Devuelve el PDF del comprobante para mostrarlo en la pantalla: { nombre, base64, url }. */
  verComprobante(p) {
    const mov = Finanzas.requerir(p.id);
    if (!mov.comprobante) throw new AppError('El movimiento ' + mov.id + ' no tiene comprobante.');
    return Imagenes.leer(mov.comprobante);
  },

  vista() {
    return Db.all('Finanzas').map((m) => Object.assign(m, {
      categoriaLabel: (CATEGORIAS_MOVIMIENTO[m.tipo] || {})[m.categoria] || m.categoria,
      cuentaLabel: CUENTAS[m.cuenta] || '',
    })).sort((a, b) => (b.fecha + b.id).localeCompare(a.fecha + a.id));
  },
};
