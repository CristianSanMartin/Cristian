/**
 * Saldo a favor de clientes (crédito en tienda, 1 a 1, sin vencimiento).
 *
 * - Carga: se le compran singles al cliente y en vez de pagarle, queda con saldo a favor. En Finanzas es una compra
 *   (costo del día) en la cuenta "Saldo a favor", que no es dinero: no mueve el saldo disponible.
 * - Uso: el cliente paga cualquier cosa (productos, singles, torneos, bazar, deudas) con el medio de pago "Saldo a favor".
 *   Es una venta normal (con su boleta), pero tampoco entra dinero.
 * - Canje: se le devuelve en dinero (caja o banco): sale plata y su saldo baja.
 *
 * Cada carga, uso o canje queda en Saldos_Favor (SF-000001) con monto + (carga) o − (uso y canje). Lo de la caja
 * abierta cuenta desde ya (antes de cerrar), así el cliente puede usar el saldo el mismo día.
 */
const SaldosFavor = {
  /** Cliente existente por nombre o id (no lo crea); '' si no hay. */
  clienteDe(nombre) {
    const n = Util.normalizar(interpretarNombre_(String(nombre || ''), 'titulo'));
    if (!n || n === Util.normalizar(Clientes.GENERAL)) return '';
    const c = Db.all('Clientes').find((x) => Util.normalizar(x.nombre) === n || Util.normalizar(x.id) === Util.normalizar(nombre));
    return c ? c.id : '';
  },

  /** Lo que mueven los tickets abiertos de cajas abiertas: { clienteId: monto } (cargas + y usos −), sin `sinTicket`. */
  _enCaja(sinTicket) {
    const abiertas = {};
    Db.all('Cajas').forEach((c) => { if (c.estado === 'abierta') abiertas[c.id] = true; });
    const res = {};
    Db.all('Caja_Tickets').forEach((raw) => {
      if (raw.estado !== 'abierto' || !abiertas[raw.cajaId] || raw.id === sinTicket) return;
      const t = Cajas._leer(raw);
      const id = SaldosFavor.clienteDe(t.cliente);
      if (!id) return;
      if (t.tipo === 'egreso' && t.cuenta === 'saldo') res[id] = (res[id] || 0) + t.total;
      if (t.tipo === 'venta') t.pagos.forEach((g) => { if (g.medio === 'saldo') res[id] = (res[id] || 0) - g.monto; });
    });
    return res;
  },

  /** Saldo disponible de un cliente (registrado + caja abierta), sin contar el ticket `sinTicket` (el que se edita). */
  disponible(clienteId, sinTicket) {
    if (!clienteId) return 0;
    const reg = Db.all('Saldos_Favor').filter((x) => !x.anulado && x.clienteId === clienteId).reduce((s, x) => s + x.monto, 0);
    return reg + (SaldosFavor._enCaja(sinTicket)[clienteId] || 0);
  },

  registrar(datos, user) {
    const c = datos.clienteId ? Clientes.requerir(datos.clienteId) : null;
    const x = Object.assign({ id: Util.siguienteId('SF', 6), cliente: c ? c.nombre : '', anulado: false, ticketId: '', referencia: '', notas: '' }, datos, Util.sello(user, true));
    Db.insert('Saldos_Favor', x);
    return x;
  },

  /** Al volver a abrir un ticket: lo que registró su cierre se anula (vuelve a contar como caja abierta). */
  deshacerTicket(ticketId, user) {
    Db.all('Saldos_Favor').filter((x) => !x.anulado && x.ticketId === ticketId)
      .forEach((x) => Db.update('Saldos_Favor', x.id, Object.assign({ anulado: true }, Util.sello(user))));
  },

  /** Devolver saldo en dinero. p: { clienteId, monto, cuenta ('caja' | 'banco'), fecha, notas } */
  canjear(p, user) {
    const c = Clientes.requerir(p.clienteId);
    const disp = SaldosFavor.disponible(c.id);
    if (disp <= 0) throw new AppError(c.nombre + ' no tiene saldo a favor.');
    const monto = Util.entero(p.monto, 'El monto a canjear', { requerido: true, min: 1, max: disp });
    const fecha = Util.fecha(p.fecha || Util.hoy(), 'La fecha', { requerido: true });
    const cuenta = Util.opcion(p.cuenta || 'caja', 'La cuenta', ['caja', 'banco']);
    const notas = Util.texto(p.notas, 'Las notas', { max: 200 });
    const mov = Finanzas.guardar({ fecha: fecha, tipo: 'egreso', categoria: 'canje_saldo', subcategoria: ('Saldo a favor · ' + c.nombre).slice(0, 120), monto: monto,
      cuenta: cuenta, notas: ('Canje de saldo a favor en dinero' + (notas ? ' · ' + notas : '')).slice(0, 300) }, user);
    const x = SaldosFavor.registrar({ fecha: fecha, clienteId: c.id, tipo: 'canje', monto: -monto, referencia: mov.id, notas: notas }, user);
    Db.update('Finanzas', mov.id, { referencia: x.id });
    Audit.log(user, 'canje saldo', 'Cliente', c.id, { monto: monto, movimiento: mov.id });
    return { id: x.id, cliente: c.nombre, movimiento: mov.id, queda: disp - monto };
  },

  /** Por cliente: saldo, movimientos registrados y lo de la caja abierta. Solo clientes que alguna vez tuvieron saldo. */
  vista() {
    const porCli = {};
    const cli = (id) => {
      if (!porCli[id]) { const c = Db.get('Clientes', id); porCli[id] = { clienteId: id, cliente: c ? c.nombre : id, saldo: 0, enCaja: 0, cargado: 0, usado: 0, movimientos: [] }; }
      return porCli[id];
    };
    Db.all('Saldos_Favor').filter((x) => !x.anulado).forEach((x) => {
      const r = cli(x.clienteId);
      r.saldo += x.monto;
      if (x.monto > 0) r.cargado += x.monto; else r.usado -= x.monto;
      r.movimientos.push({ id: x.id, fecha: x.fecha, tipo: x.tipo, monto: x.monto, referencia: x.referencia, ticketId: x.ticketId, notas: x.notas });
    });
    const caja = SaldosFavor._enCaja('');
    Object.keys(caja).forEach((id) => { if (caja[id]) { const r = cli(id); r.enCaja += caja[id]; r.saldo += caja[id]; } });
    return Object.keys(porCli).map((k) => {
      const r = porCli[k];
      r.movimientos.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || String(b.id).localeCompare(String(a.id)));
      return r;
    }).sort((a, b) => b.saldo - a.saldo || a.cliente.localeCompare(b.cliente));
  },
};
