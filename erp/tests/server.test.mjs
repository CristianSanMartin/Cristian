// Pruebas de la lógica del servidor sobre el simulador de Apps Script.
// Uso: npm run test:erp
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "./helpers.mjs";

const errorDe = (res) => { assert.equal(res.ok, false, "se esperaba un error"); return res.error; };
const asmodee = (s) => s.ok("bootstrap").data.proveedores.find(p => p.nombre === "Asmodee");

function producto(s, datos = {}) {
  return s.ok("guardarProducto", { nombre: "Binder Collection", edicion: "30th Celebration", idioma: "ENG", tipo: "Binder Colección", pvp: 43990, ...datos }).result;
}

/** Productos solicitados a Asmodee para 30th Celebration, con los números reales de la planilla de GS Prime. */
function preventa30th(s) {
  const prov = asmodee(s).id;
  const binderEng = producto(s);
  const binderEsp = producto(s, { idioma: "ESP" });
  const miniTin = producto(s, { nombre: "Mini Tin", tipo: "Tin / Mini Tin", pvp: 13990, precioManual: true, precioVenta: 18000 });
  const deck = producto(s, { nombre: "Battle Deck", tipo: "Battle Deck", pvp: 26990 });
  const pedir = (prod, lanzamiento, solicitado, costoNeto) =>
    s.ok("guardarPreventa", { proveedorId: prov, productoId: prod.id, lanzamiento, solicitado, costoNeto }).result;
  return {
    pv: {
      binderEng: pedir(binderEng, "2026-10-02", 60, 25887),
      binderEsp: pedir(binderEsp, "2026-10-02", 0, 25887),
      miniTin: pedir(miniTin, "2026-10-02", 80, 8230),
      deck: pedir(deck, "2026-10-30", 12, 15876.5),
    },
    prods: { binderEng, binderEsp, miniTin, deck },
  };
}

const preventas = (s) => s.ok("bootstrap").data.preventas;
const pv = (s, id) => preventas(s).find(p => p.id === id);

test("instalar crea las hojas, el administrador y el proveedor Asmodee", () => {
  const s = createServer();
  const nombres = s.fake.state.sheets.map(x => x.name);
  for (const t of ["Usuarios", "Secuencias", "Proveedores", "Productos", "Preventas", "Auditoria"]) assert.ok(nombres.includes(t), t);
  const boot = s.ok("bootstrap").data;
  assert.equal(boot.user.rol, "admin");
  const a = asmodee(s);
  assert.deepEqual([a.id, a.despachoUmbral, a.despachoMonto], ["PRV-001", 1000000, 15000]);
  // reinstalar no duplica nada ni da permisos a terceros
  s.as("intruso@gmail.com").run("instalar()");
  assert.equal(s.as("admin@gsprime.cl").ok("bootstrap").data.proveedores.length, 3);
  assert.equal(s.as("intruso@gmail.com").call("bootstrap").code, "NO_AUTORIZADO");
});

test("instalar actualiza hojas vacías de la versión anterior y elimina las obsoletas", () => {
  const s = createServer();
  const ss = s.fake.state;
  ss.sheets = ss.sheets.filter(x => x.name !== "Productos");
  ss.sheets.push({ name: "Productos", values: [["id", "sku", "nombre", "categoria", "juego", "precioVenta", "stockMinimo", "activo"]], formats: {}, maxRows: 1000 });
  ss.sheets.push({ name: "Pagos", values: [["id", "preventaId", "monto"]], formats: {}, maxRows: 1000 });
  s.run("instalar()");
  const encabezado = s.sheet("Productos")[0].filter(Boolean);
  assert.equal(encabezado.includes("categoria"), false);
  assert.ok(encabezado.includes("idioma") && encabezado.includes("precioManual"));
  assert.equal(ss.sheets.some(x => x.name === "Pagos"), false);
});

test("productos: correlativo GS, nombre+edición+idioma únicos y precio que sigue al PVP", () => {
  const s = createServer();
  const eng = producto(s);
  const esp = producto(s, { idioma: "ESP" });
  assert.deepEqual([eng.id, esp.id], ["GS-0001", "GS-0002"]);
  assert.match(errorDe(s.call("guardarProducto", { nombre: "binder collection", edicion: "30th celebration", idioma: "ENG" })), /Ya existe "30th Celebration – Binder Collection · ENG" \(GS-0001\)/);

  let p = s.ok("bootstrap").data.productos.find(x => x.id === eng.id);
  assert.equal(p.precio, 43990, "sin precio manual usa el PVP");
  s.ok("guardarProducto", { ...eng, pvp: 44990 });
  assert.equal(s.ok("bootstrap").data.productos.find(x => x.id === eng.id).precio, 44990);
  s.ok("guardarProducto", { ...eng, pvp: 44990, precioManual: true, precioVenta: 49990 });
  p = s.ok("bootstrap").data.productos.find(x => x.id === eng.id);
  assert.deepEqual([p.precio, p.pvp], [49990, 44990]);

  assert.match(errorDe(s.call("guardarProducto", { nombre: "X", precioManual: true })), /precio de venta es obligatorio/);
  assert.match(errorDe(s.call("guardarProducto", { nombre: "X", imagen: "javascript:alert(1)" })), /https:\/\//);
  assert.match(errorDe(s.call("guardarProducto", { nombre: "X", idioma: "FR" })), /idioma no es válido/);
});

test("booster box usa factor 36 por defecto", () => {
  const s = createServer();
  const bb = s.ok("guardarProducto", { nombre: "Booster Box", edicion: "Destined Rivals", tipo: "Booster Box" }).result;
  const etb = s.ok("guardarProducto", { nombre: "ETB", edicion: "Destined Rivals", tipo: "Elite Trainer Box" }).result;
  assert.deepEqual([bb.factor, etb.factor], [36, 1]);
});

test("los correlativos no se reutilizan aunque se elimine el registro", () => {
  const s = createServer();
  const a = producto(s, { nombre: "A" });
  s.ok("eliminarProducto", { id: a.id });
  const b = producto(s, { nombre: "B" });
  assert.equal(b.id, "GS-0002");
});

test("cada producto solicitado es una preventa independiente con su correlativo", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  assert.deepEqual(Object.values(p).map(x => x.id), ["PVI-000001", "PVI-000002", "PVI-000003", "PVI-000004"]);
  const be = pv(s, p.binderEng.id);
  assert.deepEqual([be.estado, be.proveedor, be.edicion, be.idioma], ["solicitada", "Asmodee", "30th Celebration", "ENG"]);
  assert.equal(Math.round(be.costoIva), 30806);
  assert.equal(be.netoSolicitado, 1553220);
  assert.equal(Math.round(be.netoSolicitado * 1.19), 1848332);
  assert.equal(Math.round(be.gananciaUnidad), 11079, "ganancia real neta, no la bruta de $13.184");
  assert.equal(pv(s, p.miniTin.id).precioVenta, 18000, "precio manual");
  assert.deepEqual(preventas(s).map(x => x.lanzamiento), ["2026-10-02", "2026-10-02", "2026-10-02", "2026-10-30"], "ordenadas por lanzamiento");
});

test("precio de venta desde preventas: si no se edita se acepta el sugerido", () => {
  const s = createServer();
  const { pv: p, prods } = preventa30th(s);
  assert.deepEqual([pv(s, p.binderEng.id).precioVenta, pv(s, p.binderEng.id).precioManual], [43990, false], "sin editar = sugerido");

  // Precio propio: afecta a todas las preventas del producto y a la ganancia
  s.ok("fijarPreciosVenta", { precios: [{ productoId: prods.binderEng.id, precioVenta: 49990 }] });
  const be = pv(s, p.binderEng.id);
  assert.deepEqual([be.precioVenta, be.precioManual, be.pvp], [49990, true, 43990]);
  assert.equal(Math.round(be.gananciaUnidad), Math.round(49990 / 1.19 - 25887));

  // Vaciarlo (o poner el mismo sugerido) vuelve a seguir el precio sugerido
  s.ok("fijarPreciosVenta", { precios: [{ productoId: prods.binderEng.id, precioVenta: "" }, { productoId: prods.miniTin.id, precioVenta: 13990 }] });
  assert.deepEqual([pv(s, p.binderEng.id).precioVenta, pv(s, p.binderEng.id).precioManual], [43990, false]);
  assert.deepEqual([pv(s, p.miniTin.id).precioVenta, pv(s, p.miniTin.id).precioManual], [13990, false]);
  s.ok("guardarProducto", { ...prods.binderEng, pvp: 45990 });
  assert.equal(pv(s, p.binderEng.id).precioVenta, 45990, "sigue al sugerido cuando cambia");

  // Todo o nada
  assert.match(errorDe(s.call("fijarPreciosVenta", { precios: [{ productoId: prods.deck.id, precioVenta: 29990 }, { productoId: prods.miniTin.id, precioVenta: "abc" }] })), /precio de venta/);
  assert.equal(pv(s, p.deck.id).precioManual, false);
  assert.match(errorDe(s.call("fijarPreciosVenta", { precios: [] })), /No hay precios/);
});

test("el mismo producto puede pedirse de nuevo como otra preventa", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  const otra = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, productoId: prods.binderEng.id, lanzamiento: "2026-12-01", solicitado: 12, costoNeto: 25887 }).result;
  assert.equal(otra.id, "PVI-000005");
  assert.equal(preventas(s).filter(x => x.productoId === prods.binderEng.id).length, 2);
});

test("asignación: diferencia, nuevos totales, 'sin asignación' y volver a solicitada", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  s.ok("registrarAsignacion", { lineas: [
    { id: p.binderEng.id, asignado: 24 }, { id: p.binderEsp.id, asignado: 6 }, { id: p.miniTin.id, asignado: 10 },
  ] });
  const be = pv(s, p.binderEng.id);
  assert.deepEqual([be.estado, be.diferencia, be.netoAsignado, Math.round(be.netoAsignado * 1.19)], ["asignada", -36, 621288, 739333]);
  const esp = pv(s, p.binderEsp.id);
  assert.deepEqual([esp.diferencia, esp.netoAsignado, Math.round(esp.netoAsignado * 1.19)], [6, 155322, 184833]);
  assert.equal(pv(s, p.deck.id).estado, "solicitada");

  s.ok("registrarAsignacion", { lineas: [{ id: p.deck.id, asignado: 0 }] });
  assert.equal(pv(s, p.deck.id).estado, "sin_asignacion");
  s.ok("registrarAsignacion", { lineas: [{ id: p.deck.id, asignado: 12 }] });
  assert.equal(pv(s, p.deck.id).estado, "asignada");
  s.ok("registrarAsignacion", { lineas: [{ id: p.deck.id, asignado: "" }] });
  const deck = pv(s, p.deck.id);
  assert.deepEqual([deck.estado, deck.diferencia], ["solicitada", null], "vaciar la cantidad deshace la asignación");
});

test("una asignación con errores no escribe nada", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  assert.match(errorDe(s.call("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 3 }, { id: "PVI-999999", asignado: 1 }] })), /PVI-999999 no existe/);
  assert.match(errorDe(s.call("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 3 }, { id: p.deck.id, asignado: -1 }] })), /asignada de PVI-000004 debe ser mayor o igual a 0/);
  assert.equal(pv(s, p.binderEng.id).estado, "solicitada");
});

test("validaciones al solicitar", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  const base = { proveedorId: asmodee(s).id, productoId: prods.binderEng.id, lanzamiento: "2026-10-02", solicitado: 1, costoNeto: 1 };
  assert.match(errorDe(s.call("guardarPreventa", { ...base, lanzamiento: "ayer" })), /formato de fecha/);
  assert.match(errorDe(s.call("guardarPreventa", { ...base, solicitado: "" })), /cantidad solicitada es obligatoria/);
  assert.match(errorDe(s.call("guardarPreventa", { ...base, solicitado: -1 })), /mayor o igual a 0/);
  assert.match(errorDe(s.call("guardarPreventa", { ...base, costoNeto: 1.555 })), /2 decimales/);
  assert.match(errorDe(s.call("guardarPreventa", { ...base, productoId: "GS-9999" })), /producto no existe/);
  assert.match(errorDe(s.call("guardarPreventa", { ...base, proveedorId: "" })), /proveedor no existe/);
});

test("preventas que ya pasaron a compra no se editan, asignan ni eliminan", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  const hoja = s.fake.state.sheets.find(x => x.name === "Preventas");
  hoja.values[1][hoja.values[0].indexOf("estado")] = "en_compra";
  assert.match(errorDe(s.call("guardarPreventa", { ...p.binderEng, solicitado: 99 })), /ya pasó a una compra/);
  assert.match(errorDe(s.call("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 1 }] })), /ya pasó a una compra/);
  assert.match(errorDe(s.call("eliminarPreventa", { id: p.binderEng.id })), /ya pasó a una compra/);
  assert.match(errorDe(s.call("eliminarProducto", { id: p.binderEng.productoId })), /archívalo/);
  s.ok("eliminarPreventa", { id: p.deck.id });
  assert.equal(preventas(s).length, 3);
});

test("despacho según la regla de Asmodee", () => {
  const s = createServer();
  const a = asmodee(s);
  assert.deepEqual(s.run(`JSON.stringify(Economia.despacho(${JSON.stringify(a)}, 858910))`), JSON.stringify({ monto: 15000, faltaParaGratis: 141090 }));
  assert.deepEqual(s.run(`JSON.stringify(Economia.despacho(${JSON.stringify(a)}, 2096081))`), JSON.stringify({ monto: 0, faltaParaGratis: 0 }));
});

test("proveedores: nombre único, archivado bloquea nuevas preventas", () => {
  const s = createServer();
  assert.match(errorDe(s.call("guardarProveedor", { nombre: "asmodee" })), /Ya existe/);
  const otro = s.ok("guardarProveedor", { nombre: "Distribuidora Central", despachoMonto: 5000 }).result;
  assert.equal(otro.id, "PRV-004");
  s.ok("archivarProveedor", { id: otro.id, activo: false });
  const prod = producto(s);
  assert.match(errorDe(s.call("guardarPreventa", { proveedorId: otro.id, productoId: prod.id, lanzamiento: "2026-10-02", solicitado: 1, costoNeto: 1 })), /archivado/);
});

test("roles: lectura solo consulta, operador opera, admin administra", () => {
  const s = createServer();
  s.ok("guardarUsuario", { email: "Socio@GSPrime.cl", nombre: "Socio", rol: "operador" });
  s.ok("guardarUsuario", { email: "vista@gsprime.cl", nombre: "Vista", rol: "lectura" });
  const { pv: p } = preventa30th(s);

  s.as("vista@gsprime.cl");
  assert.equal(s.ok("bootstrap").data.usuarios.length, 0);
  assert.equal(s.call("guardarProducto", { nombre: "X" }).code, "SIN_PERMISO");
  assert.equal(s.call("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 1 }] }).code, "SIN_PERMISO");
  assert.equal(s.call("fijarPreciosVenta", { precios: [{ productoId: p.binderEng.productoId, precioVenta: 1 }] }).code, "SIN_PERMISO");

  s.as("socio@gsprime.cl");
  s.ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 24 }] });
  s.ok("eliminarPreventa", { id: p.deck.id });
  assert.equal(s.call("eliminarProducto", { id: p.deck.productoId }).code, "SIN_PERMISO");
  assert.equal(s.call("auditoria").code, "SIN_PERMISO");

  s.as("admin@gsprime.cl");
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador", activo: false });
  assert.equal(s.as("socio@gsprime.cl").call("bootstrap").code, "NO_AUTORIZADO");
});

test("debe quedar al menos un administrador activo", () => {
  const s = createServer();
  assert.match(errorDe(s.call("guardarUsuario", { email: "admin@gsprime.cl", nombre: "Admin", rol: "operador" })), /al menos un administrador/);
});

test("auditoría registra los cambios de los demás usuarios, no los del creador", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  s.ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 10 }] });
  assert.ok(!s.ok("auditoria").data.some(x => x.usuario === "admin@gsprime.cl"), "lo del creador no se registra");
  s.as("socio@gsprime.cl").ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 24 }] });
  const asig = s.as("admin@gsprime.cl").ok("auditoria").data.find(x => x.accion === "asignación");
  assert.equal(asig.usuario, "socio@gsprime.cl");
  assert.deepEqual(JSON.parse(asig.detalle), [{ id: "PVI-000001", solicitado: 60, asignado: 24 }]);
  // Eliminar registros (solo administrador)
  assert.equal(s.as("socio@gsprime.cl").call("vaciarAuditoria", {}).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("vaciarAuditoria", {});
  assert.equal(s.ok("auditoria").data.length, 0);
});

test("fechas se guardan como texto y se leen bien si Sheets las convirtió", () => {
  const s = createServer();
  preventa30th(s);
  const hoja = s.fake.state.sheets.find(x => x.name === "Preventas");
  const col = hoja.values[0].indexOf("lanzamiento");
  assert.equal(typeof hoja.values[1][col], "string");
  hoja.values[1][col] = new Date("2026-12-24T00:00:00Z");
  assert.ok(preventas(s).some(x => x.lanzamiento === "2026-12-24"));
});

test("instalar respalda la hoja Preventas de la v2.1 si tiene datos", () => {
  const s = createServer();
  const ss = s.fake.state;
  ss.sheets = ss.sheets.filter(x => x.name !== "Preventas");
  ss.sheets.push({ name: "Preventas", values: [["id", "proveedorId", "edicion", "fecha"], ["PV-0001", "PRV-001", "30th", "2026-08-20"]], formats: {}, maxRows: 1000 });
  ss.sheets.push({ name: "Preventas_Lineas", values: [["id", "preventaId"]], formats: {}, maxRows: 1000 });
  const msg = s.run("instalar()");
  assert.match(msg, /Preventas_v2_1/);
  assert.ok(ss.sheets.some(x => x.name === "Preventas_v2_1"));
  assert.ok(s.sheet("Preventas")[0].includes("productoId"));
  assert.equal(ss.sheets.some(x => x.name === "Preventas_Lineas"), false);
});

test("un texto que empieza con = se guarda como texto, no como fórmula", () => {
  const s = createServer();
  const p = producto(s, { notas: "=IMPORTXML(\"http://x\")" });
  assert.equal(s.ok("bootstrap").data.productos.find(x => x.id === p.id).notas, "=IMPORTXML(\"http://x\")");
});

test("las respuestas de la API se pueden serializar (google.script.run no acepta Date)", () => {
  const s = createServer();
  preventa30th(s);
  const raw = s.run("api('bootstrap', {})");
  JSON.stringify(raw, function (k, v) { if (Object.prototype.toString.call(this[k]) === "[object Date]") throw new Error("Date en " + k); return v; });
  assert.equal(s.call("accionInexistente").ok, false);
});

test("agregar escribiendo el nombre: usa el producto existente o lo crea desde el nombre del proveedor", () => {
  const s = createServer();
  const prov = asmodee(s).id;
  const base = { proveedorId: prov, lanzamiento: "2026-10-02", solicitado: 10, costoNeto: 1000 };
  const binder = producto(s);

  // Nombre de Asmodee de un producto que ya existe → se reutiliza (sin duplicar)
  const a = s.ok("guardarPreventa", { ...base, producto: "POKEMON TCG 30TH CELEBRATION - BINDER COLLECTION ENGLISH" }).result;
  assert.equal(a.productoId, binder.id);
  // Nombre tal como aparece en el catálogo
  const b = s.ok("guardarPreventa", { ...base, producto: "30th Celebration – Binder Collection · ENG" }).result;
  assert.equal(b.productoId, binder.id);

  // Producto nuevo: se crea con edición, idioma, tipo, factor y PVP
  const c = s.ok("guardarPreventa", { ...base, producto: "POKEMON TCG SURGING SPARKS - BOOSTER BOX ESPAÑOL", pvp: 189990 }).result;
  const nuevo = s.ok("bootstrap").data.productos.find(x => x.id === c.productoId);
  assert.deepEqual([nuevo.edicion, nuevo.nombre, nuevo.idioma, nuevo.tipo, nuevo.factor, nuevo.pvp],
    ["Surging Sparks", "Booster Box", "ESP", "Booster Box", 36, 189990]);

  // PVP informado actualiza el catálogo
  s.ok("guardarPreventa", { ...base, producto: "30th Celebration – Binder Collection · ENG", pvp: 44990 });
  assert.equal(s.ok("bootstrap").data.productos.find(x => x.id === binder.id).pvp, 44990);

  assert.match(errorDe(s.call("guardarPreventa", { ...base, producto: "" })), /producto es obligatorio/);
  s.ok("archivarProducto", { id: binder.id, activo: false });
  assert.match(errorDe(s.call("guardarPreventa", { ...base, producto: "30th Celebration – Binder Collection · ENG" })), /está archivado/);
});

test("nombres siempre en formato título e idioma detectado por ING/ENG/ESP", () => {
  const s = createServer();
  const p = s.ok("guardarProducto", { nombre: "BINDER collection", edicion: "30TH CELEBRATION", idioma: "ENG" }).result;
  assert.deepEqual([p.nombre, p.edicion], ["Binder Collection", "30th Celebration"]);
  const base = { proveedorId: asmodee(s).id, lanzamiento: "2026-10-02", solicitado: 1, costoNeto: 1 };
  const ing = s.ok("guardarPreventa", { ...base, producto: "pokemon tcg 30th celebration - mini tin ING" }).result;
  const esp = s.ok("guardarPreventa", { ...base, producto: "POKEMON TCG DESTINED RIVALS - ELITE TRAINER BOX ESP" }).result;
  const prods = s.ok("bootstrap").data.productos;
  const a = prods.find(x => x.id === ing.productoId);
  const b = prods.find(x => x.id === esp.productoId);
  assert.deepEqual([a.edicion, a.nombre, a.idioma], ["30th Celebration", "Mini Tin", "ENG"]);
  assert.deepEqual([b.edicion, b.nombre, b.idioma, b.tipo], ["Destined Rivals", "Elite Trainer Box", "ESP", "Elite Trainer Box"]);
});

test("si el nombre no indica idioma, el producto queda sin idioma (no se asume ENG)", () => {
  const s = createServer();
  const pv = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, producto: "Pokemon TCG Mega Evolution - Booster Box", lanzamiento: "2026-11-01", solicitado: 2, costoNeto: 100000 }).result;
  const prod = s.ok("bootstrap").data.productos.find(p => p.id === pv.productoId);
  assert.deepEqual([prod.idioma, prod.nombreCompleto], ["", "Mega Evolution – Booster Box"]);
  // Con idioma es otro producto distinto
  const eng = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, producto: "Pokemon TCG Mega Evolution - Booster Box ENG", lanzamiento: "2026-11-01", solicitado: 1, costoNeto: 100000 }).result;
  assert.notEqual(eng.productoId, pv.productoId);
});

test("si la preventa tiene errores no se crea el producto escrito", () => {
  const s = createServer();
  const antes = s.ok("bootstrap").data.productos.length;
  assert.match(errorDe(s.call("guardarPreventa", { proveedorId: asmodee(s).id, producto: "POKEMON TCG X - BOOSTER BOX ENG", solicitado: "", costoNeto: 1 })), /cantidad solicitada es obligatoria/);
  assert.equal(s.ok("bootstrap").data.productos.length, antes);
});

test("con la planilla desactualizada se detiene y pide ejecutar instalar", () => {
  const s = createServer();
  const hoja = s.fake.state.sheets.find(x => x.name === "Preventas");
  hoja.values[0] = ["id", "proveedorId", "edicion", "fecha", "notas"];
  hoja.values.push(["PV-0001", "PRV-001", "30th", "2026-08-20", ""]);
  const r = s.call("bootstrap");
  assert.equal(r.code, "NO_INSTALADO");
  assert.match(r.error, /faltan columnas: productoId.*ejecutar instalar/);
  s.run("instalar()");
  assert.equal(s.call("bootstrap").ok, true);
});

test("imágenes: carpeta en Drive, subida al crear desde preventa, reemplazo y quitar desde productos", () => {
  const s = createServer();
  const drive = s.fake.state;
  const [carpetaId] = Object.keys(drive.folders);
  assert.equal(drive.folders[carpetaId].name, "GS Prime ERP · Imágenes");
  assert.equal(drive.props.CARPETA_IMAGENES, carpetaId);

  // Los usuarios que operan quedan como editores de la carpeta; los de solo lectura no
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  s.ok("guardarUsuario", { email: "vista@gsprime.cl", nombre: "Vista", rol: "lectura" });
  assert.ok(drive.folders[carpetaId].editors.includes("socio@gsprime.cl"));
  assert.ok(!drive.folders[carpetaId].editors.includes("vista@gsprime.cl"));
  s.ok("guardarUsuario", { email: "vende@gsprime.cl", nombre: "Vende", rol: "vendedor" });
  assert.ok(drive.folders[carpetaId].editors.includes("vende@gsprime.cl"), "el vendedor sube fondos e imágenes de las Story");

  const img = { mime: "image/jpeg", base64: "QUJD" };
  const pv = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, producto: "POKEMON TCG 30TH CELEBRATION - MINI TIN ENG", lanzamiento: "2026-10-02", solicitado: 1, costoNeto: 1, imagen: img }).result;
  let prod = s.ok("bootstrap").data.productos.find(x => x.id === pv.productoId);
  assert.match(prod.imagen, /^drive:img-1$/);
  const archivo = drive.files["img-1"];
  assert.deepEqual([archivo.folder, archivo.name, archivo.shared], [carpetaId, "30th Celebration – Mini Tin · ENG.jpg", true]);

  // Reemplazar y quitar desde Productos
  s.ok("guardarProducto", { ...prod, imagenArchivo: { mime: "image/png", base64: "REVG" } });
  prod = s.ok("bootstrap").data.productos.find(x => x.id === pv.productoId);
  assert.equal(prod.imagen, "drive:img-2");
  s.ok("guardarProducto", { ...prod, imagen: "" });
  assert.equal(s.ok("bootstrap").data.productos.find(x => x.id === pv.productoId).imagen, "");

  assert.match(errorDe(s.call("guardarProducto", { ...prod, imagenArchivo: { mime: "application/pdf", base64: "QQ==" } })), /JPG, PNG o WEBP/);
  assert.match(errorDe(s.call("guardarProducto", { ...prod, imagenArchivo: { mime: "image/jpeg", base64: "A".repeat(5 * 1024 * 1024) } })), /muy pesada/);
  // Una imagen inválida en la preventa no deja el producto creado
  const antes = s.ok("bootstrap").data.productos.length;
  assert.match(errorDe(s.call("guardarPreventa", { proveedorId: asmodee(s).id, producto: "OTRO - BLISTER ENG", lanzamiento: "2026-10-02", solicitado: 1, costoNeto: 1, imagen: { mime: "text/plain", base64: "QQ==" } })), /JPG, PNG o WEBP/);
  assert.equal(s.ok("bootstrap").data.productos.length, antes);
});

test("factura de compra desde preventas: pasan a inventario con el despacho prorrateado", () => {
  const s = createServer();
  const { pv: p, prods } = preventa30th(s);
  s.ok("registrarAsignacion", { lineas: [
    { id: p.binderEng.id, asignado: 24 }, { id: p.binderEsp.id, asignado: 6 }, { id: p.miniTin.id, asignado: 10 }, { id: p.deck.id, asignado: 12 },
  ] });

  // Validaciones: solo preventas asignadas, N° de factura y fecha obligatorios
  assert.match(errorDe(s.call("crearCompra", { preventas: [], factura: "1", fecha: "2026-10-02" })), /al menos un pedido/);
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.binderEng.id], fecha: "2026-10-02" })), /N° de factura es obligatorio/);
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.binderEng.id], factura: "30th2" })), /fecha de la factura es obligatoria/);

  // Neto $858.910 < $1.000.000: Asmodee cobra $15.000 de despacho
  const c = s.ok("crearCompra", { preventas: [p.binderEng.id, p.binderEsp.id, p.miniTin.id], factura: "30th2", fecha: "2026-10-02" }).result;
  assert.equal(c.id, "CP-0001");
  const data = s.ok("bootstrap").data;
  const compra = data.compras.find(x => x.id === c.id);
  assert.deepEqual([compra.netoProductos, compra.despacho, compra.neto, compra.unidades], [858910, 15000, 873910, 40]);
  assert.equal(Math.round(compra.total), Math.round(873910 * 1.19));
  assert.equal(compra.lineas.length, 3);

  // Despacho por participación en $: Mini Tin $82.300 / $858.910 × $15.000 = $1.437 → $143,7 por unidad
  const tin = data.lotes.find(l => l.preventaId === p.miniTin.id);
  assert.equal(Math.round(tin.despacho), 1437);
  assert.equal(Math.round(tin.costo), Math.round(8230 + 15000 * 82300 / 858910 / 10));
  assert.equal(Math.round(tin.gananciaUnidad), Math.round(18000 / 1.19 - tin.costo));
  assert.equal(Math.round(data.lotes.reduce((t, l) => t + l.despacho, 0)), 15000, "el despacho completo queda repartido");
  assert.equal(tin.disponible, 10);

  // Las preventas salen de pendientes y ya no se modifican
  assert.equal(pv(s, p.binderEng.id).estado, "recibida");
  assert.equal(pv(s, p.binderEng.id).factura, "30th2");
  assert.match(errorDe(s.call("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 1 }] })), /ya pasó a una compra/);
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.binderEng.id], factura: "otra", fecha: "2026-10-02" })), /no se puede facturar/);

  // N° de factura único por proveedor
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.deck.id], factura: "30TH2", fecha: "2026-10-30" })), /ya está registrada \(CP-0001\)/);

  // Despacho gratis desde $1.000.000, y se puede corregir a mano según la factura real
  const grande = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, productoId: prods.deck.id, lanzamiento: "2026-10-30", solicitado: 70, costoNeto: 15876.5 }).result;
  s.ok("registrarAsignacion", { lineas: [{ id: grande.id, asignado: 70 }] });
  const c2 = s.ok("crearCompra", { preventas: [grande.id, p.deck.id], factura: "DECK-1", fecha: "2026-10-30" }).result;
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c2.id).despacho, 0, "neto $1.301.873 ≥ $1.000.000");
  s.ok("anularCompra", { id: c2.id });
  const c3 = s.ok("crearCompra", { preventas: [grande.id], factura: "DECK-1", fecha: "2026-10-30", despacho: 9000 }).result;
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c3.id).despacho, 9000);
});

test("anular una factura devuelve las preventas a asignadas (solo administrador)", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  s.ok("registrarAsignacion", { lineas: [{ id: p.miniTin.id, asignado: 10 }] });
  const c = s.ok("crearCompra", { preventas: [p.miniTin.id], factura: "F-1", fecha: "2026-10-02" }).result;
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("anularCompra", { id: c.id }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("anularCompra", { id: c.id });
  const data = s.ok("bootstrap").data;
  assert.deepEqual([data.compras.length, data.lotes.length], [0, 0]);
  assert.deepEqual([pv(s, p.miniTin.id).estado, pv(s, p.miniTin.id).asignado], ["asignada", 10]);
});

/** Factura 30th2 con Binder ENG 24, Binder ESP 6 y Mini Tin 10 (despacho $15.000 prorrateado). */
function conInventario(s) {
  const r = preventa30th(s);
  const { pv: p } = r;
  s.ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 24 }, { id: p.binderEsp.id, asignado: 6 }, { id: p.miniTin.id, asignado: 10 }] });
  s.ok("crearCompra", { preventas: [p.binderEng.id, p.binderEsp.id, p.miniTin.id], factura: "30th2", fecha: "2026-10-02" });
  return r;
}
const lote = (s, prodId) => s.ok("bootstrap").data.lotes.filter(l => l.productoId === prodId);

test("orden de compra del proveedor: stock en tránsito hasta confirmar la factura", () => {
  const s = createServer();
  const r = preventa30th(s);
  const { pv: p, prods } = r;
  s.ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 24 }, { id: p.miniTin.id, asignado: 10 }] });
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.miniTin.id], esOc: true, fecha: "2026-10-02" })), /N° de OC es obligatorio/);
  const c = s.ok("crearCompra", { preventas: [p.binderEng.id, p.miniTin.id], esOc: true, oc: "AS-7781", fecha: "2026-10-02" }).result;
  assert.equal(c.documento, "OC AS-7781");
  let d = s.ok("bootstrap").data;
  let compra = d.compras.find(x => x.id === c.id);
  assert.deepEqual([compra.esOc, compra.factura, compra.oc], [true, "OC AS-7781", "AS-7781"]);
  const tin = () => s.ok("bootstrap").data.lotes.find(l => l.productoId === prods.miniTin.id);
  assert.deepEqual([tin().disponible, tin().transito, tin().factura], [0, 10, "OC AS-7781"], "en tránsito: en inventario pero no disponible");
  assert.equal(d.preventas.find(x => x.id === p.miniTin.id).estado, "recibida");
  // No se puede vender ni sacar como premio/uso interno.
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] })), /no hay unidades/);
  assert.match(errorDe(s.call("registrarSalida", { productoId: prods.miniTin.id, cantidad: 1, motivo: "interno", fecha: "2026-10-05" })), /no hay|quedan 0|Stock/i);
  assert.match(errorDe(s.call("crearCompra", { preventas: [p.binderEsp.id], esOc: true, oc: "as-7781", fecha: "2026-10-02" })), /no se puede facturar|ya está registrada/);
  // El pago va a la OC como a cualquier factura.
  s.ok("registrarPagoCompra", { compraId: c.id, fecha: "2026-10-03", monto: Math.round(compra.total), cuenta: "banco" });
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c.id).porPagar, 0);
  // Confirmar la factura: número sin repetir; el stock pasa a disponible y la compra queda como factura normal.
  assert.match(errorDe(s.call("confirmarFacturaOc", { id: c.id, fecha: "2026-10-04" })), /N° de factura es obligatorio/);
  const conf = s.ok("confirmarFacturaOc", { id: c.id, factura: "F-5521", fecha: "2026-10-04" }).result;
  assert.deepEqual([conf.factura, conf.unidades], ["F-5521", 34]);
  compra = s.ok("bootstrap").data.compras.find(x => x.id === c.id);
  assert.deepEqual([compra.esOc, compra.factura, compra.oc, compra.fecha, compra.fechaOc, compra.porPagar], [false, "F-5521", "AS-7781", "2026-10-04", "2026-10-02", 0]);
  assert.deepEqual([tin().disponible, tin().transito], [10, 0]);
  assert.match(errorDe(s.call("confirmarFacturaOc", { id: c.id, factura: "F-1", fecha: "2026-10-04" })), /ya tiene factura/);
  s.ok("crearVenta", { fecha: "2026-10-05", medioPago: "efectivo", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }] });
  assert.equal(tin().disponible, 8);
});

test("venta: sale del inventario, calcula ganancia real y comisión TUU, y acumula en su factura", () => {
  const s = createServer();
  const { prods } = conInventario(s);

  // Validaciones
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-05", lineas: [] })), /al menos un producto/);
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 11 }] })), /Stock insuficiente de .*Mini Tin.*quedan 10/);
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.deck.id, cantidad: 1 }] })), /no hay unidades/);
  assert.equal(s.ok("bootstrap").data.clientes.length, 0, "un error no deja clientes creados");

  // Cliente general, Tienda por defecto, precio de venta del producto, débito con comisión 0,77% + $65
  const v = s.ok("crearVenta", { fecha: "2026-10-05", medioPago: "debito", boleta: "1234",
    lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }, { productoId: prods.binderEng.id, cantidad: 1, precio: 39990 }] }).result;
  assert.equal(v.id, "OC-0001");
  const data = s.ok("bootstrap").data;
  const venta = data.ventas.find(x => x.id === v.id);
  assert.deepEqual([venta.cliente, venta.canal, venta.boleta, venta.total, venta.estadoPago], ["Cliente general", "Tienda", "1234", 2 * 18000 + 39990, "pagada"]);
  assert.equal(venta.comision, 774, "0,77% + $65 = 650, + IVA 124");
  assert.equal(venta.descuento, 4000, "descuento por producto: 43.990 → 39.990");
  const tin = data.lotes.find(l => l.productoId === prods.miniTin.id);
  assert.equal(Math.round(venta.lineas.find(l => l.productoId === prods.miniTin.id).gananciaUnidad), Math.round(18000 / 1.19 - tin.costo), "ganancia con el costo real del lote (con despacho)");
  assert.equal(Math.round(venta.gananciaNeta), Math.round(venta.ganancia - venta.comision));

  // Inventario y factura de compra
  assert.deepEqual([tin.vendidas, tin.disponible], [2, 8]);
  assert.deepEqual(tin.unidadesVendidas.map(u => u.oc), ["OC-0001", "OC-0001"]);
  const compra = data.compras[0];
  assert.deepEqual([compra.vendidas, compra.unidades, compra.estadoVenta, compra.ventasAcumuladas], [3, 40, "vendiendo", 75990]);
  assert.equal(Math.round(compra.gananciaAcumulada), Math.round(venta.ganancia));

  // Efectivo: sin comisión. Vender todo deja la factura "vendida completa"
  const resto = [[prods.miniTin.id, 8], [prods.binderEng.id, 23], [prods.binderEsp.id, 6]].map(([id, n]) => ({ productoId: id, cantidad: n }));
  const v2 = s.ok("crearVenta", { fecha: "2026-10-06", medioPago: "efectivo", cliente: "juan perez", canal: "Evento", evento: "Torneo martes", lineas: resto }).result;
  assert.equal(v2.comision, 0);
  const d2 = s.ok("bootstrap").data;
  assert.equal(d2.compras[0].estadoVenta, "vendida");
  assert.equal(d2.clientes[0].nombre, "Juan Perez", "el cliente escrito se crea");
  assert.equal(d2.clientes[0].compras, 1);

  // No se puede anular la factura con ventas; anular la venta devuelve el stock
  assert.match(errorDe(s.call("anularCompra", { id: compra.id })), /tiene productos vendidos/);
  s.ok("anularVenta", { id: v2.id });
  assert.equal(lote(s, prods.miniTin.id)[0].disponible, 8);
  assert.equal(s.ok("bootstrap").data.compras[0].estadoVenta, "vendiendo");
});

test("quitar un producto de una factura: sale del inventario, reparte el despacho y si era el último borra la factura", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const compra = s.ok("bootstrap").data.compras[0];
  const despacho = compra.despacho;
  const tin = lote(s, prods.miniTin.id)[0];
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("quitarLineaCompra", { id: tin.id }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl");

  // Con ventas no se puede: primero se anulan
  const v = s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  assert.match(errorDe(s.call("quitarLineaCompra", { id: tin.id })), /tiene ventas \(OC-0001\)/);
  s.ok("anularVenta", { id: v.id });
  s.ok("quitarLineaCompra", { id: tin.id });
  let data = s.ok("bootstrap").data;
  assert.equal(data.lotes.filter(l => l.productoId === prods.miniTin.id).length, 0);
  const c = data.compras[0];
  assert.equal(c.lineas.length, 2);
  assert.equal(Math.round(c.lineas.reduce((t, l) => t + l.despacho, 0)), despacho, "el despacho completo queda en las líneas que quedan");

  // Quitar las otras dos borra la factura
  c.lineas.forEach(l => s.ok("quitarLineaCompra", { id: l.id }));
  data = s.ok("bootstrap").data;
  assert.deepEqual([data.compras.length, data.lotes.length], [0, 0]);
});

test("toma de inventario: foto de lo esperado, marcas por unidad, sobrantes y cierre con ajustes", () => {
  const s = createServer();
  const { prods } = conInventario(s);   // Binder ENG 24, Binder ESP 6, Mini Tin 10
  s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }] });
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });

  // El operador inicia y cuenta; solo puede haber una abierta
  s.as("socio@gsprime.cl");
  const toma = s.ok("iniciarToma", { notas: "Conteo de octubre" }).result;
  assert.equal(toma.id, "TOM-0001");
  assert.match(errorDe(s.call("iniciarToma", {})), /Ya hay una toma abierta/);
  let t = s.ok("bootstrap").data.tomas[0];
  const linea = (prodId) => t.lineas.find(l => l.productoId === prodId && l.loteId);
  assert.deepEqual([linea(prods.miniTin.id).esperado, linea(prods.miniTin.id).marcas], [8, "--------"]);
  assert.equal(t.diferencias.esperado, 38);

  // Encontradas: todo el Binder ENG, 5 de 6 ESP y 7 de 8 Mini Tin; 2 Mini Tin de más y 1 Deck que no debía haber
  const lineas = [
    { id: linea(prods.binderEng.id).id, marcas: "x".repeat(24) },
    { id: linea(prods.binderEsp.id).id, marcas: "xxx-xx" },
    { id: linea(prods.miniTin.id).id, marcas: "xxxxxxx-" },
  ];
  assert.match(errorDe(s.call("guardarToma", { id: toma.id, lineas: [{ id: lineas[1].id, marcas: "xx" }] })), /Marcas inválidas/);
  s.ok("guardarToma", { id: toma.id, lineas, sobrantes: [{ productoId: prods.miniTin.id, cantidad: 2 }, { productoId: prods.deck.id, cantidad: 1 }] });
  t = s.ok("bootstrap").data.tomas[0];
  assert.deepEqual([t.diferencias.esperado, t.diferencias.encontrado], [38, 36 + 3]);
  assert.deepEqual(t.diferencias.faltantes.map(f => [f.productoId, f.cantidad]), [[prods.binderEsp.id, 1], [prods.miniTin.id, 1]]);

  // Cerrar es del administrador
  assert.equal(s.call("cerrarToma", { id: toma.id, aplicarFaltantes: true, aplicarSobrantes: true }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl");
  const costoTin = lote(s, prods.miniTin.id)[0].costo;
  const r = s.ok("cerrarToma", { id: toma.id, aplicarFaltantes: true, aplicarSobrantes: true }).result;
  assert.deepEqual(r.aplicado, { faltantes: 2, sobrantes: 3, omitidos: 0 });
  const d = s.ok("bootstrap").data;
  assert.equal(d.tomas[0].estado, "cerrada");
  const tin = d.lotes.filter(l => l.productoId === prods.miniTin.id);
  const ajuste = tin.find(l => l.factura === "Ajuste TOM-0001");
  const original = tin.find(l => l !== ajuste);
  assert.deepEqual([original.disponible, ajuste.disponible], [7, 2], "faltante como pérdida y sobrante como lote de ajuste");
  assert.equal(Math.round(ajuste.costo), Math.round(costoTin), "el sobrante entra al último costo");
  assert.equal(d.compras.length, 1, "el ajuste no aparece como factura");
  assert.equal(d.lotes.find(l => l.productoId === prods.deck.id).costo, 15876.5, "sin lotes: costo de su preventa");
  assert.match(errorDe(s.call("guardarToma", { id: toma.id, lineas: [] })), /ya está cerrada/);
});

test("editar factura: separar el despacho que venía incluido en los precios (como la 46056) y corregir costos vendidos", () => {
  const s = createServer();
  const { pv: p } = preventa30th(s);
  // Como quedó tras la migración: precios con el despacho ya prorrateado y despacho 0
  s.ok("guardarPreventa", { id: p.binderEng.id, proveedorId: asmodee(s).id, productoId: p.binderEng.productoId, lanzamiento: "2026-10-30", solicitado: 12, costoNeto: 12592.5 });
  s.ok("guardarPreventa", { id: p.binderEsp.id, proveedorId: asmodee(s).id, productoId: p.binderEsp.productoId, lanzamiento: "2026-10-30", solicitado: 6, costoNeto: 12592.5 });
  s.ok("registrarAsignacion", { lineas: [{ id: p.binderEng.id, asignado: 12 }, { id: p.binderEsp.id, asignado: 6 }] });
  const c = s.ok("crearCompra", { preventas: [p.binderEng.id, p.binderEsp.id], factura: "46056", fecha: "2026-06-16", despacho: 0 }).result;
  let d = s.ok("bootstrap").data;
  const lotes = d.lotes.filter(l => l.compraId === c.id);
  s.ok("crearVenta", { fecha: "2026-06-20", lineas: [{ productoId: p.binderEng.productoId, cantidad: 2 }] });
  const totalAntes = d.compras[0].total;

  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("editarCompra", { id: c.id, despacho: 15000, lineas: [] }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl");
  s.ok("editarCompra", { id: c.id, despacho: 15000, lineas: lotes.map(l => ({ id: l.id, costoNeto: 11759 })) });
  d = s.ok("bootstrap").data;
  const cp = d.compras.find(x => x.id === c.id);
  assert.deepEqual([cp.despacho, Math.round(cp.neto), Math.round(cp.iva), Math.round(cp.total)], [15000, 226662, 43066, 269728], "igual que el PDF");
  assert.ok(Math.abs(cp.total - totalAntes) < 5, "el total prácticamente no cambia (redondeo de los precios migrados)");
  const eng = d.lotes.find(l => l.id === lotes[0].id);
  assert.deepEqual([eng.costoNeto, Math.round(eng.despacho)], [11759, 10000], "despacho prorrateado por $: 12 de 18 unidades");
  const venta = d.ventas[0];
  assert.equal(Math.round(venta.lineas[0].costo * 100) / 100, Math.round(eng.costo * 100) / 100, "la venta ya hecha toma el costo corregido");
  assert.match(errorDe(s.call("editarCompra", { id: c.id, despacho: -1, lineas: [] })), /despacho/);
});

test("editar factura: corregir la cantidad de un producto (23 → 25) deja las unidades de más disponibles", () => {
  const s = createServer();
  const { prods } = conInventario(s);   // Binder ENG 24, Binder ESP 6, Mini Tin 10 (despacho $15.000)
  s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.binderEsp.id, cantidad: 4 }] });
  let d = s.ok("bootstrap").data;
  const compra = d.compras[0];
  const esp = d.lotes.find(l => l.productoId === prods.binderEsp.id);
  const lineas = (cant) => compra.lineas.map(l => ({ id: l.id, costoNeto: l.costoNeto, cantidad: l.id === esp.id ? cant : l.cantidad }));
  assert.match(errorDe(s.call("editarCompra", { id: compra.id, despacho: compra.despacho, lineas: lineas(3) })), /ya salieron 4/);
  s.ok("editarCompra", { id: compra.id, despacho: compra.despacho, lineas: lineas(8) });
  d = s.ok("bootstrap").data;
  const lote = d.lotes.find(l => l.id === esp.id);
  assert.deepEqual([lote.cantidad, lote.vendidas, lote.disponible], [8, 4, 4]);
  const cp = d.compras[0];
  assert.equal(Math.round(cp.neto - cp.despacho), Math.round(compra.neto - compra.despacho + 2 * esp.costoNeto), "el neto suma las 2 unidades");
  const totalDesp = d.lotes.filter(l => l.compraId === compra.id).reduce((t, l) => t + l.despacho, 0);
  assert.ok(Math.abs(totalDesp - 15000) < 0.01, "el despacho se vuelve a repartir completo");
  assert.equal(Math.round(d.ventas[0].lineas[0].costo * 100) / 100, Math.round(lote.costo * 100) / 100, "la venta toma el costo nuevo");
});

test("editar venta: el total que pagó el cliente queda con una línea de ajuste, su motivo y la comisión", () => {
  const s = createServer();
  const v = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ categoria: "Otro", descripcion: "OC original OC004", monto: 84280 }] }).result;
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: "2026-07-01", total: 85000, comision: 720 })), /motivo del ajuste/);
  s.ok("editarVenta", { id: v.id, fecha: "2026-07-01", boleta: "", notas: "Migrada", total: 85000, comision: 720, motivo: "La caja registró el monto con la comisión descontada" });
  const venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual([venta.total, venta.comision, venta.estadoPago, venta.saldo], [85000, 720, "pagada", 0]);
  const aj = venta.lineas.find(l => l.categoria === "Ajuste");
  assert.deepEqual([aj.precio, aj.descripcion], [720, "La caja registró el monto con la comisión descontada"]);
  assert.match(venta.notas, /^Migrada · \d{4}-\d{2}-\d{2}: total ajustado 84280 → 85000 \(La caja registró/);
  // Mismo total: no agrega nada
  s.ok("editarVenta", { id: v.id, fecha: "2026-07-01", boleta: "", notas: venta.notas, total: 85000, comision: 720 });
  assert.equal(s.ok("bootstrap").data.ventas.find(x => x.id === v.id).lineas.length, 2);
});

test("ventas sin OC: singles, torneos, bazar… con su propio correlativo; las existentes se separan", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const monto = (categoria, m) => s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ categoria: categoria, descripcion: "x", monto: m }] }).result.id;
  assert.equal(monto("Singles", 5000), "SGL-0001");
  assert.equal(monto("Torneo", 3000), "TOR-0001");
  assert.equal(monto("Singles", 2000), "SGL-0002");
  assert.equal(monto("Otro", 1000), "OC-0001", "Otro sigue como OC");
  assert.equal(s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result.id, "OC-0002");
  // Ventas antiguas de singles/torneos con N° de OC (y sus abonos y referencias) pasan a su correlativo
  const v = s.ok("crearVenta", { fecha: "2026-09-01", cliente: "Ana", pagada: false, abono: 0, lineas: [{ categoria: "Bazar", descripcion: "y", monto: 4000 }] }).result;
  s.run(`Db.update("Ventas", "${v.id}", { id: "OC-0090" });
    Db.all("Ventas_Lineas").filter(l => l.ventaId === "${v.id}").forEach(l => Db.update("Ventas_Lineas", l.id, { ventaId: "OC-0090" }));`);
  s.ok("registrarCobro", { ventaId: "OC-0090", fecha: "2026-09-02", monto: 1000, medioPago: "efectivo" });
  const mig = JSON.parse(s.run(`JSON.stringify(Ventas.separarSinOc({ email: "admin@gsprime.cl" }))`));
  assert.deepEqual(mig, { "OC-0090": "BAZ-0002" });   // BAZ-0001 lo usó al crearse
  const venta = s.ok("bootstrap").data.ventas.find(x => x.id === "BAZ-0002");
  assert.deepEqual([venta.total, venta.cobros.length, venta.saldo], [4000, 1, 3000]);
  // La OC "Otro" queda como OC
  assert.ok(s.ok("bootstrap").data.ventas.some(x => x.id === "OC-0001"));
});

test("editar venta: N°, cliente, canal, medio de pago y precios; el N° libre se respeta", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }] }).result;   // OC-0001, 2 × 18.000
  const linea = s.ok("bootstrap").data.ventas.find(x => x.id === v.id).lineas[0];
  s.ok("crearVenta", { fecha: "2026-07-02", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] });                   // OC-0002
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: "2026-07-01", numero: "OC-0002" })), /ya lo usa otra venta/);
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: "2026-07-01", numero: "abc" })), /no es válido/);
  const r = s.ok("editarVenta", { id: v.id, fecha: "2026-07-01", numero: "286", cliente: "Vicente", canal: "Evento", evento: "Liga", medioPago: "transferencia",
    lineas: [{ id: linea.id, precio: 17000 }] }).result;
  assert.equal(r.id, "OC-0286");
  const d = s.ok("bootstrap").data;
  const e = d.ventas.find(x => x.id === "OC-0286");
  assert.deepEqual([e.cliente, e.canal, e.evento, e.medioPago, e.total, e.estadoPago], ["Vicente", "Evento", "Liga", "transferencia", 34000, "pagada"]);
  assert.ok(!d.ventas.some(x => x.id === v.id));
  assert.equal(s.ok("crearVenta", { fecha: "2026-07-03", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result.id, "OC-0287", "el correlativo sigue después del N° usado");
});

test("reclasificar una venta sin productos: a otro concepto o a Finanzas", () => {
  const s = createServer();
  conInventario(s);
  const v1 = s.ok("crearVenta", { fecha: "2025-06-13", medioPago: "debito", lineas: [{ categoria: "Otro", descripcion: "OC original OC389", monto: 1000 }] }).result;
  const v2 = s.ok("crearVenta", { fecha: "2025-06-14", lineas: [{ categoria: "Otro", descripcion: "Cartas", monto: 8000 }] }).result;
  // Compra de prueba: no fue una venta → Finanzas
  const r1 = s.ok("reclasificarVenta", { id: v1.id, destino: "finanzas", motivo: "Compra de prueba en la app" }).result;
  let d = s.ok("bootstrap").data;
  assert.equal(d.ventas.find(x => x.id === v1.id).anulada, true);
  const mov = d.movimientos.find(m => m.id === r1.nuevo);
  assert.deepEqual([mov.tipo, mov.categoria, mov.monto, mov.cuenta, mov.referencia, mov.fecha], ["ingreso", "otro_ingreso", 1000, "tuu", "Antes " + v1.id, "2025-06-13"]);
  // Devolución del SII que entró como venta: va a Finanzas con su categoría
  const sii = s.ok("crearVenta", { fecha: "2026-05-14", lineas: [{ categoria: "Otro", descripcion: "SII", monto: 986 }] }).result;
  const r3 = s.ok("reclasificarVenta", { id: sii.id, destino: "finanzas", categoriaMov: "devolucion_sii", motivo: "Devolución de impuestos" }).result;
  assert.equal(s.ok("bootstrap").data.movimientos.find(m => m.id === r3.nuevo).categoria, "devolucion_sii");
  // Otra: eran singles → sale de las OC
  const r2 = s.ok("reclasificarVenta", { id: v2.id, destino: "Singles" }).result;
  assert.equal(r2.nuevo, "SGL-0001");
  d = s.ok("bootstrap").data;
  assert.equal(d.ventas.find(x => x.id === "SGL-0001").lineas[0].categoria, "Singles");
  // Con productos del inventario no se puede
  const v3 = s.ok("crearVenta", { fecha: "2026-10-05", lineas: [{ productoId: d.productos[0].id, cantidad: 1 }] });
  assert.match(errorDe(s.call("reclasificarVenta", { id: v3.result.id, destino: "Singles" })), /productos del inventario/);
});

test("pagos de facturas: registrar en partes, anular y estado de pago", () => {
  const s = createServer();
  const { pv: pp } = preventa30th(s);
  s.ok("registrarAsignacion", { lineas: [{ id: pp.binderEng.id, asignado: 24 }, { id: pp.binderEsp.id, asignado: 6 }, { id: pp.miniTin.id, asignado: 10 }] });
  s.ok("crearCompra", { preventas: [pp.binderEng.id, pp.binderEsp.id], factura: "30th2", fecha: "2026-10-02" });
  s.ok("crearCompra", { preventas: [pp.miniTin.id], factura: "30th3", fecha: "2026-10-03" });   // otra factura, para reenlazar
  let c = s.ok("bootstrap").data.compras.find(x => x.factura === "30th2");
  assert.deepEqual([c.pagado, c.porPagar], [0, Math.round(c.total)]);
  assert.match(errorDe(s.call("registrarPagoCompra", { compraId: c.id, fecha: "2026-10-10", monto: Math.round(c.total) + 10 })), /no puede ser mayor/);
  const p1 = s.ok("registrarPagoCompra", { compraId: c.id, fecha: "2026-10-10", monto: 100000, cuenta: "banco" }).result;
  s.ok("registrarPagoCompra", { compraId: c.id, fecha: "2026-10-20", monto: Math.round(c.total) - 100000 });
  let d = s.ok("bootstrap").data;
  c = d.compras.find(x => x.id === c.id);
  assert.deepEqual([c.pagos.length, c.porPagar], [2, 0]);
  assert.ok(d.pagosFacturas.some(x => x.id === p1.id && x.cuenta === "banco"), "llega a Finanzas");
  // Reenlazar a otra factura: la primera vuelve a quedar por pagar
  const otra = d.compras.find(x => x.id !== c.id);
  s.ok("reenlazarPagoCompra", { origen: "manual", id: p1.id, compraId: otra.id });
  d = s.ok("bootstrap").data;
  assert.deepEqual([d.compras.find(x => x.id === c.id).porPagar, d.compras.find(x => x.id === otra.id).pagado], [100000, 100000]);
  assert.match(errorDe(s.call("reenlazarPagoCompra", { origen: "manual", id: p1.id, compraId: "CP-9999" })), /no existe/);
  s.ok("reenlazarPagoCompra", { origen: "manual", id: p1.id, compraId: c.id });
  s.ok("anularPagoCompra", { id: p1.id });
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c.id).porPagar, 100000);
  s.ok("guardarUsuario", { email: "vista@gsprime.cl", nombre: "Vista", rol: "lectura" });
  assert.equal(s.as("vista@gsprime.cl").call("registrarPagoCompra", { compraId: c.id, fecha: "2026-10-10", monto: 1 }).code, "SIN_PERMISO");
});

test("editar venta: lo pagado al vender deja deuda (con cliente) y se salda con abonos", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }] }).result;   // 36.000 pagada
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: "2026-07-01", abono: 10000 })), /necesita un cliente/);
  s.ok("editarVenta", { id: v.id, fecha: "2026-07-01", abono: 10000, cliente: "Vicente" });
  let e = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual([e.estadoPago, e.saldo, e.cliente], ["abonada", 26000, "Vicente"]);
  s.ok("registrarCobro", { ventaId: v.id, fecha: "2026-07-05", monto: 26000, medioPago: "efectivo" });
  e = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.equal(e.estadoPago, "pagada");
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: "2026-07-01", abono: 20000 })), /no puede ser mayor a 10000/);
});

test("abono de un cliente desde Cuentas por cobrar: a una venta o repartido desde la más antigua", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v1 = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;   // 18.000
  const v2 = s.ok("crearVenta", { fecha: "2026-07-03", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  s.ok("editarVenta", { id: v1.id, fecha: "2026-07-01", abono: 6000, cliente: "Vicente" });   // debe 12.000
  s.ok("editarVenta", { id: v2.id, fecha: "2026-07-03", abono: 0, cliente: "Vicente" });      // debe 18.000
  const cli = s.ok("bootstrap").data.clientes.find(c => c.nombre === "Vicente");
  assert.match(errorDe(s.call("abonarCliente", { clienteId: cli.id, fecha: "2026-07-10", monto: 40000 })), /no puede ser mayor a 30000/);
  // Repartido: paga primero la más antigua y lo que sobra va a la siguiente.
  const r = s.ok("abonarCliente", { clienteId: cli.id, fecha: "2026-07-10", monto: 15000, medioPago: "efectivo" }).result;
  assert.deepEqual(r.abonos, [{ ventaId: v1.id, monto: 12000, pagada: true }, { ventaId: v2.id, monto: 3000, pagada: false }]);
  assert.equal(r.debe, 15000);
  // A una venta elegida, con tope en su saldo.
  assert.match(errorDe(s.call("abonarCliente", { clienteId: cli.id, ventaId: v1.id, fecha: "2026-07-11", monto: 1 })), /no tiene saldo/);
  s.ok("abonarCliente", { clienteId: cli.id, ventaId: v2.id, fecha: "2026-07-11", monto: 15000 });
  const d = s.ok("bootstrap").data;
  assert.deepEqual([v1.id, v2.id].map(id => d.ventas.find(v => v.id === id).estadoPago), ["pagada", "pagada"]);
});

test("agregar un producto que faltó en una factura: preventa recibida, lote y despacho repartido", () => {
  const s = createServer();
  const { prods } = conInventario(s);   // factura con despacho $15.000
  let d = s.ok("bootstrap").data;
  const c = d.compras[0];
  const r = s.ok("agregarLineaCompra", { compraId: c.id, producto: "Pokemon TCG Journey Together - Booster Bundle ENG", cantidad: 3, costoNeto: 19500, pvp: 32990 }).result;
  d = s.ok("bootstrap").data;
  const cp = d.compras.find(x => x.id === c.id);
  assert.equal(cp.lineas.length, c.lineas.length + 1);
  const lote = d.lotes.find(l => l.id === r.lote);
  assert.deepEqual([lote.cantidad, lote.disponible, lote.costoNeto, lote.producto], [3, 3, 19500, "Journey Together – Booster Bundle · ENG"]);
  assert.ok(lote.despacho > 0, "le toca parte del despacho");
  assert.ok(Math.abs(cp.lineas.reduce((t, l) => t + l.despacho, 0) - 15000) < 0.01);
  const pv = d.preventas.find(x => x.id === r.preventa);
  assert.deepEqual([pv.estado, pv.asignado, pv.proveedorId], ["recibida", 3, cp.proveedorId]);
  // Producto existente por ID
  s.ok("agregarLineaCompra", { compraId: c.id, productoId: prods.miniTin.id, cantidad: 1, costoNeto: 8000 });
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c.id).lineas.length, c.lineas.length + 2);
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("agregarLineaCompra", { compraId: c.id, productoId: prods.miniTin.id, cantidad: 1, costoNeto: 1 }).code, "SIN_PERMISO");
});

test("venta en varios lotes (FIFO) y cuenta por cobrar con abonos", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  // Segundo lote de Mini Tin con otro costo
  const pv2 = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, productoId: prods.miniTin.id, lanzamiento: "2026-11-01", solicitado: 5, costoNeto: 9000 }).result;
  s.ok("registrarAsignacion", { lineas: [{ id: pv2.id, asignado: 5 }] });
  s.ok("crearCompra", { preventas: [pv2.id], factura: "TIN-2", fecha: "2026-11-01", despacho: 0 });

  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-11-05", pagada: false, abono: 0, lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] })), /necesita un cliente/);
  const v = s.ok("crearVenta", { fecha: "2026-11-05", medioPago: "transferencia", cliente: "Ana", pagada: false, abono: 50000,
    lineas: [{ productoId: prods.miniTin.id, cantidad: 12 }] }).result;
  const venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual(venta.lineas.map(l => l.cantidad), [10, 2], "primero el lote más antiguo");
  assert.deepEqual([venta.total, venta.cobrado, venta.saldo, venta.estadoPago], [216000, 50000, 166000, "abonada"]);
  assert.equal(venta.lineas[1].costo, 9000);

  assert.match(errorDe(s.call("registrarCobro", { ventaId: v.id, fecha: "2026-11-06", monto: 200000 })), /no puede ser mayor a 166000/);
  s.ok("registrarCobro", { ventaId: v.id, fecha: "2026-11-06", monto: 166000 });
  const pagada = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual([pagada.saldo, pagada.estadoPago], [0, "pagada"]);
  assert.match(errorDe(s.call("registrarCobro", { ventaId: v.id, fecha: "2026-11-07", monto: 1 })), /ya está pagada/);
  assert.equal(s.ok("bootstrap").data.clientes[0].deuda, 0);
});

test("venta desde un lote elegido en Inventario: sale de ese lote aunque haya uno más antiguo", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const pv2 = s.ok("guardarPreventa", { proveedorId: asmodee(s).id, productoId: prods.miniTin.id, lanzamiento: "2026-11-01", solicitado: 5, costoNeto: 9000 }).result;
  s.ok("registrarAsignacion", { lineas: [{ id: pv2.id, asignado: 5 }] });
  s.ok("crearCompra", { preventas: [pv2.id], factura: "TIN-2", fecha: "2026-11-01", despacho: 0 });
  const nuevo = lote(s, prods.miniTin.id).find(l => l.factura === "TIN-2");
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-11-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 6, loteId: nuevo.id }] })), /en ese lote: quedan 5/);
  const v = s.ok("crearVenta", { fecha: "2026-11-05", lineas: [{ productoId: prods.miniTin.id, cantidad: 2, loteId: nuevo.id }, { productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  const venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual(venta.lineas.map(l => [l.loteId === nuevo.id, l.cantidad]), [[true, 2], [false, 1]], "2 del lote elegido y 1 por FIFO del más antiguo");
  assert.equal(lote(s, prods.miniTin.id).find(l => l.id === nuevo.id).disponible, 3);
});

test("respaldos: activador diario, respaldo antes de instalar con datos y se guardan los de los últimos 7 días", () => {
  const s = createServer();
  assert.deepEqual(JSON.parse(JSON.stringify(s.fake.state.triggers.map(t => [t.fn, t.hour]))), [["respaldoDiario", 3]], "instalar programa el respaldo de las 3 a. m.");
  const copias = () => Object.values(s.fake.state.files).filter(f => f.copyOf && !f.trashed);
  assert.equal(copias().length, 0, "planilla vacía: no hace falta respaldar");

  preventa30th(s);
  s.run("instalar()");
  assert.equal(s.fake.state.triggers.length, 1, "no duplica el activador");
  assert.equal(copias().length, 1);
  assert.match(copias()[0].name, /GS Prime ERP · Base de datos · respaldo .* · antes de instalar v\d+\.\d+\.\d+/);
  const carpeta = s.fake.state.folders[copias()[0].folder];
  assert.deepEqual(JSON.parse(JSON.stringify([carpeta.name, carpeta.parent])), ["GS Prime ERP · Respaldos", "fld-root"], "junto a la planilla");

  // Diario: uno por día aunque se llame dos veces
  s.run("respaldoDiario()");
  s.run("respaldoDiario()");
  assert.equal(copias().filter(f => /· diario$/.test(f.name)).length, 1);
  // Solo los de los últimos 7 días (de cualquier tipo): los viejos van a la papelera
  const dia = 24 * 3600 * 1000;
  for (let i = 0; i < 12; i++) s.fake.state.files["viejo-" + i] = { folder: copias()[0].folder, name: "x · " + (i % 2 ? "diario" : "manual"), copyOf: "fake-spreadsheet", created: new Date(Date.now() - (i + 1) * dia - 3600 * 1000).toISOString() };
  s.run("respaldoDiario()");
  assert.equal(Object.keys(s.fake.state.files).filter(k => /^viejo-/.test(k) && !s.fake.state.files[k].trashed).length, 6, "quedan los de los últimos 7 días");

  // Manual (solo administrador) y listado
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("crearRespaldo", {}).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("crearRespaldo", {});
  const estado = s.ok("respaldos").data;
  assert.equal(estado.programado, true);
  assert.ok(estado.respaldos.some(r => /· manual$/.test(r.nombre)));
  assert.match(estado.respaldos[0].url, /^https:\/\/docs\.google\.com\/spreadsheets\/d\//);
});

test("exportar datos para la demo: un JSON con todas las hojas que se puede volver a cargar igual", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  s.ok("crearVenta", { fecha: "2026-10-05", cliente: "Ana Rojas", medioPago: "debito", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }] });
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("exportarDemo").code, "SIN_PERMISO");
  s.as("admin@gsprime.cl");
  s.run("PropertiesService.getScriptProperties().setProperty('CARPETA_IMAGENES', 'abc')");

  s.ok("exportarDemo");
  const r = s.ok("exportarDemo").data;
  assert.match(r.url, /^https:\/\/drive\.google\.com\/uc\?export=download&id=/);
  const archivos = Object.values(s.fake.state.files).filter(f => /datos para demo/.test(f.name));
  assert.equal(archivos.filter(f => !f.trashed).length, 1, "solo queda la exportación más reciente");
  assert.ok(!s.ok("respaldos").data.respaldos.some(x => /\.json$/.test(x.nombre)), "no aparece en la lista de respaldos");

  const datos = JSON.parse(archivos.find(f => !f.trashed).content);
  const hoja = (n) => datos.hojas.find(h => h.nombre === n);
  assert.equal(hoja("Ventas").values.length, 2);
  const fecha = hoja("Compras").values[0].indexOf("fecha");
  assert.equal(hoja("Compras").values[1][fecha], "2026-10-02", "las fechas salen como texto");
  assert.equal(datos.props.CARPETA_IMAGENES, undefined, "sin las carpetas de Drive");

  // Cargado en otro simulador queda igual
  const s2 = createServer({ state: { sheets: datos.hojas.map(h => ({ name: h.nombre, values: h.values, formats: h.formatos, maxRows: 1000 })), props: datos.props } });
  const a = s.ok("bootstrap").data;
  const b = s2.ok("bootstrap").data;
  for (const k of ["compras", "lotes", "ventas", "clientes", "preventas"]) assert.deepEqual(b[k], a[k], k);
  const venta = s2.ok("crearVenta", { fecha: "2026-10-06", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  assert.equal(venta.id, "OC-0002", "los correlativos siguen donde iban");
});

test("migración: el tipo 'Binder / Colección' pasa a 'Binder Colección' en los productos existentes", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  s.run(`Db.update("Productos", "${prods.binderEng.id}", { tipo: "Binder / Colección" });
    Db.vaciar("Migraciones");`);
  s.run("instalar()");
  assert.equal(s.ok("bootstrap").data.productos.find(p => p.id === prods.binderEng.id).tipo, "Binder Colección");
});

test("migración: 'Accesorio' pasa a 'Accesorios' y 'Tin'/'Mini Tin' se unen en 'Tin / Mini Tin'", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  s.run(`Db.update("Productos", "${prods.miniTin.id}", { tipo: "Mini Tin" });
    Db.update("Productos", "${prods.binderEng.id}", { tipo: "Tin" });
    Db.update("Productos", "${prods.binderEsp.id}", { tipo: "Accesorio" });
    Db.vaciar("Migraciones");`);
  s.run("instalar()");
  const tipo = (id) => s.ok("bootstrap").data.productos.find(p => p.id === id).tipo;
  assert.deepEqual([tipo(prods.miniTin.id), tipo(prods.binderEng.id), tipo(prods.binderEsp.id)], ["Tin / Mini Tin", "Tin / Mini Tin", "Accesorios"]);
  // Orden alfabético con "Otro" al final, e interpretación de nombres nuevos
  const tipos = Object.keys(s.ok("bootstrap").data.catalogos.tipos);
  assert.equal(tipos.at(-1), "Otro");
  assert.deepEqual(tipos.slice(0, -1), [...tipos.slice(0, -1)].sort((a, b) => a.localeCompare(b)));
  assert.equal(s.run("interpretarNombre_('POKEMON TCG 30TH CELEBRATION MINI TIN ENG').tipo"), "Tin / Mini Tin");
  assert.equal(s.run("interpretarNombre_('POKEMON TCG MEGA EVOLUTION BOX ESP').tipo"), "Box");
  assert.equal(s.run("interpretarNombre_('POKEMON TCG MEWTWO ULTRA PREMIUM COLLECTION ENG').tipo"), "UPC");
  assert.equal(s.run("interpretarNombre_('POKEMON TCG PRISMATIC EVOLUTIONS POSTER COLLECTION ENG').tipo"), "Poster Collection");
  assert.equal(s.run("interpretarNombre_('POKEMON TCG PRISMATIC EVOLUTIONS TECH STICKER COLLECTION ESP').tipo"), "Tech Sticker");
});

test("retirar Migración: los pagos de facturas de la caja diaria pasan a Pagos de facturas y se borran sus hojas", () => {
  const s = createServer();
  conInventario(s);
  const compra = s.ok("bootstrap").data.compras[0];
  const antes = compra.porPagar;
  // Planilla de antes: la hoja Migracion_Caja con dos pagos conciliados y una venta migrada; Migracion vacía.
  s.run(`const ss = Db.ss();
    const h = ss.insertSheet("Migracion_Caja");
    h.getRange(1, 1, 1, 6).setValues([["id", "fila", "fecha", "glosa", "salidas", "migrada"]]);
    h.getRange(2, 1, 3, 6).setValues([
      ["MC-5", 5, "2026-10-03", "Compras", 300000, "Pago ${compra.id}"],
      ["MC-6", 6, "2026-10-04", "Compras", 100000, "Pago ${compra.id}"],
      ["MC-7", 7, "2026-10-05", "Ventas", 0, "OC-0001"]]);
    ss.insertSheet("Migracion").getRange(1, 1, 1, 2).setValues([["id", "fila"]]);
    Db.remove("Migraciones", "2026-11-01-retirar-migracion");`);
  s.run("instalar()");
  const d = s.ok("bootstrap").data;
  const pagos = d.pagosFacturas.filter(x => x.compraId === compra.id);
  assert.deepEqual(pagos.map(x => [x.fecha, x.monto, x.notas]), [["2026-10-03", 300000, "Desde la caja diaria (fila 5)"], ["2026-10-04", 100000, "Desde la caja diaria (fila 6)"]]);
  assert.equal(d.compras.find(c => c.id === compra.id).porPagar, Math.max(0, antes - 400000));
  assert.equal(s.run(`[Db.ss().getSheetByName("Migracion_Caja"), Db.ss().getSheetByName("Migracion")].filter(Boolean).length`), 0, "se borran las hojas de la migración");
  assert.equal(d.app.migracionCerrada, undefined);
});

test("migraciones: corren una sola vez, después de un respaldo, y quedan registradas", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  s.run(`MIGRACIONES.push({ id: "2026-10-01-notas", descripcion: "Marca los productos migrados", fn: () => {
    Db.all("Productos").forEach((p) => Db.update("Productos", p.id, { notas: "migrado" }));
  } })`);
  assert.deepEqual(s.ok("respaldos").data.pendientes.map(m => m.id), ["2026-10-01-notas"]);
  s.run("instalar()");
  const data = s.ok("bootstrap").data;
  assert.equal(data.productos.find(p => p.id === prods.miniTin.id).notas, "migrado");
  const copias = Object.values(s.fake.state.files).filter(f => f.copyOf);
  assert.ok(copias.some(f => /antes de migrar 2026-10-01-notas/.test(f.name)), "respaldo previo a la migración");
  const estado = s.ok("respaldos").data;
  assert.deepEqual([estado.pendientes.length, estado.migraciones.map(m => m.id).filter(id => id === "2026-10-01-notas")], [0, ["2026-10-01-notas"]]);

  // Reinstalar no la vuelve a correr
  s.ok("guardarProducto", { ...data.productos.find(p => p.id === prods.miniTin.id), notas: "editado" });
  s.run("instalar()");
  assert.equal(s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).notas, "editado");
});

/** Muestra con las mismas particularidades del Excel "Stock" real. */
test("ventas por monto y movimientos de Finanzas", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-10-05", medioPago: "efectivo", lineas: [
    { productoId: prods.miniTin.id, cantidad: 1 },
    { categoria: "Singles", descripcion: "Charizard ex", monto: 25000 },
  ] }).result;
  assert.equal(v.total, 43000);
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-05", lineas: [{ categoria: "Cualquiera", monto: 1 }] })), /categoría no es válid/);
  const d = s.ok("bootstrap").data;
  const venta = d.ventas.find(x => x.id === v.id);
  assert.deepEqual(venta.lineas.map(l => [l.porMonto, l.producto]), [[false, venta.lineas[0].producto], [true, "Singles · Charizard ex"]]);
  assert.equal(d.lotes.find(l => l.productoId === prods.miniTin.id).disponible, 9, "la línea por monto no toca el inventario");

  const mv = s.ok("guardarMovimiento", { fecha: "2026-10-06", tipo: "egreso", categoria: "gav", subcategoria: "Arriendo", monto: 300000, cuenta: "banco" }).result;
  assert.equal(mv.id, "MOV-00001");
  assert.match(errorDe(s.call("guardarMovimiento", { fecha: "2026-10-06", tipo: "egreso", categoria: "aporte", monto: 1 })), /categoría no es válid/);
  s.ok("guardarMovimiento", { id: mv.id, fecha: "2026-10-06", tipo: "egreso", categoria: "gav", subcategoria: "Arriendo octubre", monto: 310000, cuenta: "banco" });
  s.ok("anularMovimiento", { id: mv.id });
  const m2 = s.ok("bootstrap").data.movimientos[0];
  assert.deepEqual([m2.monto, m2.subcategoria, m2.anulado, m2.cuentaLabel, m2.categoriaLabel], [310000, "Arriendo octubre", true, "Banco", "GAV"]);

  // Préstamo sin interés de un familiar: necesita quién prestó; la devolución no pasa de lo que se debe.
  assert.match(errorDe(s.call("guardarMovimiento", { fecha: "2026-11-07", tipo: "ingreso", categoria: "prestamo", monto: 500000 })), /quién prestó/);
  s.ok("guardarMovimiento", { fecha: "2026-11-07", tipo: "ingreso", categoria: "prestamo", subcategoria: "Tío Juan", monto: 500000, cuenta: "banco" });
  assert.match(errorDe(s.call("guardarMovimiento", { fecha: "2026-11-08", tipo: "egreso", categoria: "pago_prestamo", subcategoria: "Tía Rosa", monto: 1000 })), /No hay préstamos de "Tía Rosa"/);
  assert.match(errorDe(s.call("guardarMovimiento", { fecha: "2026-11-08", tipo: "egreso", categoria: "pago_prestamo", subcategoria: "tio juan", monto: 600000 })), /se le deben \$500\.000/);
  const dev = s.ok("guardarMovimiento", { fecha: "2026-11-08", tipo: "egreso", categoria: "pago_prestamo", subcategoria: "tio juan", monto: 200000, cuenta: "banco" }).result;
  assert.equal(dev.subcategoria, "Tío Juan", "queda con el mismo nombre del préstamo");
  // Editar la devolución no cuenta la que se está editando.
  s.ok("guardarMovimiento", { id: dev.id, fecha: "2026-11-08", tipo: "egreso", categoria: "pago_prestamo", subcategoria: "Tío Juan", monto: 500000, cuenta: "banco" });
  assert.deepEqual(s.ok("bootstrap").data.movimientos.filter(m => /prestamo/.test(m.categoria)).map(m => m.categoriaLabel).sort(), ["Préstamo recibido", "Préstamos · capital"]);
  // Varios préstamos de una persona: el abono va al elegido o se reparte desde el más antiguo.
  const p1 = s.ok("guardarMovimiento", { fecha: "2026-11-10", tipo: "ingreso", categoria: "prestamo", subcategoria: "Tía Rosa", monto: 100000, cuenta: "banco" }).result;
  const p2 = s.ok("guardarMovimiento", { fecha: "2026-11-20", tipo: "ingreso", categoria: "prestamo", subcategoria: "Tía Rosa", monto: 50000, cuenta: "banco" }).result;
  assert.match(errorDe(s.call("abonarPrestamo", { nombre: "Tía Rosa", prestamoId: p2.id, monto: 60000, fecha: "2026-11-25", cuenta: "banco" })), /no puede ser mayor a 50000/);
  let r = s.ok("abonarPrestamo", { nombre: "tia rosa", prestamoId: p2.id, monto: 20000, fecha: "2026-11-25", cuenta: "banco" }).result;
  assert.deepEqual([r.movimientos.length, r.debe], [1, 130000]);
  assert.equal(s.ok("bootstrap").data.movimientos.find(m => m.id === r.movimientos[0]).referencia, p2.id);
  r = s.ok("abonarPrestamo", { nombre: "Tía Rosa", monto: 120000, fecha: "2026-11-26", cuenta: "caja" }).result;
  assert.deepEqual([r.movimientos.length, r.debe], [2, 10000], "reparte: 100.000 al primero y 20.000 al segundo");
  const det = JSON.parse(JSON.stringify(s.run("Finanzas.detallePrestamos('Tía Rosa')").map(x => [x.id, x.saldo])));
  assert.deepEqual(det, [[p1.id, 0], [p2.id, 10000]]);
  assert.match(errorDe(s.call("abonarPrestamo", { nombre: "Nadie", monto: 1, fecha: "2026-11-26" })), /No hay préstamos por pagar/);
});

test("comprobante en PDF de un pago al SII: subir, ver, reemplazar y quitar", () => {
  const s = createServer();
  const mv = s.ok("guardarMovimiento", { fecha: "2026-10-06", tipo: "egreso", categoria: "sii", subcategoria: "F29 septiembre", monto: 120000, cuenta: "banco" }).result;
  assert.match(errorDe(s.call("comprobanteMovimiento", { id: mv.id, archivo: { mime: "image/png", base64: "AAAA" } })), /PDF/);
  assert.match(errorDe(s.call("verComprobante", { id: mv.id })), /no tiene comprobante/);
  const r = s.ok("comprobanteMovimiento", { id: mv.id, archivo: { mime: "application/pdf", base64: "JVBERi0xLjQK" } });
  const ref = r.data.movimientos.find(m => m.id === mv.id).comprobante;
  assert.match(ref, /^drive:/);
  const v = s.ok("verComprobante", { id: mv.id }).data;
  assert.equal(v.base64, "JVBERi0xLjQK");
  assert.match(v.nombre, /^Comprobante MOV-00001 · Impuestos · F29 septiembre\.pdf$/);
  s.ok("comprobanteMovimiento", { id: mv.id, archivo: { mime: "application/pdf", base64: "JVBERi0xLjcK" } });
  assert.equal(s.ok("verComprobante", { id: mv.id }).data.base64, "JVBERi0xLjcK", "el nuevo reemplaza al anterior");
  s.ok("comprobanteMovimiento", { id: mv.id, quitar: true });
  assert.equal(s.ok("bootstrap").data.movimientos.find(m => m.id === mv.id).comprobante, "");
});

test("PDF de la factura de compra: queda en la carpeta Facturas junto a la planilla, se ve, reemplaza y quita", () => {
  const s = createServer();
  conInventario(s);
  const c = s.ok("bootstrap").data.compras[0];
  assert.match(errorDe(s.call("verPdfCompra", { id: c.id })), /no tiene PDF/);
  assert.match(errorDe(s.call("pdfCompra", { id: c.id, archivo: { mime: "image/png", base64: "AAAA" } })), /PDF/);
  const r = s.ok("pdfCompra", { id: c.id, archivo: { mime: "application/pdf", base64: "JVBERi0xLjQK" } });
  const ref = r.data.compras.find(x => x.id === c.id).pdf;
  assert.match(ref, /^drive:/);
  const st = s.fake.state;
  const archivo = st.files[ref.replace("drive:", "")];
  const carpeta = st.folders[archivo.folder];
  assert.equal(carpeta.name, "Facturas");
  assert.equal(st.folders[carpeta.parent].name, "GSPrime WEB", "dentro de la carpeta de la planilla");
  const v = s.ok("verPdfCompra", { id: c.id }).data;
  assert.equal(v.base64, "JVBERi0xLjQK");
  assert.match(v.nombre, new RegExp("^Factura " + c.factura + " · Asmodee · " + c.fecha + "\\.pdf$"));
  s.ok("pdfCompra", { id: c.id, archivo: { mime: "application/pdf", base64: "JVBERi0xLjcK" } });
  assert.equal(s.ok("verPdfCompra", { id: c.id }).data.base64, "JVBERi0xLjcK");
  assert.equal(archivo.trashed, true, "el anterior va a la papelera");
  s.ok("pdfCompra", { id: c.id, quitar: true });
  assert.equal(s.ok("bootstrap").data.compras.find(x => x.id === c.id).pdf, "");
});

test("salida sin venta (uso interno): rebaja stock al costo del lote, sin OC, y se anula", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const antes = s.ok("bootstrap").data;
  assert.match(errorDe(s.call("registrarSalida", { productoId: prods.miniTin.id, cantidad: 11, motivo: "interno", fecha: "2026-10-05" })), /quedan 10/);
  assert.match(errorDe(s.call("registrarSalida", { productoId: prods.miniTin.id, cantidad: 1, motivo: "regalo", fecha: "2026-10-05" })), /motivo/i);
  const r = s.ok("registrarSalida", { productoId: prods.miniTin.id, cantidad: 2, motivo: "interno", fecha: "2026-10-05", notas: "Protectores vitrina" }).result;
  const lt = lote(s, prods.miniTin.id)[0];
  assert.equal(r.costo, Math.round(lt.costo * 2));
  let d = s.ok("bootstrap").data;
  assert.equal(d.ventas.length, antes.ventas.length, "no crea venta ni OC");
  assert.deepEqual(d.salidas.map(x => [x.motivoLabel, x.cantidad, x.notas]), [["Uso interno", 2, "Protectores vitrina"]]);
  assert.equal(d.catalogos.motivosSalida.interno, "Uso interno");
  // No se puede vender lo que salió
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-06", lineas: [{ productoId: prods.miniTin.id, cantidad: 9 }] })), /quedan 8/);
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("anularSalida", { id: r.ids[0] }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("anularSalida", { id: r.ids[0] });
  d = s.ok("bootstrap").data;
  assert.equal(d.salidas.length, 0);
  s.ok("crearVenta", { fecha: "2026-10-06", lineas: [{ productoId: prods.miniTin.id, cantidad: 10 }] });
});

test("editar venta: cambiar un concepto por un producto del inventario (quitar y agregar líneas)", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }, { categoria: "Otro", descripcion: "Diferencia con la caja diaria", monto: 30000 }] }).result;
  let venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  const otro = venta.lineas.find(l => !l.productoId);
  const tin = venta.lineas.find(l => l.productoId);
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: venta.fecha, quitar: [otro.id, tin.id] })), /al menos un producto/);
  assert.match(errorDe(s.call("editarVenta", { id: v.id, fecha: venta.fecha, agregar: [{ productoId: prods.miniTin.id, cantidad: 10 }] })), /quedan 9/);
  // Quitar la diferencia y agregar 1 Binder ENG a $30.000: el total no cambia y sigue pagada
  s.ok("editarVenta", { id: v.id, fecha: venta.fecha, quitar: [otro.id], agregar: [{ productoId: prods.binderEng.id, cantidad: 1, precio: 30000 }] });
  let d = s.ok("bootstrap").data;
  venta = d.ventas.find(x => x.id === v.id);
  assert.deepEqual([venta.total, venta.estadoPago, venta.lineas.length], [v.total, "pagada", 2]);
  assert.ok(venta.lineas.some(l => l.productoId === prods.binderEng.id && l.costo > 0), "con el costo de su lote");
  const disp = (id) => d.lotes.filter(l => l.productoId === id).reduce((t, l) => t + l.disponible, 0);
  assert.equal(disp(prods.binderEng.id), 23);
  // Cambiar el Mini Tin por otro Binder: las unidades del Mini Tin vuelven
  s.ok("editarVenta", { id: v.id, fecha: venta.fecha, quitar: [tin.id], agregar: [{ productoId: prods.binderEsp.id, cantidad: 1, precio: tin.precio }] });
  d = s.ok("bootstrap").data;
  assert.deepEqual([disp(prods.miniTin.id), disp(prods.binderEsp.id), d.ventas.find(x => x.id === v.id).total], [10, 5, v.total]);
  // Una línea de ajuste (ej. "Diferencia con la caja diaria") también se puede quitar
  s.ok("editarVenta", { id: v.id, fecha: venta.fecha, total: v.total + 5000, motivo: "Diferencia con la caja diaria" });
  venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  const aj = venta.lineas.find(l => l.categoria === "Ajuste");
  assert.equal(venta.total, v.total + 5000);
  s.ok("editarVenta", { id: v.id, fecha: venta.fecha, quitar: [aj.id] });
  venta = s.ok("bootstrap").data.ventas.find(x => x.id === v.id);
  assert.deepEqual([venta.total, venta.estadoPago, venta.lineas.some(l => l.categoria === "Ajuste")], [v.total, "pagada", false]);
});

test("anular venta liberando el N°: la anulada pasa a -ANU y el correlativo se reutiliza", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const a = s.ok("crearVenta", { fecha: "2026-07-01", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  const b = s.ok("crearVenta", { fecha: "2026-07-02", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  s.ok("guardarMovimiento", { fecha: "2026-07-02", tipo: "ingreso", categoria: "otro_ingreso", monto: 1000, referencia: b.id });
  assert.match(errorDe(s.call("liberarNumeroVenta", { id: b.id })), /anulada/);
  const r = s.ok("anularVenta", { id: b.id, liberar: true }).result;
  assert.equal(r.id, b.id + "-ANU");
  let d = s.ok("bootstrap").data;
  const anu = d.ventas.find(v => v.id === b.id + "-ANU");
  assert.ok(anu && anu.anulada && anu.lineas.length === 1, "conserva sus líneas");
  assert.equal(d.movimientos[0].referencia, b.id + "-ANU");
  assert.match(errorDe(s.call("liberarNumeroVenta", { id: anu.id })), /ya está liberado/);
  // La próxima venta toma el N° liberado
  const c = s.ok("crearVenta", { fecha: "2026-07-03", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  assert.equal(c.id, b.id);
  // Un N° del medio: queda libre para asignarlo con Editar
  s.ok("anularVenta", { id: a.id });
  s.ok("liberarNumeroVenta", { id: a.id });
  const e = s.ok("crearVenta", { fecha: "2026-07-04", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  assert.notEqual(e.id, a.id);
  assert.equal(s.ok("editarVenta", { id: e.id, fecha: "2026-07-04", numero: a.id }).result.id, a.id);
  // Liberar dos veces el mismo N°: -ANU2
  s.ok("anularVenta", { id: a.id, liberar: true });
  assert.ok(s.ok("bootstrap").data.ventas.some(v => v.id === a.id + "-ANU2"));
});

test("eliminar una venta anulada (duplicado): se borra con sus líneas y abonos", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-07-01", cliente: "Ludi", pagada: false, abono: 1000, lineas: [{ categoria: "Otro", descripcion: "Ludi", monto: 184990 }] }).result;
  s.ok("registrarCobro", { ventaId: v.id, fecha: "2026-07-02", monto: 5000 });
  assert.match(errorDe(s.call("eliminarVenta", { id: v.id })), /Primero anula/);
  s.ok("anularVenta", { id: v.id, liberar: true });
  const anu = v.id + "-ANU";
  s.ok("eliminarVenta", { id: anu });
  const d = s.ok("bootstrap").data;
  assert.ok(!d.ventas.some(x => x.id === anu));
  assert.equal(s.ok("crearVenta", { fecha: "2026-07-03", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result.id, v.id, "el N° queda libre");
});

test("un egreso de Finanzas pasa a ser pago de una factura (y se anula para no contarlo dos veces)", () => {
  const s = createServer();
  conInventario(s);
  const c = s.ok("bootstrap").data.compras[0];
  const m = s.ok("guardarMovimiento", { fecha: "2025-10-30", tipo: "egreso", categoria: "compra", subcategoria: "Stock | Vudu", monto: 477000, cuenta: "banco", referencia: "Caja fila 132" }).result;
  const ing = s.ok("guardarMovimiento", { fecha: "2025-10-30", tipo: "ingreso", categoria: "otro_ingreso", monto: 1000 }).result;
  assert.match(errorDe(s.call("movimientoAPagoFactura", { id: ing.id, compraId: c.id })), /egreso/);
  assert.match(errorDe(s.call("movimientoAPagoFactura", { id: m.id, compraId: "CP-9999" })), /no existe/);
  const r = s.ok("movimientoAPagoFactura", { id: m.id, compraId: c.id }).result;
  const d = s.ok("bootstrap").data;
  const p = d.pagosFacturas.find(x => x.id === r.pago);
  assert.deepEqual([p.compraId, p.fecha, p.monto, p.cuenta], [c.id, "2025-10-30", 477000, "banco"]);
  const mov = d.movimientos.find(x => x.id === m.id);
  assert.ok(mov.anulado && /Pasado a pago de la factura/.test(mov.notas));
  assert.equal(d.compras.find(x => x.id === c.id).porPagar, Math.round(c.total) - 477000);
  assert.match(errorDe(s.call("movimientoAPagoFactura", { id: m.id, compraId: c.id })), /anulado/);
  // Enlace equivocado: al anular ese pago, el egreso vuelve a quedar vigente.
  assert.equal(s.ok("anularPagoCompra", { id: r.pago }).result.restaurado, m.id);
  const d2 = s.ok("bootstrap").data;
  const mov2 = d2.movimientos.find(x => x.id === m.id);
  assert.ok(!mov2.anulado && !/Pasado a pago/.test(mov2.notas));
  assert.equal(d2.compras.find(x => x.id === c.id).porPagar, Math.round(c.total));
});

test("un ingreso de Finanzas pasa a ser abono de una OC con deuda", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const v = s.ok("crearVenta", { fecha: "2026-10-10", cliente: "Pedro", pagada: false, abono: 0, lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }] }).result;
  const deuda = s.ok("bootstrap").data.ventas.find(x => x.id === v.id).saldo;
  assert.ok(deuda > 1000);
  const m = s.ok("guardarMovimiento", { fecha: "2026-10-14", tipo: "ingreso", categoria: "otro_ingreso", subcategoria: "Transferencia Pedro", monto: 1000, cuenta: "banco" }).result;
  const grande = s.ok("guardarMovimiento", { fecha: "2026-10-14", tipo: "ingreso", categoria: "otro_ingreso", monto: deuda + 1 }).result;
  assert.match(errorDe(s.call("movimientoACobroVenta", { id: grande.id, ventaId: v.id })), /debe/);
  const r = s.ok("movimientoACobroVenta", { id: m.id, ventaId: v.id }).result;
  const d = s.ok("bootstrap").data;
  const vv = d.ventas.find(x => x.id === v.id);
  assert.equal(vv.saldo, deuda - 1000);
  const c = vv.cobros.find(x => x.id === r.cobro);
  assert.deepEqual([c.fecha, c.monto, c.medioPago], ["2026-10-14", 1000, "transferencia"]);
  const mov = d.movimientos.find(x => x.id === m.id);
  assert.ok(mov.anulado && /Pasado a abono de/.test(mov.notas));
  assert.match(errorDe(s.call("movimientoACobroVenta", { id: m.id, ventaId: v.id })), /anulado/);
});

test("preventas: varios productos a la vez, todo o nada", () => {
  const s = createServer();
  const prov = asmodee(s).id;
  const antes = s.ok("bootstrap").data.preventas.length;
  const a = { producto: "POKEMON TCG SURGING SPARKS - BOOSTER BOX ENGLISH", proveedorId: prov, lanzamiento: "2030-11-08", solicitado: 20, costoNeto: 120000, pvp: 189990 };
  const b = { producto: "POKEMON TCG SURGING SPARKS - ELITE TRAINER BOX ESP", proveedorId: prov, lanzamiento: "2030-11-08", solicitado: 10, costoNeto: 40000 };
  assert.match(errorDe(s.call("guardarPreventas", { lineas: [a, { ...b, costoNeto: "" }] })), /Producto 2 .*costo neto unitario es obligatorio/);
  assert.equal(s.ok("bootstrap").data.preventas.length, antes, "si una fila falla no se guarda ninguna");
  const r = s.ok("guardarPreventas", { lineas: [a, b] }).result;
  assert.equal(r.ids.length, 2);
  const d = s.ok("bootstrap").data;
  assert.equal(d.preventas.length, antes + 2);
  assert.deepEqual(r.ids.map(id => d.preventas.find(x => x.id === id).solicitado), [20, 10]);
});

test("compra directa de sellados sin preventa: entra al inventario con su costo y despacho", () => {
  const s = createServer();
  const prov = s.ok("bootstrap").data.proveedores[0];
  const prod = s.ok("guardarProducto", { nombre: "Elite Trainer Box", edicion: "Surging Sparks", idioma: "ENG", tipo: "Elite Trainer Box", pvp: 64990 }).result;
  assert.match(errorDe(s.call("crearCompraDirecta", { proveedorId: prov.id, factura: "B-1", fecha: "2026-10-01", lineas: [] })), /al menos un producto/);
  const c = s.ok("crearCompraDirecta", { proveedorId: prov.id, factura: "B-1", fecha: "2026-10-01", despacho: 3000, lineas: [
    { productoId: prod.id, cantidad: 2, costoNeto: 40000 },
    { producto: "Booster Bundle Surging Sparks ENG", pvp: 32990, cantidad: 3, costoNeto: 20000 },
  ] }).result;
  const d = s.ok("bootstrap").data;
  const lotes = d.lotes.filter(l => l.compraId === c.id);
  assert.equal(lotes.length, 2);
  assert.equal(lotes.reduce((t, l) => t + l.disponible, 0), 5);
  assert.equal(Math.round(lotes.reduce((t, l) => t + l.despacho, 0)), 3000, "despacho repartido");
  assert.ok(d.preventas.filter(pv => /Compra directa B-1/.test(pv.notas)).every(pv => pv.estado === "recibida"));
  assert.match(errorDe(s.call("crearCompraDirecta", { proveedorId: prov.id, factura: "b-1", fecha: "2026-10-01", lineas: [{ productoId: prod.id, cantidad: 1, costoNeto: 1 }] })), /ya está registrada/);
  s.ok("crearVenta", { fecha: "2026-10-02", lineas: [{ productoId: prod.id, cantidad: 2 }] });
});

test("movimiento con factura: guarda el IVA (crédito fiscal) y no supera el monto", () => {
  const s = createServer();
  assert.match(errorDe(s.call("guardarMovimiento", { fecha: "2026-10-01", tipo: "egreso", categoria: "gav", subcategoria: "Aseo", monto: 11900, iva: 20000 })), /IVA/);
  const m = s.ok("guardarMovimiento", { fecha: "2026-10-01", tipo: "egreso", categoria: "gav", subcategoria: "Aseo", monto: 11900, iva: 1900 }).result;
  assert.equal(s.ok("bootstrap").data.movimientos.find(x => x.id === m.id).iva, 1900);
  const sinIva = s.ok("guardarMovimiento", { fecha: "2026-10-01", tipo: "egreso", categoria: "compra", subcategoria: "Singles · lote", monto: 5000 }).result;
  assert.equal(s.ok("bootstrap").data.movimientos.find(x => x.id === sinIva.id).iva, 0);
});

test("caja del día: tickets con reserva, pago mixto y pendiente, cierre que reparte en OC/SGL y Finanzas", () => {
  const s = createServer();
  const { prods } = conInventario(s);   // Mini Tin: 10 unidades
  const caja = s.ok("abrirCaja", { fecha: "2026-10-12" }).result;
  assert.equal(caja.id, "CJ-20261012");
  assert.equal(s.ok("abrirCaja", { fecha: "2026-10-12" }).result.id, caja.id, "la misma caja");
  const disp = (d) => d.lotes.filter(l => l.productoId === prods.miniTin.id).reduce((t, l) => t + l.disponible, 0);
  // Ticket 1: 2 Mini Tin + singles, pagado con efectivo y TUU débito
  const precio = s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).precio;
  const total1 = precio * 2 + 20000;
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }, { categoria: "Singles", monto: 20000 }], pagos: [{ medio: "efectivo", monto: 1 }] })), /Los pagos suman/);
  const t1 = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Juan Pérez", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }, { categoria: "Singles", descripcion: "Charizard", monto: 20000 }],
    pagos: [{ medio: "efectivo", monto: 10000 }, { medio: "debito", monto: total1 - 10000 }] }).result;
  assert.equal(t1.id, "TK-20261012-01");
  let d = s.ok("bootstrap").data;
  assert.equal(disp(d), 8, "reservadas: no disponibles");
  assert.match(errorDe(s.call("crearVenta", { fecha: "2026-10-12", lineas: [{ productoId: prods.miniTin.id, cantidad: 9 }] })), /quedan 8/);
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ productoId: prods.miniTin.id, cantidad: 9 }], pagos: [{ medio: "efectivo", monto: precio * 9 }] })), /quedan 8 sin reservar/);
  // Editar el mismo ticket no choca con su propia reserva
  s.ok("guardarTicket", { id: t1.id, cajaId: caja.id, cliente: "Juan Pérez", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }, { categoria: "Singles", descripcion: "Charizard", monto: 20000 }],
    pagos: [{ medio: "efectivo", monto: 10000 }, { medio: "debito", monto: total1 - 10000 }] });
  // Ticket 2: torneo con pago pendiente (requiere cliente)
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Torneo", monto: 5000 }], pagos: [{ medio: "pendiente", monto: 5000 }] })), /necesita el nombre del cliente/);
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Torneo", monto: 5000 }], pagos: [{ medio: "pendiente", monto: 5000 }] });
  // Ticket 3: compra de singles (sale plata)
  // Compra de singles: el cliente a quien se le compra es obligatorio.
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, tipo: "egreso", lineas: [{ categoria: "compra_singles", descripcion: "lote", monto: 15000 }] })), /cliente a quien se le compra/);
  s.ok("guardarTicket", { cajaId: caja.id, tipo: "egreso", cliente: "Pedro Prueba", lineas: [{ categoria: "compra_singles", descripcion: "lote Pedro", monto: 15000 }] });
  // Ticket 4: anulado (libera la reserva)
  const t4 = s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }], pagos: [{ medio: "efectivo", monto: precio }] }).result;
  s.ok("anularTicket", { id: t4.id });
  assert.equal(disp(s.ok("bootstrap").data), 8);
  // Cerrar (solo admin) con el depósito de TUU
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("cerrarCaja", { id: caja.id }).code, "SIN_PERMISO");
  const tuu = total1 - 10000;
  const r = s.as("admin@gsprime.cl").ok("cerrarCaja", { id: caja.id, depositoTuu: tuu - 900 }).result;
  assert.deepEqual([r.ventas, r.movimientos, r.comisionTuu], [3, 1, 900]);
  d = s.ok("bootstrap").data;
  assert.equal(disp(d), 8, "las 2 reservadas pasaron a venta");
  const delTicket = d.ventas.filter(v => /Ticket TK-20261012-01/.test(v.notas));
  const oc = delTicket.find(v => /^OC-/.test(v.id)), sgl = delTicket.find(v => /^SGL-/.test(v.id));
  assert.ok(oc && sgl, "OC con los sellados y SGL con los singles");
  assert.deepEqual([oc.total + sgl.total, oc.comision + sgl.comision], [total1, 900]);
  assert.deepEqual([oc.estadoPago, sgl.estadoPago], ["pagada", "pagada"]);
  assert.ok(oc.cobros.length === 1 && oc.cobros[0].medioPago !== oc.medioPago, "el segundo medio queda como abono del día");
  const tor = d.ventas.find(v => /^TOR-/.test(v.id));
  assert.deepEqual([tor.estadoPago, tor.saldo, tor.cliente], ["pendiente", 5000, "Ana Rojas"]);
  const mov = d.movimientos.find(m => m.referencia === "TK-20261012-03");
  assert.deepEqual([mov.categoria, mov.subcategoria, mov.monto, mov.cuenta], ["compra", "Singles · Pedro Prueba · lote Pedro", 15000, "caja"]);
  const c = d.cajas.find(x => x.id === caja.id);
  assert.deepEqual([c.estado, c.tickets.map(t => t.estado)], ["cerrada", ["pasado", "pasado", "pasado", "anulado"]]);
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 1 }], pagos: [{ medio: "efectivo", monto: 1 }] })), /ya está cerrada/);
  // Conciliar después con otro depósito
  s.ok("conciliarTuuCaja", { id: caja.id, depositoTuu: tuu - 1000 });
  d = s.ok("bootstrap").data;
  assert.equal(d.ventas.filter(v => /Ticket TK-20261012-01/.test(v.notas)).reduce((t, v) => t + v.comision, 0), 1000);
});

test("singles: se separan por juego (Pokémon por defecto, MyL) desde la caja hasta la venta", () => {
  const s = createServer();
  s.run("instalar()");
  const caja = s.ok("abrirCaja", { fecha: "2026-11-26" }).result;
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", juego: "Yugioh", monto: 1000 }], pagos: [{ medio: "efectivo", monto: 1000 }] })), /juego/);
  s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 3000 }, { categoria: "Singles", juego: "MyL", descripcion: "Carta de prueba", monto: 2000 }, { categoria: "Bazar", descripcion: "Bebida", monto: 1500, juego: "MyL" }],
    pagos: [{ medio: "efectivo", monto: 6500 }] });
  let t = s.ok("bootstrap").data.cajas[0].tickets[0];
  assert.deepEqual(t.lineas.map(l => l.juego || ""), ["Pokémon", "MyL", ""]);
  s.ok("cerrarCaja", { id: caja.id });
  const d = s.ok("bootstrap").data;
  const sgl = d.ventas.find(v => v.id.startsWith("SGL"));
  assert.deepEqual(sgl.lineas.map(l => [l.juego, l.producto]), [["Pokémon", "Singles"], ["MyL", "Singles MyL · Carta de prueba"]]);
  assert.equal(d.ventas.find(v => v.id.startsWith("BAZ")).lineas[0].juego, "");
  // Venta directa (Ventas) sin elegir juego: Pokémon.
  const r = s.ok("crearVenta", { fecha: "2026-11-26", cliente: "", medioPago: "efectivo", lineas: [{ categoria: "Singles", monto: 500 }] }).result;
  assert.equal(s.ok("bootstrap").data.ventas.find(v => v.id === r.id).lineas[0].juego, "Pokémon");
  assert.deepEqual(s.ok("bootstrap").data.catalogos.juegosSingles, ["Pokémon", "MyL"]);
});

test("caja reabierta: un ticket ya pasado vuelve a abrirse (se deshacen sus ventas) y se edita", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const caja = s.ok("abrirCaja", { fecha: "2026-10-14" }).result;
  const precio = s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).precio;
  const t = s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }, { categoria: "Singles", monto: 5000 }],
    pagos: [{ medio: "efectivo", monto: precio }, { medio: "debito", monto: 5000 }] }).result;
  const g = s.ok("guardarTicket", { cajaId: caja.id, tipo: "egreso", cliente: "Pedro Prueba", lineas: [{ categoria: Object.keys(s.ok("bootstrap").data.catalogos.egresosCaja)[0], monto: 3000 }] }).result;
  s.ok("cerrarCaja", { id: caja.id, saldoCierre: -1500 });
  let d = s.ok("bootstrap").data;
  // Respaldo del cierre: saldo guardado y validación con lo real (vacío = sin dato; un 0 es un monto).
  assert.equal(d.cajas[0].saldoCierre, "-1500");
  assert.match(errorDe(s.call("validarCierre", { id: caja.id })), /efectivo contado o el saldo real/);
  s.ok("validarCierre", { id: caja.id, efectivoReal: 0, notas: "  sin efectivo " });
  d = s.ok("bootstrap").data;
  assert.deepEqual([d.cajas[0].efectivoReal, d.cajas[0].saldoReal, d.cajas[0].notasCierre], ["0", "", "sin efectivo"]);
  assert.ok(d.cajas[0].validadoEn);
  const docs = d.cajas[0].tickets.find(x => x.id === t.id).documentos;
  assert.equal(docs.length, 2, "una OC y una SGL");
  assert.match(errorDe(s.call("volverTicket", { id: t.id })), /ya está cerrada/);
  s.ok("reabrirCaja", { id: caja.id });
  s.ok("volverTicket", { id: t.id });
  s.ok("volverTicket", { id: g.id });
  d = s.ok("bootstrap").data;
  assert.equal(d.ventas.filter(v => docs.indexOf(v.id) !== -1).length, 0, "sus ventas se deshacen");
  assert.equal(d.movimientos.find(m => m.referencia === g.id).anulado, true, "el gasto queda anulado");
  assert.deepEqual(d.cajas[0].tickets.map(x => x.estado), ["abierto", "abierto"]);
  assert.equal(d.cajas[0].tuuTotal, 0);
  assert.match(errorDe(s.call("volverTicket", { id: t.id })), /no está pasado/);
  // Se edita (sin los singles) y al cerrar de nuevo vuelve a pasar con el mismo N° de OC.
  s.ok("guardarTicket", { id: t.id, cajaId: caja.id, lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }], pagos: [{ medio: "efectivo", monto: precio }] });
  s.ok("cerrarCaja", { id: caja.id });
  d = s.ok("bootstrap").data;
  const nuevos = d.cajas[0].tickets.find(x => x.id === t.id).documentos;
  assert.deepEqual(nuevos, [docs.find(x => /^OC-/.test(x))]);
  assert.equal(d.ventas.find(v => v.id === nuevos[0]).total, precio);
  assert.equal(d.movimientos.filter(m => m.referencia === g.id && !m.anulado).length, 1, "el gasto vuelve a pasar una sola vez");
});

test("volver a abrir un ticket ya cuadrado con el informe TUU: se deshace el cuadre, se corrige y se vuelve a cuadrar", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-11-08" }).result;
  const t1 = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Matías", lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "debito", monto: 8000 }] }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Otra", lineas: [{ categoria: "Singles", monto: 8000 }], pagos: [{ medio: "debito", monto: 8000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const tx = (id, m) => ({ idTransaccion: id, fechaVenta: "2026-11-08", tipo: "Debito", monto: m, cuota: 1, de: 1, montoCuota: m, comision: 151, fechaAbono: "2026-11-10", abonado: m - 151 });
  // Matías pagó $10.000 (torneo + singles) pero el ticket quedó en $8.000: su 8.000 cuadró con la pasada de otra persona.
  let r = s.ok("importarAbonosTuu", { filas: [tx("A", 8000), tx("B", 10000)] }).result;
  assert.deepEqual([r.nuevas, r.sinVenta.length], [1, 1]);
  assert.equal(r.sinVenta[0].motivo, "sin_pago");
  s.ok("reabrirCaja", { id: caja.id });
  assert.equal(s.ok("volverTicket", { id: t1.id }).result.descuadres, 1);
  // Con la caja abierta, el informe no la cuadra y lo dice.
  r = s.ok("importarAbonosTuu", { filas: [tx("A", 8000), tx("B", 10000)] }).result;
  assert.deepEqual(r.sinVenta.map(x => x.motivo), ["caja_abierta", "caja_abierta"]);
  s.ok("guardarTicket", { id: t1.id, cajaId: caja.id, cliente: "Matías", lineas: [{ categoria: "Torneo", monto: 8000 }, { categoria: "Singles", monto: 2000 }], pagos: [{ medio: "debito", monto: 10000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  r = s.ok("importarAbonosTuu", { filas: [tx("A", 8000), tx("B", 10000)] }).result;
  assert.deepEqual([r.nuevas, r.repetidas, r.sinVenta.length], [2, 0, 0], "ahora cuadran las dos");
});

test("caja del día sin depósito de TUU: comisión estimada", () => {
  const s = createServer();
  conInventario(s);
  const caja = s.ok("abrirCaja", { fecha: "2026-10-13" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 10000 }], pagos: [{ medio: "credito", monto: 10000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const v = s.ok("bootstrap").data.ventas.find(x => /^SGL-/.test(x.id));
  assert.equal(v.comision, 169, "142 + 27 de IVA, como en el informe de TUU");
});

test("ticket de evento con varias pasadas TUU: cada transacción del informe cuadra con su pago", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-10-15" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, canal: "Evento", evento: "Feria", lineas: [{ categoria: "Singles", monto: 50500 }],
    pagos: [{ medio: "efectivo", monto: 5000 }, { medio: "debito", monto: 8000 }, { medio: "debito", monto: 25000 }, { medio: "debito", monto: 12500 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const v = s.ok("bootstrap").data.ventas.find(x => /^SGL-/.test(x.id));
  assert.equal(v.comision, 650, "una comisión TUU por pasada");
  const filas = [8000, 25000, 12500].map((m, i) => ({ idTransaccion: "E" + i, fechaVenta: "2026-10-15", tipo: "Debito", monto: m, cuota: 1, de: 1, montoCuota: m, comision: 100, fechaAbono: "2026-10-17", abonado: m - 100 }));
  const imp = s.ok("importarAbonosTuu", { filas }).result;
  assert.deepEqual([imp.nuevas, imp.sinVenta.length], [3, 0]);
});

test("cuotas TUU: la comisión de la venta completa se reparte entre las cuotas (calza con el informe)", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-08-23" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Cuotas", lineas: [{ categoria: "Accesorios", monto: 21000 }], pagos: [{ medio: "credito", monto: 21000, cuotas: 3 }] });
  s.ok("cerrarCaja", { id: caja.id });
  let d = s.ok("bootstrap").data;
  // Informe TUU: cuota 1/3 de $7.000 → comisión $90 (no $142 de un pago suelto de $7.000).
  assert.deepEqual(d.tuu.cuotas.map(c => c.comisionEstimada), [90, 90, 90]);
  // La comisión se descuenta cuando llega cada cuota: antes de la primera, la venta no tiene comisión.
  assert.equal(d.ventas.find(v => v.cliente === "Cuotas").comision, 0);
  s.ok("recibirCuotaTuu", { id: d.tuu.cuotas[0].id, fecha: "2026-08-25" });
  d = s.ok("bootstrap").data;
  const v = d.ventas.find(x => x.cliente === "Cuotas");
  assert.equal(v.comision, 90, "solo la cuota que llegó");
  assert.deepEqual(v.cobros.map(c => [c.monto, c.comision]), [[7000, 90]]);
  assert.match(d.cajas[0].id, /^CJ-/);
  assert.equal(d.cajas[0].comisionTuu, 90, "la caja muestra lo cobrado");
});

test("informe TUU leído con las cuotas al revés (antes de v2.30.1): la reparación deja recibida la cuota que llegó", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-11-08" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Cuotas", lineas: [{ categoria: "Accesorios", monto: 34990 }], pagos: [{ medio: "credito", monto: 34990, cuotas: 3 }] });
  s.ok("cerrarCaja", { id: caja.id });
  // Así llegaba la fila con la lectura anterior: cuota 3 de 1 (en el informe: NÚMERO DE CUOTA 3, CUOTA PAGADA 1).
  const fila = { idTransaccion: "600078261261", fechaVenta: "2026-11-08", tipo: "Credito", monto: 34990, montoCuota: 11663, comision: 132, fechaAbono: "2026-11-10", abonado: 11531 };
  s.ok("importarAbonosTuu", { filas: [Object.assign({ cuota: 3, de: 1 }, fila)] });
  let d = s.ok("bootstrap").data;
  assert.deepEqual(d.tuu.cuotas.map(c => c.estado), ["pendiente", "pendiente", "recibida"], "el error: quedó la 3/3");
  const user = "Db.all('Usuarios')[0]";
  assert.equal(s.run("Cajas.repararCuotasInvertidas(" + user + ")"), 1);
  d = s.ok("bootstrap").data;
  assert.deepEqual(d.tuu.cuotas.map(c => [c.numero, c.estado, c.comision]), [[1, "recibida", 132], [2, "pendiente", 0], [3, "pendiente", 0]]);
  const v = d.ventas.find(x => x.cliente === "Cuotas");
  assert.deepEqual(v.cobros.map(c => c.notas.slice(0, 9)), ["Cuota 1/3"]);
  assert.equal(s.run("Cajas.repararCuotasInvertidas(" + user + ")"), 0, "no se repite");
  // Volver a subir el informe (ya bien leído) no duplica nada.
  const r = s.ok("importarAbonosTuu", { filas: [Object.assign({ cuota: 1, de: 3 }, fila)] }).result;
  assert.deepEqual([r.nuevas, r.repetidas], [0, 1]);
});

test("premios del torneo agregados de a poco: precio y quitar por fila (todas o de a una unidad)", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const t = s.ok("crearTorneo", { nombre: "Chill", fecha: "2026-10-28", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "A B", lugar: 1 }] }).result;
  s.ok("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 2 }] });
  s.ok("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 1 }] });
  let pr = s.ok("bootstrap").data.torneos[0].premios;
  const ids = pr.map(p => p.id);
  assert.equal(pr.reduce((n, p) => n + p.cantidad, 0), 3);
  s.ok("precioPremio", { ids, precio: 15000 });
  assert.ok(s.ok("bootstrap").data.torneos[0].premios.every(p => p.precio === 15000), "el precio cambia en toda la fila");
  s.ok("quitarPremio", { ids, unidades: 1 });
  pr = s.ok("bootstrap").data.torneos[0].premios;
  assert.equal(pr.reduce((n, p) => n + p.cantidad, 0), 2, "una unidad menos");
  s.ok("quitarPremio", { ids: pr.map(p => p.id) });
  assert.equal(s.ok("bootstrap").data.torneos[0].premios.length, 0);
  assert.equal(s.ok("bootstrap").data.lotes.filter(l => l.productoId === prods.miniTin.id).reduce((n, l) => n + l.disponible, 0), 10, "todo vuelve al inventario");
  // "Editar premio": subir o bajar la cantidad y cambiar el precio en un paso; 0 = quitar.
  s.ok("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 1 }] });
  const fila = () => s.ok("bootstrap").data.torneos[0].premios;
  s.ok("editarPremio", { ids: fila().map(p => p.id), cantidad: 4, precio: 12000 });
  assert.deepEqual([fila().reduce((n, p) => n + p.cantidad, 0), new Set(fila().map(p => p.precio)).size, fila()[0].precio], [4, 1, 12000]);
  s.ok("editarPremio", { ids: fila().map(p => p.id), cantidad: 2, precio: 12000 });
  assert.equal(fila().reduce((n, p) => n + p.cantidad, 0), 2);
  assert.match(errorDe(s.call("editarPremio", { ids: fila().map(p => p.id), cantidad: 99 })), /Stock insuficiente/);
  s.ok("editarPremio", { ids: fila().map(p => p.id), cantidad: 0 });
  assert.equal(fila().length, 0);
});

test("Story IG: biblioteca de fondos, fondo y oscurecer guardados en el torneo", () => {
  const s = createServer();
  const t = s.ok("crearTorneo", { nombre: "Chill", fecha: "2026-10-28", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "A B", lugar: 1 }] }).result;
  assert.match(errorDe(s.call("agregarFondo", { nombre: "Navidad" })), /Elige la imagen/);
  const f = s.ok("agregarFondo", { nombre: "Navidad", archivo: { mime: "image/jpeg", base64: "/9j/4AAQ" } }).result;
  let d = s.ok("bootstrap").data;
  assert.deepEqual(d.fondos.map(x => x.nombre), ["Navidad"]);
  assert.equal(d.fondos[0].juego, "", "fondo de la Story Pokémon");
  const fm = s.ok("agregarFondo", { nombre: "Navidad", juego: "MyL", archivo: { mime: "image/jpeg", base64: "/9j/4AAQ" } }).result;
  assert.equal(s.ok("bootstrap").data.fondos.find(x => x.id === fm.id).juego, "MyL");
  s.ok("eliminarFondo", { id: fm.id });
  assert.match(d.fondos[0].imagen, /^drive:/);
  assert.equal(s.ok("imagenFondo", { id: f.id }).data, "data:image/jpeg;base64,/9j/4AAQ");
  // Editar: nombre e imagen (la anterior va a la papelera).
  const imgAntes = d.fondos[0].imagen;
  s.ok("editarFondo", { id: f.id, nombre: "Navidad 2026" });
  s.ok("editarFondo", { id: f.id, archivo: { mime: "image/jpeg", base64: "/9j/NUEVA" } });
  d = s.ok("bootstrap").data;
  assert.equal(d.fondos[0].nombre, "Navidad 2026");
  assert.notEqual(d.fondos[0].imagen, imgAntes);
  assert.equal(s.ok("imagenFondo", { id: f.id }).data, "data:image/jpeg;base64,/9j/NUEVA");
  assert.match(errorDe(s.call("editarFondo", { id: f.id, nombre: "" })), /nombre del fondo/);
  assert.match(errorDe(s.call("storyTorneo", { id: t.id, fondo: "FON-9999" })), /ya no está/);
  s.ok("storyTorneo", { id: t.id, tipoEvento: "Liga Pokémon", temporada: "Temporada 2026", categoria: "Interno", fondo: f.id, oscurecer: 40, jugadores: [] });
  let tr = s.ok("bootstrap").data.torneos[0];
  assert.deepEqual([tr.fondo, tr.oscurecer], [f.id, 40]);
  s.ok("eliminarFondo", { id: f.id });
  d = s.ok("bootstrap").data;
  assert.equal(d.fondos.length, 0);
  assert.equal(d.torneos[0].fondo, "", "vuelve al diseño GS Prime");
});

test("crédito bancario: depósito, gastos iniciales, calendario de cuotas, pagar y deshacer", () => {
  const s = createServer();
  // Datos inventados (no son de un crédito real).
  const r = s.ok("crearCredito", { banco: "Banco Ejemplo", operacion: "000777", fecha: "2026-11-02", montoLiquido: 3000000, gastosIniciales: 15000,
    tasaMensual: "1.5", cuotas: 4, valorCuota: 790000, primerVencimiento: "2027-01-10" }).result;
  assert.equal(r.montoCredito, 3015000);
  let d = s.ok("bootstrap").data;
  const c = d.creditos[0];
  assert.deepEqual(c.cuotas.map(q => q.fecha), ["2027-01-10", "2027-02-10", "2027-03-10", "2027-04-10"]);
  assert.ok(c.cuotas.every(q => q.total === 790000 && q.capital > 0 && q.capital < q.total));
  assert.equal(c.cuotas.reduce((t, q) => t + q.capital, 0), 3015000, "el capital suma la deuda");
  assert.equal(c.costoTotal, 4 * 790000 - 3000000, "costo total = cuotas − líquido");
  // En Finanzas: ingreso por la deuda y gasto financiero por los gastos iniciales → entra el líquido.
  const movs = d.movimientos.filter(m => m.referencia === c.id);
  assert.deepEqual(movs.map(m => [m.categoria, m.monto]).sort(), [["credito", 3015000], ["gasto_financiero", 15000]]);
  // Corregir una cuota con el calendario del banco y pagarla.
  const q1 = c.cuotas[0];
  assert.match(errorDe(s.call("editarCuotaCredito", { id: q1.id, fecha: "2027-01-10", total: 790000, capital: 900000 })), /no puede ser mayor/);
  s.ok("editarCuotaCredito", { id: q1.id, fecha: "2027-01-10", total: 790000, capital: q1.capital });
  const pago = s.ok("pagarCuotaCredito", { id: q1.id, fecha: "2027-01-10" }).result;
  assert.equal(pago.capital + pago.intereses, 790000);
  d = s.ok("bootstrap").data;
  assert.equal(d.creditos[0].saldoCapital, 3015000 - q1.capital);
  assert.equal(d.creditos[0].proxima.numero, 2);
  assert.deepEqual(d.movimientos.filter(m => m.referencia === q1.id && !m.anulado).map(m => m.categoria).sort(), ["gasto_financiero", "pago_credito"]);
  assert.match(errorDe(s.call("anularCredito", { id: c.id })), /cuotas pagadas/);
  s.ok("deshacerPagoCredito", { id: q1.id });
  assert.equal(s.ok("bootstrap").data.creditos[0].saldoCapital, 3015000);
  s.ok("anularCredito", { id: c.id });
  d = s.ok("bootstrap").data;
  assert.equal(d.creditos.length, 0);
  assert.ok(d.movimientos.filter(m => m.referencia === c.id).every(m => m.anulado));
});

test("comisión TUU con IVA: calza con el informe de abonos de TUU", () => {
  const s = createServer();
  const casos = [[55000, 581], [73000, 746], [18000, 243], [10000, 169], [8000, 151]];
  casos.forEach(([monto, comision]) => {
    const v = s.ok("crearVenta", { fecha: "2026-10-04", medioPago: "debito", lineas: [{ categoria: "Singles", monto: monto }] }).result;
    assert.equal(v.comision, comision, "venta de $" + monto);
  });
});

test("TUU: abono en 2 días hábiles (con feriado), cuotas por cobrar e informe de abonos", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-10-08" }).result;   // jueves; el lunes 12-10 es feriado
  s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 55000 }], pagos: [{ medio: "debito", monto: 55000 }] });
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Accesorios", monto: 60000 }], pagos: [{ medio: "credito", monto: 60000, cuotas: 3 }] });
  const r = s.ok("cerrarCaja", { id: caja.id }).result;
  assert.equal(r.cuotas, 3);
  let d = s.ok("bootstrap").data;
  const ventaA = d.ventas.find(v => /^SGL-/.test(v.id)), ventaB = d.ventas.find(v => /^ACC-/.test(v.id));
  assert.equal(ventaA.comision, 581, "estimada con IVA");
  assert.deepEqual([ventaB.estadoPago, ventaB.saldo, ventaB.porCobrarTuu], ["cuotas", 0, 60000], "lo debe TUU, no el cliente");
  assert.deepEqual(d.tuu.cuotas.map(c => [c.numero, c.monto, c.fechaEsperada]), [[1, 20000, "2026-10-13"], [2, 20000, "2026-11-10"], [3, 20000, "2026-12-10"]]);
  assert.deepEqual(d.tuu.esperados.filter(e => e.tipo === "ventas").map(e => [e.fecha, e.monto]), [["2026-10-13", 55000]], "jueves → martes por el feriado del lunes");
  // Informe de TUU: la venta al contado, la cuota 1/3 y una transacción que no está en ninguna caja
  const filas = [
    { idTransaccion: "T1", fechaVenta: "2026-10-08", tipo: "Debito", monto: 55000, cuota: 1, de: 1, montoCuota: 55000, comision: 600, fechaAbono: "2026-10-13", abonado: 54400 },
    { idTransaccion: "T2", fechaVenta: "2026-10-08", tipo: "Credito", monto: 60000, cuota: 1, de: 3, montoCuota: 20000, comision: 300, fechaAbono: "2026-10-13", abonado: 19700 },
    { idTransaccion: "T3", fechaVenta: "2026-10-08", tipo: "Debito", monto: 999, cuota: 1, de: 1, montoCuota: 999, comision: 10, fechaAbono: "2026-10-13", abonado: 989 },
  ];
  assert.deepEqual(d.ventas.find(v => v.id === ventaA.id).tuuAbono, { porAbonar: true, fechaAbono: "2026-10-13", abonadoEl: "" }, "por abonar hasta el informe");
  const imp = s.ok("importarAbonosTuu", { filas }).result;
  assert.deepEqual([imp.nuevas, imp.cuotas, imp.sinVenta.length, imp.abonado], [2, 1, 1, 74100]);
  d = s.ok("bootstrap").data;
  const a = d.ventas.find(v => v.id === ventaA.id), b = d.ventas.find(v => v.id === ventaB.id);
  assert.equal(a.comision, 600, "la comisión real del informe reemplaza la estimada");
  assert.deepEqual([a.tuuAbono.porAbonar, a.tuuAbono.abonadoEl], [false, "2026-10-13"]);
  const est = Math.round((60000 * 0.0077 + 65) * 1.19 / 3);   // la comisión de los $60.000 repartida en 3 cuotas = 209
  assert.deepEqual([b.cobros.length, b.porCobrarTuu, b.comision], [1, 40000, 300]);
  assert.equal(d.tuu.esperados.filter(e => e.tipo === "ventas").length, 0, "la caja ya llegó en el informe");
  assert.equal(s.ok("importarAbonosTuu", { filas }).result.repetidas, 2, "no se procesa dos veces");
  // Cuota 2 recibida a mano
  const c2 = d.tuu.cuotas.find(c => c.numero === 2);
  s.ok("recibirCuotaTuu", { id: c2.id, fecha: "2026-11-10" });
  d = s.ok("bootstrap").data;
  assert.equal(d.ventas.find(v => v.id === ventaB.id).porCobrarTuu, 20000);
});

test("reabrir una caja cerrada: se agregan tickets y al cerrar solo pasan los nuevos", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-10-09" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 10000 }], pagos: [{ medio: "debito", monto: 10000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  assert.match(errorDe(s.call("abrirCaja", { fecha: "2026-10-09" })), /Reabrir caja/);
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("reabrirCaja", { id: caja.id }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("reabrirCaja", { id: caja.id });
  const t = s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Torneo", monto: 5000 }], pagos: [{ medio: "credito", monto: 5000 }] }).result;
  assert.equal(t.id, "TK-20261009-02", "sigue la numeración");
  const r = s.ok("cerrarCaja", { id: caja.id }).result;
  assert.equal(r.ventas, 1, "solo el ticket nuevo");
  const d = s.ok("bootstrap").data;
  assert.equal(d.ventas.filter(v => /TK-20261009/.test(v.notas)).length, 2);
  const c = d.cajas.find(x => x.id === caja.id);
  assert.deepEqual([c.estado, c.tuuTotal], ["cerrada", 15000]);
  assert.equal(d.tuu.esperados.find(e => e.cajaId === caja.id).monto, 15000);
});

test("torneos: jugadores del .tdf → tickets pendientes en la caja, cobrar juntos, juez, premios a PVP y resultado", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  // Un cliente frecuente ya tiene su ID Pokémon; otro existe con su nombre pero sin ID.
  const ana = s.ok("guardarCliente", { nombre: "Ana Rojas", idPokemon: "1001" }).result;
  s.ok("guardarCliente", { nombre: "Beto Díaz" });
  const base = { nombre: "The Chill 18-10", fecha: "2026-10-18", formato: "Torneo The Chill", inscripcion: 8000, rondas: 4 };
  const jugadores = [
    { popId: "1001", nombre: "Ana R.", lugar: 1 },
    { popId: "1002", nombre: "Beto Díaz", lugar: 2 },
    { popId: "1003", nombre: "Carla Soto", lugar: 3 },
    { popId: "1004", nombre: "Dani Juez", lugar: 4, sinCosto: true },
  ];
  assert.match(errorDe(s.call("crearTorneo", { ...base, jugadores: [] })), /no tiene jugadores/);
  assert.match(errorDe(s.call("crearTorneo", { ...base, jugadores: [jugadores[0], { ...jugadores[1], popId: "1001" }] })), /repetido/);
  const r = s.ok("crearTorneo", { ...base, jugadores }).result;
  assert.deepEqual([r.jugadores, r.tickets, r.cajaId], [4, 3, "CJ-20261018"]);
  assert.match(errorDe(s.call("crearTorneo", { ...base, jugadores })), /Ya existe/);

  let d = s.ok("bootstrap").data;
  // Clientes: por ID Pokémon, por nombre (se le guarda el ID) y nuevo.
  const cli = (n) => d.clientes.find(c => c.nombre === n);
  assert.equal(cli("Beto Díaz").idPokemon, "1002");
  assert.equal(cli("Carla Soto").idPokemon, "1003");
  let t = d.torneos[0];
  assert.deepEqual(t.jugadores.map(j => [j.lugar, j.cliente, j.estado]), [[1, "Ana Rojas", "por_cobrar"], [2, "Beto Díaz", "por_cobrar"], [3, "Carla Soto", "por_cobrar"], [4, "Dani Juez", "sin_costo"]]);
  const caja = d.cajas.find(c => c.id === "CJ-20261018");
  const tk = (n) => caja.tickets.find(x => x.cliente === n);
  assert.deepEqual(tk("Ana Rojas").pagos, [{ medio: "pendiente", monto: 8000 }]);
  assert.match(tk("Ana Rojas").lineas[0].descripcion, /The Chill 18-10 · Ana R\./);

  // Ana paga lo suyo y lo de Beto, y además compra un Mini Tin: cobrar juntos y editar el ticket.
  const u = s.ok("unirTickets", { cajaId: caja.id, ids: [tk("Ana Rojas").id, tk("Beto Díaz").id], cliente: "Ana Rojas" }).result;
  d = s.ok("bootstrap").data;
  let unido = d.cajas.find(c => c.id === caja.id).tickets.find(x => x.id === u.id);
  assert.deepEqual([unido.lineas.length, unido.total, unido.pagos], [2, 16000, [{ medio: "pendiente", monto: 16000 }]]);
  assert.equal(d.cajas.find(c => c.id === caja.id).tickets.find(x => x.id === tk("Beto Díaz").id).estado, "anulado");
  s.ok("guardarTicket", { ...unido, lineas: unido.lineas.concat([{ productoId: prods.miniTin.id, cantidad: 1, precio: 18000 }]), pagos: [{ medio: "debito", monto: 34000 }] });
  d = s.ok("bootstrap").data;
  t = d.torneos[0];
  assert.deepEqual(t.jugadores.slice(0, 3).map(j => [j.estado, j.pagadoPor]), [["pagado", "Ana Rojas"], ["pagado", "Ana Rojas"], ["por_cobrar", "Carla Soto"]]);

  // Juez en efectivo: egreso en la caja del torneo.
  s.ok("juezTorneo", { id: t.id, monto: 15000 });
  // Premio a PVP (el torneo lo "compra"), con la opción de cambiar el precio.
  s.ok("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 1 }] });
  d = s.ok("bootstrap").data;
  t = d.torneos[0];
  assert.equal(t.premios[0].precio, 18000);
  s.ok("precioPremio", { id: t.premios[0].id, precio: 15000 });
  d = s.ok("bootstrap").data;
  t = d.torneos[0];
  const res = t.resultado;
  assert.equal(res.inscripciones, 24000);
  assert.equal(res.premiosBruto, 15000);
  assert.equal(res.juez, 15000);
  assert.ok(res.comisiones > 0 && res.comisiones < 300, "comisión TUU de las dos inscripciones pagadas con débito");
  // Todo sin IVA: el premio va a su precio de venta neto ($15.000 / 1,19).
  assert.equal(res.premiosNeto, Math.round(15000 / 1.19));
  assert.equal(Math.round(res.margen), Math.round(24000 / 1.19 - res.comisiones - Math.round(15000 / 1.19) - 15000));
  // Vista en bruto (la de la pantalla): inscripciones − premios a su precio − juez, sin IVA ni comisiones.
  assert.equal(res.bruto.margen, 24000 - 15000 - 15000);
  assert.equal(res.bruto.resultadoTienda, res.bruto.margen + Math.round(15000 - res.premiosCosto * 1.19));
  // Resultado para la tienda = margen + lo que el premio deja en su factura (precio neto − costo).
  assert.equal(Math.round(res.resultadoTienda - res.margen), Math.round(res.gananciaPremios));
  assert.equal(Math.round(res.gananciaPremios), Math.round(Math.round(15000 / 1.19) - res.premiosCosto));
  assert.equal(res.porCobrar, 8000);
  // El premio no le resta ganancia a la factura: cuenta como vendido a su precio.
  const lotesTin = d.lotes.filter(l => l.productoId === prods.miniTin.id);
  assert.ok(lotesTin.some(l => l.unidadesVendidas.some(x => /Premio TRN-/.test(x.oc) && x.precio === 15000)));

  // Al cerrar la caja: las inscripciones van a TOR y Carla queda debiendo.
  s.ok("cerrarCaja", { id: caja.id });
  d = s.ok("bootstrap").data;
  t = d.torneos[0];
  assert.deepEqual(t.jugadores.slice(0, 3).map(j => j.estado), ["pagado", "pagado", "debe"]);
  assert.ok(t.jugadores.every(j => !j.ventaId || /^TOR-/.test(j.ventaId)));
  assert.equal(d.ventas.find(v => v.id === t.jugadores[2].ventaId).saldo, 8000);
  assert.ok(d.movimientos.some(m => m.categoria === "torneo" && m.monto === 15000));
  // Con la caja cerrada el pago al juez igual se corrige: su egreso se anula y se vuelve a registrar.
  const mov15 = d.movimientos.find(m => m.categoria === "torneo" && m.monto === 15000);
  let rj = s.ok("juezTorneo", { id: t.id, monto: 20000, pago: "efectivo", juez: "Juez X" }).result;
  assert.ok(rj.movimiento && !rj.ticket);
  d = s.ok("bootstrap").data;
  assert.equal(d.movimientos.find(m => m.id === mov15.id).anulado, true);
  assert.deepEqual([d.movimientos.find(m => m.id === rj.movimiento).monto, d.movimientos.find(m => m.id === rj.movimiento).cuenta], [20000, "caja"]);
  // Y se puede dejar como deuda (por pagar a fin de mes): el egreso se anula y aparece en Por pagar a clientes
  const movE = rj.movimiento;
  rj = s.ok("juezTorneo", { id: t.id, monto: 20000, pago: "deuda", juez: "Juez X" }).result;
  d = s.ok("bootstrap").data;
  assert.equal(d.movimientos.find(m => m.id === movE).anulado, true);
  assert.equal(d.comprasClientes.find(x => x.id === rj.deuda).saldo, 20000);
  assert.ok(!d.movimientos.some(m => !m.anulado && m.categoria === "torneo" && /Juez/.test(m.subcategoria)), "sin egreso hasta que se le pague");
  assert.match(errorDe(s.call("eliminarTorneo", { id: t.id })), /no se puede eliminar/);
});

test("torneos: cuadrar un jugador con otro cliente, sin costo y eliminar un torneo mal importado", () => {
  const s = createServer();
  const real = s.ok("guardarCliente", { nombre: "Matías Pérez" }).result;
  const r = s.ok("crearTorneo", { nombre: "Liga", fecha: "2026-10-25", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "2001", nombre: "Mati P", lugar: 1 }, { popId: "2002", nombre: "Otro", lugar: 2 }] }).result;
  let d = s.ok("bootstrap").data;
  let t = d.torneos[0];
  const j = t.jugadores[0];
  assert.equal(j.cliente, "Mati P", "sin coincidencia se crea un cliente nuevo");
  s.ok("vincularJugador", { id: j.id, clienteId: real.id });
  d = s.ok("bootstrap").data;
  t = d.torneos[0];
  assert.equal(t.jugadores[0].cliente, "Matías Pérez");
  assert.equal(d.clientes.find(c => c.id === real.id).idPokemon, "2001");
  assert.equal(d.clientes.find(c => c.nombre === "Mati P").idPokemon, "", "el ID pasa al cliente correcto");
  assert.ok(d.cajas[0].tickets.some(x => x.cliente === "Matías Pérez" && x.estado === "abierto"));
  // Sin costo: se anula su inscripción; de vuelta: se crea de nuevo.
  s.ok("cobroJugador", { id: t.jugadores[1].id, sinCosto: true });
  d = s.ok("bootstrap").data;
  assert.equal(d.torneos[0].jugadores[1].estado, "sin_costo");
  assert.equal(d.cajas[0].tickets.filter(x => x.estado === "abierto").length, 1);
  s.ok("cobroJugador", { id: t.jugadores[1].id, sinCosto: false });
  d = s.ok("bootstrap").data;
  assert.equal(d.torneos[0].jugadores[1].estado, "por_cobrar");
  // Eliminar: se anulan sus tickets.
  s.ok("eliminarTorneo", { id: r.id });
  d = s.ok("bootstrap").data;
  assert.equal(d.torneos.length, 0);
  assert.equal(d.cajas[0].tickets.filter(x => x.estado === "abierto").length, 0);
});

test("torneos: varios premios a la vez, todo o nada", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const t = s.ok("crearTorneo", { nombre: "Chill", fecha: "2026-10-26", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "A B", lugar: 1 }] }).result;
  assert.match(errorDe(s.call("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 2 }, { productoId: prods.miniTin.id, cantidad: 9 }] })), /Stock insuficiente/);
  assert.equal(s.ok("bootstrap").data.torneos[0].premios.length, 0, "si uno falla no sale ninguno");
  const r = s.ok("premiosTorneo", { id: t.id, premios: [{ productoId: prods.miniTin.id, cantidad: 2 }, { productoId: prods.binderEng.id, cantidad: 1, precio: 30000 }] }).result;
  assert.equal(r.unidades, 3);
  const pr = s.ok("bootstrap").data.torneos[0].premios;
  assert.deepEqual(pr.map(x => [x.cantidad, x.precio]).sort(), [[1, 30000], [2, 18000]]);
});

test("story del top 5: récord y .tdf guardado al crear, subir .tdf después, Pokémon y guardar la story", () => {
  const s = createServer();
  const lib = s.ok("bootstrap").data.pokemon;
  assert.ok(lib.length >= 10 && lib.some(x => x.nombre === "Charizard"), "la biblioteca parte con Pokémon de ejemplo");
  const tdf = { nombre: "chill.tdf", texto: '<?xml version="1.0"?><tournament type="2"><data><name>Chill</name></data></tournament>' };
  const base = { nombre: "Chill 25-10", fecha: "2026-10-25", formato: "Torneo The Chill", inscripcion: 8000, categoria: "Interno", temporada: "Temporada 2026", tipoEvento: "Liga Pokémon" };
  const jugadores = [
    { popId: "2001", nombre: "Ana Rojas", nombrePila: "Ana", apellido: "Rojas", lugar: 1, w: 3, l: 0, t: 1 },
    { popId: "2002", nombre: "Beto Díaz", nombrePila: "Beto", apellido: "Díaz", lugar: 2, w: 2, l: 1, t: 1 },
  ];
  assert.match(errorDe(s.call("crearTorneo", { ...base, categoria: "Mundial", jugadores })), /categoría no es válid/);
  assert.match(errorDe(s.call("crearTorneo", { ...base, jugadores, tdf: { nombre: "x.tdf", texto: "hola" } })), /no parece un torneo/);
  const r = s.ok("crearTorneo", { ...base, jugadores, tdf }).result;
  let t = s.ok("bootstrap").data.torneos.find(x => x.id === r.id);
  assert.deepEqual([t.categoria, t.temporada, t.tipoEvento], ["Interno", "Temporada 2026", "Liga Pokémon"]);
  assert.match(t.tdf, /^drive:/, "el .tdf queda guardado en Drive");
  assert.deepEqual(t.jugadores.map(j => [j.nombrePila, j.apellido, j.w, j.l, j.t]), [["Ana", "Rojas", 3, 0, 1], ["Beto", "Díaz", 2, 1, 1]]);

  // Subir el .tdf de nuevo (o de un torneo antiguo): completa el récord por Player ID y reemplaza el archivo.
  assert.match(errorDe(s.call("tdfTorneo", { id: r.id, tdf, jugadores: [{ popId: "9999", w: 1 }] })), /Ningún jugador/);
  const anterior = t.tdf;
  const sub = s.ok("tdfTorneo", { id: r.id, tdf, jugadores: [{ popId: "2001", nombrePila: "Ana", apellido: "Rojas", w: 4, l: 0, t: 0, lugar: 1 }] }).result;
  assert.deepEqual([sub.jugadores, sub.sinCoincidir], [1, 1]);
  t = s.ok("bootstrap").data.torneos.find(x => x.id === r.id);
  assert.notEqual(t.tdf, anterior);
  assert.deepEqual([t.jugadores[0].w, t.jugadores[0].t, t.jugadores[1].w], [4, 0, 2]);
  assert.deepEqual(t.jugadores.map(j => j.nacimiento), [0, 0], "el .tdf sin <birthdate> no trae año");
  // Con <birthdate> (MM/DD/AAAA): el año queda en el jugador (crear y volver a subir).
  const tdfNac = { nombre: "chill.tdf", texto: '<?xml version="1.0"?><tournament type="2"><players><player userid="2001"><firstname>Ana</firstname><birthdate>03/09/2004</birthdate></player><player userid="2002"><firstname>Beto</firstname></player></players></tournament>' };
  s.ok("tdfTorneo", { id: r.id, tdf: tdfNac, jugadores: [{ popId: "2001", nombrePila: "Ana", apellido: "Rojas", w: 4, l: 0, t: 0, lugar: 1 }] });
  assert.deepEqual(s.ok("bootstrap").data.torneos.find(x => x.id === r.id).jugadores.map(j => j.nacimiento), [2004, 0]);
  const r2 = s.ok("crearTorneo", { ...base, nombre: "Chill 26-10", fecha: "2026-10-26", jugadores, tdf: tdfNac }).result;
  assert.deepEqual(s.ok("bootstrap").data.torneos.find(x => x.id === r2.id).jugadores.map(j => j.nacimiento), [2004, 0]);

  // Biblioteca: agregar, subir imagen, leerla para el canvas, quitarla y eliminar.
  assert.match(errorDe(s.call("agregarPokemon", { nombre: "charizard" })), /ya está/);
  // Biblioteca de MyL: separada (mismo nombre permitido en cada una) y fuera de la Story Pokémon.
  const myl = s.ok("agregarPokemon", { nombre: "Charizard", juego: "MyL" }).result;
  assert.match(errorDe(s.call("agregarPokemon", { nombre: "charizard", juego: "MyL" })), /ya está/);
  assert.equal(s.ok("bootstrap").data.pokemon.find(x => x.id === myl.id).juego, "MyL");
  assert.equal(s.ok("bootstrap").data.pokemon.filter(x => x.nombre === "Charizard").length, 2);
  s.ok("eliminarPokemon", { id: myl.id });
  const kyo = s.ok("agregarPokemon", { nombre: "Kyogre" }).result;
  assert.match(errorDe(s.call("imagenPokemon", { id: kyo.id, archivo: { mime: "image/gif", base64: "R0lG" } })), /JPG, PNG o WEBP/);
  s.ok("imagenPokemon", { id: kyo.id, archivo: { mime: "image/png", base64: "iVBORw0KGgo" } });
  assert.match(s.ok("bootstrap").data.pokemon.find(x => x.id === kyo.id).imagen, /^drive:/);
  const imgs = s.ok("imagenesPokemon", { ids: [kyo.id, lib[0].id] }).data;
  assert.deepEqual(Object.keys(imgs), [kyo.id], "solo vienen las que tienen imagen");
  assert.equal(imgs[kyo.id], "data:image/png;base64,iVBORw0KGgo");

  // Guardar la story: datos del evento y Pokémon del Top 5 (deben existir en la biblioteca).
  const [ana, beto] = t.jugadores;
  assert.match(errorDe(s.call("storyTorneo", { id: r.id, jugadores: [{ id: ana.id, principal: "Mew", w: 4 }] })), /Mew .*no está en la biblioteca/);
  s.ok("storyTorneo", { id: r.id, tipoEvento: "Liga Pokémon", temporada: "Temporada 2027", categoria: "Cup",
    jugadores: [{ id: ana.id, nombrePila: "Ana", apellido: "Rojas", instagram: " @@ana.tcg ", w: 4, l: 0, t: 0, principal: "kyogre", secundario: "Charizard" }, { id: beto.id, nombrePila: "Beto", apellido: "Díaz", w: 2, l: 1, t: 1, principal: "Lugia" }] });
  t = s.ok("bootstrap").data.torneos.find(x => x.id === r.id);
  // El @ de Instagram queda en la ficha del cliente ligado al jugador (para los torneos siguientes).
  assert.equal(s.ok("bootstrap").data.clientes.find(c => c.id === ana.clienteId).instagram, "@ana.tcg");
  assert.deepEqual([t.temporada, t.categoria], ["Temporada 2027", "Cup"]);
  assert.deepEqual(t.jugadores.map(j => [j.principal, j.secundario]), [["Kyogre", "Charizard"], ["Lugia", ""]]);
  // Renombrar: los torneos que lo tienen elegido pasan al nombre nuevo.
  const chari = s.ok("bootstrap").data.pokemon.find(x => x.nombre === "Charizard");
  assert.match(errorDe(s.call("renombrarPokemon", { id: chari.id, nombre: "lugia" })), /ya está/);
  assert.equal(s.ok("renombrarPokemon", { id: chari.id, nombre: "Charizard ex" }).result.jugadores, 1);
  assert.equal(s.ok("bootstrap").data.torneos.find(x => x.id === r.id).jugadores[0].secundario, "Charizard ex");
  s.ok("imagenPokemon", { id: kyo.id, quitar: true });
  s.ok("eliminarPokemon", { id: kyo.id });
  assert.equal(s.ok("bootstrap").data.pokemon.some(x => x.id === kyo.id), false);
});

test("caja: líneas por monto con cantidad (bazar: 3 bebidas) pasan a la venta con su cantidad", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-10-20" }).result;
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Bazar", descripcion: "Bebida", cantidad: 0, precio: 1500 }], pagos: [{ medio: "efectivo", monto: 0 }] })), /cantidad/);
  const t = s.ok("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Bazar", descripcion: "Bebida", cantidad: 3, precio: 1500 }, { categoria: "Bazar", descripcion: "Snack", precio: 1000 }], pagos: [{ medio: "efectivo", monto: 5500 }] }).result;
  let d = s.ok("bootstrap").data;
  const tk = d.cajas[0].tickets.find(x => x.id === t.id);
  assert.deepEqual(tk.lineas.map(l => [l.descripcion, l.cantidad, l.precio, l.monto]), [["Bebida", 3, 1500, 4500], ["Snack", 1, 1000, 1000]]);
  assert.equal(tk.total, 5500);
  s.ok("cerrarCaja", { id: caja.id });
  d = s.ok("bootstrap").data;
  const v = d.ventas.find(x => x.id.startsWith("BAZ-"));
  assert.deepEqual(v.lineas.map(l => [l.descripcion, l.cantidad, l.precio]), [["Bebida", 3, 1500], ["Snack", 1, 1000]]);
  assert.equal(v.total, 5500);
});

test("torneos: sobres sueltos de premio (sin stock, $6.000 c/u) suman al costo del torneo", () => {
  const s = createServer();
  const t = s.ok("crearTorneo", { nombre: "Chill", fecha: "2026-10-27", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "A B", lugar: 1 }] }).result;
  s.ok("premiosTorneo", { id: t.id, premios: [{ sobres: true, cantidad: 3 }] });
  let tr = s.ok("bootstrap").data.torneos[0];
  assert.deepEqual([tr.sobres, tr.sobresMonto, tr.resultado.premiosBruto], [3, 18000, 18000]);
  s.ok("sobresTorneo", { id: t.id, cantidad: 2, precio: 5000 });
  tr = s.ok("bootstrap").data.torneos[0];
  assert.deepEqual([tr.sobres, tr.sobresMonto], [2, 10000]);
  s.ok("sobresTorneo", { id: t.id, cantidad: 0 });
  assert.equal(s.ok("bootstrap").data.torneos[0].resultado.premiosBruto, 0);
});

test("torneos: sobres de participación (uno por jugador, $1.500, sin boleta) se descuentan del margen tal cual", () => {
  const s = createServer();
  const t = s.ok("crearTorneo", { nombre: "Chill", fecha: "2026-10-28", formato: "Torneo The Chill", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "A B", lugar: 1 }, { popId: "2", nombre: "C D", lugar: 2 }] }).result;
  s.ok("participacionTorneo", { id: t.id, cantidad: 2 });
  let tr = s.ok("bootstrap").data.torneos[0];
  assert.deepEqual([tr.participacion, tr.participacionMonto, tr.resultado.premiosBruto, tr.resultado.premiosNeto], [2, 3000, 3000, 3000]);
  assert.equal(Math.round(tr.resultado.margen), Math.round(10000 / 1.19 - 3000));
  s.ok("participacionTorneo", { id: t.id, cantidad: 0 });
  assert.equal(s.ok("bootstrap").data.torneos[0].resultado.premiosBruto, 0);
});

test("eliminar cliente: solo sin historial (ventas o torneos) y solo administrador", () => {
  const s = createServer();
  const nuevo = s.ok("guardarCliente", { nombre: "Cliente Duplicado" }).result;
  const conVenta = s.ok("guardarCliente", { nombre: "Cliente Con Venta" }).result;
  s.ok("crearVenta", { fecha: "2026-12-01", clienteId: conVenta.id, medioPago: "efectivo", lineas: [{ categoria: "Singles", monto: 1000 }] });
  assert.match(errorDe(s.call("eliminarCliente", { id: conVenta.id })), /tiene 1 venta: no se puede eliminar.*Activo/);
  assert.equal(s.ok("eliminarCliente", { id: nuevo.id }).result.nombre, "Cliente Duplicado");
  assert.equal(s.ok("bootstrap").data.clientes.some(c => c.id === nuevo.id), false);
  assert.match(errorDe(s.call("eliminarCliente", { id: nuevo.id })), /no existe/);
});

test("abono de deuda en el mismo ticket: pagado con TUU, queda como abono de la venta y se deshace al volver a abrir", () => {
  const s = createServer();
  // Deuda: caja anterior con un ticket pendiente.
  let caja = s.ok("abrirCaja", { fecha: "2026-11-20" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Cliente Deudor", lineas: [{ categoria: "Singles", monto: 10000 }], pagos: [{ medio: "pendiente", monto: 10000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const deuda = s.ok("bootstrap").data.ventas.find(v => v.cliente === "Cliente Deudor");
  assert.equal(deuda.saldo, 10000);
  // Hoy: inscripción + abono de 6.000 en un solo pago TUU.
  caja = s.ok("abrirCaja", { fecha: "2026-11-27" }).result;
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, cliente: "Cliente Deudor", lineas: [{ categoria: "Abono", ventaId: deuda.id, monto: 12000 }], pagos: [{ medio: "debito", monto: 12000 }] })), /debe \$10000/);
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, cliente: "Cliente Deudor", lineas: [{ categoria: "Abono", ventaId: deuda.id, monto: 6000 }], pagos: [{ medio: "pendiente", monto: 6000 }] })), /no puede quedar pendiente/);
  const t = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Cliente Deudor", lineas: [{ categoria: "Singles", monto: 8000 }, { categoria: "Abono", ventaId: deuda.id, monto: 6000 }], pagos: [{ medio: "debito", monto: 14000 }] }).result;
  s.ok("cerrarCaja", { id: caja.id });
  let d = s.ok("bootstrap").data;
  let v = d.ventas.find(x => x.id === deuda.id);
  assert.equal(v.saldo, 4000, "la deuda baja en el abono");
  const cob = v.cobros.find(c => /abono de deuda/.test(c.notas));
  assert.deepEqual([cob.monto, cob.medioPago, cob.fecha], [6000, "debito", "2026-11-27"]);
  assert.equal(d.ventas.filter(x => x.notas && x.notas.indexOf("Ticket " + t.id) === 0).length, 1, "solo se crea la venta de lo nuevo (singles)");
  assert.ok(v.comision > 0, "la venta abonada lleva su parte de la comisión TUU");
  // Volver a abrir el ticket deshace el abono.
  s.ok("reabrirCaja", { id: caja.id });
  s.ok("volverTicket", { id: t.id });
  d = s.ok("bootstrap").data;
  v = d.ventas.find(x => x.id === deuda.id);
  assert.deepEqual([v.saldo, v.comision], [10000, 0]);
});

test("compra de singles a cliente en abonos: total, abonos en Finanzas y lo que falta", () => {
  const s = createServer();
  assert.match(errorDe(s.call("crearCompraCliente", { fecha: "2026-12-01", cliente: "Vendedor Prueba", total: 50000, abono: 60000 })), /no puede ser mayor a 50000/);
  const r = s.ok("crearCompraCliente", { fecha: "2026-12-01", cliente: "Vendedor Prueba", total: 50000, abono: 10000, cuenta: "caja", detalle: "lote" }).result;
  assert.equal(r.debe, 40000);
  let d = s.ok("bootstrap").data;
  let x = d.comprasClientes.find(c => c.id === r.id);
  assert.deepEqual([x.total, x.abonado, x.saldo, x.cliente], [50000, 10000, 40000, "Vendedor Prueba"]);
  const mov = d.movimientos.find(m => m.referencia === r.id);
  assert.deepEqual([mov.categoria, mov.subcategoria, mov.monto, mov.cuenta], ["compra", "Singles · Vendedor Prueba", 10000, "caja"]);
  assert.ok(d.clientes.some(c => c.nombre === "Vendedor Prueba"), "el cliente queda registrado");
  assert.match(errorDe(s.call("abonarCompraCliente", { id: r.id, monto: 50000, fecha: "2026-12-05" })), /no puede ser mayor a 40000/);
  s.ok("abonarCompraCliente", { id: r.id, monto: 40000, fecha: "2026-12-05", cuenta: "banco" });
  x = s.ok("bootstrap").data.comprasClientes.find(c => c.id === r.id);
  assert.deepEqual([x.abonado, x.saldo, x.abonos.length], [50000, 0, 2]);
  assert.match(errorDe(s.call("abonarCompraCliente", { id: r.id, monto: 1, fecha: "2026-12-06" })), /ya está pagada/);
});

test("vendedor: vende, edita tickets, cambia precios y maneja torneos; no ve costos ni finanzas", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  s.ok("guardarUsuario", { email: "vende@gsprime.cl", nombre: "Vende", rol: "vendedor" });
  assert.equal(s.as("vende@gsprime.cl").call("abrirCaja", { fecha: "2026-10-12" }).code, "SIN_PERMISO", "solo la caja de hoy");
  const caja = s.as("admin@gsprime.cl").ok("abrirCaja", { fecha: "2026-10-12" }).result;
  s.as("vende@gsprime.cl");
  const precio = s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).precio;
  const t = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Juan Pérez", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }], pagos: [{ medio: "efectivo", monto: precio }] }).result;
  s.ok("guardarTicket", { id: t.id, cajaId: caja.id, cliente: "Juan Pérez", lineas: [{ productoId: prods.miniTin.id, cantidad: 2 }], pagos: [{ medio: "efectivo", monto: precio * 2 }] });
  s.ok("guardarTicket", { cajaId: caja.id, tipo: "egreso", cliente: "Pedro Prueba", lineas: [{ categoria: "compra_singles", descripcion: "lote", monto: 5000 }] });
  s.ok("precioProducto", { id: prods.miniTin.id, precioVenta: 9990 });
  assert.equal(s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).precio, 9990);
  // Lo que no le corresponde
  for (const [accion, datos] of [["anularTicket", { id: t.id }], ["cerrarCaja", { id: caja.id }], ["guardarProducto", { nombre: "X" }], ["crearVenta", {}],
    ["guardarMovimiento", {}], ["premiosTorneo", {}], ["juezTorneo", {}], ["registrarSalida", {}], ["registrarCobro", {}], ["guardarUsuario", {}], ["auditoria", {}]]) {
    assert.equal(s.call(accion, datos).code, "SIN_PERMISO", accion);
  }
  // La foto de datos no trae costos, márgenes ni finanzas
  const d = s.ok("bootstrap").data;
  assert.equal(d.user.rol, "vendedor");
  assert.equal(d.movimientos.length, 0);
  assert.equal(d.compras.length, 0);
  assert.ok(d.lotes.length && d.lotes.every(l => !("costo" in l) && !("costoNeto" in l) && !("gananciaProyectada" in l)));
  assert.ok(d.productos.every(p => !("ultimoCosto" in p)));
  // Al cerrar (admin), la venta queda a nombre de quien registró el ticket
  s.as("admin@gsprime.cl").ok("cerrarCaja", { id: caja.id });
  const v = s.ok("bootstrap").data.ventas.find(x => /Ticket TK-20261012-01/.test(x.notas));
  assert.equal(v.vendedor, "vende@gsprime.cl");
  assert.ok(s.ok("bootstrap").data.movimientos.length > 0, "el admin sí ve finanzas");
});

test("en línea: cada guardado deja un sello que las otras pantallas consultan con 'cambios'", () => {
  const s = createServer();
  s.ok("guardarUsuario", { email: "vende@gsprime.cl", nombre: "Vende", rol: "vendedor" });
  const antes = s.as("vende@gsprime.cl").ok("cambios").data.cambio;
  assert.equal(s.ok("bootstrap").data.cambio, antes, "la foto trae el mismo sello");
  const r = s.as("admin@gsprime.cl").ok("guardarCliente", { nombre: "Cliente Nuevo" });
  assert.equal(r.data.cambio, s.ok("cambios").data.cambio, "quien guarda ya queda al día");
  const ahora = s.as("vende@gsprime.cl").ok("cambios").data.cambio;
  assert.notEqual(ahora, antes);
  assert.match(ahora, /\|admin@gsprime\.cl$/);
});

test("caja reabierta: su TUU ya pasado sigue por abonar (no suma al saldo antes de que llegue)", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-11-08" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Ana", lineas: [{ categoria: "Singles", monto: 8000 }], pagos: [{ medio: "debito", monto: 8000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const venta = (d) => d.ventas.find(v => v.tuuAbono);
  assert.equal(venta(s.ok("bootstrap").data).tuuAbono.porAbonar, true);
  s.ok("reabrirCaja", { id: caja.id });
  const v = venta(s.ok("bootstrap").data);
  assert.ok(v, "sigue con su estado de abono");
  assert.equal(v.tuuAbono.porAbonar, true);
});

test("torneo: corregir el valor de la inscripción (800 → 8000) corrige sus tickets en la caja", () => {
  const s = createServer();
  const t = s.ok("crearTorneo", { nombre: "Liga", fecha: "2026-10-28", formato: "Liga", inscripcion: 800,
    jugadores: [{ popId: "1", nombre: "Ana Uno", lugar: 1 }, { popId: "2", nombre: "Beto Dos", lugar: 2 }, { popId: "3", nombre: "Caro Tres", lugar: 3 }] }).result;
  const tickets = () => s.ok("bootstrap").data.cajas.find(c => c.fecha === "2026-10-28").tickets.filter(x => x.estado === "abierto");
  const de = (nombre) => tickets().find(x => x.cliente === nombre);
  // Ana ya pagó con débito; Beto sumó una bebida y sigue pendiente
  const a = de("Ana Uno");
  s.ok("guardarTicket", { ...a, pagos: [{ medio: "debito", monto: 800 }] });
  const b = de("Beto Dos");
  s.ok("guardarTicket", { ...b, lineas: b.lineas.concat([{ categoria: "Bazar", descripcion: "Bebida", monto: 1200 }]), pagos: [{ medio: "pendiente", monto: 2000 }] });
  const r = s.ok("editarTorneo", { id: t.id, nombre: "Liga", formato: "Liga", inscripcion: 8000 }).result;
  assert.equal(r.tickets, 3);
  assert.deepEqual(de("Ana Uno").pagos, [{ medio: "debito", monto: 8000 }]);
  assert.equal(de("Beto Dos").total, 9200);
  assert.deepEqual(de("Beto Dos").pagos, [{ medio: "pendiente", monto: 9200 }]);
  assert.equal(de("Caro Tres").total, 8000);
  const tor = s.ok("bootstrap").data.torneos.find(x => x.id === t.id);
  assert.equal(tor.inscripcion, 8000);
  assert.equal(tor.resultado.inscripciones, 24000);
  // Con la caja cerrada ya no se puede: hay que volver a abrir los tickets
  s.ok("cerrarCaja", { id: tor.cajaId });
  assert.match(errorDe(s.call("editarTorneo", { id: t.id, nombre: "Liga", formato: "Liga", inscripcion: 5000 })), /ya pasaron a Ventas/);
});

test("pago al juez: por participante o fijo, en efectivo (caja) o como deuda por pagar al juez", () => {
  const s = createServer();
  const t = s.ok("crearTorneo", { nombre: "Liga", fecha: "2026-10-28", formato: "Liga", inscripcion: 5000,
    jugadores: [{ popId: "1", nombre: "Ana Uno", lugar: 1 }, { popId: "2", nombre: "Beto Dos", lugar: 2 }] }).result;
  const tor = () => s.ok("bootstrap").data.torneos.find(x => x.id === t.id);
  // Deuda: requiere juez; queda en Por pagar a clientes, sin ticket en la caja
  assert.match(errorDe(s.call("juezTorneo", { id: t.id, monto: 1400, forma: "jugador", pago: "deuda" })), /elige al juez/);
  let r = s.ok("juezTorneo", { id: t.id, monto: 1400, forma: "jugador", porJugador: 700, pago: "deuda", juez: "Juez Pérez" }).result;
  assert.ok(r.deuda && !r.ticket);
  let d = s.ok("bootstrap").data;
  const ccl = d.comprasClientes.find(x => x.id === r.deuda);
  assert.deepEqual([ccl.tipo, ccl.cliente, ccl.total, ccl.saldo], ["juez", "Juez Pérez", 1400, 1400]);
  assert.ok(d.clientes.some(c => c.nombre === "Juez Pérez"), "el juez queda como cliente");
  assert.deepEqual([tor().juez, tor().juezForma, tor().juezPorJugador, tor().juezPago], [1400, "jugador", 700, "deuda"]);
  // Abonarle: egreso de Finanzas categoría torneo (juez)
  s.ok("abonarCompraCliente", { id: r.deuda, monto: 400, cuenta: "caja" });
  const mov = s.ok("bootstrap").data.movimientos.find(m => m.referencia === r.deuda);
  assert.deepEqual([mov.categoria, mov.subcategoria, mov.monto], ["torneo", "Juez · Juez Pérez", 400]);
  assert.match(errorDe(s.call("juezTorneo", { id: t.id, monto: 300, pago: "deuda", juez: "Juez Pérez" })), /ya se le abonaron/);
  // Sube el monto: la misma deuda se actualiza
  assert.equal(s.ok("juezTorneo", { id: t.id, monto: 2000, forma: "fijo", pago: "deuda", juez: "Juez Pérez" }).result.deuda, r.deuda);
  assert.equal(s.ok("bootstrap").data.comprasClientes.find(x => x.id === r.deuda).saldo, 1600);
  // Otro torneo en efectivo: egreso en la caja, sin deuda
  const t2 = s.ok("crearTorneo", { nombre: "Liga 2", fecha: "2026-10-28", formato: "Liga", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "Ana Uno", lugar: 1 }] }).result;
  r = s.ok("juezTorneo", { id: t2.id, monto: 700, forma: "jugador", pago: "efectivo", juez: "Juez Pérez" }).result;
  assert.ok(r.ticket && !r.deuda);
  // Cambiar de deuda a efectivo con la deuda sin abonos: la deuda se anula
  const t3 = s.ok("crearTorneo", { nombre: "Liga 3", fecha: "2026-10-28", formato: "Liga", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "Ana Uno", lugar: 1 }] }).result;
  const dd = s.ok("juezTorneo", { id: t3.id, monto: 700, pago: "deuda", juez: "Otro Juez" }).result.deuda;
  r = s.ok("juezTorneo", { id: t3.id, monto: 700, pago: "efectivo", juez: "Otro Juez" }).result;
  assert.ok(r.ticket && !r.deuda);
  assert.ok(!s.ok("bootstrap").data.comprasClientes.some(x => x.id === dd), "deuda anulada");
});

test("usuarios: el administrador elimina un usuario (no a sí mismo ni al último admin)", () => {
  const s = createServer();
  s.ok("guardarUsuario", { email: "vende@gsprime.cl", nombre: "Vende", rol: "vendedor" });
  assert.match(errorDe(s.call("eliminarUsuario", { email: "admin@gsprime.cl" })), /propia cuenta/);
  assert.equal(s.as("vende@gsprime.cl").call("eliminarUsuario", { email: "admin@gsprime.cl" }).code, "SIN_PERMISO");
  s.as("admin@gsprime.cl").ok("eliminarUsuario", { email: "vende@gsprime.cl" });
  assert.ok(!s.ok("bootstrap").data.usuarios.some(u => u.email === "vende@gsprime.cl"));
  assert.equal(s.as("vende@gsprime.cl").call("bootstrap").code, "NO_AUTORIZADO");
  assert.match(errorDe(s.as("admin@gsprime.cl").call("eliminarUsuario", { email: "nadie@gsprime.cl" })), /no existe/);
});

test("saldo a favor: compra de singles con crédito, uso como medio de pago (mismo día y después) y canje en dinero", () => {
  const s = createServer();
  const { prods } = conInventario(s);
  const precio = s.ok("bootstrap").data.productos.find(p => p.id === prods.miniTin.id).precio;
  const caja = s.ok("abrirCaja", { fecha: "2026-10-12" }).result;
  const saldoDe = (nombre) => (s.ok("bootstrap").data.saldosFavor.find(x => x.cliente === nombre) || { saldo: 0 }).saldo;
  // Solo la compra de singles se paga con saldo a favor
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, tipo: "egreso", cuenta: "saldo", lineas: [{ categoria: "gav", monto: 1000 }] })), /Solo la compra de singles/);
  const carga = s.ok("guardarTicket", { cajaId: caja.id, tipo: "egreso", cuenta: "saldo", cliente: "Pedro Prueba", lineas: [{ categoria: "compra_singles", descripcion: "lote", monto: 30000 }] }).result;
  assert.equal(saldoDe("Pedro Prueba"), 30000, "cuenta desde la caja abierta");
  // Lo usa el mismo día: una Mini Tin con saldo + singles mitad saldo mitad efectivo
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, cliente: "Pedro Prueba", lineas: [{ categoria: "Singles", monto: 40000 }], pagos: [{ medio: "saldo", monto: 40000 }] })), /no alcanza/);
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Singles", monto: 1000 }], pagos: [{ medio: "saldo", monto: 1000 }] })), /nombre del cliente/);
  const uso = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Pedro Prueba", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }, { categoria: "Singles", monto: 4000 }],
    pagos: [{ medio: "saldo", monto: precio + 2000 }, { medio: "efectivo", monto: 2000 }] }).result;
  assert.equal(saldoDe("Pedro Prueba"), 30000 - precio - 2000);
  // Editar el mismo ticket no choca con su propio uso
  s.ok("guardarTicket", { id: uso.id, cajaId: caja.id, cliente: "Pedro Prueba", lineas: [{ productoId: prods.miniTin.id, cantidad: 1 }, { categoria: "Singles", monto: 4000 }],
    pagos: [{ medio: "saldo", monto: precio + 2000 }, { medio: "efectivo", monto: 2000 }] });
  const antes = s.ok("bootstrap").data;
  s.ok("cerrarCaja", { id: caja.id });
  const d = s.ok("bootstrap").data;
  const quedan = 30000 - precio - 2000;
  assert.equal(saldoDe("Pedro Prueba"), quedan, "al cerrar queda registrado");
  const sf = d.saldosFavor.find(x => x.cliente === "Pedro Prueba");
  assert.deepEqual(sf.movimientos.map(m => m.tipo).sort(), ["carga", "uso", "uso"]);
  // La compra queda como costo en la cuenta Saldo a favor (no es dinero)
  const mov = d.movimientos.find(m => m.referencia === carga.id);
  assert.deepEqual([mov.categoria, mov.cuenta, mov.monto], ["compra", "saldo", 30000]);
  // Las ventas pagadas con saldo quedan como venta normal con medio "saldo"
  const ventas = d.ventas.filter(v => /Ticket TK-20261012-02/.test(v.notas));
  assert.equal(ventas.length, 2);
  assert.ok(ventas.every(v => v.medioPago === "saldo"));
  // Canje en dinero: hasta lo disponible; sale de caja como "Canje de saldo a favor"
  const cid = sf.clienteId;
  assert.match(errorDe(s.call("canjearSaldo", { clienteId: cid, monto: quedan + 1, cuenta: "caja" })), /El monto a canjear/);
  const r = s.ok("canjearSaldo", { clienteId: cid, monto: 3000, cuenta: "banco" }).result;
  assert.equal(r.queda, quedan - 3000);
  const m2 = s.ok("bootstrap").data.movimientos.find(m => m.id === r.movimiento);
  assert.deepEqual([m2.categoria, m2.cuenta, m2.monto], ["canje_saldo", "banco", 3000]);
  assert.equal(saldoDe("Pedro Prueba"), quedan - 3000);
  // Volver a abrir el ticket de uso: su uso se deshace (vuelve a contar como caja abierta)
  s.ok("reabrirCaja", { id: caja.id });
  s.ok("volverTicket", { id: uso.id });
  assert.equal(saldoDe("Pedro Prueba"), quedan - 3000, "sigue igual: ahora cuenta desde la caja abierta");
  s.ok("anularTicket", { id: uso.id });
  assert.equal(saldoDe("Pedro Prueba"), quedan - 3000 + precio + 2000);
});

test("por pagar a clientes: el administrador anula una deuda (y sus abonos); las de juez se cambian en el torneo", () => {
  const s = createServer();
  const r = s.ok("crearCompraCliente", { fecha: "2026-10-12", cliente: "Pedro Prueba", total: 10000, abono: 2000, cuenta: "caja" }).result;
  let d = s.ok("bootstrap").data;
  const mov = d.movimientos.find(m => m.referencia === r.id);
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("anularCompraCliente", { id: r.id }).code, "SIN_PERMISO");
  assert.equal(s.as("admin@gsprime.cl").ok("anularCompraCliente", { id: r.id }).result.abonos, 1);
  d = s.ok("bootstrap").data;
  assert.ok(!d.comprasClientes.some(x => x.id === r.id));
  assert.equal(d.movimientos.find(m => m.id === mov.id).anulado, true);
  const t = s.ok("crearTorneo", { nombre: "Liga", fecha: "2026-10-28", formato: "Liga", inscripcion: 5000, jugadores: [{ popId: "1", nombre: "Ana Uno", lugar: 1 }] }).result;
  const dj = s.ok("juezTorneo", { id: t.id, monto: 700, pago: "deuda", juez: "Juez X" }).result.deuda;
  assert.match(errorDe(s.call("anularCompraCliente", { id: dj })), /desde el torneo/);
});

test("pago con cartas: la venta queda pagada y la compra de singles aparece en la caja (y en Finanzas), sin mover dinero", () => {
  const s = createServer();
  const caja = s.ok("abrirCaja", { fecha: "2026-10-12" }).result;
  assert.match(errorDe(s.call("guardarTicket", { cajaId: caja.id, lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "cartas", monto: 8000 }] })), /nombre del cliente/);
  const t = s.ok("guardarTicket", { cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "cartas", monto: 8000 }] }).result;
  const compras = () => s.ok("bootstrap").data.cajas.find(c => c.id === caja.id).tickets.filter(x => x.tipo === "egreso" && x.estado !== "anulado");
  assert.equal(compras().length, 1, "la compra se ve en la caja del día");
  assert.deepEqual([compras()[0].cuenta, compras()[0].total, compras()[0].cliente, compras()[0].lineas[0].categoria], ["cartas", 8000, "Ana Rojas", "compra_singles"]);
  // Editar la venta ajusta la compra; sin cartas, la compra se anula
  s.ok("guardarTicket", { id: t.id, cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "cartas", monto: 5000 }, { medio: "efectivo", monto: 3000 }] });
  assert.deepEqual(compras().map(x => x.total), [5000]);
  s.ok("guardarTicket", { id: t.id, cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "efectivo", monto: 8000 }] });
  assert.equal(compras().length, 0);
  s.ok("guardarTicket", { id: t.id, cajaId: caja.id, cliente: "Ana Rojas", lineas: [{ categoria: "Torneo", monto: 8000 }], pagos: [{ medio: "cartas", monto: 8000 }] });
  assert.equal(compras().length, 1);
  s.ok("cerrarCaja", { id: caja.id });
  const d = s.ok("bootstrap").data;
  const v = d.ventas.find(x => /Ticket TK-20261012-01/.test(x.notas));
  assert.deepEqual([v.medioPago, v.saldo, v.total], ["cartas", 0, 8000]);
  const mov = d.movimientos.find(m => m.categoria === "compra" && m.cuenta === "cartas" && !m.anulado);
  assert.deepEqual([mov.monto, mov.subcategoria], [8000, "Singles · Ana Rojas · Pago con cartas (TK-20261012-01)"]);
  assert.equal(d.movimientos.filter(m => m.cuenta === "cartas" && !m.anulado).length, 1, "una sola compra");
  // Anular la venta (en una caja abierta) anula su compra
  const caja2 = s.ok("abrirCaja", { fecha: "2026-10-13" }).result;
  const t2 = s.ok("guardarTicket", { cajaId: caja2.id, cliente: "Beto", lineas: [{ categoria: "Singles", monto: 3000 }], pagos: [{ medio: "cartas", monto: 3000 }] }).result;
  s.ok("anularTicket", { id: t2.id });
  assert.equal(s.ok("bootstrap").data.cajas.find(c => c.id === caja2.id).tickets.filter(x => x.tipo === "egreso" && x.estado === "abierto").length, 0);
});

test("pedidos: sin fecha de lanzamiento y sin confirmar se facturan por lo pedido; el último costo usa la fecha de creación", () => {
  const s = createServer();
  const { prods } = preventa30th(s);
  const base = { proveedorId: asmodee(s).id, productoId: prods.binderEng.id, costoNeto: 30000 };
  const a = s.ok("guardarPreventa", { ...base, solicitado: 7 }).result;
  const d = s.ok("bootstrap").data;
  assert.ok(!d.preventas.find((x) => x.id === a.id).lanzamiento);
  assert.match(d.preventas.find((x) => x.id === a.id).fechaRef, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(d.preventas[d.preventas.length - 1].id, a.id, "sin fecha: al final");
  s.ok("crearCompra", { preventas: [a.id], factura: "SF-1", fecha: "2026-12-30" });
  const pv1 = s.ok("bootstrap").data.preventas.find((x) => x.id === a.id);
  assert.deepEqual([pv1.estado, pv1.asignado, pv1.diferencia], ["recibida", 7, 0]);
  const cero = s.ok("guardarPreventa", { ...base, solicitado: 5 }).result;
  s.ok("registrarAsignacion", { lineas: [{ id: cero.id, asignado: 0 }] });
  assert.match(errorDe(s.call("crearCompra", { preventas: [cero.id], factura: "SF-2", fecha: "2026-12-30" })), /no se puede facturar/);
  assert.deepEqual(s.ok("bootstrap").data.proveedores.map((x) => x.nombre).sort(), ["Asmodee", "Fénix", "Imexporta"]);
});

test("marca: se guarda bien escrita, distingue productos iguales de otra marca y se completa en los antiguos", () => {
  const s = createServer();
  const prov = asmodee(s).id;
  const pedir = (producto, marca) => s.ok("guardarPreventa", { proveedorId: prov, producto, marca, solicitado: 1, costoNeto: 100 }).result.productoId;
  const prod = (id) => s.ok("bootstrap").data.productos.find((x) => x.id === id);
  const a = pedir("Protectores Negro", "top deck");
  const b = pedir("Protectores Negro", "GameGenic");
  assert.notEqual(a, b);
  assert.deepEqual([prod(a).marca, prod(a).nombreCompleto, prod(b).marca], ["TopDeck", "TopDeck – Protectores Negro", "GameGenic"]);
  assert.equal(pedir("Protectores Negro", "TopDeck"), a);
  assert.equal(pedir("TopDeck – Protectores Negro", "TopDeck"), a, "también como aparece en el catálogo");
  const c = pedir("Dados Rojos", "Chessex");
  assert.equal(prod(pedir("Dados Azules", "chessex")).marca, "Chessex", "la marca escrita se reutiliza");
  const m = prod(pedir("MITOS Y LEYENDAS - HIJOS DE DAANA - BOOSTER BOX ESP"));
  assert.deepEqual([m.marca, m.edicion, m.nombre], ["MyL", "Hijos De Daana", "Booster Box"]);
  // Producto antiguo sin marca: la toma al pedirlo de nuevo, y editar sin indicar marca no la borra.
  const viejo = s.ok("guardarProducto", { nombre: "Mini Tin", edicion: "X", idioma: "ENG", tipo: "Tin / Mini Tin" }).result;
  assert.equal(viejo.marca, "");
  assert.equal(pedir("X - Mini Tin ENG", "Pokémon"), viejo.id);
  s.ok("guardarProducto", { id: viejo.id, nombre: "Mini Tin", edicion: "X", idioma: "ENG", tipo: "Tin / Mini Tin" });
  assert.equal(prod(viejo.id).marca, "Pokémon");
  s.ok("fijarMarcas", { marcas: [{ productoId: c, marca: "Mitos y Leyendas" }] });
  assert.equal(prod(c).marca, "MyL");
  assert.match(errorDe(s.call("fijarMarcas", { marcas: [{ productoId: c, marca: "" }] })), /Falta la marca/);
});

test("marca MyL: si el nombre ya dice Mitos y Leyendas, no se repite adelante", () => {
  const s = createServer();
  const a = s.ok("guardarProducto", { nombre: "Kit de mazos Mitos y Leyendas Espada Sagrada", marca: "MyL", tipo: "Otro" }).result;
  const b = s.ok("guardarProducto", { nombre: "Mazo Hijos de Daana", marca: "MyL", tipo: "Otro" }).result;
  const nombre = (id) => s.run(`Productos.nombreCompleto(Db.get('Productos','${id}'))`);
  assert.doesNotMatch(nombre(a.id), /^MyL/);
  assert.match(nombre(b.id), /^MyL – /);
});

test("unir clientes duplicados: todo pasa al que queda y el duplicado se elimina, con registro", () => {
  const s = createServer();
  const a = s.ok("guardarCliente", { nombre: "Cristopher Alegría" }).result;
  const b = s.ok("guardarCliente", { nombre: "Cristoher Alegria", idPokemon: "999", telefono: "56911112222" }).result;
  const caja = s.ok("abrirCaja", { fecha: "2026-10-12" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, cliente: "Cristoher Alegria", lineas: [{ categoria: "Singles", monto: 5000 }], pagos: [{ medio: "pendiente", monto: 5000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  s.ok("crearCompraCliente", { fecha: "2026-10-12", cliente: "Cristoher Alegria", total: 3000, abono: 0 });
  const t = s.ok("crearTorneo", { nombre: "Liga", fecha: "2026-10-28", formato: "Liga", inscripcion: 5000, jugadores: [{ popId: "999", nombre: "Cristoher Alegria", lugar: 1 }] }).result;
  s.ok("guardarUsuario", { email: "socio@gsprime.cl", nombre: "Socio", rol: "operador" });
  assert.equal(s.as("socio@gsprime.cl").call("unirClientes", { id: a.id, otroId: b.id }).code, "SIN_PERMISO");
  const r = s.as("admin@gsprime.cl").ok("unirClientes", { id: a.id, otroId: b.id }).result;
  assert.deepEqual([r.ventas, r.torneos], [1, 1]);
  const d = s.ok("bootstrap").data;
  assert.ok(!d.clientes.some(c => c.id === b.id), "el duplicado ya no está");
  const q = d.clientes.find(c => c.id === a.id);
  assert.deepEqual([q.idPokemon, q.telefono, q.deuda], ["999", "56911112222", 5000]);
  assert.match(q.notas, /Unido con CLI-\d+ \(Cristoher Alegria\)/);
  assert.equal(d.comprasClientes[0].cliente, "Cristopher Alegría");
  assert.equal(d.torneos.find(x => x.id === t.id).jugadores[0].cliente, "Cristopher Alegría");
  assert.ok(d.cajas[0].tickets.every(x => x.cliente === "Cristopher Alegría"), "los tickets quedan con el nombre correcto");
  assert.match(errorDe(s.call("unirClientes", { id: a.id, otroId: a.id })), /dos clientes distintos/);
});

test("clasificar egresos: cambia categoría y subcategoría en bloque, sin tocar monto ni detalle, todo o nada", () => {
  const s = createServer();
  const mov = (x) => s.ok("guardarMovimiento", Object.assign({ fecha: "2026-12-06", tipo: "egreso", cuenta: "caja" }, x)).result.id;
  const ver = (id) => s.ok("bootstrap").data.movimientos.find((m) => m.id === id);
  const a = mov({ categoria: "gav", subcategoria: "Premio | Torneo", monto: 1500, notas: "Helado" });
  const b = mov({ categoria: "gopm", subcategoria: "Mesas", monto: 3980 });
  const pr = s.ok("guardarMovimiento", { fecha: "2026-12-01", tipo: "ingreso", categoria: "prestamo", subcategoria: "Tía", monto: 5000, cuenta: "banco" }).result.id;
  const pago = mov({ categoria: "pago_prestamo", subcategoria: "Tía", monto: 1000 });
  // Todo o nada
  assert.match(errorDe(s.call("clasificarEgresos", { movimientos: [{ id: a, categoria: "torneo", clase: "Premios" }, { id: b, categoria: "activo", clase: "Sueldos" }] })), /subcategoría de/);
  assert.equal(ver(a).categoria, "gav");
  assert.match(errorDe(s.call("clasificarEgresos", { movimientos: [{ id: pr, categoria: "gav", clase: "Aseo" }] })), /no se clasifica/);
  assert.match(errorDe(s.call("clasificarEgresos", { movimientos: [{ id: pago, categoria: "gav", clase: "Aseo" }] })), /no se clasifica/);
  assert.match(errorDe(s.call("clasificarEgresos", { movimientos: [] })), /No hay egresos/);
  const r = s.ok("clasificarEgresos", { movimientos: [{ id: a, categoria: "torneo", clase: "Premios" }, { id: b, categoria: "activo", clase: "Muebles" }] }).result;
  assert.equal(r.cantidad, 2);
  const x = ver(a);
  assert.deepEqual([x.categoria, x.clase, x.categoriaLabel, x.subcategoria, x.monto, x.fecha, x.cuenta, x.notas], ["torneo", "Premios", "Operación y venta", "Premio | Torneo", 1500, "2026-12-06", "caja", "Helado"]);
  // Editar sin mandar la subcategoría la conserva; al cambiar de categoría se limpia
  s.ok("guardarMovimiento", { id: a, fecha: x.fecha, tipo: "egreso", categoria: "torneo", subcategoria: x.subcategoria, monto: 1600, cuenta: "caja" });
  assert.equal(ver(a).clase, "Premios");
  s.ok("guardarMovimiento", { id: a, fecha: x.fecha, tipo: "egreso", categoria: "gav", subcategoria: x.subcategoria, monto: 1600, cuenta: "caja" });
  assert.equal(ver(a).clase, "");
});

test("dividir un egreso: las partes suman el monto, la primera queda en el original y el saldo no cambia", () => {
  const s = createServer();
  const m = s.ok("guardarMovimiento", { fecha: "2026-10-09", tipo: "egreso", categoria: "gav", clase: "Arriendo", subcategoria: "Arriendo | Corredora", monto: 1715000, cuenta: "caja", notas: "arriendo + garantía + notaría" }).result;
  const egresos = () => s.ok("bootstrap").data.movimientos.filter(x => !x.anulado && x.tipo === "egreso").reduce((t, x) => t + x.monto, 0);
  const antes = egresos();
  const partes = [{ monto: 850000, categoria: "gav", clase: "Arriendo" }, { monto: 850000, categoria: "garantia", clase: "Garantía de arriendo" }, { monto: 15000, categoria: "gopm", clase: "Notaría" }];
  assert.match(errorDe(s.call("dividirMovimiento", { id: m.id, partes: partes.slice(0, 2) })), /deben ser iguales/);
  assert.match(errorDe(s.call("dividirMovimiento", { id: m.id, partes: [{ monto: 1715000, categoria: "gav", clase: "Arriendo" }] })), /al menos dos/);
  const r = s.ok("dividirMovimiento", { id: m.id, partes }).result;
  assert.equal(r.nuevos.length, 2);
  const d = s.ok("bootstrap").data;
  const todos = [r.id].concat(r.nuevos).map(id => d.movimientos.find(x => x.id === id));
  assert.deepEqual(todos.map(x => [x.monto, x.categoria, x.clase, x.fecha, x.cuenta]), [[850000, "gav", "Arriendo", "2026-10-09", "caja"], [850000, "garantia", "Garantía de arriendo", "2026-10-09", "caja"], [15000, "gopm", "Notaría", "2026-10-09", "caja"]]);
  assert.match(todos[1].notas, new RegExp("Dividido de " + m.id));
  assert.match(todos[0].notas, /Dividido en/);
  assert.equal(egresos(), antes, "el total no cambia");
  // No se dividen movimientos de otros módulos
  const caja = s.ok("abrirCaja", { fecha: "2026-10-12" }).result;
  s.ok("guardarTicket", { cajaId: caja.id, tipo: "egreso", lineas: [{ categoria: "gav", monto: 1000 }] });
  s.ok("cerrarCaja", { id: caja.id });
  const deCaja = s.ok("bootstrap").data.movimientos.find(x => /^TK-/.test(x.referencia || ""));
  assert.match(errorDe(s.call("dividirMovimiento", { id: deCaja.id, partes })), /otro módulo/);
});
