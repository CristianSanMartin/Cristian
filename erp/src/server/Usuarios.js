/** Administración de usuarios y roles (solo administradores). */
const Usuarios = {
  guardar(p, user) {
    const email = Util.email(p.email);
    const actual = Db.get('Usuarios', email);
    const datos = {
      nombre: Util.texto(p.nombre, 'El nombre', { requerido: true, max: 80 }),
      rol: Util.opcion(p.rol, 'El rol', Object.keys(ROLES)),
      activo: p.activo !== false,
    };
    if (actual && actual.rol === 'admin' && (datos.rol !== 'admin' || !datos.activo) && Usuarios._adminsActivos() <= 1) {
      throw new AppError('Debe quedar al menos un administrador activo.');
    }
    if (actual) {
      const nuevo = Db.update('Usuarios', email, datos);
      Audit.log(user, 'editar', 'Usuario', email, Audit.diff(actual, nuevo));
      Usuarios._compartirImagenes(nuevo);
      return nuevo;
    }
    const nuevo = Object.assign({ email: email, creadoEn: Util.ahora(), creadoPor: user.email }, datos);
    Db.insert('Usuarios', nuevo);
    Audit.log(user, 'crear', 'Usuario', email, { rol: nuevo.rol });
    Usuarios._compartirImagenes(nuevo);
    return nuevo;
  },

  /**
   * Elimina un usuario: deja de poder entrar al ERP. Lo que registró queda con su correo (historial).
   * No se puede eliminar la propia cuenta ni el último administrador activo.
   */
  eliminar(p, user) {
    const email = Util.email(p.email);
    const actual = Db.get('Usuarios', email);
    if (!actual) throw new AppError('El usuario ' + email + ' no existe.', 'NO_ENCONTRADO');
    if (email === user.email) throw new AppError('No puedes eliminar tu propia cuenta.');
    if (actual.rol === 'admin' && actual.activo && Usuarios._adminsActivos() <= 1) throw new AppError('Debe quedar al menos un administrador activo.');
    Db.remove('Usuarios', email);
    Audit.log(user, 'eliminar', 'Usuario', email, { nombre: actual.nombre, rol: actual.rol });
    return { email: email, nombre: actual.nombre };
  },

  /** Quien opera necesita poder subir imágenes a la carpeta de Drive (si existe). */
  _compartirImagenes(u) {
    if (PropertiesService.getScriptProperties().getProperty('CARPETA_IMAGENES')) Imagenes.compartir(u);
  },

  _adminsActivos() {
    return Db.all('Usuarios').filter((u) => u.activo && u.rol === 'admin').length;
  },
};
