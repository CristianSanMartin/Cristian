/**
 * Clientes (DISENO.md, sección 10). "Cliente general" no es una fila: es una
 * venta sin clienteId. Solo el nombre es obligatorio.
 */
const Clientes = {
  GENERAL: 'Cliente general',

  guardar(p, user) {
    const id = p.id ? String(p.id) : '';
    const actual = id ? Clientes.requerir(id) : null;
    const ig = Util.texto(p.instagram, 'El Instagram', { max: 60 }).replace(/^@+/, '');
    const datos = {
      nombre: interpretarNombre_(Util.texto(p.nombre, 'El nombre', { requerido: true, max: 120 }), 'titulo'),
      idPokemon: Util.texto(p.idPokemon, 'El ID Pokémon', { max: 40 }),
      telefono: Util.texto(p.telefono, 'El teléfono', { max: 40 }),
      instagram: ig ? '@' + ig : '',
      notas: Util.texto(p.notas, 'Las notas', { max: 500 }),
      activo: p.activo === undefined ? (actual ? actual.activo : true) : p.activo === true,
    };
    if (Util.normalizar(datos.nombre) === Util.normalizar(Clientes.GENERAL)) throw new AppError('"Cliente general" ya existe: deja el cliente vacío en la venta.');
    const repetido = Db.all('Clientes').find((c) => c.id !== id && Util.normalizar(c.nombre) === Util.normalizar(datos.nombre));
    if (repetido) throw new AppError('Ya existe el cliente "' + repetido.nombre + '" (' + repetido.id + ').');
    if (actual) {
      const nuevo = Db.update('Clientes', id, Object.assign(datos, Util.sello(user)));
      Audit.log(user, 'editar', 'Cliente', id, Audit.diff(actual, nuevo));
      return nuevo;
    }
    const nuevo = Object.assign({ id: Util.siguienteId('CLI', 4) }, datos, Util.sello(user, true));
    Db.insert('Clientes', nuevo);
    Audit.log(user, 'crear', 'Cliente', nuevo.id, { nombre: nuevo.nombre });
    return nuevo;
  },

  /** Cliente por id o por nombre escrito; vacío o "Cliente general" = sin cliente (''). Si el nombre no existe, se crea. */
  resolver(p, user) {
    if (p.clienteId) return Clientes.requerir(p.clienteId).id;
    const nombre = Util.texto(p.cliente, 'El cliente', { max: 120 });
    if (!nombre || Util.normalizar(nombre) === Util.normalizar(Clientes.GENERAL)) return '';
    const n = Util.normalizar(interpretarNombre_(nombre, 'titulo'));
    const existe = Db.all('Clientes').find((c) => Util.normalizar(c.nombre) === n || Util.normalizar(c.id) === Util.normalizar(nombre));
    return existe ? existe.id : Clientes.guardar({ nombre: nombre }, user).id;
  },

  /**
   * Une un cliente duplicado con el que queda (ej. "Cristoher Alegria" con "Cristopher Alegría"): sus ventas,
   * torneos, tickets de la caja, compras en abonos y saldo a favor pasan al que queda, el ID Pokémon, teléfono e
   * Instagram completan lo que falte, y el duplicado se elimina. La auditoría guarda qué registros se movieron y
   * el cliente que queda anota con quién se unió. p: { id (el que queda), otroId (el duplicado) }
   */
  unir(p, user) {
    const queda = Clientes.requerir(p.id);
    const otro = Clientes.requerir(p.otroId);
    if (queda.id === otro.id) throw new AppError('Elige dos clientes distintos.');
    const mover = (tabla, campoNombre) => {
      const cambios = {};
      Db.all(tabla).forEach((x) => {
        if (x.clienteId !== otro.id) return;
        cambios[x[SCHEMA[tabla].key]] = Object.assign({ clienteId: queda.id }, campoNombre ? { [campoNombre]: queda.nombre } : {}, Util.sello(user));
      });
      if (Object.keys(cambios).length) Db.actualizarVarios(tabla, cambios);
      return Object.keys(cambios);
    };
    const movidos = {
      ventas: mover('Ventas'), jugadores: mover('Torneo_Jugadores'),
      comprasClientes: mover('Compras_Clientes', 'cliente'), saldosFavor: mover('Saldos_Favor', 'cliente'),
    };
    // Los tickets de la caja guardan el nombre del cliente (no su id).
    const n = Util.normalizar(otro.nombre);
    const tks = {};
    Db.all('Caja_Tickets').forEach((t) => { if (Util.normalizar(t.cliente) === n) tks[t.id] = Object.assign({ cliente: queda.nombre }, Util.sello(user)); });
    if (Object.keys(tks).length) Db.actualizarVarios('Caja_Tickets', tks);
    movidos.tickets = Object.keys(tks);
    const datos = {};
    ['idPokemon', 'telefono', 'instagram'].forEach((k) => { if (!String(queda[k] || '').trim() && String(otro[k] || '').trim()) datos[k] = otro[k]; });
    datos.notas = ((queda.notas ? queda.notas + ' · ' : '') + 'Unido con ' + otro.id + ' (' + otro.nombre + ') el ' + Util.hoy()).slice(0, 1000);
    Db.update('Clientes', queda.id, Object.assign(datos, Util.sello(user)));
    Db.remove('Clientes', otro.id);
    const resumen = {};
    Object.keys(movidos).forEach((k) => { resumen[k] = movidos[k].join(', ') || '—'; });
    Audit.log(user, 'unir clientes', 'Cliente', queda.id, Object.assign({ unido: otro.id + ' · ' + otro.nombre }, resumen));
    return { id: queda.id, nombre: queda.nombre, unido: otro.nombre, ventas: movidos.ventas.length, torneos: movidos.jugadores.length, tickets: movidos.tickets.length };
  },

  /**
   * Elimina un cliente sin historial (ej. creado por error o duplicado). Si tiene ventas o torneos no se borra
   * (se perdería a quién se le vendió): se pide desmarcar "Activo" para ocultarlo.
   */
  eliminar(p, user) {
    const c = Clientes.requerir(p.id);
    const ventas = Db.all('Ventas').filter((v) => v.clienteId === c.id).length;
    const torneos = Db.all('Torneo_Jugadores').filter((j) => j.clienteId === c.id).length;
    if (ventas || torneos) {
      throw new AppError(c.nombre + ' tiene ' + [ventas ? ventas + (ventas === 1 ? ' venta' : ' ventas') : '', torneos ? torneos + (torneos === 1 ? ' torneo' : ' torneos') : ''].filter(Boolean).join(' y ') +
        ': no se puede eliminar sin perder ese historial. Desmarca "Activo" para ocultarlo.');
    }
    Db.remove('Clientes', c.id);
    Audit.log(user, 'eliminar', 'Cliente', c.id, { nombre: c.nombre });
    return { id: c.id, nombre: c.nombre };
  },

  requerir(id) {
    const c = Db.get('Clientes', String(id || ''));
    if (!c) throw new AppError('El cliente no existe.', 'NO_ENCONTRADO');
    return c;
  },
};
