/**
 * Compras de singles a clientes pagadas en abonos ("Por pagar a clientes").
 *
 * La compra guarda el total; cada abono es un egreso de Finanzas (Compra · "Singles · cliente") con referencia
 * a la compra, así entra al flujo y a "Compras de singles" el día en que se paga. Lo que falta = total − abonos.
 */
const ComprasClientes = {
  requerir(id) {
    const x = Db.get('Compras_Clientes', String(id || ''));
    if (!x || x.anulada) throw new AppError('La compra ' + (id || '') + ' no existe o está anulada.', 'NO_ENCONTRADO');
    return x;
  },

  /** Lo abonado a una compra (egresos de Finanzas vigentes con su referencia). */
  _abonos(id) {
    return Db.all('Finanzas').filter((m) => !m.anulado && m.tipo === 'egreso' && m.referencia === id);
  },

  _abono(x, monto, p, user) {
    const juez = x.tipo === 'juez';
    return Finanzas.guardar({
      fecha: p.fecha, tipo: 'egreso', categoria: juez ? 'torneo' : 'compra', subcategoria: ((juez ? 'Juez · ' : 'Singles · ') + x.cliente).slice(0, 120), monto: monto,
      cuenta: p.cuenta ? Util.opcion(p.cuenta, 'La cuenta', ['caja', 'banco']) : 'caja', referencia: x.id,
      notas: ((juez ? 'Abono pago juez ' : 'Abono compra ') + x.id + (x.detalle ? ' · ' + x.detalle : '') + (p.notas ? ' · ' + p.notas : '')).slice(0, 300),
    }, user);
  },

  /** p: { fecha, cliente, total, abono, cuenta, detalle, notas } */
  crear(p, user) {
    const fecha = Util.fecha(p.fecha || Util.hoy(), 'La fecha', { requerido: true });
    const nombre = Util.texto(p.cliente, 'El cliente a quien se le compra', { requerido: true, max: 120 });
    const clienteId = Clientes.resolver({ cliente: nombre }, user);
    const cliente = clienteId ? Clientes.requerir(clienteId).nombre : nombre;
    const total = Util.entero(p.total, 'El total de la compra', { requerido: true, min: 1 });
    const abono = Util.entero(p.abono, 'El abono', { min: 0, max: total });
    const x = Object.assign({
      id: Util.siguienteId('CCL', 4), fecha: fecha, clienteId: clienteId, cliente: cliente, total: total,
      detalle: Util.texto(p.detalle, 'El detalle', { max: 120 }), notas: Util.texto(p.notas, 'Las notas', { max: 300 }), anulada: false,
    }, Util.sello(user, true));
    Db.insert('Compras_Clientes', x);
    if (abono) ComprasClientes._abono(x, abono, { fecha: fecha, cuenta: p.cuenta }, user);
    Audit.log(user, 'crear', 'Compra a cliente', x.id, { cliente: cliente, total: total, abono: abono });
    return { id: x.id, cliente: cliente, debe: total - abono };
  },

  /**
   * Deuda con el juez de un torneo (se le paga después, en abonos). Crea la deuda o la actualiza;
   * total 0 = quitarla (solo si aún no tiene abonos). Devuelve el id ('' si se quitó).
   */
  deudaJuez(t, actualId, nombre, total, user) {
    const actual = actualId ? Db.get('Compras_Clientes', actualId) : null;
    const vivo = actual && !actual.anulada ? actual : null;
    const abonado = vivo ? ComprasClientes._abonos(vivo.id).reduce((s, m) => s + m.monto, 0) : 0;
    if (!total) {
      if (!vivo) return '';
      if (abonado) throw new AppError('La deuda con el juez (' + vivo.id + ') ya tiene abonos por ' + abonado + ': no se puede quitar.');
      Db.update('Compras_Clientes', vivo.id, Object.assign({ anulada: true }, Util.sello(user)));
      return '';
    }
    const clienteId = Clientes.resolver({ cliente: nombre }, user);
    const cliente = clienteId ? Clientes.requerir(clienteId).nombre : nombre;
    if (total < abonado) throw new AppError('Al juez ya se le abonaron ' + abonado + ': el pago no puede ser menor.');
    const datos = { fecha: t.fecha, clienteId: clienteId, cliente: cliente, total: total, detalle: ('Juez · ' + t.nombre).slice(0, 120), tipo: 'juez' };
    if (vivo) {
      Db.update('Compras_Clientes', vivo.id, Object.assign(datos, Util.sello(user)));
      return vivo.id;
    }
    const x = Object.assign({ id: Util.siguienteId('CCL', 4), notas: 'Torneo ' + t.id, anulada: false }, datos, Util.sello(user, true));
    Db.insert('Compras_Clientes', x);
    Audit.log(user, 'crear', 'Deuda juez', x.id, { cliente: cliente, total: total, torneo: t.id });
    return x.id;
  },

  /**
   * Anula una deuda con un cliente (ej. registrada por error o antes de que existiera esta forma de pago).
   * Sus abonos (egresos en Finanzas) quedan anulados también. Las deudas con un juez se cambian desde su torneo.
   */
  anular(p, user) {
    const x = ComprasClientes.requerir(p.id);
    if (x.tipo === 'juez') throw new AppError('Es el pago al juez de un torneo: cámbialo o quítalo desde el torneo (Juez y premios).');
    const abonos = ComprasClientes._abonos(x.id);
    abonos.forEach((m) => Finanzas.anular({ id: m.id }, user));
    Db.update('Compras_Clientes', x.id, Object.assign({ anulada: true }, Util.sello(user)));
    Audit.log(user, 'anular', 'Compra a cliente', x.id, { cliente: x.cliente, total: x.total, abonosAnulados: abonos.map((m) => m.id).join(', ') });
    return { id: x.id, cliente: x.cliente, abonos: abonos.length };
  },

  /** p: { id, monto, fecha, cuenta, notas } */
  abonar(p, user) {
    const x = ComprasClientes.requerir(p.id);
    const debe = x.total - ComprasClientes._abonos(x.id).reduce((t, m) => t + m.monto, 0);
    if (debe <= 0) throw new AppError('La compra ' + x.id + ' ya está pagada.');
    const monto = Util.entero(p.monto, 'El abono', { requerido: true, min: 1, max: debe });
    const fecha = Util.fecha(p.fecha || Util.hoy(), 'La fecha', { requerido: true });
    const mov = ComprasClientes._abono(x, monto, { fecha: fecha, cuenta: p.cuenta, notas: Util.texto(p.notas, 'Las notas', { max: 120 }) }, user);
    Audit.log(user, 'abonar', 'Compra a cliente', x.id, { monto: monto, movimiento: mov.id });
    return { id: x.id, movimiento: mov.id, debe: debe - monto };
  },

  vista() {
    const abonos = {};
    Db.all('Finanzas').forEach((m) => { if (!m.anulado && m.tipo === 'egreso' && /^CCL-/.test(m.referencia || '')) (abonos[m.referencia] = abonos[m.referencia] || []).push({ id: m.id, fecha: m.fecha, monto: m.monto, cuenta: m.cuenta }); });
    return Db.all('Compras_Clientes').filter((x) => !x.anulada).map((x) => {
      const ab = (abonos[x.id] || []).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
      const abonado = ab.reduce((t, m) => t + m.monto, 0);
      return { id: x.id, tipo: x.tipo || '', fecha: x.fecha, clienteId: x.clienteId, cliente: x.cliente, total: x.total, detalle: x.detalle, notas: x.notas, abonos: ab, abonado: abonado, saldo: x.total - abonado };
    }).sort((a, b) => (b.saldo > 0) - (a.saldo > 0) || String(a.fecha).localeCompare(String(b.fecha)));
  },
};
