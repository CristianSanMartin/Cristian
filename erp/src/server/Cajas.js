/**
 * Caja del día: el registro de lo que pasa en la tienda, rápido y sin pensar en la contabilidad.
 *
 *   - Una caja por fecha (CJ-20261012). Se abre, se registran tickets y se cierra.
 *   - Ticket (TK-20261012-01) = una atención. De venta: líneas de productos sellados (quedan
 *     reservados, nadie más los puede vender) y líneas por monto (singles, torneo, bazar…), con uno
 *     o varios medios de pago (efectivo, transferencia, TUU débito/crédito, pendiente = deuda).
 *     De salida: compra de singles o gasto menor.
 *   - Al cerrar, cada ticket pasa a donde corresponde: los sellados a una OC (se rebaja el stock),
 *     cada tipo por monto a su venta (SGL, TOR…), las salidas a Finanzas. El pago y la comisión de
 *     TUU se reparten en proporción al monto de cada documento. La comisión real sale del depósito
 *     de TUU (cobrado − depositado); si aún no llega, se estima y se concilia después.
 */
const Cajas = {
  /** Reservas que no cuentan: un ticket (al editarlo) o 'todo' (al cerrar la caja). */
  _omitir: null,

  idDe(fecha) {
    return 'CJ-' + String(fecha).replace(/-/g, '');
  },

  /** Abre la caja de una fecha (o devuelve la que ya existe). */
  abrir(p, user) {
    const fecha = Util.fecha(p.fecha || Util.hoy(), 'La fecha de la caja', { requerido: true });
    // El vendedor solo abre la caja de hoy (las de otras fechas las pone al día un operador o administrador).
    if (user && user.rol === 'vendedor' && fecha !== Util.hoy()) throw new AppError('Como vendedor solo puedes abrir la caja de hoy.', 'SIN_PERMISO');
    const id = Cajas.idDe(fecha);
    const existe = Db.get('Cajas', id);
    if (existe) {
      if (existe.estado === 'cerrada') throw new AppError('La caja del ' + fecha + ' ya está cerrada. Para agregarle tickets, ábrela y usa "Reabrir caja".');
      return existe;
    }
    const caja = Object.assign({ id: id, fecha: fecha, estado: 'abierta', tuuTotal: 0, depositoTuu: 0, comisionTuu: 0, tuuDocs: '', notas: '' }, Util.sello(user, true));
    Db.insert('Cajas', caja);
    Audit.log(user, 'abrir', 'Caja', id, { fecha: fecha });
    return caja;
  },

  requerirAbierta(id) {
    const caja = Db.get('Cajas', String(id || ''));
    if (!caja) throw new AppError('La caja no existe.', 'NO_ENCONTRADO');
    if (caja.estado !== 'abierta') throw new AppError('La caja ' + caja.id + ' ya está cerrada.');
    return caja;
  },

  _leer(t) {
    const json = (x, d) => { try { return x ? JSON.parse(x) : d; } catch (e) { return d; } };
    return Object.assign({}, t, { lineas: json(t.lineas, []), pagos: json(t.pagos, []), documentos: json(t.documentos, []) });
  },

  /** Unidades reservadas por los tickets abiertos de cajas abiertas: { productoId: cantidad }. */
  reservas() {
    const res = {};
    if (Cajas._omitir === 'todo') return res;
    const abiertas = {};
    Db.all('Cajas').forEach((c) => { if (c.estado === 'abierta') abiertas[c.id] = true; });
    Db.all('Caja_Tickets').forEach((t) => {
      if (t.estado !== 'abierto' || t.tipo !== 'venta' || !abiertas[t.cajaId] || t.id === Cajas._omitir) return;
      Cajas._leer(t).lineas.forEach((l) => { if (l.productoId) res[l.productoId] = (res[l.productoId] || 0) + l.cantidad; });
    });
    return res;
  },

  /** Valida y normaliza un ticket. */
  _validar(p, ticketId) {
    const tipo = Util.opcion(p.tipo || 'venta', 'El tipo de ticket', ['venta', 'egreso']);
    const notas = Util.texto(p.notas, 'Las notas', { max: 300 });
    if (tipo === 'egreso') {
      const l = (Array.isArray(p.lineas) ? p.lineas : [])[0] || {};
      const categoria = Util.opcion(l.categoria, 'El tipo de salida', Object.keys(EGRESOS_CAJA));
      const monto = Util.entero(l.monto, 'El monto', { requerido: true, min: 1 });
      // Compra de singles: a quién se le compró (obligatorio).
      const vendedor = categoria === 'compra_singles' ? Util.texto(p.cliente, 'El cliente a quien se le compra', { requerido: true, max: 120 }) : '';
      const cuenta = p.cuenta ? Util.opcion(p.cuenta, 'La cuenta', Object.keys(CUENTAS)) : 'caja';
      // Con saldo a favor solo se pagan compras de singles (queda como crédito en tienda del cliente).
      if (cuenta === 'saldo' && categoria !== 'compra_singles') throw new AppError('Solo la compra de singles se puede pagar con saldo a favor.');
      if (cuenta === 'cartas' && categoria !== 'compra_singles') throw new AppError('La cuenta "Pago con cartas" es solo para compras de singles.');
      return {
        tipo: tipo, cliente: vendedor, canal: '', evento: '', notas: notas, total: monto,
        cuenta: cuenta,
        lineas: [{ categoria: categoria, descripcion: Util.texto(l.descripcion, 'El detalle', { max: 120 }), monto: monto }], pagos: [],
      };
    }
    const cliente = Util.texto(p.cliente, 'El cliente', { max: 120 });
    const canal = Util.opcion(p.canal || 'Tienda', 'El canal', CANALES);
    const evento = Util.texto(p.evento, 'El evento', { max: 120 });
    const entrada = Array.isArray(p.lineas) ? p.lineas.filter((x) => x && (x.productoId || x.categoria)) : [];
    if (!entrada.length) throw new AppError('Agrega al menos un producto o una línea por monto al ticket.');
    const lineas = entrada.map((x) => {
      if (x.productoId) {
        const prod = Productos.requerir(x.productoId);
        const nombre = Productos.nombreCompleto(prod);
        const precioLista = Productos.precio(prod);
        return {
          productoId: prod.id, producto: nombre, cantidad: Util.entero(x.cantidad, 'La cantidad de ' + nombre, { requerido: true, min: 1 }),
          precioLista: precioLista, precio: x.precio === '' || x.precio == null ? precioLista : Util.entero(x.precio, 'El precio de ' + nombre, { min: 0 }),
        };
      }
      // Abono a una deuda (venta con saldo) pagado en el mismo ticket: al cerrar la caja queda como abono de esa venta.
      if (x.categoria === 'Abono') {
        const v = Db.get('Ventas', String(x.ventaId || ''));
        if (!v || v.anulada) throw new AppError('La venta ' + (x.ventaId || '') + ' a abonar no existe o está anulada.');
        const saldo = Ventas.saldo(v);
        const monto = Util.entero(x.monto != null && x.monto !== '' ? x.monto : x.precio, 'El abono a ' + v.id, { requerido: true, min: 1 });
        if (monto > saldo) throw new AppError(v.id + ' debe $' + saldo + '; el abono no puede ser mayor.');
        return { categoria: 'Abono', ventaId: v.id, descripcion: v.id, cantidad: 1, precio: monto, monto: monto };
      }
      const categoria = Util.opcion(x.categoria, 'La categoría', CATEGORIAS_VENTA.filter((c) => c !== 'Ajuste'));
      // Cantidad × precio unitario (ej. 3 bebidas a $1.500); monto = total de la línea. Sin precio: monto directo.
      const cantidad = x.cantidad === '' || x.cantidad == null ? 1 : Util.entero(x.cantidad, 'La cantidad de ' + categoria, { min: 1 });
      const precio = x.precio === '' || x.precio == null ? null : Util.entero(x.precio, 'El precio de ' + categoria, { requerido: true, min: 1 });
      const monto = precio != null ? precio * cantidad : Util.entero(x.monto, 'El monto de ' + categoria, { requerido: true, min: 1 });
      const linea = { categoria: categoria, descripcion: Util.texto(x.descripcion, 'El detalle', { max: 120 }), cantidad: cantidad, precio: precio != null ? precio : monto / cantidad, monto: monto };
      if (categoria === 'Singles') linea.juego = Util.opcion(x.juego || JUEGOS_SINGLES[0], 'El juego', JUEGOS_SINGLES);
      // Inscripción de un jugador de un torneo (TJ-000001): el torneo sabe en qué ticket quedó y si se pagó.
      if (x.tj && /^TJ-\d+$/.test(String(x.tj))) linea.tj = String(x.tj);
      return linea;
    });
    // Stock: lo disponible menos lo reservado por otros tickets.
    const pedido = {};
    lineas.forEach((l) => { if (l.productoId) pedido[l.productoId] = (pedido[l.productoId] || 0) + l.cantidad; });
    if (Object.keys(pedido).length) {
      const disp = {};
      Cajas._omitir = ticketId || '';
      try { Ventas.lotesDisponibles().forEach((l) => { disp[l.productoId] = (disp[l.productoId] || 0) + Math.max(0, l.disponible); }); } finally { Cajas._omitir = null; }
      Object.keys(pedido).forEach((pid) => {
        if (pedido[pid] > (disp[pid] || 0)) {
          const nombre = lineas.find((l) => l.productoId === pid).producto;
          throw new AppError('Stock insuficiente de ' + nombre + ': ' + (disp[pid] ? 'quedan ' + disp[pid] + ' sin reservar' : 'no quedan unidades sin reservar') + '.');
        }
      });
    }
    const total = lineas.reduce((t, l) => t + (l.productoId ? l.precio * l.cantidad : l.monto), 0);
    const pagos = (Array.isArray(p.pagos) ? p.pagos : []).map((x) => {
      const pago = { medio: Util.opcion(x.medio, 'El medio de pago', Object.keys(MEDIOS_CAJA)), monto: Util.entero(x.monto, 'El monto del pago', { min: 0 }) };
      // TUU crédito en cuotas: TUU abona una cuota por mes.
      if (pago.medio === 'credito' && Number(x.cuotas) > 1) pago.cuotas = Util.entero(x.cuotas, 'Las cuotas', { min: 2, max: 48 });
      return pago;
    }).filter((x) => x.monto > 0);
    const suma = pagos.reduce((t, x) => t + x.monto, 0);
    if (suma !== total) throw new AppError('Los pagos suman $' + suma + ' y el ticket es de $' + total + '.');
    if (lineas.some((l) => l.categoria === 'Abono')) {
      const ids = lineas.filter((l) => l.categoria === 'Abono').map((l) => l.ventaId);
      if (ids.some((id, i) => ids.indexOf(id) !== i)) throw new AppError('Una misma venta aparece dos veces como abono.');
      if (pagos.some((x) => x.medio === 'pendiente' || x.cuotas > 1)) throw new AppError('Un ticket con abono de deuda no puede quedar pendiente ni pagarse en cuotas.');
    }
    if (pagos.some((x) => x.medio === 'pendiente') && (!cliente || Util.normalizar(cliente) === Util.normalizar(Clientes.GENERAL))) {
      throw new AppError('Un ticket con pago pendiente necesita el nombre del cliente.');
    }
    // Pago con cartas: se le compran singles al cliente por ese valor (hay que saber a quién).
    if (pagos.some((x) => x.medio === 'cartas') && (!cliente || Util.normalizar(cliente) === Util.normalizar(Clientes.GENERAL))) {
      throw new AppError('Para pagar con cartas, escribe el nombre del cliente (a quién se le compran las cartas).');
    }
    // Saldo a favor: del cliente del ticket y hasta lo que tiene disponible (contando la caja abierta, sin este ticket).
    const conSaldo = pagos.filter((x) => x.medio === 'saldo').reduce((t, x) => t + x.monto, 0);
    if (conSaldo) {
      const cid = SaldosFavor.clienteDe(cliente);
      if (!cid) throw new AppError('Para pagar con saldo a favor, escribe el nombre del cliente que tiene el saldo.');
      const disp = SaldosFavor.disponible(cid, ticketId);
      if (conSaldo > disp) throw new AppError(cliente + ' tiene $' + Math.max(0, disp) + ' de saldo a favor; no alcanza para pagar $' + conSaldo + '.');
    }
    return { tipo: tipo, cliente: cliente, canal: canal, evento: evento, notas: notas, total: total, cuenta: '', lineas: lineas, pagos: pagos };
  },

  guardarTicket(p, user) {
    const caja = Cajas.requerirAbierta(p.cajaId);
    let actual = null;
    if (p.id) {
      actual = Db.get('Caja_Tickets', String(p.id));
      if (!actual || actual.cajaId !== caja.id) throw new AppError('El ticket no existe.', 'NO_ENCONTRADO');
      if (actual.estado !== 'abierto') throw new AppError('El ticket ' + actual.id + ' ya no se puede editar.');
    }
    const d = Cajas._validar(p, actual && actual.id);
    // Compra con saldo a favor: el cliente queda creado desde ya (su saldo cuenta antes de cerrar la caja).
    if (d.tipo === 'egreso' && d.cuenta === 'saldo') d.cliente = Clientes.requerir(Clientes.resolver({ cliente: d.cliente }, user)).nombre;
    const datos = {
      tipo: d.tipo, cliente: d.cliente, canal: d.canal, evento: d.evento, notas: d.notas, total: d.total, cuenta: d.cuenta,
      lineas: JSON.stringify(d.lineas), pagos: JSON.stringify(d.pagos),
    };
    if (actual) {
      Db.update('Caja_Tickets', actual.id, Object.assign(datos, Util.sello(user)));
      Audit.log(user, 'editar', 'Ticket', actual.id, { total: d.total });
      if (d.tipo === 'venta') Cajas._compraCartas(caja, actual.id, user);
      return { id: actual.id };
    }
    const prefijo = 'TK-' + caja.fecha.replace(/-/g, '') + '-';
    const n = Db.all('Caja_Tickets').filter((t) => t.cajaId === caja.id).reduce((m, t) => Math.max(m, Number(String(t.id).slice(prefijo.length)) || 0), 0) + 1;
    const id = prefijo + String(n).padStart(2, '0');
    Db.insert('Caja_Tickets', Object.assign({ id: id, cajaId: caja.id, estado: 'abierto', documentos: '' }, datos, Util.sello(user, true)));
    Audit.log(user, 'crear', 'Ticket', id, { tipo: d.tipo, total: d.total });
    if (d.tipo === 'venta') Cajas._compraCartas(caja, id, user);
    return { id: id };
  },

  /** Nota que enlaza la compra de singles de un pago con cartas con su ticket de venta. */
  _notaCartas: (id) => 'Pago con cartas · ' + id,

  /**
   * Pago con cartas: el cliente paga (todo o parte) con cartas, o sea, se le compran singles por ese valor.
   * La compra queda como su propio ticket en la caja del día (Compra de singles, cuenta "Pago con cartas", sin dinero),
   * enlazado al ticket de venta: se crea, se ajusta o se anula solo cada vez que se guarda o anula la venta.
   */
  _compraCartas(caja, ventaId, user) {
    const raw = Db.get('Caja_Tickets', ventaId);
    const t = raw ? Cajas._leer(raw) : null;
    const monto = t && t.estado === 'abierto' ? t.pagos.filter((g) => g.medio === 'cartas').reduce((a, g) => a + g.monto, 0) : 0;
    const nota = Cajas._notaCartas(ventaId);
    const compra = Db.all('Caja_Tickets').find((x) => x.cajaId === caja.id && x.tipo === 'egreso' && x.estado === 'abierto' && x.notas === nota);
    if (!monto) {
      if (compra) Db.update('Caja_Tickets', compra.id, Object.assign({ estado: 'anulado' }, Util.sello(user)));
      return;
    }
    Cajas.guardarTicket({ id: compra ? compra.id : '', cajaId: caja.id, tipo: 'egreso', cuenta: 'cartas', cliente: t.cliente, notas: nota,
      lineas: [{ categoria: 'compra_singles', descripcion: 'Pago con cartas (' + ventaId + ')', monto: monto }] }, user);
  },

  /**
   * Caja reabierta: un ticket que ya pasó (a ventas y Finanzas) vuelve a quedar abierto para editarlo o anularlo.
   * Deshace lo que creó el cierre: sus ventas (con sus líneas y los abonos del mismo cierre), sus cuotas TUU y el
   * movimiento de una compra/gasto. Si el informe de TUU ya había cuadrado sus pagos al contado, ese cuadre también
   * se deshace: al cerrar la caja y volver a subir el informe, se cuadran de nuevo (con el monto corregido).
   * No se puede si ya tiene abonos posteriores, una cuota recibida o el depósito de TUU de la caja registrado.
   */
  volverTicket(p, user) {
    const raw = Db.get('Caja_Tickets', String(p.id || ''));
    if (!raw) throw new AppError('El ticket no existe.', 'NO_ENCONTRADO');
    const caja = Cajas.requerirAbierta(raw.cajaId);
    const t = Cajas._leer(raw);
    if (t.estado !== 'pasado') throw new AppError('El ticket ' + t.id + ' no está pasado: ya se puede editar.');
    const etiqueta = 'Ticket ' + t.id;
    let descuadres = [];
    SaldosFavor.deshacerTicket(t.id, user);   // cargas o usos de saldo a favor de su cierre
    if (t.tipo === 'egreso') {
      t.documentos.forEach((id) => { const m = Db.get('Finanzas', id); if (m && !m.anulado) Finanzas.anular({ id: id }, user); });
    } else {
      const tuu = t.pagos.some((g) => TUU_MEDIOS.indexOf(g.medio) !== -1);
      if (tuu && caja.depositoTuu) throw new AppError('La caja ya tiene registrado el depósito de TUU: corrige ' + t.id + ' en Ventas.');
      const cuotas = Db.all('Cuotas_TUU').filter((c) => c.ticketId === t.id);
      if (cuotas.some((c) => c.estado !== 'pendiente')) throw new AppError('Ya llegó una cuota TUU de ' + t.id + ': corrígelo en Ventas.');
      // Cuadre del informe de TUU con sus pagos al contado: se deshace (la transacción queda libre para el próximo informe).
      descuadres = Db.all('Abonos_TUU').filter((a) => a.ticketId === t.id && !a.cuotaId);
      const ventas = t.documentos.map((id) => Db.get('Ventas', id)).filter(Boolean);
      const cobros = Db.all('Cobros').filter((c) => t.documentos.indexOf(c.ventaId) !== -1);
      // Abonos de deuda que hizo este ticket en ventas anteriores: se deshacen (la deuda vuelve).
      const abonosDeuda = Db.all('Cobros').filter((c) => c.notas === etiqueta + ' · abono de deuda');
      const otros = cobros.filter((c) => !/^Ticket /.test(c.notas || '') || c.notas.indexOf(etiqueta) !== 0);
      if (otros.length) throw new AppError('Las ventas de ' + t.id + ' ya tienen abonos posteriores: corrígelas en Ventas.');
      if (ventas.some((v) => v.anulada)) throw new AppError('Una venta de ' + t.id + ' está anulada: corrígelo en Ventas.');
      descuadres.forEach((a) => Db.remove('Abonos_TUU', a.id));
      const ids = ventas.map((v) => v.id);
      Db.all('Ventas_Lineas').filter((l) => ids.indexOf(l.ventaId) !== -1).forEach((l) => Db.remove('Ventas_Lineas', l.id));
      cobros.forEach((c) => Db.remove('Cobros', c.id));
      abonosDeuda.forEach((c) => Db.remove('Cobros', c.id));
      ventas.forEach((v) => Db.remove('Ventas', v.id));
      cuotas.forEach((c) => Db.remove('Cuotas_TUU', c.id));
      // Si eran los últimos N° del correlativo, el próximo cierre los vuelve a usar.
      ids.forEach((id) => {
        const m = /^([A-Z]+)-(\d+)$/.exec(id);
        const sec = m && Db.get('Secuencias', m[1]);
        if (!sec) return;
        const re = new RegExp('^' + m[1] + '-(\\d+)$');
        Db.update('Secuencias', m[1], { valor: Db.all('Ventas').reduce((x, v) => { const r = re.exec(v.id); return r ? Math.max(x, Number(r[1])) : x; }, 0) });
      });
      // Lo cobrado con TUU al contado sale del total de la caja (se vuelve a sumar al cerrarla).
      const contado = t.pagos.filter((g) => TUU_MEDIOS.indexOf(g.medio) !== -1 && !(g.cuotas > 1)).reduce((s, g) => s + g.monto, 0);
      const docs = Cajas._docs(caja).filter((d) => d.ticketId !== t.id);
      Db.update('Cajas', caja.id, Object.assign({ tuuTotal: Math.max(0, (caja.tuuTotal || 0) - contado), tuuDocs: JSON.stringify(docs) }, Util.sello(user)));
      // Las ventas que recibieron el abono vuelven a su comisión sin la parte de este ticket.
      if (abonosDeuda.length) Cajas._recalcularComisiones(Array.from(new Set(abonosDeuda.map((c) => c.ventaId))), user);
    }
    Db.update('Caja_Tickets', t.id, Object.assign({ estado: 'abierto', documentos: '' }, Util.sello(user)));
    Audit.log(user, 'volver a abrir', 'Ticket', t.id, { documentos: t.documentos.join(', '), cuadreTuu: descuadres.map((a) => a.idTransaccion).join(', ') });
    return { id: t.id, documentos: t.documentos, descuadres: descuadres.length };
  },

  anularTicket(p, user) {
    const t = Db.get('Caja_Tickets', String(p.id || ''));
    if (!t) throw new AppError('El ticket no existe.', 'NO_ENCONTRADO');
    Cajas.requerirAbierta(t.cajaId);
    if (t.estado !== 'abierto') throw new AppError('El ticket ' + t.id + ' ya no se puede anular.');
    Db.update('Caja_Tickets', t.id, Object.assign({ estado: 'anulado' }, Util.sello(user)));
    Audit.log(user, 'anular', 'Ticket', t.id, { total: t.total });
    if (t.tipo === 'venta') Cajas._compraCartas(Db.get('Cajas', t.cajaId), t.id, user);
  },

  /**
   * Cobrar juntos: une varios tickets de venta abiertos de la misma caja en uno solo (ej. una persona paga
   * la inscripción de dos jugadores y además compra algo). El primero recibe las líneas y los pagos de los
   * demás, que quedan anulados. p: { cajaId, ids: [...], cliente (quien paga) }.
   */
  unirTickets(p, user) {
    const caja = Cajas.requerirAbierta(p.cajaId);
    const ids = Array.from(new Set(Array.isArray(p.ids) ? p.ids.map(String) : []));
    if (ids.length < 2) throw new AppError('Elige al menos dos tickets para cobrar juntos.');
    const tickets = ids.map((id) => {
      const t = Db.get('Caja_Tickets', id);
      if (!t || t.cajaId !== caja.id) throw new AppError('El ticket ' + id + ' no es de esta caja.', 'NO_ENCONTRADO');
      if (t.estado !== 'abierto') throw new AppError('El ticket ' + t.id + ' ya no se puede editar.');
      if (t.tipo !== 'venta') throw new AppError('El ticket ' + t.id + ' es una salida: solo se unen ventas.');
      return Cajas._leer(t);
    });
    const base = tickets[0];
    const lineas = [];
    tickets.forEach((t) => t.lineas.forEach((l) => {
      const igual = l.productoId && lineas.find((x) => x.productoId === l.productoId && x.precio === l.precio);
      if (igual) igual.cantidad += l.cantidad; else lineas.push(Object.assign({}, l));
    }));
    // Pagos: los del mismo medio se suman (las cuotas quedan aparte).
    const pagos = [];
    tickets.forEach((t) => t.pagos.forEach((g) => {
      const igual = !(g.cuotas > 1) && pagos.find((x) => x.medio === g.medio && !(x.cuotas > 1));
      if (igual) igual.monto += g.monto; else pagos.push(Object.assign({}, g));
    }));
    const cliente = Util.texto(p.cliente, 'El cliente', { max: 120 }) || base.cliente;
    if (pagos.some((g) => g.medio === 'pendiente') && (!cliente || Util.normalizar(cliente) === Util.normalizar(Clientes.GENERAL))) {
      throw new AppError('Queda un pago pendiente: indica quién paga.');
    }
    const total = lineas.reduce((t, l) => t + (l.productoId ? l.precio * l.cantidad : l.monto), 0);
    const notas = tickets.map((t) => t.notas).filter(Boolean).join(' · ').slice(0, 300);
    Db.update('Caja_Tickets', base.id, Object.assign({ cliente: cliente, total: total, lineas: JSON.stringify(lineas), pagos: JSON.stringify(pagos), notas: notas }, Util.sello(user)));
    const otros = tickets.slice(1);
    Db.actualizarVarios('Caja_Tickets', otros.reduce((o, t) => {
      o[t.id] = Object.assign({ estado: 'anulado', notas: ('Unido a ' + base.id + (t.notas ? ' · ' + t.notas : '')).slice(0, 300) }, Util.sello(user));
      return o;
    }, {}));
    Audit.log(user, 'cobrar juntos', 'Ticket', base.id, { unidos: otros.map((t) => t.id).join(', '), cliente: cliente, total: total });
    // Las compras por pago con cartas pasan al ticket que queda.
    const cajaU = Db.get('Cajas', base.cajaId);
    otros.forEach((t) => Cajas._compraCartas(cajaU, t.id, user));
    Cajas._compraCartas(cajaU, base.id, user);
    return { id: base.id };
  },

  /** Reparte un monto entero en proporción a unos pesos (la última parte se lleva el redondeo). */
  _repartir(monto, pesos) {
    const total = pesos.reduce((t, x) => t + x, 0);
    if (!total) return pesos.map(() => 0);
    let resto = monto;
    return pesos.map((x, i) => {
      if (i === pesos.length - 1) return resto;
      const v = Math.round(monto * x / total);
      resto -= v;
      return v;
    });
  },

  /**
   * Cierra la caja y pasa cada ticket a su lugar. p: { id, depositoTuu (opcional) }.
   * Devuelve { ventas, movimientos, tickets, comisionTuu, cuotas }.
   */
  cerrar(p, user) {
    const caja = Cajas.requerirAbierta(p.id);
    const tickets = Db.all('Caja_Tickets').filter((t) => t.cajaId === caja.id && t.estado === 'abierto').map(Cajas._leer);
    const deposito = p.depositoTuu === '' || p.depositoTuu == null ? null : Util.entero(p.depositoTuu, 'El depósito de TUU', { min: 0 });

    // Plan: cada ticket de venta se separa en documentos (OC con los sellados; una venta por tipo de monto)
    // y cada pago se reparte entre los documentos en proporción a su monto.
    const plan = [];
    tickets.forEach((t) => {
      if (t.tipo !== 'venta') return;
      const grupos = {};
      t.lineas.forEach((l) => {
        // Cada abono de deuda es su propio documento (paga una venta que ya existe, no crea una nueva).
        const k = l.categoria === 'Abono' ? 'AB|' + l.ventaId : l.productoId ? 'OC' : (PREFIJOS_VENTA[l.categoria] || 'OC');
        (grupos[k] = grupos[k] || []).push(l);
      });
      const docs = Object.keys(grupos).sort((a, b) => (a === 'OC' ? -1 : b === 'OC' ? 1 : a.localeCompare(b))).map((k) => ({
        abono: k.indexOf('AB|') === 0 ? k.slice(3) : '', lineas: grupos[k], total: grupos[k].reduce((s, l) => s + (l.productoId ? l.precio * l.cantidad : l.monto), 0), medios: {}, partes: [],
      }));
      t.pagos.forEach((x, ip) => {
        Cajas._repartir(x.monto, docs.map((d) => d.total)).forEach((v, i) => {
          if (!v) return;
          // Lo pagado en cuotas no entra hoy: TUU lo abona mes a mes (queda por cobrar a TUU).
          const medio = x.cuotas > 1 ? 'cuotas' : x.medio;
          docs[i].medios[medio] = (docs[i].medios[medio] || 0) + v;
          docs[i].partes.push({ pago: ip, medio: x.medio, monto: v, cuotas: x.cuotas || 1 });
        });
      });
      plan.push({ ticket: t, docs: docs });
    });
    const tuuContado = plan.reduce((s, x) => s + x.ticket.pagos.filter((g) => TUU_MEDIOS.indexOf(g.medio) !== -1 && !(g.cuotas > 1)).reduce((a, g) => a + g.monto, 0), 0);
    // Una caja reabierta suma lo nuevo a lo que ya se había pasado.
    const previos = Cajas._docs(caja);
    const tuuTotal = (caja.tuuTotal || 0) + tuuContado;
    if (deposito != null && deposito > tuuTotal) throw new AppError('El depósito de TUU ($' + deposito + ') es mayor que lo cobrado con TUU en la caja ($' + tuuTotal + ').');

    // Stock: lo que piden todos los tickets debe estar disponible (sin contar las reservas de esta caja).
    const pedido = {};
    plan.forEach((x) => x.docs.forEach((d) => d.lineas.forEach((l) => { if (l.productoId) pedido[l.productoId] = (pedido[l.productoId] || 0) + l.cantidad; })));
    Cajas._omitir = 'todo';
    try {
      const disp = {};
      Ventas.lotesDisponibles().forEach((l) => { disp[l.productoId] = (disp[l.productoId] || 0) + Math.max(0, l.disponible); });
      Object.keys(pedido).forEach((pid) => {
        if (pedido[pid] > (disp[pid] || 0)) throw new AppError('Stock insuficiente de ' + Productos.nombreCompleto(Productos.requerir(pid)) + ' para cerrar la caja: quedan ' + (disp[pid] || 0) + '.');
      });

      const sello = Util.sello(user, true);
      const tuuDocs = [];
      const cuotas = [];
      const ventaIds = [];
      const abonadas = [];   // ventas anteriores que recibieron un abono de deuda en esta caja
      let nMovs = 0;
      plan.forEach((x) => {
        const t = x.ticket;
        const ids = [];
        x.docs.forEach((d) => {
          // Abono de deuda: un abono (Cobro) por medio de pago en la venta con saldo; su parte TUU entra al cuadre del informe.
          if (d.abono) {
            Object.keys(d.medios).filter((m) => d.medios[m] > 0).forEach((m) => Db.insert('Cobros', Object.assign({
              id: Util.siguienteId('COB', 6), ventaId: d.abono, fecha: caja.fecha, monto: d.medios[m], medioPago: m, notas: 'Ticket ' + t.id + ' · abono de deuda',
            }, sello)));
            d.partes.filter((g) => TUU_MEDIOS.indexOf(g.medio) !== -1).forEach((g) => tuuDocs.push({ ventaId: d.abono, ticketId: t.id, pago: g.pago, medio: g.medio, monto: g.monto, cuotas: g.cuotas }));
            d.ventaId = d.abono;
            abonadas.push(d.abono);
            return;
          }
          const pagados = Object.keys(d.medios).filter((m) => m !== 'pendiente' && m !== 'cuotas' && d.medios[m] > 0).sort((a, b) => d.medios[b] - d.medios[a]);
          const principal = pagados[0] || (d.medios.cuotas ? 'credito' : 'efectivo');
          const v = Ventas.crear({
            fecha: caja.fecha, cliente: t.cliente, canal: t.canal, evento: t.evento, medioPago: principal, notas: 'Ticket ' + t.id + (t.notas ? ' · ' + t.notas : ''),
            vendedor: t.creadoPor || '',   // quien registró el ticket
            lineas: d.lineas.map((l) => (l.productoId ? { productoId: l.productoId, cantidad: l.cantidad, precio: l.precio } : { categoria: l.categoria, descripcion: l.descripcion, monto: l.monto, cantidad: l.cantidad || 1, juego: l.juego })),
          }, user);
          // Lo pagado con el medio principal es el abono; los otros medios quedan como abonos del mismo día.
          Db.update('Ventas', v.id, Object.assign({ abono: pagados.length ? d.medios[principal] : 0, comision: 0 }, Util.sello(user)));
          pagados.slice(1).forEach((m) => Db.insert('Cobros', Object.assign({
            id: Util.siguienteId('COB', 6), ventaId: v.id, fecha: caja.fecha, monto: d.medios[m], medioPago: m, notas: 'Ticket ' + t.id,
          }, sello)));
          d.partes.filter((g) => TUU_MEDIOS.indexOf(g.medio) !== -1).forEach((g) => tuuDocs.push({ ventaId: v.id, ticketId: t.id, pago: g.pago, medio: g.medio, monto: g.monto, cuotas: g.cuotas }));
          d.ventaId = v.id;
          ids.push(v.id);
          ventaIds.push(v.id);
        });
        // Lo pagado con saldo a favor baja el saldo del cliente (una fila por documento: venta o abono de deuda).
        x.docs.forEach((d) => {
          if (d.medios.saldo) SaldosFavor.registrar({ fecha: caja.fecha, clienteId: Clientes.resolver({ cliente: t.cliente }, user), tipo: 'uso', monto: -d.medios.saldo, ticketId: t.id, referencia: d.ventaId }, user);
        });
        // Calendario de cuotas: la cuota k llega en el abono de (fecha + k−1 meses).
        t.pagos.forEach((g, ip) => {
          if (!(g.cuotas > 1)) return;
          const partes = x.docs.map((d) => ({ ventaId: d.ventaId, monto: (d.partes.find((q) => q.pago === ip) || {}).monto || 0 })).filter((q) => q.monto);
          const valor = Math.floor(g.monto / g.cuotas);
          // TUU cobra la comisión de la venta completa (0,77% + $65 + IVA) repartida entre las cuotas (informe: cuota 1/3 de
          // $7.000 de una venta de $21.000 → $90), no $65 fijos por cada cuota.
          const comTotal = Economia.comisionPago('credito', g.monto);
          for (let k = 1; k <= g.cuotas; k++) {
            const monto = k === g.cuotas ? g.monto - valor * (g.cuotas - 1) : valor;
            const reparto = Cajas._repartir(monto, partes.map((q) => q.monto));
            cuotas.push({
              ticketId: t.id, cajaId: caja.id, pago: ip, numero: k, de: g.cuotas, monto: monto,
              ventas: JSON.stringify(partes.map((q, i) => ({ ventaId: q.ventaId, monto: reparto[i] }))),
              fechaEsperada: Cajas.fechaAbono(Util.sumarMeses(caja.fecha, k - 1)), estado: 'pendiente', fechaRecibida: '',
              comisionEstimada: Math.round(comTotal * monto / g.monto), comision: 0, comisionReal: false, idTransaccion: '',
            });
          }
        });
        Db.update('Caja_Tickets', t.id, Object.assign({ estado: 'pasado', documentos: JSON.stringify(ids) }, Util.sello(user)));
      });
      if (cuotas.length) {
        const idsC = Util.reservarIds('CT', 6, cuotas.length);
        Db.insertMany('Cuotas_TUU', cuotas.map((c, i) => Object.assign({ id: idsC[i] }, c, sello)));
      }
      tickets.filter((t) => t.tipo === 'egreso').forEach((t) => {
        const l = t.lineas[0];
        const e = EGRESOS_CAJA[l.categoria];
        const mov = Finanzas.guardar({
          fecha: caja.fecha, tipo: 'egreso', categoria: e.categoria, subcategoria: (e.prefijo + ([t.cliente, l.descripcion].filter(Boolean).join(' · ') || e.label)).slice(0, 120), monto: l.monto,
          cuenta: t.cuenta || 'caja', referencia: t.id, notas: 'Caja ' + caja.id + (t.cuenta === 'saldo' ? ' · pagada con saldo a favor' : '') + (t.notas ? ' · ' + t.notas : ''),
        }, user);
        // Compra de singles con saldo a favor: el cliente queda con ese crédito en tienda.
        if (t.cuenta === 'saldo') SaldosFavor.registrar({ fecha: caja.fecha, clienteId: Clientes.resolver({ cliente: t.cliente }, user), tipo: 'carga', monto: l.monto, ticketId: t.id, referencia: mov.id, notas: l.descripcion || '' }, user);
        Db.update('Caja_Tickets', t.id, Object.assign({ estado: 'pasado', documentos: JSON.stringify([mov.id]) }, Util.sello(user)));
        nMovs++;
      });
      Db.update('Cajas', caja.id, Object.assign({
        estado: 'cerrada', tuuTotal: tuuTotal, depositoTuu: deposito != null ? deposito : (caja.depositoTuu || 0), tuuDocs: JSON.stringify(previos.concat(tuuDocs)),
        cerradaEn: Util.ahora(), cerradaPor: user.email,
      }, p.saldoCierre === '' || p.saldoCierre == null ? {} : { saldoCierre: String(Util.entero(p.saldoCierre, 'El saldo al cierre', { min: -1e12, max: 1e12 })) }, Util.sello(user)));
      const comisionTuu = Cajas._recalcularComisiones(Array.from(new Set(previos.map((d) => d.ventaId).concat(ventaIds).concat(abonadas))), user);
      Db.update('Cajas', caja.id, { comisionTuu: comisionTuu });
      Audit.log(user, 'cerrar', 'Caja', caja.id, { tickets: tickets.length, ventas: ventaIds.length, movimientos: nMovs, tuu: tuuContado, deposito: deposito, comision: comisionTuu, cuotas: cuotas.length });
      return { ventas: ventaIds.length, movimientos: nMovs, tickets: tickets.length, comisionTuu: comisionTuu, cuotas: cuotas.length };
    } finally {
      Cajas._omitir = null;
    }
  },

  _docs(caja) {
    try { return JSON.parse(caja.tuuDocs || '[]'); } catch (e) { return []; }
  },

  /**
   * Comisión de TUU de las ventas que salieron de una caja, desde cero:
   *   - pago al contado (débito o crédito sin cuotas): la real del informe de TUU si ya llegó; si no, la del
   *     depósito registrado a mano para esa caja (repartido); si no, la estimada (0,77% + $65 + IVA por pago);
   *   - pago en cuotas: la suma de sus cuotas (real si llegó en el informe, estimada si no).
   * Cada comisión se reparte entre los documentos del ticket en proporción a su parte del pago.
   * Devuelve la comisión total de esas ventas.
   */
  _recalcularComisiones(ventaIds, user) {
    const quiero = {};
    ventaIds.forEach((id) => { quiero[id] = true; });
    if (!ventaIds.length) return 0;
    const real = {};   // ticketId|pago → comisión del informe
    Db.all('Abonos_TUU').forEach((a) => { if (a.ticketId && !a.cuotaId) real[a.ticketId + '|' + a.pago] = (real[a.ticketId + '|' + a.pago] || 0) + a.comision; });
    const tickets = {};
    Db.all('Caja_Tickets').forEach((t) => { tickets[t.id] = t; });
    const com = {};
    Db.all('Cajas').forEach((caja) => {
      const docs = Cajas._docs(caja);
      if (!docs.some((d) => quiero[d.ventaId])) return;
      const contado = docs.filter((d) => !(d.cuotas > 1));
      // Total de cada pago (para repartir su comisión entre los documentos).
      const totalPago = {};
      contado.forEach((d) => { const k = d.ticketId + '|' + d.pago; totalPago[k] = (totalPago[k] || 0) + d.monto; });
      // Depósito manual de la caja: comisión = cobrado al contado − depositado, para los pagos sin informe.
      let manual = null;
      if (caja.depositoTuu) {
        const sinInforme = Object.keys(totalPago).filter((k) => real[k] == null);
        const conInforme = Object.keys(totalPago).filter((k) => real[k] != null);
        const resto = caja.tuuTotal - caja.depositoTuu - conInforme.reduce((t, k) => t + real[k], 0);
        manual = {};
        Cajas._repartir(Math.max(0, resto), sinInforme.map((k) => totalPago[k])).forEach((v, i) => { manual[sinInforme[i]] = v; });
      }
      Object.keys(totalPago).forEach((k) => {
        const partes = contado.filter((d) => d.ticketId + '|' + d.pago === k);
        const medio = partes[0].medio;
        const total = real[k] != null ? real[k] : manual && manual[k] != null ? manual[k] : Economia.comisionPago(medio, totalPago[k]);
        Cajas._repartir(total, partes.map((d) => d.monto)).forEach((v, i) => { com[partes[i].ventaId] = (com[partes[i].ventaId] || 0) + v; });
      });
    });
    // Cuotas: su comisión se descuenta cuando TUU la cobra (al llegar la cuota), no antes: así la ganancia y los
    // resúmenes cuadran con el dinero en la cuenta. Las pendientes no suman todavía.
    Db.all('Cuotas_TUU').forEach((c) => {
      if (c.estado !== 'recibida') return;
      let partes = [];
      try { partes = JSON.parse(c.ventas || '[]'); } catch (e) { partes = []; }
      if (!partes.some((q) => quiero[q.ventaId])) return;
      const total = c.comisionReal ? c.comision : c.comisionEstimada;
      Cajas._repartir(total, partes.map((q) => q.monto)).forEach((v, i) => { com[partes[i].ventaId] = (com[partes[i].ventaId] || 0) + v; });
    });
    const cambios = {};
    let suma = 0;
    ventaIds.forEach((id) => {
      const v = Db.get('Ventas', id);
      if (!v) return;
      const c = com[id] || 0;
      suma += c;
      if (v.comision !== c) cambios[id] = Object.assign({ comision: c }, Util.sello(user));
    });
    if (Object.keys(cambios).length) Db.actualizarVarios('Ventas', cambios);
    return suma;
  },

  /** Recalcula la comisión de las ventas indicadas y el total de comisión TUU de sus cajas. */
  _actualizarComisiones(ventaIds, user) {
    if (!ventaIds.length) return;
    Cajas._recalcularComisiones(ventaIds, user);
    const quiero = {};
    ventaIds.forEach((v) => { quiero[v] = true; });
    Db.all('Cajas').filter((c) => Cajas._ventasDe(c).some((v) => quiero[v])).forEach((c) => {
      const vs = {};
      Cajas._ventasDe(c).forEach((v) => { vs[v] = true; });
      Db.update('Cajas', c.id, { comisionTuu: Db.all('Ventas').filter((v) => vs[v.id]).reduce((t, v) => t + v.comision, 0) });
    });
  },

  /** Ventas que salieron de una caja (las que tienen pagos con TUU). */
  _ventasDe(caja) {
    return Array.from(new Set(Cajas._docs(caja).map((d) => d.ventaId)));
  },

  /**
   * Reabre una caja cerrada (se cerró antes de tiempo o faltaron tickets). Lo ya pasado a Ventas y
   * Finanzas queda como está; al volver a cerrarla solo pasan los tickets nuevos.
   */
  reabrir(p, user) {
    const caja = Db.get('Cajas', String(p.id || ''));
    if (!caja) throw new AppError('La caja no existe.', 'NO_ENCONTRADO');
    if (caja.estado !== 'cerrada') throw new AppError('La caja ' + caja.id + ' ya está abierta.');
    Db.update('Cajas', caja.id, Object.assign({ estado: 'abierta' }, Util.sello(user)));
    Audit.log(user, 'reabrir', 'Caja', caja.id, { fecha: caja.fecha });
    return { id: caja.id };
  },

  /**
   * Validar el cierre: lo real contado después de cerrar (efectivo del día y saldo total de banco + efectivo),
   * para compararlo con lo registrado. Se puede corregir cuantas veces haga falta. p: { id, efectivoReal, saldoReal, notas }
   */
  validarCierre(p, user) {
    const caja = Db.get('Cajas', String(p.id || ''));
    if (!caja || caja.estado !== 'cerrada') throw new AppError('La caja no existe o aún no está cerrada.');
    const vacio = (v) => v === '' || v == null;
    if (vacio(p.efectivoReal) && vacio(p.saldoReal)) throw new AppError('Ingresa el efectivo contado o el saldo real.');
    const cambios = {
      efectivoReal: vacio(p.efectivoReal) ? '' : String(Util.entero(p.efectivoReal, 'El efectivo contado', { min: -1e12, max: 1e12 })),
      saldoReal: vacio(p.saldoReal) ? '' : String(Util.entero(p.saldoReal, 'El saldo real', { min: -1e12, max: 1e12 })),
      notasCierre: Util.texto(p.notas || '', 'Las notas', { max: 300 }),
      validadoEn: Util.ahora(), validadoPor: user.email,
    };
    Db.update('Cajas', caja.id, Object.assign(cambios, Util.sello(user)));
    Audit.log(user, 'validar cierre', 'Caja', caja.id, { efectivoReal: cambios.efectivoReal, saldoReal: cambios.saldoReal });
    return { id: caja.id };
  },

  /** Caja cerrada sin el informe de TUU: con el depósito real se corrige la comisión de sus ventas (al contado). */
  conciliarTuu(p, user) {
    const caja = Db.get('Cajas', String(p.id || ''));
    if (!caja || caja.estado !== 'cerrada') throw new AppError('La caja no existe o aún no está cerrada.');
    const deposito = Util.entero(p.depositoTuu, 'El depósito de TUU', { requerido: true, min: 0, max: caja.tuuTotal });
    Db.update('Cajas', caja.id, Object.assign({ depositoTuu: deposito }, Util.sello(user)));
    const comision = Cajas._recalcularComisiones(Cajas._ventasDe(caja), user);
    Db.update('Cajas', caja.id, { comisionTuu: comision });
    Audit.log(user, 'conciliar TUU', 'Caja', caja.id, { deposito: deposito, comision: comision });
    return { comisionTuu: comision };
  },

  /* ---------- abonos de TUU: días hábiles, cuotas e informe ---------- */

  /** ¿Es día hábil? (lunes a viernes y no feriado). */
  _habil(fecha, feriados) {
    const d = new Date(fecha + 'T12:00:00Z').getUTCDay();
    return d !== 0 && d !== 6 && !feriados[fecha];
  },

  /** Fecha en que TUU abona una venta: 2 días hábiles después (jueves → lunes; viernes, sábado y domingo → martes). */
  fechaAbono(fecha, feriados) {
    feriados = feriados || Cajas._feriados();
    let f = fecha;
    let n = 0;
    while (n < 2) {
      f = Util.sumarDias(f, 1);
      if (Cajas._habil(f, feriados)) n++;
    }
    return f;
  },

  _feriados() {
    const res = {};
    Db.all('Feriados').forEach((x) => { res[x.fecha] = x.nombre || true; });
    return res;
  },

  guardarFeriado(p, user) {
    const fecha = Util.fecha(p.fecha, 'La fecha', { requerido: true });
    const nombre = Util.texto(p.nombre, 'El nombre', { requerido: true, max: 80 });
    if (Db.get('Feriados', fecha)) Db.update('Feriados', fecha, { nombre: nombre });
    else Db.insert('Feriados', { fecha: fecha, nombre: nombre });
    Audit.log(user, 'feriado', 'Feriados', fecha, { nombre: nombre });
  },

  quitarFeriado(p, user) {
    const fecha = Util.fecha(p.fecha, 'La fecha', { requerido: true });
    Db.remove('Feriados', fecha);
    Audit.log(user, 'quitar feriado', 'Feriados', fecha, {});
  },

  /** Registra una cuota como recibida: un abono en cada venta del ticket, en la fecha del abono de TUU. */
  _recibirCuota(c, fechaAbono, real, user) {
    let partes = [];
    try { partes = JSON.parse(c.ventas || '[]'); } catch (e) { partes = []; }
    const sello = Util.sello(user, true);
    partes.filter((q) => q.monto > 0).forEach((q) => Db.insert('Cobros', Object.assign({
      id: Util.siguienteId('COB', 6), ventaId: q.ventaId, fecha: fechaAbono, monto: q.monto, medioPago: 'credito', notas: 'Cuota ' + c.numero + '/' + c.de + ' TUU · ' + c.ticketId,
    }, sello)));
    Db.update('Cuotas_TUU', c.id, Object.assign({ estado: 'recibida', fechaRecibida: fechaAbono }, real || {}, Util.sello(user)));
    return partes.map((q) => q.ventaId);
  },

  /**
   * Arreglo de los informes de TUU leídos con las columnas de cuota al revés (antes de v2.30.1: "NÚMERO DE CUOTA"
   * es el total y "CUOTA PAGADA" la que llegó). Una cuota 1/3 quedó registrada como 3/3: la 3/3 vuelve a pendiente
   * (sin su abono) y se registra la que de verdad llegó, con la comisión real. Devuelve cuántas se corrigieron.
   */
  repararCuotasInvertidas(user) {
    let n = 0;
    const ventas = {};
    Db.all('Abonos_TUU').filter((a) => a.cuotaId && a.cuota > a.de).forEach((a) => {
      const mala = Db.get('Cuotas_TUU', a.cuotaId);
      const numero = a.de;   // la cuota que llegó
      const total = a.cuota;
      if (!mala) return;
      const buena = Db.all('Cuotas_TUU').find((c) => c.ticketId === mala.ticketId && c.pago === mala.pago && c.numero === numero);
      if (!buena) return;
      if (mala.id !== buena.id) {
        const nota = 'Cuota ' + mala.numero + '/' + mala.de + ' TUU · ' + mala.ticketId;
        Db.all('Cobros').filter((x) => x.notas === nota).forEach((x) => { ventas[x.ventaId] = true; Db.remove('Cobros', x.id); });
        Db.update('Cuotas_TUU', mala.id, Object.assign({ estado: 'pendiente', fechaRecibida: '', comision: 0, comisionReal: false, idTransaccion: '' }, Util.sello(user)));
        if (buena.estado === 'pendiente') {
          Cajas._recibirCuota(buena, a.fechaAbono, { comision: a.comision, comisionReal: true, idTransaccion: a.idTransaccion }, user).forEach((v) => { ventas[v] = true; });
        }
      }
      Db.remove('Abonos_TUU', a.id);
      const id = a.idTransaccion + '-' + numero;
      if (!Db.get('Abonos_TUU', id)) Db.insert('Abonos_TUU', Object.assign({}, a, { id: id, cuota: numero, de: total, cuotaId: buena.id }, Util.sello(user)));
      Audit.log(user, 'corregir cuota TUU', 'Cuota TUU', buena.id, { antes: mala.numero + '/' + mala.de, ahora: numero + '/' + total, transaccion: a.idTransaccion });
      n++;
    });
    if (Object.keys(ventas).length) Cajas._recalcularComisiones(Object.keys(ventas), user);
    return n;
  },

  /** Marca a mano una cuota como recibida (sin el informe de TUU). */
  recibirCuota(p, user) {
    const c = Db.get('Cuotas_TUU', String(p.id || ''));
    if (!c) throw new AppError('La cuota no existe.', 'NO_ENCONTRADO');
    if (c.estado !== 'pendiente') throw new AppError('La cuota ' + c.numero + '/' + c.de + ' ya está recibida.');
    const fecha = Util.fecha(p.fecha || Util.hoy(), 'La fecha del abono', { requerido: true });
    const ventas = Cajas._recibirCuota(c, fecha, null, user);
    Cajas._actualizarComisiones(ventas, user);   // la comisión de la cuota se descuenta ahora
    Audit.log(user, 'cuota recibida', 'Cuota TUU', c.id, { cuota: c.numero + '/' + c.de, monto: c.monto, fecha: fecha });
    return { ventas: ventas };
  },

  /**
   * Procesa el informe de abonos de TUU (filas ya leídas del Excel). Cada transacción se cuadra con
   * su pago en la caja de su fecha (mismo medio y monto); si es en cuotas, con su cuota pendiente.
   * La comisión del informe reemplaza la estimada. p: { filas: [{ idTransaccion, fechaVenta, tipo, monto,
   * cuota, de, montoCuota, comision, fechaAbono, abonado }] }.
   */
  importarAbonos(p, user) {
    const filas = Array.isArray(p.filas) ? p.filas : [];
    if (!filas.length) throw new AppError('El informe no trae transacciones.');
    const ya = {};
    Db.all('Abonos_TUU').forEach((a) => { ya[a.id] = true; });
    const usados = {};
    Db.all('Abonos_TUU').forEach((a) => { if (a.ticketId && !a.cuotaId) usados[a.ticketId + '|' + a.pago] = true; });
    // Pagos con TUU de las cajas cerradas, por fecha.
    const pagosPorFecha = {};
    const tickets = {};
    Db.all('Caja_Tickets').forEach((t) => { tickets[t.id] = Cajas._leer(t); });
    Db.all('Cajas').filter((c) => c.estado === 'cerrada').forEach((c) => {
      Object.values(tickets).filter((t) => t.cajaId === c.id && t.estado === 'pasado' && t.tipo === 'venta').forEach((t) => {
        t.pagos.forEach((g, ip) => {
          if (TUU_MEDIOS.indexOf(g.medio) === -1) return;
          (pagosPorFecha[c.fecha] = pagosPorFecha[c.fecha] || []).push({ ticketId: t.id, pago: ip, medio: g.medio, monto: g.monto, cuotas: g.cuotas || 1 });
        });
      });
    });
    const cuotas = Db.all('Cuotas_TUU');
    const res = { nuevas: 0, repetidas: 0, sinVenta: [], cuotas: 0, abonado: 0, comision: 0 };
    const registros = [];
    const afectadas = {};
    filas.forEach((f, i) => {
      const fila = {
        idTransaccion: Util.texto(f.idTransaccion, 'El ID de transacción', { requerido: true, max: 60 }),
        fechaVenta: Util.fecha(f.fechaVenta, 'La fecha de la transacción', { requerido: true }),
        tipo: Util.texto(f.tipo, 'El tipo', { max: 30 }),
        monto: Util.entero(f.monto, 'El monto', { min: 0 }),
        cuota: Util.entero(f.cuota || 1, 'La cuota', { min: 1 }),
        de: Util.entero(f.de || 1, 'Las cuotas', { min: 1 }),
        montoCuota: Util.entero(f.montoCuota || f.monto, 'El monto pareado', { min: 0 }),
        comision: Util.entero(f.comision, 'La comisión', { min: 0 }),
        fechaAbono: Util.fecha(f.fechaAbono, 'La fecha de abono', { requerido: true }),
        abonado: Util.entero(f.abonado, 'El monto abonado', { min: 0 }),
      };
      const id = fila.idTransaccion + '-' + fila.cuota;
      if (ya[id]) { res.repetidas++; return; }
      const medio = /cr[eé]d/i.test(fila.tipo) ? 'credito' : 'debito';
      let reg = null;
      // ¿Cuota? Un pago en cuotas de la caja de esa fecha con el mismo total y esa cuota pendiente.
      const pagoCuota = (pagosPorFecha[fila.fechaVenta] || []).find((g) => g.cuotas > 1 && g.monto === fila.monto &&
        cuotas.some((c) => c.ticketId === g.ticketId && c.pago === g.pago && c.numero === fila.cuota && c.estado === 'pendiente'));
      if (pagoCuota || fila.de > 1) {
        const pago = pagoCuota;
        if (pago) {
          const c = cuotas.find((x) => x.ticketId === pago.ticketId && x.pago === pago.pago && x.numero === fila.cuota);
          Cajas._recibirCuota(c, fila.fechaAbono, { comision: fila.comision, comisionReal: true, idTransaccion: fila.idTransaccion }, user)
            .forEach((v) => { afectadas[v] = true; });
          c.estado = 'recibida';
          reg = { ticketId: pago.ticketId, pago: pago.pago, cuotaId: c.id };
          res.cuotas++;
        }
      } else {
        const pago = (pagosPorFecha[fila.fechaVenta] || []).find((g) => g.cuotas === 1 && g.medio === medio && g.monto === fila.monto && !usados[g.ticketId + '|' + g.pago])
          || (pagosPorFecha[fila.fechaVenta] || []).find((g) => g.cuotas === 1 && g.monto === fila.monto && !usados[g.ticketId + '|' + g.pago]);
        if (pago) {
          usados[pago.ticketId + '|' + pago.pago] = true;
          reg = { ticketId: pago.ticketId, pago: pago.pago, cuotaId: '' };
        }
      }
      if (!reg) {
        // Por qué no cuadró: la caja de ese día sigue abierta, no hay caja ese día, o ningún pago con ese monto.
        const cajasDia = Db.all('Cajas').filter((c) => c.fecha === fila.fechaVenta);
        const motivo = cajasDia.some((c) => c.estado === 'abierta') ? 'caja_abierta' : !cajasDia.length ? 'sin_caja' : 'sin_pago';
        res.sinVenta.push(Object.assign({ fila: i + 1, motivo: motivo }, fila));
        return;
      }
      ya[id] = true;
      registros.push(Object.assign({ id: id }, fila, reg));
      res.nuevas++;
      res.abonado += fila.abonado;
      res.comision += fila.comision;
    });
    if (registros.length) {
      Db.insertMany('Abonos_TUU', registros.map((r) => Object.assign(r, Util.sello(user, true))));
      // Ventas de esas cajas: la comisión real reemplaza la estimada.
      const cajasTocadas = {};
      registros.forEach((r) => { const t = tickets[r.ticketId]; if (t) cajasTocadas[t.cajaId] = true; });
      Db.all('Cajas').filter((c) => cajasTocadas[c.id]).forEach((c) => Cajas._ventasDe(c).forEach((v) => { afectadas[v] = true; }));
      Cajas._recalcularComisiones(Object.keys(afectadas), user);
      Db.all('Cajas').filter((c) => cajasTocadas[c.id]).forEach((c) => {
        const vs = {};
        Cajas._ventasDe(c).forEach((v) => { vs[v] = true; });
        const suma = Db.all('Ventas').filter((v) => vs[v.id]).reduce((t, v) => t + v.comision, 0);
        Db.update('Cajas', c.id, { comisionTuu: suma });
      });
    }
    Audit.log(user, 'abono TUU', 'Abonos TUU', '', { nuevas: res.nuevas, repetidas: res.repetidas, sinVenta: res.sinVenta.length, cuotas: res.cuotas, abonado: res.abonado, comision: res.comision });
    return res;
  },

  /**
   * Estado del abono de TUU de las ventas que salieron de una caja (pagos al contado con la máquina):
   * { ventaId: { porAbonar, fechaAbono, abonadoEl } }. Se confirma con el informe de TUU (o el depósito
   * registrado a mano en la caja); mientras tanto la venta está "por abonar".
   */
  estadoAbonos() {
    const feriados = Cajas._feriados();
    const abonadoEl = {};
    Db.all('Abonos_TUU').forEach((a) => { if (a.ticketId && !a.cuotaId) abonadoEl[a.ticketId + '|' + a.pago] = a.fechaAbono; });
    const res = {};
    // También las cajas reabiertas: sus tickets ya pasados siguen esperando el abono de TUU
    // (antes, al reabrir una caja, su TUU contaba como si ya hubiera llegado al banco).
    Db.all('Cajas').filter((c) => c.estado === 'cerrada' || Cajas._docs(c).length).forEach((c) => {
      const fecha = Cajas.fechaAbono(c.fecha, feriados);
      Cajas._docs(c).filter((d) => !(d.cuotas > 1)).forEach((d) => {
        const r = res[d.ventaId] = res[d.ventaId] || { porAbonar: false, fechaAbono: fecha, abonadoEl: '' };
        const el = abonadoEl[d.ticketId + '|' + d.pago] || (c.depositoTuu ? fecha : '');
        if (el) r.abonadoEl = r.abonadoEl || el; else r.porAbonar = true;
      });
    });
    return res;
  },

  /**
   * Abonos de TUU que vienen (para el calendario y el aviso de GSTin): las ventas al contado de cada caja
   * que aún no aparecen en un informe y las cuotas pendientes, con su fecha esperada.
   */
  abonosEsperados() {
    const feriados = Cajas._feriados();
    const informados = {};
    Db.all('Abonos_TUU').forEach((a) => { if (a.ticketId && !a.cuotaId) informados[a.ticketId + '|' + a.pago] = true; });
    const res = [];
    const tickets = Db.all('Caja_Tickets').map(Cajas._leer);
    Db.all('Cajas').forEach((c) => {
      if (c.estado === 'cerrada' && c.depositoTuu) return;   // depósito ya registrado a mano
      let monto = 0;
      let comision = 0;
      tickets.filter((t) => t.cajaId === c.id && t.tipo === 'venta' && t.estado !== 'anulado').forEach((t) => t.pagos.forEach((g, ip) => {
        if (TUU_MEDIOS.indexOf(g.medio) === -1 || g.cuotas > 1 || informados[t.id + '|' + ip]) return;
        monto += g.monto;
        comision += Economia.comisionPago(g.medio, g.monto);
      }));
      if (monto) res.push({ tipo: 'ventas', fecha: Cajas.fechaAbono(c.fecha, feriados), cajaId: c.id, fechaVenta: c.fecha, monto: monto, neto: monto - comision });
    });
    const ventaDe = {};
    Db.all('Caja_Tickets').forEach((t) => { ventaDe[t.id] = t.documentos; });
    Db.all('Cuotas_TUU').filter((c) => c.estado === 'pendiente').forEach((c) => {
      let docs = [];
      try { docs = JSON.parse(ventaDe[c.ticketId] || '[]'); } catch (e) { docs = []; }
      res.push({ tipo: 'cuota', fecha: c.fechaEsperada, cuotaId: c.id, ticketId: c.ticketId, numero: c.numero, de: c.de, monto: c.monto, neto: c.monto - c.comisionEstimada, ventas: docs });
    });
    return res.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  },

  /** Las cajas (más recientes primero) con sus tickets. */
  vista() {
    const tickets = {};
    Db.all('Caja_Tickets').forEach((t) => { (tickets[t.cajaId] = tickets[t.cajaId] || []).push(Cajas._leer(t)); });
    return Db.all('Cajas').slice().sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))).slice(0, 90).map((c) => Object.assign({}, c, {
      tickets: (tickets[c.id] || []).sort((a, b) => a.id.localeCompare(b.id)), tuuDocs: undefined,
    }));
  },
};
