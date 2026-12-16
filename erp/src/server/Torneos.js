/**
 * Torneos: inscripciones, premios, juez y resultado de cada torneo.
 *
 *   - Se crea desde el archivo .tdf de TOM (el navegador lo lee y manda nombre, fecha y jugadores con
 *     su Player ID y lugar final). Cada jugador se enlaza con su cliente por el ID Pokémon (o por nombre
 *     la primera vez) y queda como un ticket "pendiente" en la caja de ese día: al cobrarle se cambia el
 *     medio de pago en la caja, y si no paga, al cerrar la caja queda como deuda del cliente.
 *   - Premios: salen del inventario como salida ligada al torneo, "comprados" por el torneo a su precio
 *     (por defecto el PVP), así la factura del producto no pierde ganancia y el torneo carga el premio.
 *   - Juez: pago en efectivo, como egreso de la caja del torneo (categoría Torneos en Finanzas).
 *   - Resultado = inscripciones sin IVA − comisiones TUU − premios sin IVA − juez.
 */
const Torneos = {
  requerir(id) {
    const t = Db.get('Torneos', String(id || ''));
    if (!t) throw new AppError('El torneo no existe.', 'NO_ENCONTRADO');
    return t;
  },

  /** Cliente del jugador: el elegido, el que tiene su ID Pokémon, o por nombre (se crea si no existe). Le guarda el ID. */
  _cliente(j, user) {
    const popId = String(j.popId || '').trim();
    let cli = null;
    if (j.clienteId) cli = Clientes.requerir(j.clienteId);
    else if (j.cliente) cli = Clientes.requerir(Clientes.resolver({ cliente: j.cliente }, user));
    else if (popId) cli = Db.all('Clientes').find((c) => String(c.idPokemon || '').trim() === popId) || null;
    if (!cli) cli = Clientes.requerir(Clientes.resolver({ cliente: j.nombre }, user));
    if (popId) {
      const otro = Db.all('Clientes').find((c) => c.id !== cli.id && String(c.idPokemon || '').trim() === popId);
      if (otro) throw new AppError('El ID Pokémon ' + popId + ' (' + j.nombre + ') ya es de ' + otro.nombre + ' (' + otro.id + ').');
      const actual = String(cli.idPokemon || '').trim();
      if (actual && actual !== popId) throw new AppError(cli.nombre + ' ya tiene el ID Pokémon ' + actual + ': no puede ser también ' + j.nombre + ' (' + popId + ').');
      if (!actual) Db.update('Clientes', cli.id, Object.assign({ idPokemon: popId }, Util.sello(user)));
    }
    return Db.get('Clientes', cli.id);
  },

  /** Ticket "pendiente" en la caja del torneo con la inscripción del jugador. */
  _ticket(torneo, jugador, cliente, user) {
    return Cajas.guardarTicket({
      cajaId: torneo.cajaId, tipo: 'venta', cliente: cliente.nombre, canal: 'Tienda', evento: '',
      lineas: [{ categoria: 'Torneo', descripcion: (torneo.nombre + ' · ' + jugador.nombre).slice(0, 120), monto: torneo.inscripcion, tj: jugador.id }],
      pagos: [{ medio: 'pendiente', monto: torneo.inscripcion }],
    }, user).id;
  },

  /**
   * Crea el torneo con sus jugadores. p: { nombre, fecha, formato, inscripcion, ciudad, rondas, notas,
   * jugadores: [{ popId, nombre, lugar, clienteId | cliente, sinCosto }] }.
   */
  crear(p, user) {
    const nombre = Util.texto(p.nombre, 'El nombre del torneo', { requerido: true, max: 80 });
    const fecha = Util.fecha(p.fecha, 'La fecha del torneo', { requerido: true });
    const formato = Util.texto(p.formato, 'El formato', { requerido: true, max: 60 });
    const inscripcion = Util.entero(p.inscripcion, 'El valor de la inscripción', { requerido: true, min: 1 });
    const entrada = Array.isArray(p.jugadores) ? p.jugadores : [];
    if (!entrada.length) throw new AppError('El torneo no tiene jugadores.');
    const story = Torneos._datosStory(p);
    if (Db.all('Torneos').some((t) => t.fecha === fecha && Util.normalizar(t.nombre) === Util.normalizar(nombre))) {
      throw new AppError('Ya existe el torneo "' + nombre + '" del ' + fecha + '.');
    }
    const ids = {};
    const jugadores = entrada.map((j, i) => {
      const nom = Util.texto(j.nombre, 'El nombre del jugador ' + (i + 1), { requerido: true, max: 120 });
      const popId = Util.texto(j.popId, 'El Player ID de ' + nom, { max: 20 });
      if (popId && ids[popId]) throw new AppError('El Player ID ' + popId + ' está repetido.');
      if (popId) ids[popId] = true;
      return Object.assign({ popId: popId, nombre: nom, lugar: Util.entero(j.lugar, 'El lugar de ' + nom, { min: 0 }), clienteId: j.clienteId || '', cliente: j.cliente || '', sinCosto: j.sinCosto === true },
        Torneos._record(j, nom));
    });
    const tdf = Torneos._validarTdf(p.tdf);
    const caja = Cajas.abrir({ fecha: fecha }, user);
    const torneo = Object.assign({
      id: Util.siguienteId('TRN', 4), fecha: fecha, nombre: nombre, formato: formato, inscripcion: inscripcion, cajaId: caja.id,
      ciudad: Util.texto(p.ciudad, 'La ciudad', { max: 60 }), rondas: Util.entero(p.rondas, 'Las rondas', { min: 0 }),
      juez: 0, juezTicket: '', notas: Util.texto(p.notas, 'Las notas', { max: 300 }),
    }, story, Util.sello(user, true));
    // Primero los clientes (si algo falla, aún no hay torneo ni tickets).
    const clientes = jugadores.map((j) => Torneos._cliente(j, user));
    if (tdf) torneo.tdf = Torneos._subirTdf(tdf, torneo);
    Db.insert('Torneos', torneo);
    const tjIds = Util.reservarIds('TJ', 6, jugadores.length);
    const anios = tdf ? Torneos._nacimientos(tdf.texto) : {};
    const filas = jugadores.map((j, i) => Object.assign({
      id: tjIds[i], torneoId: torneo.id, popId: j.popId, nombre: j.nombre, clienteId: clientes[i].id, lugar: j.lugar, sinCosto: j.sinCosto,
      nombrePila: j.nombrePila, apellido: j.apellido, w: j.w, l: j.l, t: j.t, principal: '', secundario: '', nacimiento: anios[j.popId] || 0,
    }, Util.sello(user, true)));
    Db.insertMany('Torneo_Jugadores', filas);
    let tickets = 0;
    filas.forEach((j, i) => { if (!j.sinCosto) { Torneos._ticket(torneo, j, clientes[i], user); tickets++; } });
    Audit.log(user, 'crear', 'Torneo', torneo.id, { nombre: nombre, fecha: fecha, formato: formato, inscripcion: inscripcion, jugadores: filas.length, tickets: tickets });
    return { id: torneo.id, cajaId: caja.id, jugadores: filas.length, tickets: tickets };
  },

  editar(p, user) {
    const t = Torneos.requerir(p.id);
    const datos = {
      nombre: Util.texto(p.nombre, 'El nombre del torneo', { requerido: true, max: 80 }),
      formato: Util.texto(p.formato, 'El formato', { requerido: true, max: 60 }),
      notas: Util.texto(p.notas, 'Las notas', { max: 300 }),
    };
    if (p.categoria !== undefined) datos.categoria = Torneos._datosStory(p).categoria;
    if (p.temporada !== undefined) datos.temporada = Torneos._datosStory(p).temporada;
    let tickets = 0;
    if (p.inscripcion !== undefined && p.inscripcion !== '' && Number(p.inscripcion) !== Number(t.inscripcion)) {
      datos.inscripcion = Util.entero(p.inscripcion, 'El valor de la inscripción', { requerido: true, min: 1 });
      tickets = Torneos._cambiarInscripcion(t, datos.inscripcion, user);
    }
    const nuevo = Db.update('Torneos', t.id, Object.assign(datos, Util.sello(user)));
    Audit.log(user, 'editar', 'Torneo', t.id, Audit.diff(t, nuevo));
    return { id: t.id, tickets: tickets };
  },

  /**
   * Corrige el valor de la inscripción (ej. se escribió 800 en vez de 8000): cada ticket abierto con la
   * inscripción al valor anterior pasa al nuevo. El pago se ajusta solo: si el ticket tiene un único pago,
   * ese pago; si no, lo pendiente (o la diferencia queda pendiente, para cobrarla en la caja).
   * Si alguna inscripción ya pasó a Ventas (caja cerrada), primero hay que reabrir la caja y "Volver a abrir" ese ticket.
   */
  _cambiarInscripcion(t, nueva, user) {
    const anterior = Number(t.inscripcion) || 0;
    const jugadores = Db.all('Torneo_Jugadores').filter((j) => j.torneoId === t.id);
    const ids = {};
    jugadores.forEach((j) => { ids[j.id] = true; });
    const pasados = jugadores.filter((j) => Torneos._pasado(j.id));
    if (pasados.length) throw new AppError('Las inscripciones de ' + pasados.map((j) => j.nombre).join(', ') + ' ya pasaron a Ventas (caja cerrada): reabre la caja del torneo y usa "Volver a abrir" en esos tickets antes de cambiar el valor.');
    const vistos = {};
    let n = 0;
    jugadores.forEach((j) => {
      const tk = Torneos._ticketDe(j.id);
      if (!tk || vistos[tk.id]) return;
      vistos[tk.id] = true;
      let dif = 0;
      const lineas = tk.lineas.map((l) => {
        if (!l.tj || !ids[l.tj] || Number(l.monto) !== anterior) return l;
        dif += nueva - anterior;
        return Object.assign({}, l, { monto: nueva, precio: nueva });
      });
      if (!dif) return;
      let pagos = tk.pagos.map((g) => Object.assign({}, g));
      const pend = pagos.find((g) => g.medio === 'pendiente');
      if (pagos.length === 1) pagos[0].monto += dif;
      else if (pend && pend.monto + dif >= 0) pend.monto += dif;
      else if (dif > 0) pagos.push({ medio: 'pendiente', monto: dif });
      else throw new AppError('El ticket ' + tk.id + ' tiene varios pagos: corrige la inscripción editando el ticket en la caja.');
      pagos = pagos.filter((g) => g.monto > 0);
      Cajas.guardarTicket(Object.assign({}, tk, { lineas: lineas, pagos: pagos }), user);
      n++;
    });
    return n;
  },

  /** Ticket abierto (de una caja abierta) que tiene la línea del jugador, con la línea. */
  _ticketDe(tjId) {
    const abiertas = {};
    Db.all('Cajas').forEach((c) => { if (c.estado === 'abierta') abiertas[c.id] = true; });
    for (const t of Db.all('Caja_Tickets')) {
      if (t.estado !== 'abierto' || !abiertas[t.cajaId] || t.tipo !== 'venta') continue;
      const tk = Cajas._leer(t);
      if (tk.lineas.some((l) => l.tj === tjId)) return tk;
    }
    return null;
  },

  /** Enlaza un jugador con otro cliente (cuadrar jugadores con clientes). El ID Pokémon pasa al cliente nuevo. */
  vincularJugador(p, user) {
    const j = Db.get('Torneo_Jugadores', String(p.id || ''));
    if (!j) throw new AppError('El jugador no existe.', 'NO_ENCONTRADO');
    const antes = j.clienteId ? Db.get('Clientes', j.clienteId) : null;
    const nuevo = p.clienteId ? Clientes.requerir(p.clienteId) : Clientes.requerir(Clientes.resolver({ cliente: Util.texto(p.cliente, 'El cliente', { requerido: true, max: 120 }) }, user));
    if (antes && antes.id === nuevo.id) return { id: j.id };
    // El ID Pokémon se mueve del cliente anterior al nuevo.
    if (j.popId && antes && String(antes.idPokemon || '').trim() === j.popId) Db.update('Clientes', antes.id, Object.assign({ idPokemon: '' }, Util.sello(user)));
    const actual = String(nuevo.idPokemon || '').trim();
    if (j.popId && actual && actual !== j.popId) throw new AppError(nuevo.nombre + ' ya tiene el ID Pokémon ' + actual + '.');
    if (j.popId && !actual) Db.update('Clientes', nuevo.id, Object.assign({ idPokemon: j.popId }, Util.sello(user)));
    Db.update('Torneo_Jugadores', j.id, Object.assign({ clienteId: nuevo.id }, Util.sello(user)));
    // Si su ticket es solo de él, el ticket pasa a nombre del cliente correcto.
    const tk = Torneos._ticketDe(j.id);
    if (tk && antes && Util.normalizar(tk.cliente) === Util.normalizar(antes.nombre)) {
      Db.update('Caja_Tickets', tk.id, Object.assign({ cliente: nuevo.nombre }, Util.sello(user)));
    }
    Audit.log(user, 'vincular jugador', 'Torneo', j.torneoId, { jugador: j.nombre, popId: j.popId, antes: antes ? antes.id : '', cliente: nuevo.id });
    return { id: j.id, clienteId: nuevo.id };
  },

  /** Jugador sin costo (invitado, juez que juega) o de vuelta a pagar: quita o crea su inscripción en la caja. */
  cambiarCobro(p, user) {
    const j = Db.get('Torneo_Jugadores', String(p.id || ''));
    if (!j) throw new AppError('El jugador no existe.', 'NO_ENCONTRADO');
    const torneo = Torneos.requerir(j.torneoId);
    const sinCosto = p.sinCosto === true;
    if (sinCosto === j.sinCosto) return { id: j.id };
    const tk = Torneos._ticketDe(j.id);
    if (sinCosto) {
      if (!tk && Torneos._pasado(j.id)) throw new AppError('La inscripción de ' + j.nombre + ' ya pasó a Ventas (caja cerrada): anúlala o edítala en Ventas.');
      if (tk) {
        const lineas = tk.lineas.filter((l) => l.tj !== j.id);
        if (!lineas.length) Cajas.anularTicket({ id: tk.id }, user);
        else {
          const linea = tk.lineas.find((l) => l.tj === j.id);
          // Lo pendiente baja en lo que valía la inscripción; si ya pagó, se ajusta en la caja.
          const pagos = tk.pagos.map((g) => Object.assign({}, g));
          const pend = pagos.find((g) => g.medio === 'pendiente');
          if (pend && pend.monto >= linea.monto) pend.monto -= linea.monto;
          else throw new AppError('El ticket ' + tk.id + ' ya tiene pagos: quita la inscripción de ' + j.nombre + ' editando el ticket en la caja.');
          Cajas.guardarTicket(Object.assign({}, tk, { lineas: lineas, pagos: pagos.filter((g) => g.monto > 0) }), user);
        }
      }
    } else {
      Cajas.requerirAbierta(torneo.cajaId);
      Torneos._ticket(torneo, j, Clientes.requerir(j.clienteId), user);
    }
    Db.update('Torneo_Jugadores', j.id, Object.assign({ sinCosto: sinCosto }, Util.sello(user)));
    Audit.log(user, sinCosto ? 'sin costo' : 'cobrar inscripción', 'Torneo', torneo.id, { jugador: j.nombre });
    return { id: j.id };
  },

  /** ¿La inscripción del jugador ya pasó a Ventas (ticket cerrado)? */
  _pasado(tjId) {
    return Db.all('Caja_Tickets').some((t) => t.estado === 'pasado' && Cajas._leer(t).lineas.some((l) => l.tj === tjId));
  },

  /** Pago al juez (variable, en efectivo): un egreso en la caja del torneo. Monto 0 = sin pago. */
  /**
   * Pago al juez. p: { id, monto, juez (nombre), forma ('jugador' | 'fijo'), porJugador, pago ('efectivo' | 'deuda'), notas }.
   * Efectivo: un egreso en la caja del torneo. Deuda: queda "por pagar" al juez (como las compras a clientes en abonos).
   */
  guardarJuez(p, user) {
    const t = Torneos.requerir(p.id);
    const monto = Util.entero(p.monto, 'El pago al juez', { min: 0 });
    const forma = p.forma ? Util.opcion(p.forma, 'La forma de pago al juez', ['jugador', 'fijo']) : (t.juezForma || 'fijo');
    const porJugador = p.porJugador === undefined || p.porJugador === '' ? (t.juezPorJugador || JUEZ_POR_JUGADOR) : Util.entero(p.porJugador, 'El pago por participante', { min: 0 });
    const pago = p.pago ? Util.opcion(p.pago, 'El pago', ['efectivo', 'deuda']) : 'efectivo';
    const nombre = Util.texto(p.juez !== undefined ? p.juez : t.juezNombre, 'El juez', { max: 120 });
    if (monto && pago === 'deuda' && !nombre) throw new AppError('Para dejar el pago como deuda, elige al juez.');
    const actual = t.juezTicket ? Db.get('Caja_Tickets', t.juezTicket) : null;
    const pasado = actual && actual.estado === 'pasado' ? actual : null;
    const vivo = actual && actual.estado === 'abierto' ? actual : null;
    const cajaAbierta = (Db.get('Cajas', t.cajaId) || {}).estado === 'abierta';
    // La deuda se crea, actualiza o quita según corresponda.
    const deuda = ComprasClientes.deudaJuez(t, t.juezDeuda, nombre, pago === 'deuda' ? monto : 0, user);
    // Lo pagado en efectivo que ya está en Finanzas (caja cerrada) se deshace: su egreso queda anulado y
    // se vuelve a registrar con lo nuevo. Así el pago se puede corregir siempre, sin reabrir la caja.
    const movVivo = t.juezMov ? Db.get('Finanzas', t.juezMov) : null;
    if (movVivo && !movVivo.anulado) Finanzas.anular({ id: movVivo.id }, user);
    if (pasado) {
      Db.all('Finanzas').filter((m) => !m.anulado && m.referencia === pasado.id).forEach((m) => Finanzas.anular({ id: m.id }, user));
      Db.update('Caja_Tickets', pasado.id, Object.assign({ estado: 'anulado', notas: ('Pago juez corregido · ' + (pasado.notas || '')).slice(0, 300) }, Util.sello(user)));
    }
    let ticket = '';
    let mov = '';
    if (monto && pago === 'efectivo' && !cajaAbierta) {
      mov = Finanzas.guardar({ fecha: t.fecha, tipo: 'egreso', categoria: 'torneo', subcategoria: ('Juez · ' + (nombre || t.nombre)).slice(0, 120), monto: monto,
        cuenta: 'caja', referencia: t.id, notas: ('Pago juez · ' + t.nombre).slice(0, 300) }, user).id;
    } else if (monto && pago === 'efectivo') {
      Cajas.requerirAbierta(t.cajaId);
      const nota = Util.texto(p.notas, 'El detalle', { max: 100 });
      ticket = Cajas.guardarTicket({
        id: vivo ? vivo.id : '', cajaId: t.cajaId, tipo: 'egreso', cuenta: 'caja', notas: 'Torneo ' + t.id,
        lineas: [{ categoria: 'juez_torneo', descripcion: (t.nombre + (nombre ? ' · ' + nombre : '') + (nota ? ' · ' + nota : '')).slice(0, 120), monto: monto }],
      }, user).id;
    } else if (vivo) Cajas.anularTicket({ id: vivo.id }, user);
    Db.update('Torneos', t.id, Object.assign({ juez: monto, juezTicket: ticket, juezNombre: nombre, juezForma: forma, juezPorJugador: porJugador,
      juezPago: monto ? pago : '', juezDeuda: deuda, juezMov: mov }, Util.sello(user)));
    Audit.log(user, 'juez', 'Torneo', t.id, { monto: monto, juez: nombre, pago: pago, ticket: ticket, deuda: deuda, movimiento: mov });
    return { id: t.id, ticket: ticket, deuda: deuda, movimiento: mov };
  },

  /**
   * Varios premios de una vez (como agregar productos a un ticket). p: { id, premios: [{ productoId, cantidad, precio }] }.
   * Se revisa el stock de todos antes de sacar ninguno.
   */
  agregarPremios(p, user) {
    const t = Torneos.requerir(p.id);
    const todos = Array.isArray(p.premios) ? p.premios : [];
    const items = todos.filter((x) => x && x.productoId);
    // Sobres sueltos: sin stock, se suman al torneo a su precio (PVP $6.000 por defecto).
    const sobres = todos.filter((x) => x && x.sobres).map((x) => {
      const n = Util.entero(x.cantidad, 'La cantidad de sobres', { requerido: true, min: 1 });
      const precio = x.precio === '' || x.precio == null ? PRECIO_SOBRE_SUELTO : Util.entero(x.precio, 'El precio del sobre', { min: 0 });
      return { n: n, monto: n * precio };
    });
    if (!items.length && !sobres.length) throw new AppError('Elige al menos un premio.');
    const pedido = {};
    const filas = items.map((x) => {
      const prod = Productos.requerir(x.productoId);
      const nombre = Productos.nombreCompleto(prod);
      const cantidad = Util.entero(x.cantidad, 'La cantidad de ' + nombre, { requerido: true, min: 1 });
      const precio = x.precio === '' || x.precio == null ? Productos.precio(prod) : Util.entero(x.precio, 'El precio de ' + nombre, { min: 0 });
      pedido[prod.id] = (pedido[prod.id] || 0) + cantidad;
      return { prod: prod, nombre: nombre, cantidad: cantidad, precio: precio };
    });
    const disp = {};
    Ventas.lotesDisponibles().forEach((l) => { disp[l.productoId] = (disp[l.productoId] || 0) + Math.max(0, l.disponible); });
    filas.forEach((f) => {
      if (pedido[f.prod.id] > (disp[f.prod.id] || 0)) throw new AppError('Stock insuficiente de ' + f.nombre + ': quedan ' + (disp[f.prod.id] || 0) + '.');
    });
    const ids = [];
    if (sobres.length) {
      const n = sobres.reduce((a, x) => a + x.n, 0);
      const monto = sobres.reduce((a, x) => a + x.monto, 0);
      Db.update('Torneos', t.id, Object.assign({ sobres: (t.sobres || 0) + n, sobresMonto: (t.sobresMonto || 0) + monto }, Util.sello(user)));
      Audit.log(user, 'sobres premio', 'Torneo', t.id, { sobres: n, monto: monto });
    }
    filas.forEach((f) => {
      const r = Salidas.registrar({ productoId: f.prod.id, cantidad: f.cantidad, motivo: PREMIO_TORNEO, fecha: t.fecha, notas: t.nombre, torneoId: t.id, precio: f.precio }, user);
      ids.push.apply(ids, r.ids);
    });
    return { ids: ids, unidades: filas.reduce((a, f) => a + f.cantidad, 0) + sobres.reduce((a, x) => a + x.n, 0) };
  },

  /** Sobres sueltos de premio: fija la cantidad y el precio por sobre (0 sobres = quitarlos). */
  guardarSobres(p, user) {
    const t = Torneos.requerir(p.id);
    const n = Util.entero(p.cantidad, 'La cantidad de sobres', { min: 0 });
    const precio = p.precio === '' || p.precio == null ? PRECIO_SOBRE_SUELTO : Util.entero(p.precio, 'El precio del sobre', { min: 0 });
    Db.update('Torneos', t.id, Object.assign({ sobres: n, sobresMonto: n * precio }, Util.sello(user)));
    Audit.log(user, 'sobres premio', 'Torneo', t.id, { antes: (t.sobres || 0) + ' por $' + (t.sobresMonto || 0), sobres: n, monto: n * precio });
    return { id: t.id };
  },

  /**
   * Sobres de participación: uno para cada jugador, al precio torneo (por defecto $2.000). Se compran de
   * manera informal (la compra va como gasto en la caja o Finanzas); aquí solo se cargan al torneo. 0 = quitar.
   */
  guardarParticipacion(p, user) {
    const t = Torneos.requerir(p.id);
    const n = Util.entero(p.cantidad, 'La cantidad de sobres de participación', { min: 0 });
    const precio = p.precio === '' || p.precio == null ? PRECIO_SOBRE_PARTICIPACION : Util.entero(p.precio, 'El precio del sobre de participación', { min: 0 });
    Db.update('Torneos', t.id, Object.assign({ participacion: n, participacionMonto: n * precio }, Util.sello(user)));
    Audit.log(user, 'sobres participación', 'Torneo', t.id, { sobres: n, monto: n * precio });
    return { id: t.id };
  },

  /** Premio del torneo: cambiar el precio al que el torneo lo "compra" o quitarlo (la unidad vuelve al stock). */
  _premio(id) {
    const x = Db.get('Salidas', String(id || ''));
    if (!x || !x.torneoId || x.anulada) throw new AppError('El premio no existe.', 'NO_ENCONTRADO');
    return x;
  },
  /** Premios de una fila de la pantalla (mismo producto y precio): p.ids, o p.id para uno solo. */
  _premios(p) {
    const ids = Array.isArray(p.ids) ? p.ids : [p.id];
    return ids.map((id) => Torneos._premio(id));
  },
  precioPremio(p, user) {
    const xs = Torneos._premios(p);
    const precio = Util.entero(p.precio, 'El precio del premio', { requerido: true, min: 0 });
    xs.forEach((x) => Db.update('Salidas', x.id, Object.assign({ precio: precio }, Util.sello(user))));
    Audit.log(user, 'precio premio', 'Torneo', xs[0].torneoId, { salidas: xs.map((x) => x.id).join(', '), antes: xs[0].precio, precio: precio });
    return { ids: xs.map((x) => x.id) };
  },
  /**
   * Edita una fila de premios (mismo producto y precio): p: { ids, cantidad, precio }. Más unidades salen del
   * inventario; menos vuelven a él (primero las últimas); 0 = quitar la fila. El precio aplica a todas.
   */
  editarPremio(p, user) {
    const xs = Torneos._premios(p);
    const t = Torneos.requerir(xs[0].torneoId);
    const total = xs.reduce((s, x) => s + x.cantidad, 0);
    const cantidad = Util.entero(p.cantidad, 'La cantidad', { requerido: true, min: 0 });
    const precio = p.precio === '' || p.precio == null ? xs[0].precio : Util.entero(p.precio, 'El precio del premio', { min: 0 });
    if (cantidad < total) Torneos.quitarPremio({ ids: xs.map((x) => x.id), unidades: total - cantidad }, user);
    if (cantidad > 0 && precio !== xs[0].precio) {
      xs.filter((x) => { const y = Db.get('Salidas', x.id); return y && !y.anulada; }).forEach((x) => Db.update('Salidas', x.id, Object.assign({ precio: precio }, Util.sello(user))));
    }
    if (cantidad > total) {
      Salidas.registrar({ productoId: xs[0].productoId, cantidad: cantidad - total, motivo: PREMIO_TORNEO, fecha: t.fecha, notas: t.nombre, torneoId: t.id, precio: precio }, user);
    }
    Audit.log(user, 'editar premio', 'Torneo', t.id, { producto: xs[0].productoId, antes: total + ' × $' + xs[0].precio, ahora: cantidad + ' × $' + precio });
    return { cantidad: cantidad, precio: precio };
  },

  /** Quita premios (vuelven al inventario): p.unidades de la fila, o todas si no se indica. Primero las últimas agregadas. */
  quitarPremio(p, user) {
    const xs = Torneos._premios(p).sort((a, b) => String(b.id).localeCompare(String(a.id)));
    const total = xs.reduce((t, x) => t + x.cantidad, 0);
    let falta = p.unidades == null || p.unidades === '' ? total : Util.entero(p.unidades, 'Las unidades', { min: 1, max: total });
    const quitado = falta;
    xs.forEach((x) => {
      if (!falta) return;
      if (x.cantidad <= falta) { Salidas.anular({ id: x.id }, user); falta -= x.cantidad; return; }
      Db.update('Salidas', x.id, Object.assign({ cantidad: x.cantidad - falta }, Util.sello(user)));
      Audit.log(user, 'quitar premio', 'Torneo', x.torneoId, { salida: x.id, antes: x.cantidad, cantidad: x.cantidad - falta });
      falta = 0;
    });
    return { unidades: quitado };
  },

  /** Elimina un torneo mal importado: solo si sus inscripciones no han pasado a Ventas. Anula sus tickets y premios. */
  eliminar(p, user) {
    const t = Torneos.requerir(p.id);
    const jugadores = Db.all('Torneo_Jugadores').filter((j) => j.torneoId === t.id);
    if (jugadores.some((j) => Torneos._pasado(j.id))) throw new AppError('Hay inscripciones que ya pasaron a Ventas (caja cerrada): el torneo no se puede eliminar.');
    const juez = t.juezTicket ? Db.get('Caja_Tickets', t.juezTicket) : null;
    if (juez && juez.estado === 'pasado') throw new AppError('El pago al juez ya pasó a Finanzas: el torneo no se puede eliminar.');
    const mios = {};
    jugadores.forEach((j) => { mios[j.id] = true; });
    Db.all('Caja_Tickets').filter((x) => x.estado === 'abierto' && x.tipo === 'venta').map(Cajas._leer).forEach((tk) => {
      if (!tk.lineas.some((l) => mios[l.tj])) return;
      const resto = tk.lineas.filter((l) => !mios[l.tj]);
      if (!resto.length) { Cajas.anularTicket({ id: tk.id }, user); return; }
      throw new AppError('El ticket ' + tk.id + ' tiene otras cosas además de inscripciones de este torneo: quítalas primero en la caja.');
    });
    if (juez && juez.estado === 'abierto') Cajas.anularTicket({ id: juez.id }, user);
    if (t.juezDeuda) ComprasClientes.deudaJuez(t, t.juezDeuda, '', 0, user);   // la deuda con el juez (si no tiene abonos)
    Db.all('Salidas').filter((x) => x.torneoId === t.id && !x.anulada).forEach((x) => Salidas.anular({ id: x.id }, user));
    jugadores.forEach((j) => Db.remove('Torneo_Jugadores', j.id));
    Db.remove('Torneos', t.id);
    Audit.log(user, 'eliminar', 'Torneo', t.id, { nombre: t.nombre, fecha: t.fecha, jugadores: jugadores.length });
  },

  /**
   * Torneos con jugadores (estado de pago de cada inscripción), premios, juez y resultado.
   * ventas: la vista de Ventas (para saber si una inscripción que ya pasó a Ventas quedó pagada o debe).
   */
  /* ---------- Story del Top 5 ---------- */

  /** Categoría, temporada y tipo de evento (los escribe el usuario; la categoría sale de la lista). */
  _datosStory(p) {
    return {
      categoria: p.categoria ? Util.opcion(p.categoria, 'La categoría', CATEGORIAS_TORNEO) : '',
      temporada: Util.texto(p.temporada, 'La temporada', { max: 60 }),
      tipoEvento: Util.texto(p.tipoEvento, 'El tipo de evento', { max: 40 }),
      fondo: p.fondo ? Fondos.requerir(p.fondo).id : '',
      oscurecer: p.oscurecer === '' || p.oscurecer == null ? 0 : Util.entero(p.oscurecer, 'Oscurecer el fondo', { min: 0, max: 80 }),
      nombreStory: Util.texto(p.nombreStory, 'El nombre en la imagen', { max: 80 }),
      tema: p.tema ? Util.opcion(p.tema, 'El tema de colores', TEMAS_STORY) : '',
    };
  },

  /** Nombre y apellido del .tdf y récord del jugador (victorias, derrotas, empates). */
  _record(j, nombre) {
    return {
      nombrePila: Util.texto(j.nombrePila, 'El nombre de ' + nombre, { max: 60 }),
      apellido: Util.texto(j.apellido, 'El apellido de ' + nombre, { max: 60 }),
      w: Util.entero(j.w, 'Las victorias de ' + nombre, { min: 0 }),
      l: Util.entero(j.l, 'Las derrotas de ' + nombre, { min: 0 }),
      t: Util.entero(j.t, 'Los empates de ' + nombre, { min: 0 }),
    };
  },

  /** Año de nacimiento de cada jugador del .tdf ({ Player ID: año }), del <birthdate> (MM/DD/AAAA). */
  _nacimientos(texto) {
    const res = {};
    String(texto || '').replace(/<player\s+userid="(\d+)"\s*>([\s\S]*?)<\/player>/g, (m, id, cuerpo) => {
      const b = /<birthdate>[^<]*?(\d{4})[^<]*<\/birthdate>/.exec(cuerpo);
      if (b) res[id] = Number(b[1]);
      return m;
    });
    return res;
  },

  /** El .tdf como texto ({ nombre, texto }); null si no viene. */
  _validarTdf(tdf) {
    if (!tdf || !tdf.texto) return null;
    const texto = String(tdf.texto);
    if (texto.length > 2 * 1024 * 1024) throw new AppError('El archivo .tdf es muy pesado (máximo 2 MB).');
    if (!/<tournament[\s>]/.test(texto)) throw new AppError('El archivo no parece un torneo de TOM (.tdf).');
    return { nombre: Util.texto(tdf.nombre, 'El nombre del archivo', { max: 120 }) || 'torneo.tdf', texto: texto };
  },

  _subirTdf(tdf, torneo) {
    return Imagenes.subirTexto(tdf.texto, 'application/xml', torneo.id + ' · ' + torneo.fecha + ' · ' + tdf.nombre.replace(/\.tdf$/i, '') + '.tdf');
  },

  /**
   * Sube el .tdf de un torneo ya creado (ej. de antes de guardar los archivos): lo guarda en Drive y
   * completa nombre, apellido, récord y lugar de cada jugador por su Player ID.
   * p: { id, tdf: { nombre, texto }, jugadores: [{ popId, nombrePila, apellido, w, l, t, lugar }] }
   */
  subirTdf(p, user) {
    const t = Torneos.requerir(p.id);
    const tdf = Torneos._validarTdf(p.tdf);
    if (!tdf) throw new AppError('Elige el archivo .tdf del torneo.');
    const porId = {};
    (Array.isArray(p.jugadores) ? p.jugadores : []).forEach((j) => { if (j.popId) porId[String(j.popId).trim()] = j; });
    const mios = Db.all('Torneo_Jugadores').filter((j) => j.torneoId === t.id);
    const encontrados = mios.filter((j) => porId[j.popId]);
    if (!encontrados.length) throw new AppError('Ningún jugador del archivo coincide con los de ' + t.id + ' (por Player ID). ¿Es el .tdf de este torneo?');
    const anios = Torneos._nacimientos(tdf.texto);
    Db.actualizarVarios('Torneo_Jugadores', encontrados.reduce((o, j) => {
      const x = porId[j.popId];
      o[j.id] = Object.assign(Torneos._record(x, j.nombre), { lugar: Util.entero(x.lugar, 'El lugar de ' + j.nombre, { min: 0 }) || j.lugar, nacimiento: anios[j.popId] || j.nacimiento || 0 }, Util.sello(user));
      return o;
    }, {}));
    const ref = Torneos._subirTdf(tdf, t);
    if (t.tdf) Imagenes.papelera(t.tdf);
    Db.update('Torneos', t.id, Object.assign({ tdf: ref }, Util.sello(user)));
    Audit.log(user, 'subir tdf', 'Torneo', t.id, { jugadores: encontrados.length, sinCoincidir: mios.length - encontrados.length });
    // Jugadores del archivo que no están inscritos en el torneo: no se agregan (no tienen inscripción en la caja).
    const mismos = {};
    mios.forEach((j) => { mismos[j.popId] = true; });
    const nuevos = Object.keys(porId).filter((id) => !mismos[id]).map((id) => String(porId[id].nombre || id));
    return { id: t.id, jugadores: encontrados.length, sinCoincidir: mios.length - encontrados.length, nuevos: nuevos };
  },

  /**
   * Guarda lo elegido en la Story: datos del evento y, del Top 5, nombre, récord y Pokémon de cada jugador.
   * p: { id, tipoEvento, temporada, categoria, jugadores: [{ id, nombrePila, apellido, instagram, w, l, t, principal, secundario }] }
   * El @ de Instagram se guarda en la ficha del cliente ligado al jugador (sirve para los torneos siguientes).
   */
  guardarStory(p, user) {
    const t = Torneos.requerir(p.id);
    const pokes = {};
    Db.all('Pokemon').forEach((x) => { if (!x.juego) pokes[Util.normalizar(x.nombre)] = x.nombre; });
    const poke = (v, j) => {
      const n = String(v || '').trim();
      if (!n) return '';
      if (!pokes[Util.normalizar(n)]) throw new AppError(n + ' (' + j.nombre + ') no está en la biblioteca de Pokémon.');
      return pokes[Util.normalizar(n)];
    };
    const cambios = {};
    const igs = {};
    (Array.isArray(p.jugadores) ? p.jugadores : []).forEach((x) => {
      const j = Db.get('Torneo_Jugadores', String(x.id || ''));
      if (!j || j.torneoId !== t.id) throw new AppError('El jugador ' + (x.id || '') + ' no es de este torneo.');
      cambios[j.id] = Object.assign(Torneos._record(x, j.nombre), { principal: poke(x.principal, j), secundario: poke(x.secundario, j) }, Util.sello(user));
      if (x.instagram !== undefined && j.clienteId) {
        const ig = Util.texto(x.instagram, 'El Instagram de ' + j.nombre, { max: 60 }).replace(/^@+/, '').replace(/\s+/g, '');
        const c = Db.get('Clientes', j.clienteId);
        if (c && (c.instagram || '') !== (ig ? '@' + ig : '')) igs[c.id] = Object.assign({ instagram: ig ? '@' + ig : '' }, Util.sello(user));
      }
    });
    if (Object.keys(cambios).length) Db.actualizarVarios('Torneo_Jugadores', cambios);
    if (Object.keys(igs).length) Db.actualizarVarios('Clientes', igs);
    Db.update('Torneos', t.id, Object.assign(Torneos._datosStory(p), Util.sello(user)));
    Audit.log(user, 'guardar story', 'Torneo', t.id, { jugadores: Object.keys(cambios).length, instagram: Object.keys(igs).length });
    return { id: t.id };
  },

  vista(ventas, clientes) {
    const torneos = Db.all('Torneos');
    if (!torneos.length) return [];
    const cli = {};
    clientes.forEach((c) => { cli[c.id] = c; });
    const ventaPorId = {};
    ventas.forEach((v) => { ventaPorId[v.id] = v; });
    // Dónde quedó cada inscripción: ticket abierto o venta TOR (ticket ya pasado).
    const enTicket = {};
    Db.all('Caja_Tickets').filter((t) => t.tipo === 'venta' && t.estado !== 'anulado').map(Cajas._leer).forEach((t) => {
      t.lineas.forEach((l) => { if (l.tj) enTicket[l.tj] = { ticket: t, linea: l }; });
    });
    const premios = {};
    Db.all('Salidas').filter((x) => x.torneoId && !x.anulada).forEach((x) => { (premios[x.torneoId] = premios[x.torneoId] || []).push(x); });
    const prodNombre = {};
    Db.all('Productos').forEach((p) => { prodNombre[p.id] = Productos.nombreCompleto(p); });
    const porTorneo = {};
    Db.all('Torneo_Jugadores').forEach((j) => { (porTorneo[j.torneoId] = porTorneo[j.torneoId] || []).push(j); });
    const juezTicket = {};
    Db.all('Caja_Tickets').forEach((t) => { juezTicket[t.id] = t; });

    return torneos.map((t) => {
      const jugadores = (porTorneo[t.id] || []).map((j) => {
        const c = cli[j.clienteId];
        const r = { id: j.id, popId: j.popId, nombre: j.nombre, lugar: j.lugar, sinCosto: j.sinCosto, clienteId: j.clienteId,
          nombrePila: j.nombrePila || '', apellido: j.apellido || '', w: j.w || 0, l: j.l || 0, t: j.t || 0, principal: j.principal || '', secundario: j.secundario || '', nacimiento: j.nacimiento || 0, cliente: c ? c.nombre : '', monto: 0, comision: 0, estado: j.sinCosto ? 'sin_costo' : 'sin_ticket', ticketId: '', ventaId: '', pagadoPor: '', debe: 0 };
        const e = enTicket[j.id];
        if (!e || j.sinCosto) return r;
        const tk = e.ticket;
        r.monto = e.linea.monto;
        r.ticketId = tk.id;
        r.pagadoPor = tk.cliente;
        const parte = tk.total ? r.monto / tk.total : 0;
        if (tk.estado === 'abierto') {
          const pend = tk.pagos.filter((g) => g.medio === 'pendiente').reduce((s, g) => s + g.monto, 0);
          r.debe = Math.round(pend * parte);
          r.estado = pend >= tk.total ? 'por_cobrar' : pend > 0 ? 'parcial' : 'pagado';
          r.comision = Math.round(tk.pagos.filter((g) => TUU_MEDIOS.indexOf(g.medio) !== -1).reduce((s, g) => s + Economia.comisionPago(g.medio, g.monto), 0) * parte);
          r.medios = tk.pagos.filter((g) => g.medio !== 'pendiente').map((g) => g.medio);
        } else {
          const tor = (tk.documentos || []).map((id) => ventaPorId[id]).find((v) => v && /^TOR-/.test(v.id));
          if (tor) {
            const p2 = tor.total ? r.monto / tor.total : 0;
            r.ventaId = tor.id;
            r.debe = Math.round(Math.max(0, tor.saldo) * p2);
            r.comision = Math.round((tor.comision || 0) * p2);
            r.estado = tor.anulada ? 'anulada' : r.debe > 0 ? (r.debe < r.monto ? 'parcial' : 'debe') : 'pagado';
            r.medios = [tor.medioPago];
          }
        }
        return r;
      }).sort((a, b) => (a.lugar || 999) - (b.lugar || 999) || a.nombre.localeCompare(b.nombre));
      const pr = (premios[t.id] || []).map((x) => ({ id: x.id, productoId: x.productoId, producto: prodNombre[x.productoId] || x.productoId, cantidad: x.cantidad, precio: x.precio || 0, costo: x.costo, notas: x.notas }));
      const vivos = jugadores.filter((j) => j.estado !== 'anulada');
      const inscripciones = vivos.reduce((s, j) => s + j.monto, 0);
      const comisiones = vivos.reduce((s, j) => s + j.comision, 0);
      const premiosBruto = pr.reduce((s, x) => s + x.precio * x.cantidad, 0) + (t.sobresMonto || 0) + (t.participacionMonto || 0);
      const premiosCosto = pr.reduce((s, x) => s + x.costo * x.cantidad, 0);
      const insNeto = Economia.sinIva(inscripciones);
      // Todo sin IVA: el torneo paga los premios del inventario y los sobres sueltos a su precio de venta neto
      // (PVP / 1,19), lo mismo que la tienda recibiría vendiéndolos. Los sobres de participación se compran sin
      // boleta (no hay IVA que recuperar): van a su precio tal cual.
      const premiosInv = Math.round(Economia.sinIva(pr.reduce((s, x) => s + x.precio * x.cantidad, 0)));
      const premiosNeto = premiosInv + Math.round(Economia.sinIva(t.sobresMonto || 0)) + (t.participacionMonto || 0);
      const margen = insNeto - comisiones - premiosNeto - (t.juez || 0);
      // Lo que los premios del inventario le dejan a sus facturas (precio neto − costo): con el margen, el resultado del evento para la tienda.
      const gananciaPremios = premiosInv - premiosCosto;
      const pagan = vivos.filter((j) => j.monto > 0).length;
      // Punto de equilibrio: jugadores que pagan la inscripción para cubrir premios y juez.
      const porJugador = Economia.sinIva(t.inscripcion) - (pagan ? comisiones / pagan : 0);
      const jt = t.juezTicket ? juezTicket[t.juezTicket] : null;
      return Object.assign({}, t, {
        jugadores: jugadores, premios: pr,
        juezEstado: jt ? jt.estado : '',
        cajaEstado: (Db.get('Cajas', t.cajaId) || {}).estado || '',
        resultado: {
          jugadores: jugadores.length, pagan: pagan, inscripciones: inscripciones, iva: inscripciones - insNeto, comisiones: comisiones,
          premiosBruto: premiosBruto, premiosNeto: premiosNeto, premiosCosto: premiosCosto, juez: t.juez || 0, margen: margen,
          gananciaPremios: gananciaPremios, resultadoTienda: margen + gananciaPremios,
          // Vista en bruto (la que muestra la pantalla): inscripciones − premios a su precio (con IVA) − juez, sin IVA ni
          // comisiones TUU. La ganancia de los premios en sus facturas, también en bruto (precio − costo con IVA).
          bruto: (() => {
            const m = inscripciones - premiosBruto - (t.juez || 0);
            const v = pr.reduce((s, x) => s + x.precio * x.cantidad, 0);
            const g = Math.round(v - premiosCosto * (1 + APP.iva));
            return { margen: m, pct: inscripciones ? m / inscripciones : 0, porJugador: jugadores.length ? m / jugadores.length : 0,
              equilibrio: t.inscripcion > 0 ? Math.ceil((premiosBruto + (t.juez || 0)) / t.inscripcion) : 0, gananciaPremios: g, pctPremios: v ? g / v : 0, resultadoTienda: m + g };
          })(),
          margenPct: insNeto ? margen / insNeto : 0, porJugador: jugadores.length ? margen / jugadores.length : 0,
          equilibrio: porJugador > 0 ? Math.ceil((premiosNeto + (t.juez || 0)) / porJugador) : 0,
          porCobrar: vivos.filter((j) => j.estado === 'por_cobrar' || j.estado === 'parcial' || j.estado === 'debe').reduce((s, j) => s + j.debe, 0),
        },
      });
    }).sort((a, b) => (b.fecha + b.id).localeCompare(a.fecha + a.id));
  },
};
