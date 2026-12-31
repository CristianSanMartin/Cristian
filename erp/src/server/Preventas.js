/**
 * Pedidos a proveedores (DISENO.md, sección 6). En pantalla se llaman "Pedidos" (pestaña de Compras);
 * por dentro conservan el nombre "Preventas" (hoja, llaves PVI) para no tocar los datos existentes.
 *
 * La unidad es el producto solicitado, no la proforma: cada fila (PVI-000001)
 * es un producto pedido a un proveedor, con su fecha de lanzamiento, lo
 * solicitado, lo que el proveedor asignó y su propio estado. Así cada producto
 * tiene su historia completa hasta la venta. El mismo producto puede pedirse
 * más de una vez: cada solicitud es un registro independiente.
 *
 * Estados: solicitada → asignada (o sin_asignacion) → en_compra → recibida.
 */
const Preventas = {
  /** Fecha para saber cuál pedido es el más reciente: su lanzamiento o, si no tiene, el día en que se creó. */
  fechaRef(pv) {
    return pv.lanzamiento || String(pv.creadoEn || '').slice(0, 10);
  },

  EDITABLES: ['solicitada', 'asignada', 'sin_asignacion'],

  guardar(p, user) {
    const id = p.id ? String(p.id) : '';
    const actual = id ? Preventas.requerir(id) : null;
    if (actual) Preventas._validarEditable(actual);

    const prov = Proveedores.requerir(p.proveedorId);
    if (!prov.activo && (!actual || actual.proveedorId !== prov.id)) throw new AppError('El proveedor está archivado.');
    // Se valida todo antes de tocar el catálogo: si algo falla, no queda un producto creado a medias.
    if (!p.productoId) Util.texto(p.producto, 'El producto', { requerido: true, max: 200 });
    Imagenes.validar(p.imagen);
    const datos = {
      proveedorId: prov.id,
      lanzamiento: Util.fecha(p.lanzamiento, 'La fecha de lanzamiento'),   // opcional
      solicitado: Util.entero(p.solicitado, 'La cantidad solicitada', { requerido: true }),
      costoNeto: Util.monto(p.costoNeto, 'El costo neto unitario', { requerido: true }),
      notas: Util.texto(p.notas, 'Las notas', { max: 500 }),
    };
    // El producto llega como ID (editar) o como texto escrito (agregar): el texto se resuelve o se crea.
    const prod = p.productoId ? Productos.requerir(p.productoId) : Productos.resolverTexto(p.producto, p.pvp, user, p.imagen, p.marca);
    if (!prod.activo && (!actual || actual.productoId !== prod.id)) throw new AppError('El producto está archivado.');
    datos.productoId = prod.id;
    if (actual) {
      const nuevo = Db.update('Preventas', id, Object.assign(datos, Util.sello(user)));
      Audit.log(user, 'editar', 'Preventa', id, Audit.diff(actual, nuevo));
      return nuevo;
    }
    const nuevo = Object.assign({ id: Util.siguienteId('PVI', 6), asignado: 0, estado: 'solicitada' }, datos, Util.sello(user, true));
    Db.insert('Preventas', nuevo);
    Audit.log(user, 'crear', 'Preventa', nuevo.id, {
      producto: Productos.nombreCompleto(prod), proveedor: prov.nombre, solicitado: nuevo.solicitado,
    });
    return nuevo;
  },

  /**
   * Agrega varios productos a preventas de una vez (la lista del panel "Agregar producto").
   * Se validan todas las filas antes de guardar: si una falla, no se guarda ninguna.
   * p: { lineas: [{ producto, proveedorId, lanzamiento, solicitado, costoNeto, pvp, imagen }] }
   */
  guardarVarios(p, user) {
    const lineas = Array.isArray(p.lineas) ? p.lineas : [];
    if (!lineas.length) throw new AppError('Agrega al menos un producto a la lista.');
    if (lineas.length > 50) throw new AppError('Máximo 50 productos por vez.');
    lineas.forEach((x, i) => {
      const fila = (e) => { throw new AppError('Producto ' + (i + 1) + (x.producto ? ' (' + String(x.producto).slice(0, 60) + ')' : '') + ': ' + e.message); };
      try {
        if (x.id || x.productoId) throw new AppError('Solo productos nuevos en la lista.');
        const prov = Proveedores.requerir(x.proveedorId);
        if (!prov.activo) throw new AppError('El proveedor está archivado.');
        Util.texto(x.producto, 'El producto', { requerido: true, max: 200 });
        Util.texto(x.marca, 'La marca', { max: 40 });
        Imagenes.validar(x.imagen);
        Util.fecha(x.lanzamiento, 'La fecha de lanzamiento');
        Util.entero(x.solicitado, 'La cantidad solicitada', { requerido: true });
        Util.monto(x.costoNeto, 'El costo neto unitario', { requerido: true });
      } catch (e) { fila(e); }
    });
    const ids = lineas.map((x) => Preventas.guardar(x, user).id);
    return { ids: ids };
  },

  eliminar(p, user) {
    const pv = Preventas.requerir(p.id);
    Preventas._validarEditable(pv);
    Db.remove('Preventas', pv.id);
    Audit.log(user, 'eliminar', 'Preventa', pv.id, pv);
  },

  /**
   * Registra (o corrige) lo que asignó el proveedor en una o varias preventas.
   * asignado vacío = volver a "solicitada"; 0 = "sin asignación". Todo o nada.
   */
  registrarAsignacion(p, user) {
    const entrada = Array.isArray(p.lineas) ? p.lineas : [];
    if (!entrada.length) throw new AppError('No hay cantidades para registrar.');
    const cambios = entrada.map((x) => {
      const pv = Preventas.requerir(x.id);
      Preventas._validarEditable(pv);
      const vacio = x.asignado === '' || x.asignado == null;
      const asignado = vacio ? 0 : Util.entero(x.asignado, 'La cantidad asignada de ' + pv.id);
      return { pv: pv, asignado: asignado, estado: vacio ? 'solicitada' : asignado > 0 ? 'asignada' : 'sin_asignacion' };
    });
    cambios.forEach((c) => {
      Db.update('Preventas', c.pv.id, Object.assign({ asignado: c.asignado, estado: c.estado }, Util.sello(user)));
    });
    Audit.log(user, 'asignación', 'Preventa', cambios.map((c) => c.pv.id).join(', '),
      cambios.map((c) => ({ id: c.pv.id, solicitado: c.pv.solicitado, asignado: c.estado === 'solicitada' ? null : c.asignado })));
  },

  _validarEditable(pv) {
    if (Preventas.EDITABLES.indexOf(pv.estado) === -1) {
      throw new AppError('El pedido ' + pv.id + ' ya pasó a una compra y no se puede modificar.');
    }
  },

  requerir(id) {
    const pv = Db.get('Preventas', String(id || ''));
    if (!pv) throw new AppError('El pedido ' + (id || '') + ' no existe.', 'NO_ENCONTRADO');
    return pv;
  },

  /** Preventas con los datos del producto y los valores calculados que muestra la pantalla (equivalentes a la planilla). */
  vista(productos, proveedores) {
    const prodPorId = {};
    productos.forEach((x) => { prodPorId[x.id] = x; });
    const provPorId = {};
    proveedores.forEach((x) => { provPorId[x.id] = x; });

    return Db.all('Preventas').map((pv) => {
      const prod = prodPorId[pv.productoId] || { nombre: '(producto eliminado)', edicion: '', idioma: '', tipo: '', pvp: 0 };
      const prov = provPorId[pv.proveedorId];
      const precio = Productos.precio(prod);
      const asignada = pv.estado !== 'solicitada';
      const cantidad = asignada ? pv.asignado : pv.solicitado;
      const e = Economia.unidad(pv.costoNeto, precio);
      return Object.assign(pv, {
        fechaRef: Preventas.fechaRef(pv),
        proveedor: prov ? prov.nombre : '(proveedor eliminado)',
        producto: Productos.nombreCompleto(prod),
        productoNombre: prod.nombre,
        edicion: prod.edicion,
        idioma: prod.idioma,
        tipo: prod.tipo,
        marca: prod.marca || '',
        imagen: prod.imagen || '',
        pvp: prod.pvp,
        precioVenta: precio,
        precioManual: !!prod.precioManual,
        costoIva: Economia.conIva(pv.costoNeto),
        diferencia: asignada ? pv.asignado - pv.solicitado : null,   // negativo: nos asignaron menos de lo pedido
        netoSolicitado: pv.solicitado * pv.costoNeto,
        netoAsignado: asignada ? pv.asignado * pv.costoNeto : null,
        cantidadVigente: cantidad,
        netoVigente: cantidad * pv.costoNeto,
        gananciaUnidad: e.ganancia,
        gananciaTotal: e.ganancia * cantidad,
        recargo: e.recargo,
        margen: e.margen,
      });
    }).sort((a, b) =>
      // Sin fecha de lanzamiento: al final.
      (a.lanzamiento || '9999').localeCompare(b.lanzamiento || '9999') || a.producto.localeCompare(b.producto));
  },
};
