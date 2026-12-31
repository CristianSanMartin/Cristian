/**
 * Catálogo de productos. Un producto = nombre + edición + idioma
 * (el Binder 30th en inglés y en español son dos productos).
 *
 * Precio de venta: sigue al PVP del proveedor mientras precioManual sea falso;
 * al fijarlo a mano queda independiente (DISENO.md, sección 4).
 */
const Productos = {
  guardar(p, user) {
    const id = p.id ? String(p.id) : '';
    const actual = id ? Productos.requerir(id) : null;
    const tipo = Util.opcion(p.tipo || 'Otro', 'El tipo', Object.keys(TIPOS_PRODUCTO));
    const precioManual = p.precioManual === true;
    const datos = {
      nombre: interpretarNombre_(Util.texto(p.nombre, 'El nombre', { requerido: true, max: 150 }), 'titulo'),
      edicion: interpretarNombre_(Util.texto(p.edicion, 'La edición', { max: 80 }), 'titulo'),
      idioma: p.idioma ? Util.opcion(p.idioma, 'El idioma', IDIOMAS) : '',   // sin idioma si no se indica
      tipo: tipo,
      marca: p.marca == null ? (actual ? actual.marca || '' : '') : Productos.marca(p.marca),
      factor: Util.entero(p.factor === '' || p.factor == null ? TIPOS_PRODUCTO[tipo] : p.factor, 'El factor de conversión', { min: 1 }),
      pvp: Util.entero(p.pvp, 'El PVP'),
      precioManual: precioManual,
      precioVenta: precioManual ? Util.entero(p.precioVenta, 'El precio de venta', { requerido: true, min: 1 }) : 0,
      stockMinimo: Util.entero(p.stockMinimo, 'El stock mínimo'),
      imagen: Util.texto(p.imagen, 'La imagen', { max: 500 }),
      codigoProveedor: Util.texto(p.codigoProveedor, 'El código del proveedor', { max: 60 }),
      notas: Util.texto(p.notas, 'Las notas', { max: 1000 }),
    };
    if (datos.imagen && !/^(https:\/\/|drive:[\w-]+$)/i.test(datos.imagen)) throw new AppError('La imagen debe ser un enlace que empiece con https://');
    const archivo = Imagenes.validar(p.imagenArchivo);

    const repetido = Db.all('Productos').find((x) => x.id !== id && Productos._mismo(x, datos));
    if (repetido) throw new AppError('Ya existe "' + Productos.nombreCompleto(repetido) + '" (' + repetido.id + ').');

    if (archivo) datos.imagen = Imagenes.subir(archivo, Productos.nombreCompleto(datos));
    if (actual) {
      const nuevo = Db.update('Productos', id, Object.assign(datos, Util.sello(user)));
      Audit.log(user, 'editar', 'Producto', id, Audit.diff(actual, nuevo));
      return nuevo;
    }
    const nuevo = Object.assign({ id: Util.siguienteId('GS', 4), activo: true }, datos, Util.sello(user, true));
    Db.insert('Productos', nuevo);
    Audit.log(user, 'crear', 'Producto', nuevo.id, { nombre: Productos.nombreCompleto(nuevo) });
    return nuevo;
  },

  /** Solo el precio de venta (lo que puede tocar un vendedor). Precio 0 o vacío = volver al PVP. */
  cambiarPrecio(p, user) {
    const prod = Productos.requerir(p.id);
    const precio = Util.entero(p.precioVenta, 'El precio de venta');
    const datos = { precioManual: precio > 0, precioVenta: precio > 0 ? precio : 0 };
    const nuevo = Db.update('Productos', prod.id, Object.assign(datos, Util.sello(user)));
    Audit.log(user, 'editar', 'Producto', prod.id, Audit.diff(prod, nuevo));
    return nuevo;
  },

  cambiarActivo(p, user) {
    const prod = Productos.requerir(p.id);
    const activo = p.activo === true;
    Db.update('Productos', prod.id, Object.assign({ activo: activo }, Util.sello(user)));
    Audit.log(user, activo ? 'reactivar' : 'archivar', 'Producto', prod.id, { nombre: Productos.nombreCompleto(prod) });
  },

  eliminar(p, user) {
    const prod = Productos.requerir(p.id);
    if (Db.all('Preventas').some((l) => l.productoId === prod.id)) {
      throw new AppError('El producto está en un pedido; archívalo en lugar de eliminarlo.');
    }
    if (Db.all('Compras_Lineas').some((l) => l.productoId === prod.id)) {
      throw new AppError('El producto tiene stock o historial en el inventario; archívalo.');
    }
    Db.remove('Productos', prod.id);
    Audit.log(user, 'eliminar', 'Producto', prod.id, prod);
  },

  /**
   * Producto a partir del nombre escrito (tal como viene del proveedor o como aparece
   * en el catálogo). Si existe se usa; si no, se crea con edición, idioma, tipo y
   * factor interpretados del nombre. Si se indica PVP, se actualiza en el catálogo.
   */
  resolverTexto(texto, pvp, user, imagen, marcaElegida) {
    const raw = Util.texto(texto, 'El producto', { requerido: true, max: 200 });
    const todos = Db.all('Productos');
    const norm = Util.normalizar(raw);
    const i = interpretarNombre_(raw);
    const datos = { nombre: i.nombre || raw, edicion: i.edicion, idioma: i.idioma, tipo: i.tipo, marca: Productos.marca(marcaElegida) || i.marca };   // si el nombre no dice el idioma, no se asume
    // Mismo nombre con otra marca = otro producto (ej. protectores negros TopDeck y GameGenic).
    let prod = todos.find((x) => Util.normalizar(x.id) === norm)
      || todos.find((x) => Util.normalizar(Productos.nombreCompleto(x)) === norm && Productos._marcaCalza(x, datos))
      || todos.find((x) => Productos._mismo(x, datos));
    const precio = pvp === '' || pvp == null ? null : Util.entero(pvp, 'El precio sugerido');
    if (!prod) {
      return Productos.guardar(Object.assign(datos, { pvp: precio || 0, imagenArchivo: imagen }), user);
    }
    if (!prod.activo) throw new AppError('"' + Productos.nombreCompleto(prod) + '" está archivado. Reactívalo en Productos para usarlo.');
    const cambios = {};
    if (!prod.marca && datos.marca) cambios.marca = datos.marca;
    if (precio != null && precio !== prod.pvp) cambios.pvp = precio;
    const archivo = Imagenes.validar(imagen);
    if (archivo) cambios.imagen = Imagenes.subir(archivo, Productos.nombreCompleto(prod));
    if (Object.keys(cambios).length) {
      Audit.log(user, 'editar', 'Producto', prod.id, Audit.diff(prod, Object.assign({}, prod, cambios)));
      prod = Db.update('Productos', prod.id, Object.assign(cambios, Util.sello(user)));
    }
    return prod;
  },

  /**
   * Precios de venta editados desde la tabla de preventas: [{ productoId, precioVenta }].
   * Vacío (o igual al sugerido) = se acepta el precio sugerido (PVP) y lo sigue si cambia.
   * Todo o nada: si una fila tiene error no se guarda ninguna.
   */
  fijarPrecios(p, user) {
    const entrada = Array.isArray(p.precios) ? p.precios : [];
    if (!entrada.length) throw new AppError('No hay precios para guardar.');
    const cambios = entrada.map((x) => {
      const prod = Productos.requerir(x.productoId);
      const vacio = x.precioVenta === '' || x.precioVenta == null;
      const precio = vacio ? 0 : Util.entero(x.precioVenta, 'El precio de venta de ' + Productos.nombreCompleto(prod), { min: 1 });
      const manual = !vacio && precio !== prod.pvp;
      return { prod: prod, datos: { precioManual: manual, precioVenta: manual ? precio : 0 } };
    });
    cambios.forEach((c) => {
      Db.update('Productos', c.prod.id, Object.assign({}, c.datos, Util.sello(user)));
      Audit.log(user, 'editar', 'Producto', c.prod.id, Audit.diff(c.prod, Object.assign({}, c.prod, c.datos)));
    });
  },

  /** Precio de venta vigente (bruto). */
  precio(prod) {
    return prod.precioManual ? prod.precioVenta : prod.pvp;
  },

  /** Marca bien escrita: "mitos y leyendas" → MyL, "top deck" → TopDeck, o como ya se guardó antes. */
  marca(valor) {
    const texto = Util.texto(valor, 'La marca', { max: 40 });
    if (!texto) return '';
    const n = (s) => Util.normalizar(s).replace(/\s+/g, '');
    if (n(texto) === 'mitosyleyendas') return 'MyL';
    return MARCAS.concat(Db.all('Productos').map((x) => x.marca).filter(Boolean)).find((m) => n(m) === n(texto)) || texto;
  },

  /** Asigna la marca de varios productos (el pendiente "productos sin marca"): [{ productoId, marca }]. Todo o nada. */
  fijarMarcas(p, user) {
    const entrada = Array.isArray(p.marcas) ? p.marcas : [];
    if (!entrada.length) throw new AppError('No hay marcas para guardar.');
    const cambios = {};
    const detalle = [];
    entrada.forEach((x) => {
      const prod = Productos.requerir(x.productoId);
      const marca = Productos.marca(x.marca);
      if (!marca) throw new AppError('Falta la marca de ' + Productos.nombreCompleto(prod) + '.');
      cambios[prod.id] = Object.assign({ marca: marca }, Util.sello(user));
      detalle.push(prod.id + ': ' + marca);
    });
    Db.actualizarVarios('Productos', cambios);
    Audit.log(user, 'asignar marca', 'Producto', Object.keys(cambios).join(', ').slice(0, 200), { marcas: detalle.join(', ') });
    return { cantidad: Object.keys(cambios).length };
  },

  /** Un producto ya creado que aún no tiene marca la toma de donde se está usando. */
  completarMarca(prod, valor, user) {
    const marca = prod.marca ? '' : Productos.marca(valor);
    if (!marca) return prod;
    Audit.log(user, 'editar', 'Producto', prod.id, { marca: marca });
    return Db.update('Productos', prod.id, Object.assign({ marca: marca }, Util.sello(user)));
  },

  _marcaCalza(a, b) {
    return !a.marca || !b.marca || Util.normalizar(a.marca) === Util.normalizar(b.marca);
  },

  _mismo(a, b) {
    return Productos._clave(a) === Productos._clave(b) && Productos._marcaCalza(a, b);
  },

  /** La marca va adelante, salvo Pokémon (lo habitual) o si el nombre ya la dice. */
  nombreCompleto(prod) {
    const n = (s) => Util.normalizar(s).replace(/\s+/g, '');
    // "Mitos y Leyendas" escrito en el nombre ya dice la marca MyL.
    const texto = n((prod.edicion || '') + (prod.nombre || '')).replace(/mitosyleyendas/g, 'myl');
    const marca = prod.marca && prod.marca !== 'Pokémon' && texto.indexOf(n(prod.marca)) === -1 ? prod.marca : '';
    return [marca, prod.edicion, prod.nombre].filter(Boolean).join(' – ') + (prod.idioma ? ' · ' + prod.idioma : '');
  },

  _clave(prod) {
    return [prod.nombre, prod.edicion, prod.idioma].map(Util.normalizar).join('|');
  },

  requerir(id) {
    const prod = Db.get('Productos', String(id || ''));
    if (!prod) throw new AppError('El producto no existe.', 'NO_ENCONTRADO');
    return prod;
  },
};
