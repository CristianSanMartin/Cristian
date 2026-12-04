/**
 * Biblioteca de Pokémon para la Story del Top 5 de los torneos.
 *
 * Cada Pokémon tiene un nombre y, si se subió, una imagen (PNG con fondo transparente funciona mejor)
 * guardada en la carpeta de Drive del ERP, así todo el equipo la tiene para los torneos siguientes.
 * El navegador pide solo las imágenes que va a dibujar (verImagenesPokemon), como data URL, para que
 * el canvas pueda exportar el PNG.
 */
const Pokemon = {
  requerir(id) {
    const x = Db.get('Pokemon', String(id || ''));
    if (!x) throw new AppError('Ese Pokémon ya no está en la biblioteca.', 'NO_ENCONTRADO');
    return x;
  },

  /** Crea la biblioteca con los Pokémon de partida (desde instalar, solo si está vacía). */
  sembrar(user) {
    if (Db.all('Pokemon').length) return false;
    const ids = Util.reservarIds('POK', 4, POKEMON_INICIALES.length);
    Db.insertMany('Pokemon', POKEMON_INICIALES.map((n, i) => Object.assign({ id: ids[i], nombre: n, imagen: '' }, Util.sello(user, true))));
    return true;
  },

  /** Biblioteca a la que pertenece: '' (Pokémon) o 'MyL'. */
  _juego(v) { return v === 'MyL' ? 'MyL' : ''; },
  _mismaBiblioteca(x, juego) { return Pokemon._juego(x.juego) === juego; },

  agregar(p, user) {
    const juego = Pokemon._juego(p.juego);
    const nombre = Util.texto(p.nombre, juego ? 'El nombre' : 'El nombre del Pokémon', { requerido: true, max: 40 });
    if (Db.all('Pokemon').some((x) => Pokemon._mismaBiblioteca(x, juego) && Util.normalizar(x.nombre) === Util.normalizar(nombre))) throw new AppError(nombre + ' ya está en la biblioteca.');
    const x = Object.assign({ id: Util.siguienteId('POK', 4), nombre: nombre, imagen: '', juego: juego }, Util.sello(user, true));
    Db.insert('Pokemon', x);
    Audit.log(user, 'crear', 'Pokémon', x.id, { nombre: nombre });
    return { id: x.id, nombre: nombre };
  },

  /** Cambia el nombre; los torneos que ya lo tienen elegido pasan al nombre nuevo. */
  renombrar(p, user) {
    const x = Pokemon.requerir(p.id);
    const juego = Pokemon._juego(x.juego);
    const nombre = Util.texto(p.nombre, juego ? 'El nombre' : 'El nombre del Pokémon', { requerido: true, max: 40 });
    if (Db.all('Pokemon').some((o) => o.id !== x.id && Pokemon._mismaBiblioteca(o, juego) && Util.normalizar(o.nombre) === Util.normalizar(nombre))) throw new AppError(nombre + ' ya está en la biblioteca.');
    if (nombre === x.nombre) return { id: x.id, nombre: nombre, torneos: 0 };
    const viejo = Util.normalizar(x.nombre);
    const cambios = {};
    // Los torneos guardados son de Pokémon: un elemento de MyL no los toca.
    if (!juego) Db.all('Torneo_Jugadores').forEach((j) => {
      const c = {};
      if (Util.normalizar(j.principal) === viejo) c.principal = nombre;
      if (Util.normalizar(j.secundario) === viejo) c.secundario = nombre;
      if (Object.keys(c).length) cambios[j.id] = Object.assign(c, Util.sello(user));
    });
    if (Object.keys(cambios).length) Db.actualizarVarios('Torneo_Jugadores', cambios);
    Db.update('Pokemon', x.id, Object.assign({ nombre: nombre }, Util.sello(user)));
    Audit.log(user, 'renombrar', 'Pokémon', x.id, { antes: x.nombre, nombre: nombre, jugadores: Object.keys(cambios).length });
    return { id: x.id, nombre: nombre, antes: x.nombre, jugadores: Object.keys(cambios).length };
  },

  /** Sube o reemplaza la imagen (p.archivo: { base64, mime }), o la quita (p.quitar). La anterior va a la papelera. */
  imagen(p, user) {
    const x = Pokemon.requerir(p.id);
    const nueva = p.quitar ? '' : Imagenes.subir(Imagenes.validar(p.archivo) || (() => { throw new AppError('Elige la imagen.'); })(), 'Pokémon ' + x.nombre);
    if (x.imagen) Imagenes.papelera(x.imagen);
    Db.update('Pokemon', x.id, Object.assign({ imagen: nueva }, Util.sello(user)));
    Audit.log(user, p.quitar ? 'quitar imagen' : 'subir imagen', 'Pokémon', x.id, { nombre: x.nombre });
    return { id: x.id };
  },

  eliminar(p, user) {
    const x = Pokemon.requerir(p.id);
    Db.remove('Pokemon', x.id);
    if (x.imagen) Imagenes.papelera(x.imagen);
    Audit.log(user, 'eliminar', 'Pokémon', x.id, { nombre: x.nombre });
    return { id: x.id };
  },

  /** Imágenes como data URL para dibujarlas: { POK-0001: 'data:image/png;base64,…' } (las que no se pueden leer, se omiten). */
  verImagenes(p) {
    const res = {};
    (Array.isArray(p.ids) ? p.ids : []).slice(0, 40).forEach((id) => {
      const x = Db.get('Pokemon', String(id));
      if (!x || !x.imagen) return;
      try {
        const a = Imagenes.leer(x.imagen);
        res[x.id] = 'data:' + (a.mime || 'image/png') + ';base64,' + a.base64;
      } catch (e) {
        // Archivo borrado o sin acceso: se dibuja el nombre.
      }
    });
    return res;
  },

  vista() {
    return Db.all('Pokemon').map((x) => ({ id: x.id, nombre: x.nombre, imagen: x.imagen || '', juego: Pokemon._juego(x.juego), version: String(x.actualizadoEn || x.creadoEn || '') }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  },
};

/**
 * Fondos para la Story IG: imágenes verticales (1080 × 1920, el navegador las ajusta antes de subirlas) en la
 * carpeta de imágenes de Drive. El torneo guarda cuál usa; sin fondo, la Story usa el diseño GS Prime.
 */
const Fondos = {
  requerir(id) {
    const x = Db.get('Story_Fondos', String(id || ''));
    if (!x) throw new AppError('Ese fondo ya no está en la biblioteca.', 'NO_ENCONTRADO');
    return x;
  },

  /** p: { nombre, archivo: { base64, mime } } */
  agregar(p, user) {
    const nombre = Util.texto(p.nombre, 'El nombre del fondo', { requerido: true, max: 60 });
    const img = Imagenes.validar(p.archivo);
    if (!img) throw new AppError('Elige la imagen del fondo.');
    const juego = Pokemon._juego(p.juego);
    const x = Object.assign({ id: Util.siguienteId('FON', 4), nombre: nombre, imagen: Imagenes.subir(img, 'Fondo Story ' + (juego || 'Pokémon') + ' · ' + nombre), juego: juego }, Util.sello(user, true));
    Db.insert('Story_Fondos', x);
    Audit.log(user, 'crear', 'Fondo Story', x.id, { nombre: nombre });
    return { id: x.id, nombre: nombre };
  },

  /** Cambia el nombre y/o la imagen (la anterior va a la papelera). p: { id, nombre?, archivo? } */
  editar(p, user) {
    const x = Fondos.requerir(p.id);
    const cambios = {};
    if (p.nombre !== undefined) cambios.nombre = Util.texto(p.nombre, 'El nombre del fondo', { requerido: true, max: 60 });
    if (p.archivo) {
      const img = Imagenes.validar(p.archivo);
      if (!img) throw new AppError('Elige la imagen del fondo.');
      cambios.imagen = Imagenes.subir(img, 'Fondo Story · ' + (cambios.nombre || x.nombre));
    }
    if (!Object.keys(cambios).length) return { id: x.id, nombre: x.nombre };
    Db.update('Story_Fondos', x.id, Object.assign(cambios, Util.sello(user)));
    if (cambios.imagen && x.imagen) Imagenes.papelera(x.imagen);
    Audit.log(user, 'editar', 'Fondo Story', x.id, { nombre: cambios.nombre || x.nombre, imagen: !!cambios.imagen });
    return { id: x.id, nombre: cambios.nombre || x.nombre };
  },

  /** Elimina el fondo (la imagen va a la papelera); los torneos que lo usaban vuelven al diseño GS Prime. */
  eliminar(p, user) {
    const x = Fondos.requerir(p.id);
    Db.remove('Story_Fondos', x.id);
    if (x.imagen) Imagenes.papelera(x.imagen);
    const cambios = {};
    Db.all('Torneos').forEach((t) => { if (t.fondo === x.id) cambios[t.id] = Object.assign({ fondo: '' }, Util.sello(user)); });
    if (Object.keys(cambios).length) Db.actualizarVarios('Torneos', cambios);
    Audit.log(user, 'eliminar', 'Fondo Story', x.id, { nombre: x.nombre, torneos: Object.keys(cambios).length });
    return { id: x.id };
  },

  /** La imagen como data URL, para dibujarla en el canvas (y poder exportar el PNG). */
  verImagen(p) {
    const x = Fondos.requerir(p.id);
    const a = Imagenes.leer(x.imagen);
    return 'data:' + (a.mime || 'image/jpeg') + ';base64,' + a.base64;
  },

  vista() {
    return Db.all('Story_Fondos').map((x) => ({ id: x.id, nombre: x.nombre, imagen: x.imagen || '', juego: Pokemon._juego(x.juego), version: String(x.actualizadoEn || x.creadoEn || '') }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  },
};
