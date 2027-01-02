// Prueba end-to-end de la interfaz sobre la vista previa local (erp/dist/preview.html).
// Requiere generarla antes: npm run erp:preview (npm run test:erp lo hace solo).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { ERP } from "../dev/sources.mjs";

const PREVIEW = path.join(ERP, "dist", "preview.html");
const url = (user = "admin@gsprime.cl") => "file://" + PREVIEW + "?delay=0&user=" + encodeURIComponent(user);
const skip = !fs.existsSync(PREVIEW);

async function abrir(browser, opts = {}) {
  const page = await browser.newPage({ viewport: opts.viewport || { width: 1400, height: 950 } });
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));
  await page.goto(url(opts.user));
  await page.waitForSelector("#app:not(.hidden)");
  await historialToasts(page);
  return { page, errores };
}

/** Guarda cada mensaje que se muestra: con la máquina ocupada, un mensaje puede cambiar antes de que la prueba lo lea. */
const historialToasts = (page) => page.evaluate(() => {
  if (window.__toasts) return;
  window.__toasts = [];
  window.__vistos = 0;
  const original = GS.toast;
  GS.toast = function (msg, peligro) { window.__toasts.push(String(msg)); return original.apply(this, arguments); };
});

/** Compras abre en Pedidos; las facturas están en su segunda pestaña. */
const irFacturas = async (page) => { await page.click('[data-nav="preventas"]'); await page.click('.tabs [data-nav="compras"]'); };

const modal = (page) => page.locator("#modal-root .modal-overlay").last();
const cerrado = (page) => page.waitForSelector("#modal-root .modal-overlay", { state: "detached" });
// Espera un mensaje que calce (el visible o uno de los que aún no se han revisado) y lo marca como visto.
const toast = async (page, re) => esperarToast(page, re).catch(async (e) => {
  console.log("DIAG", JSON.stringify(await page.evaluate(() => ({ toasts: window.__toasts, vistos: window.__vistos,
    error: Array.from(document.querySelectorAll('.form-error.show')).map((x) => x.textContent), modal: (document.querySelector('#modal-root') || {}).innerText.slice(0, 300),
    boton: Array.from(document.querySelectorAll('#modal-root [type=submit]')).map((b) => b.textContent + (b.disabled ? ' (deshabilitado)' : '')) }))));
  throw e;
});
const esperarToast = async (page, re) => page.waitForFunction((src) => {
  const r = new RegExp(src);
  const lista = window.__toasts || [];
  for (let i = window.__vistos || 0; i < lista.length; i++) if (r.test(lista[i])) { window.__vistos = i + 1; return true; }
  return r.test(document.getElementById("toast-msg").textContent);
}, re.source);

test("preventas como carrito: agregar productos uno a uno, asignar en la tabla y en bloque", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="preventas"]');
    const form = page.locator("#agregar-preventa");
    assert.equal(await form.locator('select[name="proveedorId"] option:checked').textContent(), "Imexporta", "Imexporta viene por defecto");
    await form.locator('select[name="proveedorId"]').selectOption({ label: "Asmodee" });

    // Sin lista desplegable ni botón "Nuevo": el producto se escribe
    assert.equal(await form.locator('select[name="productoId"], [data-action="nuevoProductoPv"]').count(), 0);

    // Error visible en el mismo formulario
    await form.locator('button[type="submit"]').click();
    await form.locator(".form-error.show").waitFor();
    assert.match(await form.locator(".form-error").textContent(), /producto es obligatorio/);

    // Cualquier formato: se muestra en formato título y el idioma con su color (ESP verde, ENG azul)
    await form.locator('[name="producto"]').fill("pokemon tcg destined rivals - ELITE trainer box esp");
    assert.match(await form.locator("[data-producto]").textContent(), /Destined Rivals – Elite Trainer Box ESP/);
    assert.equal(await form.locator("[data-lang-badge]").getAttribute("class"), "lang-badge lang-ESP");
    await form.locator('[name="producto"]').fill("pokemon tcg 30th celebration - mini tin ING");
    assert.equal(await form.locator("[data-lang-badge]").getAttribute("class"), "lang-badge lang-ENG");

    // Nombre nuevo tal como viene de Asmodee: se interpreta y se crea al agregar
    await form.locator('[name="producto"]').fill("POKEMON TCG SURGING SPARKS - BOOSTER BOX ENGLISH");
    assert.match(await form.locator("[data-producto]").textContent(), /Surging Sparks – Booster Box ENG · Booster Box.*producto nuevo/);
    await form.locator('[name="lanzamiento"]').fill("2030-11-08");
    await form.locator('[name="solicitado"]').fill("20");
    await form.locator('[name="costoNeto"]').fill("120000");
    await form.locator('[name="pvp"]').fill("189990");
    // Imagen elegida desde el computador (PNG 1x1)
    await form.locator("[data-img-input]").setInputFiles({ name: "surging.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });
    await form.locator("[data-img-hint]", { hasText: "lista para guardar" }).waitFor();
    assert.match(await form.locator("[data-calc]").textContent(), /Total neto \$2\.400\.000.*Ganancia real \$39\.655/);
    // Varios productos a la vez: se arma la lista y se guardan juntos
    await form.locator('button[type="submit"]').click();
    await form.locator(".pv-lista tbody tr").waitFor();
    assert.match(await form.locator(".pv-lista").textContent(), /Surging Sparks – Booster Box ENG.*producto nuevo · con imagen.*08-11-2030.*\$2\.400\.000/s);

    // La fecha se mantiene para el siguiente producto; no hay campo proforma
    assert.equal(await form.locator('[name="proforma"]').count(), 0);
    assert.equal(await form.locator('[name="lanzamiento"]').inputValue(), "2030-11-08");
    assert.equal(await form.locator('[name="producto"]').inputValue(), "");
    // Producto que ya existe, escrito como aparece en el catálogo
    await form.locator('[name="producto"]').fill("Destined Rivals – Booster Box · ENG");
    await form.locator('[name="producto"]').dispatchEvent("change");
    await form.locator('[name="marca"]').selectOption("Pokémon");   // creado antes de que existiera la marca
    assert.match(await form.locator("[data-producto]").textContent(), /GS-\d{4}/);
    assert.doesNotMatch(await form.locator("[data-producto]").textContent(), /producto nuevo/);
    assert.equal(await form.locator('[name="pvp"]').inputValue(), "189990", "precarga el precio sugerido del catálogo");
    await form.locator('[name="solicitado"]').fill("5");
    await form.locator('[name="costoNeto"]').fill("118000");
    await form.locator('button[type="submit"]').click();
    assert.equal(await form.locator(".pv-lista tbody tr").count(), 2);
    // Quitar de la lista y volver a agregar
    await form.locator('.pv-lista [data-action="quitarDeListaPv"]').nth(1).click();
    assert.equal(await form.locator(".pv-lista tbody tr").count(), 1);
    await form.locator('[name="producto"]').fill("Destined Rivals – Booster Box · ENG");
    await form.locator('[name="producto"]').dispatchEvent("change");
    await form.locator('[name="marca"]').selectOption("Pokémon");   // creado antes de que existiera la marca
    await form.locator('[name="solicitado"]').fill("5");
    await form.locator('[name="costoNeto"]').fill("118000");
    await form.locator('button[type="submit"]').click();
    assert.match(await form.locator('[data-action="guardarListaPv"]').textContent(), /Guardar 2 productos/);
    await form.locator('[data-action="guardarListaPv"]').click();
    await toast(page, /2 productos agregados a Pedidos/);
    assert.equal(await form.locator(".pv-lista").count(), 0);
    const [PV1, PV2] = await page.evaluate(() => GS.state.data.preventas.map((p) => p.id).sort().slice(-2));
    // La tabla no muestra el PVI: solo el nombre y, debajo, la edición
    assert.doesNotMatch(await page.locator("#pv-tbody").textContent(), /PVI-0000/);

    // Sin grupos por lanzamiento: la fecha es una columna antes de "Cant." y el estado va primero
    assert.equal(await page.locator("#pv-tbody tr.group-row").count(), 0);
    const titulos = (await page.locator("#pv-thead th").allTextContents()).map((t) => t.replace(/[▾▲▼⧩]/g, "").trim());
    assert.deepEqual(titulos.slice(0, 6), ["", "Estado", "", "Producto", "Lanzamiento", "Pedido"]);
    // Cada título con datos tiene su flecha de orden y filtro
    assert.equal(await page.locator("#pv-thead .th-menu").count(), titulos.filter(Boolean).length);

    // Filtrar la columna Lanzamiento como en Excel
    const menu = (col) => page.click(`[data-action="menuColumna"][data-id="preventas|${col}"]`);
    await menu("lanzamiento");
    await page.locator(".col-menu [data-todos]").uncheck();
    // Fechas en árbol año → mes → día: el buscador abre el mes y muestra el día
    await page.fill(".col-menu .col-menu-buscar", "08-11-2030");
    await page.locator('.col-menu .col-menu-lista input[value="08-11-2030"]').check();
    await page.click(".col-menu [data-aplicar]");
    const fila = (id) => page.locator(`#pv-tbody tr[data-pv="${id}"]`);
    assert.equal(await page.locator("#pv-tbody tr").count(), 2);
    const activos = await page.locator("#pv-thead .th-menu.activo").evaluateAll((b) => b.map((x) => x.dataset.id));
    assert.deepEqual(activos, ["preventas|estado", "preventas|lanzamiento"], "Estado viene filtrado por defecto (por comprar)");
    // El aviso de despacho del pedido queda en la franja "Pedidos por lanzamiento"
    const pedido = page.locator('.pedido-chip[data-pedido="2030-11-08"]');
    assert.match(await pedido.textContent(), /Pedido \$2\.990\.000 neto.*Despacho gratis/);

    // Ordenar por Cant. descendente
    await menu("cant");
    await page.click('.col-menu [data-orden="desc"]');
    assert.equal(await page.locator("#pv-tbody tr").first().getAttribute("data-pv"), PV1);
    await menu("cant");
    await page.click('.col-menu [data-orden="asc"]');
    assert.equal(await page.locator("#pv-tbody tr").first().getAttribute("data-pv"), PV2);

    // Nuevo cant. en la tabla: queda pendiente hasta guardar
    await fila(PV1).locator("[data-asig]").fill("6");
    await page.waitForSelector("text=1 cantidad confirmada sin guardar");
    await page.click('[data-action="guardarAsignaciones"]');
    await toast(page, /Cantidades guardadas/);
    assert.match(await fila(PV1).textContent(), /Confirmado/);
    assert.match(await pedido.textContent(), /Pedido \$1\.310\.000 neto/);

    // Precio de venta: vacío muestra el sugerido en gris; al escribirlo queda como precio propio
    const precio = fila(PV1).locator("[data-precio]");
    assert.equal(await precio.inputValue(), "");
    assert.equal(await precio.getAttribute("placeholder"), "189.990");
    assert.match(await fila(PV1).textContent(), /el sugerido/);
    await precio.fill("199990");
    await page.waitForSelector("text=1 precio de venta sin guardar");
    // Es del producto: otro producto no cambia
    assert.equal(await fila(PV2).locator("[data-precio]").inputValue(), "");
    await precio.press("Enter");
    await toast(page, /Precio de venta guardado/);
    assert.match(await fila(PV1).textContent(), /precio propio/);
    // Borrarlo vuelve al sugerido
    await fila(PV1).locator("[data-precio]").fill("");
    await page.click('[data-action="guardarPrecios"]');
    await toast(page, /Precio de venta guardado/);
    assert.match(await fila(PV1).textContent(), /el sugerido/);

    // En bloque: seleccionar y marcar sin asignación
    await fila(PV2).locator("[data-sel]").check();
    await page.click('[data-action="sinAsignacion"]');
    await toast(page, /Marcados sin stock/);
    assert.equal(await fila(PV2).count(), 0, "el filtro de Estado por defecto oculta las sin asignación");
    assert.match(await pedido.textContent(), /Pedido \$720\.000 neto.*faltan \$280\.000 para despacho gratis/);

    // La imagen subida se muestra en la preventa (ya no hay pestaña de catálogo)
    assert.equal(await page.locator('[data-nav="productos"]').count(), 0);
    const src = await fila(PV1).locator("img.thumb").getAttribute("src");
    assert.match(src, /^data:image\/jpeg;base64,/);

    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("factura de compra: las preventas seleccionadas pasan a Compras e Inventario con el despacho prorrateado", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="preventas"]');
    const fila = (id) => page.locator(`#pv-tbody tr[data-pv="${id}"]`);

    // Un pedido sin confirmar se factura por lo pedido
    await fila("PVI-000006").locator("[data-sel]").check();
    await page.click('[data-action="abrirFactura"]');
    assert.match(await page.locator("#crear-factura").textContent(), /Ditto Premium Collection ENG.*54/);
    await fila("PVI-000006").locator("[data-sel]").uncheck();

    // Carrito: tres preventas asignadas del mismo lanzamiento
    for (const id of ["PVI-000001", "PVI-000002", "PVI-000003"]) await fila(id).locator("[data-sel]").check();
    await page.click('[data-action="abrirFactura"]');
    const panel = page.locator("#crear-factura");
    assert.match(await panel.locator("[data-despacho-hint]").textContent(), /Corresponde \$15\.000: faltan \$141\.090 para despacho gratis/);
    assert.match(await panel.locator("tfoot").textContent(), /Neto\$873\.910.*IVA 19%\$166\.043.*Total factura\$1\.039\.953/);
    // Como la factura de Asmodee: el despacho es una fila más
    assert.match(await panel.locator("tbody tr.item-despacho").textContent(), /Despacho1\$15\.000\$15\.000/);
    // Aquí, como en la factura: sin columnas de prorrateo (eso se ve en Compras e Inventario)
    assert.doesNotMatch(await panel.locator("thead").textContent(), /prorrateado/i);

    await panel.locator('button[type="submit"]').click();
    await panel.locator(".form-error.show").waitFor();
    assert.match(await panel.locator(".form-error").textContent(), /N° de factura es obligatorio/);
    await panel.locator('[name="factura"]').fill("30th2");
    await panel.locator('button[type="submit"]').click();
    await toast(page, /Factura 30th2 registrada: 3 productos pasaron a Inventario/);

    // Queda en Compras con el detalle abierto: productos, despacho como ítem y totales
    assert.equal(await page.locator('.nav-item.active').getAttribute("data-nav"), "preventas");
    assert.doesNotMatch(await page.locator("#cp-tbody").textContent(), /CP-000/, "no se muestra el correlativo interno CP");
    const detalle = page.locator(".detalle-compra");
    assert.match(await detalle.textContent(), /Binder Collection.*Mini Tin.*Despacho.*\$15\.000.*Total factura\$1\.039\.953/s);
    // El despacho prorrateado no se muestra como columna: queda incluido en el costo unidad
    assert.doesNotMatch(await detalle.textContent(), /Despacho prorrateado/);
    assert.match(await detalle.textContent(), /incluido en el costo/);
    assert.match(await page.locator("#cp-tbody tr.fila-compra", { hasText: "30th2" }).textContent(), /Asmodee.*30th2.*40.*\$1\.039\.953.*0 \/ 40.*\$0.*Sin ventas/s);
    // Neto, IVA, N° de productos y ventas acumuladas van en el detalle desplegado (la tabla no se desborda)
    assert.match(await detalle.textContent(), /Neto\$873\.910.*IVA 19%\$166\.043.*3 productos · ventas acumuladas \$0/s);
    // Sin columnas de neto productos ni despacho; primero fecha, proveedor y factura
    const titulosCp = (await page.locator("#cp-thead th").allTextContents()).map((t) => t.replace(/[▾▲▼⧩]/g, "").trim());
    assert.deepEqual(titulosCp.slice(1, 4), ["Fecha", "Proveedor", "Factura"]);
    assert.ok(!titulosCp.includes("Neto productos") && !titulosCp.includes("Despacho"));
    assert.ok(titulosCp.includes("Ganancia acumulada") && !titulosCp.includes("IVA") && !titulosCp.includes("Ventas acumuladas"));

    // Las preventas salen de "por comprar" y el producto está en Inventario con su costo real
    await page.click('[data-nav="preventas"]');
    assert.equal(await fila("PVI-000001").count(), 0);
    await page.click('[data-nav="inventario"]');
    // Un pool por producto (sin factura ni fecha); costo = $8.230 + $144 de despacho = $8.374
    assert.equal(await page.locator('[data-action="modoInventario"]').count(), 0);
    const tin = page.locator("#inv-tbody tr.fila-compra", { hasText: "Mini Tin" });
    // Costo c/IVA = (8.230 + 144) × 1,19 = 9.965: en la fila neto + IVA; el desglose con despacho, en el título.
    assert.match(await tin.textContent(), /10.*\$9\.965\$8\.374 \+ \$1\.591 IVA/s);
    assert.equal(await tin.locator("[title*='despacho']").getAttribute("title"), "$8.230 neto + $144 despacho + $1.591 IVA");
    assert.doesNotMatch(await page.locator("#inv-thead").textContent(), /Factura|Fecha/);
    // La flecha despliega el lote unidad por unidad, como la planilla
    await tin.click();
    const unidades = page.locator("#inv-tbody .detalle-compra tbody tr");
    assert.equal(await unidades.count(), 10);
    assert.match(await unidades.first().textContent(), /1 \/ 10.*Disponible/s);

    // Anular (administrador) devuelve las preventas a asignadas
    await irFacturas(page);
    await page.locator("#cp-tbody tr.fila-compra", { hasText: "30th2" }).locator('[data-action="anularCompra"]').click();
    await modal(page).locator(".btn.danger, [data-confirm]").first().click();
    await toast(page, /Factura 30th2 anulada/);
    await page.click('[data-nav="preventas"]');
    assert.match(await fila("PVI-000001").textContent(), /Confirmado/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("venta desde Inventario: cantidad en la fila, descuento, comisión TUU, stock y acumulado en la factura", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="inventario"]');
    const deckEng = page.locator('#inv-tbody tr[data-producto]', { hasText: "Battle Deck" }).filter({ has: page.locator(".lang-ENG") });
    // Sin panel de venta hasta agregar algo
    assert.equal(await page.locator("#nueva-venta").count(), 0);
    // Cantidad en la fila: no despliega el producto y no deja pasar el stock (quedan 9)
    await deckEng.locator("[data-cant-prod]").fill("20");
    assert.equal(await page.locator("#inv-tbody .detalle-compra").count(), 0);
    await deckEng.locator('[data-action="agregarProductoVenta"]').click();
    await toast(page, /9 unidades agregadas a la venta/);
    await page.click('[data-action="vaciarCarrito"]');
    assert.equal(await page.locator("#nueva-venta").count(), 0);

    await deckEng.locator("[data-cant-prod]").fill("2");
    await deckEng.locator("[data-cant-prod]").press("Enter");
    await toast(page, /2 unidades agregadas a la venta/);
    const form = page.locator("#nueva-venta");
    assert.equal(await form.locator('select[name="canal"]').inputValue(), "Tienda");
    // Descuento en la línea: 26.990 → 24.990
    await form.locator("[data-carrito-precio]").fill("24990");
    assert.match(await form.locator("[data-nv-totales]").textContent(), /Total\$49\.980.*Descuentos\$4\.000.*Comisión TUU\$536/);
    // Por cobrar sin cliente no se permite
    await form.locator('[name="pagada"]').uncheck();
    await form.locator('button[type="submit"]').click();
    await form.locator(".form-error.show").waitFor();
    assert.match(await form.locator(".form-error").textContent(), /necesita un cliente/);
    await form.locator('[name="pagada"]').check();
    await form.locator('[name="cliente"]').fill("maria soto");
    await form.locator('button[type="submit"]').click();
    await toast(page, /OC-\d{4} registrada · \$49\.980/);
    // Se queda en Inventario, sin panel, con el stock rebajado
    assert.equal(await page.locator('.nav-item.active').getAttribute("data-nav"), "inventario");
    assert.equal(await page.locator("#nueva-venta").count(), 0);
    assert.match(await deckEng.textContent(), /12.*5.*7/s);
    await deckEng.click();
    assert.match(await page.locator("#inv-tbody .detalle-compra").textContent(), /OC-\d{4}.*Maria Soto/s);

    // La factura de compra acumula lo vendido
    await irFacturas(page);
    assert.match(await page.locator("#cp-tbody tr.fila-compra", { hasText: "30th-DECK" }).textContent(), /6 \/ 24.*Vendiendo/s);

    // Tablero de Ventas: la OC aparece en la lista del mes y en el ranking
    await page.click('[data-nav="ventas"]');
    assert.equal(await page.locator("#nueva-venta").count(), 0, "Ventas es informativo: sin formulario");
    // La lista de OC parte cerrada y se despliega.
    assert.equal(await page.locator("#vt-tbody").isVisible(), false);
    // Singles, torneos y otros también parte cerrada y se despliega.
    assert.equal(await page.locator("#vm-tbody").isVisible(), false);
    assert.match(await page.locator("#vm-resumen").textContent(), /ventas? · \$/);
    await page.click('[data-action="verMonto"]');
    assert.equal(await page.locator("#vm-tbody").isVisible(), true);
    await page.click('[data-action="verOc"]');
    const fila = page.locator("#vt-tbody tr.fila-compra", { hasText: "Maria Soto" });
    assert.match(await fila.textContent(), /Maria Soto.*Débito.*2.*\$49\.980.*Pagada/s);
    assert.match(await page.locator(".dash-card", { hasText: "Mejores clientes del mes" }).textContent(), /Maria Soto.*\$49\.980/s);
    assert.ok(await page.locator("svg.grafico").count() >= 2, "gráficos de ventas vs compras y por día");
    assert.match(await page.locator(".resumen-mensual").textContent(), /Ventas.*Compras.*Ventas − compras/s);

    // Cobranza: Ana Rojas debe $16.990 del ejemplo. Abono parcial desde Finanzas → Cuentas por cobrar (ahí mismo)…
    await page.click('[data-nav="finanzas"]');
    await page.click('[data-action="tab"][data-id="finanzas.cobrar"]');
    await page.locator("#fin-cuerpo tr.fila-compra", { hasText: "Ana Rojas" }).locator('[data-action="abonarCliente"]').click();
    assert.equal(await modal(page).locator('[name="monto"]').inputValue(), "16990");
    await modal(page).locator('[name="monto"]').fill("6990");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Abono registrado · aún debe \$10\.000/);
    // …y el resto en la ficha del cliente.
    await page.click('[data-nav="clientes"]');
    const ana = page.locator("#cl-tbody tr.fila-compra", { hasText: "Ana Rojas" });
    assert.match(await ana.textContent(), /\$10\.000/);
    await ana.click();
    await page.locator('#cl-tbody .abono-form button[type="submit"]').click();
    await page.locator("#cl-tbody .abono-form").waitFor({ state: "detached" });   // saldada: ya no hay deuda que abonar
    assert.doesNotMatch(await page.locator("#cl-tbody tr.fila-compra", { hasText: "Ana Rojas" }).textContent(), /\$10\.000/);
    assert.match(await page.locator("#cl-tbody tr.fila-compra", { hasText: "Maria Soto" }).textContent(), /1.*\$49\.980/s);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("inventario: se marcan unidades de un producto y se venden desde su lote", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="inventario"]');
    const deckEng = page.locator('#inv-tbody tr[data-producto]', { hasText: "Battle Deck" }).filter({ has: page.locator(".lang-ENG") });
    assert.match(await deckEng.textContent(), /12.*3.*9.*\$26\.990/s);
    assert.equal(await deckEng.locator("input[type=checkbox]").count(), 0);
    // Orden predeterminado: el producto con la línea de compra más reciente va primero.
    const primero = await page.locator("#inv-tbody tr[data-producto]").first().getAttribute("data-producto");
    const masNuevo = await page.evaluate(() => {
      const vivos = new Set([...document.querySelectorAll("#inv-tbody tr[data-producto]")].map((tr) => tr.dataset.producto));
      return GS.state.data.lotes.filter((l) => vivos.has(l.productoId)).sort((a, b) => String(b.id).localeCompare(String(a.id)))[0].productoId;
    });
    assert.equal(primero, masNuevo);
    // Lo vendido en su totalidad va en su propia tabla, abajo, con la ganancia obtenida.
    assert.equal(await page.locator("#inv-tbody tr[data-producto]", { hasText: "Stellar Crown" }).filter({ hasText: "Booster Bundle" }).count(), 0);
    const agotado = page.locator("#inv-tbody-ago tr[data-producto]", { hasText: "Stellar Crown" }).filter({ hasText: "Booster Bundle" });
    assert.match(await agotado.textContent(), /19.*19.*0.*obtenida/s);
    assert.equal(await agotado.locator("[data-cant-prod]").count(), 0);
    assert.match(await page.locator("#inv-agotados-n").textContent(), /\(\d+\)/);
    await deckEng.click();
    const libres = page.locator("#inv-tbody .detalle-compra [data-sel-unidad]");
    assert.equal(await libres.count(), 9, "solo las 9 disponibles se pueden marcar");
    await libres.nth(0).check();
    await libres.nth(1).check();
    await page.waitForSelector("text=2 unidades seleccionadas");
    await page.click('[data-action="agregarSeleccionVenta"]');
    await toast(page, /2 unidades agregadas a la venta/);
    const linea = page.locator("#nueva-venta [data-carrito] tr");
    assert.equal(await linea.count(), 1);
    assert.match(await linea.textContent(), /Battle Deck.*factura 30th-DECK/s);
    assert.equal(await linea.locator("[data-carrito-cant]").inputValue(), "2");
    await page.locator('#nueva-venta button[type="submit"]').click();
    await toast(page, /OC-\d{4} registrada/);
    // Editar la ficha (foto, precio) desde el inventario
    await page.locator('#inv-tbody [data-action="editarProducto"]').first().click();
    await modal(page).waitFor();
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("inventario: productos (filtros, editar) y toma de inventario unidad por unidad", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="inventario"]');

    // Productos: filtro rápido y unir duplicados
    await page.click('[data-action="tab"][data-id="inventario.productos"]');
    // Por defecto solo se ven los que tienen unidades; "Todos" muestra también los que están en 0.
    assert.equal(await page.inputValue('[data-filter="productos.rapido"]'), "conStock");
    const porDefecto = await page.locator("#prod-tbody tr").count();
    await page.selectOption('[data-filter="productos.rapido"]', "");
    const total = await page.locator("#prod-tbody tr").count();
    assert.ok(porDefecto > 0 && porDefecto < total, "los productos en 0 se ocultan por defecto");
    await page.selectOption('[data-filter="productos.rapido"]', "sinImagen");
    assert.equal(await page.locator("#prod-tbody tr").count(), total, "los de ejemplo no tienen foto");
    await page.selectOption('[data-filter="productos.rapido"]', "conStock");
    const conStock = await page.locator("#prod-tbody tr").count();
    assert.ok(conStock > 0 && conStock < total);
    await page.selectOption('[data-filter="productos.rapido"]', "");
    assert.equal(await page.locator('[data-action="unirProducto"]').count(), 0, "sin botón para unir duplicados");

    // Toma: iniciar, marcar unidades, una de más, guardar y cerrar con ajustes
    await page.click('[data-action="tab"][data-id="inventario.toma"]');
    await page.click('[data-action="tomaIniciar"]');
    await modal(page).locator('[name="notas"]').fill("Conteo de prueba");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Toma TOM-0001 iniciada/);
    const deck = page.locator('[data-toma-prod="GS-0004"]');
    await deck.locator('[data-action="tomaTodas"][data-id$="|x"]').click();
    await deck.locator('[data-action="tomaMarca"]').first().click();   // una no se encontró
    await deck.locator('[data-action="tomaSobra"][data-id$="|1"]').click();
    assert.match(await deck.locator(".toma-cifras").textContent(), /Esperado (\d+).*Encontrado \1\b/, "una no encontrada y una de más: cuadra");
    await page.click('[data-action="tomaGuardar"]');
    await toast(page, /Avance guardado/);
    await page.click('[data-action="tomaCerrar"]');
    assert.match(await modal(page).textContent(), /productos sin revisar/);
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Toma cerrada/);
    await page.waitForSelector("td:has-text('TOM-0001')");
    await page.click('[data-action="tab"][data-id="inventario.stock"]');
    assert.equal(await page.locator('[data-action="tab"][data-id="inventario.toma"] .pill').count(), 0);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("venta por monto y Finanzas", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    // Dashboard: resumen del dinero (el saldo sube con la venta en efectivo)
    const efectivo = async () => {
      await page.click('[data-nav="dashboard"]');
      const t = await page.locator(".kpi-card", { hasText: "Saldo disponible" }).locator(".kpi-value").textContent();
      return Number(t.replace(/[^\d-]/g, ""));
    };
    const efectivoAntes = await efectivo();
    assert.match(await page.locator(".kpi-grid.dinero").textContent(), /Saldo disponible.*Por abonar \(TUU\).*Facturas por pagar.*Por cobrar a clientes/s);
    // Venta por monto desde Inventario: no toca el stock
    await page.click('[data-nav="inventario"]');
    const antes = await page.locator(".kpi-card").first().textContent();
    await page.click('[data-action="agregarMontoVenta"]');
    const panel = page.locator("#nueva-venta");
    await panel.locator('[data-carrito-campo$="|categoria"]').selectOption("Torneo");
    await panel.locator('[data-carrito-campo$="|descripcion"]').fill("Torneo martes");
    await panel.locator('[data-carrito-campo$="|monto"]').fill("6000");
    await panel.locator('[data-carrito-campo$="|cantidad"]').fill("2");
    assert.match(await panel.locator("[data-nv-totales]").textContent(), /\$12\.000/);
    await panel.locator('select[name="medioPago"]').selectOption("efectivo");
    await panel.locator('button[type="submit"]').click();
    await toast(page, /registrada · \$12\.000/);
    assert.equal(await page.locator(".kpi-card").first().textContent(), antes);
    assert.equal(await efectivo(), efectivoAntes + 12000);

    // Finanzas: movimiento nuevo y resumen
    await page.click('[data-nav="finanzas"]');
    await page.click('[data-action="nuevoMovimiento"]');
    // El formulario enfoca su primer campo a los 30 ms: se espera para no escribir en medio de ese cambio de foco.
    await page.waitForFunction(() => document.activeElement && document.activeElement.name === "fecha");
    await modal(page).locator('[name="categoria"]').selectOption("gav");
    await modal(page).locator('[name="monto"]').fill("25000");
    await modal(page).locator('[name="subcategoria"]').fill("Sueldo Alex");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Movimiento MOV-\d{5} registrado/);
    await page.waitForSelector("td:has-text('Sueldo Alex')");
    await page.click('[data-action="tab"][data-id="finanzas.resumen"]');
    assert.match(await page.locator(".fin-resumen").textContent(), /Ventas · Torneo/);
    assert.match(await page.locator(".fin-resumen").textContent(), /GAV/);
    await page.click('[data-action="tab"][data-id="finanzas.movimientos"]');
    await page.waitForSelector("td:has-text('Sueldo Alex')");

    // Préstamo sin interés de un familiar: pestaña "Préstamos por pagar", devolución parcial y casilla del Dashboard.
    await page.click('[data-action="nuevoMovimiento"]');
    await page.waitForFunction(() => document.activeElement && document.activeElement.name === "fecha");
    await modal(page).locator('[name="tipo"]').selectOption("ingreso");
    await modal(page).locator('[name="categoria"]').selectOption("prestamo");
    assert.equal((await modal(page).locator("[data-mv-detalle]").textContent()).trim(), "Quién prestó *");
    await modal(page).locator('[name="monto"]').fill("300000");
    await modal(page).locator('[name="subcategoria"]').fill("Tío Juan");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Movimiento MOV-\d{5} registrado/);
    await page.click('[data-action="tab"][data-id="finanzas.prestamos"]');
    assert.equal((await page.locator('[data-action="devolverPrestamo"][data-id="Tío Juan"]').textContent()).trim(), "Abonar");
    await page.click('[data-action="devolverPrestamo"][data-id="Tío Juan"]');
    assert.match(await modal(page).locator(".modal-title, h2, h3").first().textContent(), /Abono a Tío Juan/);
    assert.equal(await modal(page).locator('[name="monto"]').inputValue(), "300000");
    await modal(page).locator('[name="monto"]').fill("100000");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Abono registrado · aún se le deben \$200\.000/);
    await page.waitForSelector("#fin-cuerpo td:has-text('−$100.000')");
    assert.match(await page.locator("#fin-cuerpo tbody").textContent(), /Tío Juan.*\$300\.000.*−\$100\.000.*\$200\.000/s);
    await page.click('[data-nav="dashboard"]');
    const kpiPrest = page.locator('[data-action="verPrestamos"]');
    assert.equal((await kpiPrest.locator(".kpi-value").textContent()).trim(), "$200.000");
    await kpiPrest.click();
    await page.locator(".panel", { hasText: "Préstamos por pagar" }).locator('[data-action="irPrestamos"]').click();
    await page.waitForSelector('.tab.active[data-id="finanzas.prestamos"]');

    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("filtro de fechas como Excel: año, mes y día en orden cronológico", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="ventas"]');
    await page.click('[data-action="verOc"]');
    const total = await page.locator("#vt-tbody tr.fila-compra").count();
    await page.click('[data-action="menuColumna"][data-id="ventas|fecha"]');
    const menu = page.locator(".col-menu");
    // Meses en orden de calendario (no alfabético) y días como número
    const meses = await menu.locator(".cm-hijos input[data-grupo]").evaluateAll((els) => els.map((e) => e.dataset.grupo));
    assert.deepEqual(meses, [...meses].sort(), "meses en orden cronológico");
    assert.ok(meses.length >= 2);
    // Desmarcar un mes completo deja el año a medias y filtra solo ese mes
    // Con datos de dos años los años vienen plegados: se despliega el primero.
    if (!(await menu.locator(".cm-hijos input[data-grupo]:visible").count())) await menu.locator(".cm-grupo > label [data-tog]").first().click();
    const mes = menu.locator(".cm-hijos input[data-grupo]:visible").first();
    const dias = await mes.locator("xpath=ancestor::div[contains(@class,'cm-grupo')][1]").locator(".cm-hijos input:not([data-grupo])").count();
    await mes.uncheck();
    assert.ok(await menu.locator("input[data-grupo]").evaluateAll((els) => els.some((e) => e.indeterminate)), "el año queda a medias");
    await menu.locator("[data-aplicar]").click();
    const quedan = await page.locator("#vt-tbody tr.fila-compra").count();
    assert.ok(quedan < total && quedan > 0 && dias > 0);
    assert.ok(await page.locator('[data-id="ventas|fecha"].activo').count(), "el encabezado muestra el filtro activo");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("administración: respaldos automáticos y manuales", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="admin"]');
    await page.click('[data-action="tab"][data-id="admin.respaldos"]');
    await page.waitForSelector("text=Respaldo automático todas las noches");
    await page.click('[data-action="crearRespaldo"]');
    await toast(page, /Respaldo creado/);
    await page.waitForSelector("td:has-text('· manual')");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("demo con datos reales: exportar desde Respaldos y cargar el archivo en la vista previa", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="admin"]');
    await page.click('[data-action="tab"][data-id="admin.respaldos"]');
    await page.click('[data-action="exportarDemo"]');
    await toast(page, /Archivo listo/);
    await page.waitForSelector("a:has-text('Descargar')");

    // El archivo exportado (en el Drive simulado), con un cliente agregado para distinguirlo
    const datos = await page.evaluate(() => {
      const st = JSON.parse(localStorage.getItem("gsprime_erp_preview_v2"));
      return JSON.parse(Object.values(st.files).find((f) => /datos para demo/.test(f.name) && !f.trashed).content);
    });
    const cli = datos.hojas.find((h) => h.nombre === "Clientes");
    const fila = cli.values[0].map((c) => ({ id: "CLI-9999", nombre: "Cliente Real Exportado", activo: true }[c] ?? ""));
    cli.values.push(fila);
    datos.hojas.find((h) => h.nombre === "Usuarios").values.push(["dueno@gmail.com", "Dueño", "admin", true, "", ""]);
    const archivo = path.join(ERP, "dist", "datos-demo-prueba.json");
    fs.writeFileSync(archivo, JSON.stringify(datos));

    assert.match(await page.locator("#preview-bar").textContent(), /datos de ejemplo/);
    await page.setInputFiles("#preview-archivo", archivo);
    await page.waitForFunction(() => /datos reales al/.test(document.getElementById("preview-bar")?.textContent || ""));
    await page.waitForSelector("#app:not(.hidden)");
    await page.click('[data-nav="clientes"]');
    await page.waitForSelector("text=Cliente Real Exportado");
    // Usuarios de la demo en vez de los reales: se puede cambiar de rol
    await page.click('[data-nav="admin"]');
    await page.click('[data-action="tab"][data-id="admin.usuarios"]');
    assert.equal(await page.locator("text=dueno@gmail.com").count(), 0);
    fs.unlinkSync(archivo);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("rol solo lectura: ve la información pero no las acciones", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser, { user: "contador@gsprime.cl" });
    assert.equal(await page.locator('[data-nav="admin"]').count(), 0);
    await page.click('[data-nav="preventas"]');
    assert.equal(await page.locator("#agregar-preventa").count(), 0);
    assert.match(await page.textContent("#pv-tbody"), /Binder Collection/);
    assert.equal(await page.locator("[data-asig], [data-sel], [data-action='editarPreventa']").count(), 0);
    await page.click('[data-nav="inventario"]');
    assert.match(await page.textContent("#inv-tbody"), /Battle Deck/);
    assert.equal(await page.locator('[data-action="agregarProductoVenta"], [data-cant-prod], [data-action="editarProducto"], [data-sel-unidad]').count(), 0);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("se adapta a celular sin desbordar la página", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser, { viewport: { width: 390, height: 844 } });
    for (const vista of ["dashboard", "preventas", "compras", "inventario", "ventas", "clientes", "proveedores", "admin"]) {
      await page.click("#menu-toggle");
      await page.click(`[data-nav="${vista}"]`);
      const ancho = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(ancho <= 390, `${vista}: la página mide ${ancho}px de ancho`);
    }
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

// Archivo .tdf de TOM de ejemplo (jugadores inventados).
const TDF = `<?xml version="1.0" encoding="UTF-8"?>
<tournament type="2" stage="5" version="1.86" gametype="TRADING_CARD_GAME" mode="CUSTOM">
  <data><name>Chill 01-11</name><id></id><city>Santiago</city><startdate>11/01/2030</startdate></data>
  <players>
    <player userid="9001"><firstname>Ana</firstname><lastname>Rojas</lastname><birthdate>01/15/2001</birthdate></player>
    <player userid="9002"><firstname>Beto</firstname><lastname>Díaz</lastname><birthdate>06/30/1990</birthdate></player>
    <player userid="9003"><firstname>Carla</firstname><lastname>.</lastname></player>
  </players>
  <pods><pod><rounds>
    <round number="1"><matches><match outcome="1"><player1 userid="9002"/><player2 userid="9001"/></match><match outcome="5"><player userid="9003"/></match></matches></round>
    <round number="2"><matches><match outcome="2"><player1 userid="9003"/><player2 userid="9002"/></match><match outcome="5"><player userid="9001"/></match></matches></round>
  </rounds></pod></pods>
  <standings><pod category="2" type="finished"><player id="9002" place="1" /><player id="9001" place="2" /><player id="9003" place="3" /></pod></standings>
</tournament>`;

test("torneos: subir el .tdf, cuadrar clientes, cobrar juntos en la caja, premio y juez", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    await page.locator("#tdf-input").setInputFiles({ name: "chill.tdf", mimeType: "text/xml", buffer: Buffer.from(TDF) });
    const m = modal(page);
    await m.locator('input[name="nombre"]').waitFor();
    assert.equal(await m.locator('input[name="fecha"]').inputValue(), "2030-11-01");
    // Ordenados por lugar; Ana Rojas ya es cliente (por nombre), los demás son nuevos.
    // Récord desde las partidas (el bye cuenta como victoria).
    assert.match(await m.locator("tbody").textContent(), /1Beto Díaz90022-0-0.*2Ana Rojas90011-1-0.*~ nombre.*3Carla90031-1-0/s);
    await m.locator('input[name="inscripcion"]').fill("8000");
    await m.locator(".modal-head h3").click();
    await m.locator('button[type="submit"]').click();
    await toast(page, /3 jugadores, 3 inscripciones por cobrar/);
    await cerrado(page);
    const creado = await page.evaluate(() => GS.state.data.torneos.find((t) => t.nombre === "Chill 01-11"));
    assert.match(creado.tdf, /^drive:/, "el .tdf queda guardado");
    assert.deepEqual(creado.jugadores.map((j) => [j.nombrePila, j.apellido, j.w, j.l, j.t]), [["Beto", "Díaz", 2, 0, 0], ["Ana", "Rojas", 1, 1, 0], ["Carla", "", 1, 1, 0]]);
    // Volver a subir el mismo .tdf no crea otro torneo: actualiza el récord del existente.
    await page.locator("#tdf-input").setInputFiles({ name: "chill.tdf", mimeType: "text/xml", buffer: Buffer.from(TDF) });
    assert.match(await modal(page).locator(".modal-head h3").textContent(), /Actualizar Chill 01-11/);
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Récord actualizado: 3 jugadores/);
    await cerrado(page);
    assert.equal(await page.evaluate(() => GS.state.data.torneos.filter((t) => t.nombre === "Chill 01-11").length), 1);
    const fila = page.locator("#view tr.fila-compra", { hasText: "Chill 01-11" });
    assert.match(await fila.textContent(), /3.*\$24\.000.*\$24\.000/s);
    assert.equal(await page.locator(".detalle-row .badge", { hasText: "Por cobrar" }).count(), 3);

    // Informe de jugadores (año de nacimiento del .tdf): por fecha y sin repetir.
    const leerCsv = async (tipo) => {
      await page.click('[data-action="informeJugadores"]');
      const im = modal(page);
      await im.locator('[name="desde"]').fill(creado.fecha);
      await im.locator('[name="hasta"]').fill(creado.fecha);
      await im.locator('[name="tipo"]').selectOption(tipo);
      assert.match(await im.locator("[data-inf-jug]").textContent(), /^1 torneo · 3 participaciones · 3 jugadores distintos/);
      const [dl] = await Promise.all([page.waitForEvent("download"), im.locator('button[type="submit"]').click()]);
      return fs.readFileSync(await dl.path(), "utf8").replace(/^\uFEFF/, "").trim().split("\n");
    };
    const porFecha = await leerCsv("fecha");
    assert.equal(porFecha[0], "Fecha;Torneo;Player ID;Nombre;Lugar;Récord (V-D-E);Año de nacimiento");
    assert.equal(porFecha.length, 4);
    assert.ok(porFecha.some((l) => /;9001;Ana Rojas;.*;2001$/.test(l)), porFecha.join("|"));
    assert.ok(porFecha.some((l) => /;9003;Carla;.*;$/.test(l)), "sin fecha de nacimiento en el .tdf: vacío");
    const unicos = await leerCsv("unicos");
    assert.deepEqual(unicos, ["Player ID;Nombre;Año de nacimiento", "9001;Ana Rojas;2001", "9002;Beto Díaz;1990", "9003;Carla;"]);

    // Premios: varios a la vez, elegidos como en la caja (sin lugar), a PVP editable
    await page.click('.detalle-row [data-action="agregarPremio"]');
    const pm = modal(page);
    const prod = pm.locator('[data-pr-pick]:not([data-pr-pick="__sobres"])');
    await prod.nth(0).click();
    await prod.nth(0).click();
    await prod.nth(1).click();
    // Sobres sueltos: sin stock, a $6.000
    await pm.locator('[data-pr-pick="__sobres"]').click();
    await pm.locator('[data-pr-pick="__sobres"]').click();
    assert.equal(await pm.locator("[data-pr]").count(), 3);
    assert.equal(await pm.locator('[data-pr] [name="prCant"]').first().inputValue(), "2");
    assert.equal(await pm.locator('[data-pr-sobres] [name="prPrecio"]').inputValue(), "6000");
    await pm.locator('[data-pr] [name="prPrecio"]').nth(1).fill("10000");
    await pm.locator(".modal-head h3").click();
    await pm.locator('button[type="submit"]').click();
    await toast(page, /5 premios agregados/);
    assert.match(await page.locator(".detalle-row").textContent(), /Sobres sueltos.*−2\+\$12\.000/s);
    // Sobres de participación: uno por jugador a $1.500
    await page.click('.detalle-row [data-action="participacionTorneo"]');
    assert.equal(await modal(page).locator('input[name="cantidad"]').inputValue(), "3");
    assert.equal(await modal(page).locator('input[name="precio"]').inputValue(), "1500");
    await modal(page).locator(".modal-head h3").click();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /participación guardados/);
    assert.match(await page.locator(".detalle-row").textContent(), /Sobres de participación\s*3 × \$1\.500\s*\$4\.500/);
    // Pago al juez: por defecto por participante ($700 × 3 del .tdf), editable; aquí, monto fijo en efectivo
    await page.click('.detalle-row [data-action="pagoJuez"]');
    assert.equal(await modal(page).locator('select[name="forma"]').inputValue(), "jugador");
    assert.equal(await modal(page).locator('input[name="monto"]').inputValue(), "2100");
    await modal(page).locator('input[name="porJugador"]').fill("1000");
    assert.equal(await modal(page).locator('input[name="monto"]').inputValue(), "3000");
    await modal(page).locator('select[name="forma"]').selectOption("fijo");
    await modal(page).locator('input[name="monto"]').fill("10000");
    await modal(page).locator('input[name="juez"]').fill("Juez Prueba");
    assert.equal(await modal(page).locator('select[name="pago"]').inputValue(), "deuda", "por defecto queda como deuda");
    await modal(page).locator('select[name="pago"]').selectOption("efectivo");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Pago al juez registrado/);
    assert.match(await page.locator(".detalle-row").textContent(), /Juez−\$10\.000.*Chill 01-11.*\$10\.000/s);

    // Caja: Ana paga lo suyo y lo de Beto en efectivo
    await page.click('.detalle-row [data-action="irCajaTorneo"] >> nth=0');
    const caja = page.locator("#caja-cuerpo");
    assert.equal(await caja.locator("tr.fila-por-cobrar").count(), 3, "inscripciones por cobrar resaltadas");
    assert.equal(await caja.locator("thead .th-menu").count(), 7, "filtros en todas las columnas");
    await caja.locator("tr", { hasText: "Ana Rojas" }).locator("[data-sel-ticket]").check();
    await caja.locator("tr", { hasText: "Beto Díaz" }).locator("[data-sel-ticket]").check();
    await caja.locator('[data-action="cobrarJuntos"]').click();
    assert.equal(await modal(page).locator('input[name="cliente"]').inputValue(), "Ana Rojas");
    await modal(page).locator(".modal-head h3").click();
    await modal(page).locator('button[type="submit"]').click();
    // Se abre el ticket unido: dos inscripciones, el pago pendiente sigue al total.
    await page.locator('#modal-root .modal-overlay [data-tk-lineas] tr[data-tj]').nth(1).waitFor();
    const tk = modal(page);
    assert.equal(await tk.locator('[name="tkPagoMonto"]').inputValue(), "16000");
    // "Evento" solo aparece con el canal Evento
    assert.equal(await tk.locator("[data-evento]").isHidden(), true);
    await tk.locator('select[name="canal"]').selectOption("Evento");
    assert.equal(await tk.locator("[data-evento]").isVisible(), true);
    await tk.locator('select[name="canal"]').selectOption("Tienda");
    await tk.locator('[name="tkMedio"]').selectOption("efectivo");
    await tk.locator(".modal-head h3").click();
    await tk.locator('button[type="submit"]').click();
    await toast(page, /actualizado/);
    await page.click('[data-nav="torneos"]');
    const det = page.locator(".detalle-row");
    assert.equal(await det.locator(".badge", { hasText: "Pagado" }).count(), 2);
    assert.match(await det.textContent(), /Beto Díaz.*pagó Ana Rojas/s);

    // Cuentas por cobrar: Dashboard (clic en la casilla) y Finanzas
    await page.click('[data-nav="dashboard"]');
    await page.click('[data-action="verPorCobrar"]');
    const panel = page.locator(".panel", { hasText: "Cuentas por cobrar" });
    assert.match(await panel.textContent(), /Carla.*\$8\.000/s);
    await panel.locator('[data-action="irCuentasPorCobrar"]').click();
    await page.locator("#fin-cuerpo .kpi-grid").waitFor();
    const filaCarla = page.locator("#fin-cuerpo tr.fila-compra", { hasText: "Carla" });
    await filaCarla.click();
    assert.match(await page.locator("#fin-cuerpo .detalle-row").textContent(), /TK-20301101-03.*caja abierta.*Torneo · Chill 01-11 · Carla.*\$8\.000/s);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("dashboard: facturas por pagar se despliegan y se abonan desde ahí", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-action="verPorPagar"]');
    const panel = page.locator(".panel", { hasText: "Facturas por pagar" });
    const filas = panel.locator("tbody tr");
    const n = await filas.count();
    assert.ok(n > 0);
    const antes = await page.evaluate(() => GS.state.data.compras.filter((c) => c.porPagar > 1).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)))[0]);
    await filas.first().locator('[data-action="registrarPagoCompra"]').click();
    await modal(page).locator('input[name="monto"]').fill("1000");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Pago de \$1\.000 registrado/);
    const despues = await page.evaluate((id) => GS.state.data.compras.find((c) => c.id === id), antes.id);
    assert.equal(despues.porPagar, antes.porPagar - 1000);
    assert.ok(await page.locator(".panel", { hasText: "Facturas por pagar" }).count(), "el panel sigue abierto");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

/** PDF mínimo de una página con un texto (para probar el comprobante). */
function pdfDePrueba(texto) {
  const st = "BT /F1 24 Tf 72 760 Td (" + texto + ") Tj ET";
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    "<< /Length " + st.length + " >>\nstream\n" + st + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n";
  const offs = objs.map((o, i) => { const at = out.length; out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; return at; });
  const xref = out.length;
  out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offs.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
  return Buffer.from(out + "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n", "latin1");
}

test("Finanzas: comprobante en PDF del pago al SII (subir, ver y reabrir)", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    // pdf.js viene de cdnjs: en la prueba se sirve el mismo paquete desde node_modules (sin red).
    const pdfjs = path.join(ERP, "..", "node_modules", "pdfjs-dist", "build");
    await page.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/*", (r) =>
      r.fulfill({ path: path.join(pdfjs, r.request().url().split("/").pop()), contentType: "application/javascript" }));
    await page.click('[data-nav="finanzas"]');
    const fila = page.locator("#mov-tbody tr", { hasText: "Impuestos" }).first();
    assert.equal(await fila.locator('[data-action="movimientoAPagoFactura"]').count(), 0, "el pago al SII no se asocia a una factura");
    await fila.locator('[data-action="comprobanteMovimiento"]').click();
    await modal(page).locator('input[name="pdf"]').setInputFiles({ name: "f29.pdf", mimeType: "application/pdf", buffer: pdfDePrueba("Comprobante F29") });
    await modal(page).locator(".pdf-visor canvas").waitFor();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Comprobante guardado en MOV-\d{5}/);
    await cerrado(page);
    const ver = page.locator('#mov-tbody [data-action="comprobanteMovimiento"]', { hasText: "Ver PDF" }).first();
    await ver.click();
    await modal(page).locator(".pdf-visor canvas").waitFor();
    assert.match(await modal(page).locator("[data-pdf-nombre]").textContent(), /Comprobante MOV-\d{5} · Impuestos/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Compras: PDF de la factura (subir y ver)", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const pdfjs = path.join(ERP, "..", "node_modules", "pdfjs-dist", "build");
    await page.route("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/*", (r) =>
      r.fulfill({ path: path.join(pdfjs, r.request().url().split("/").pop()), contentType: "application/javascript" }));
    await irFacturas(page);
    const boton = page.locator('#cp-tbody [data-action="pdfCompra"]').first();
    assert.equal((await boton.textContent()).trim(), "Subir PDF");
    await boton.click();
    await modal(page).locator('input[name="pdf"]').setInputFiles({ name: "factura.pdf", mimeType: "application/pdf", buffer: pdfDePrueba("Factura Asmodee") });
    await modal(page).locator(".pdf-visor canvas").waitFor();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /PDF guardado en/);
    await cerrado(page);
    const ver = page.locator('#cp-tbody [data-action="pdfCompra"]', { hasText: "Ver PDF" }).first();
    await ver.click();
    await modal(page).locator(".pdf-visor canvas").waitFor();
    assert.match(await modal(page).locator("[data-pdf-nombre]").textContent(), /^Factura .*\.pdf/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Story IG (Top 5): Pokémon con imagen, vista previa, guardar y descargar el PNG", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    await page.click('[data-action="tab"][data-id="torneos.story"]');
    await page.waitForSelector("#story-out[src^='data:image/png']");
    assert.equal(await page.locator('#nav [data-nav="story"]').count(), 0, "Story IG es una pestaña de Torneos, no una entrada del menú");
    assert.match(await page.locator(".tabs .tab.active").textContent(), /Story Pokémon/);
    // El torneo de ejemplo trae el Top 5 con récord del .tdf y Pokémon elegidos.
    assert.equal(await page.inputValue('[data-story="0|nombrePila"]'), "Martín");
    assert.equal(await page.inputValue('[data-story-modo="nombre"]'), "full", "por defecto, nombre completo");
    // El pie de la Story es la fecha del torneo (la temporada sigue en el torneo, para los rankings).
    // Nombre de la liga: dos fijos y "+ Agregar otro…" (se guarda en el torneo y queda en la lista).
    assert.deepEqual(await page.$$eval("[data-story-liga] option", (o) => o.map((x) => x.textContent)), ["Liga The Chill", "Liga GS Prime", "+ Agregar otro…"]);
    assert.equal(await page.inputValue("[data-story-liga]"), "Liga The Chill", "torneo The Chill");
    await page.selectOption("[data-story-liga]", "__nuevo");
    await page.fill('[data-story-ev="nombre"]', "Copa Prueba");
    await page.click('[data-action="storyGuardar"]');
    await toast(page, /Story guardada/);
    assert.equal(await page.inputValue("[data-story-liga]"), "Copa Prueba");
    assert.ok((await page.$$eval("[data-story-liga] option", (o) => o.map((x) => x.textContent))).includes("Copa Prueba"));
    await page.selectOption("[data-story-liga]", "Liga GS Prime");
    // Tema de colores: Navidad clásica cambia la imagen y se guarda en el torneo.
    const antes = await page.locator("#story-out").getAttribute("src");
    await page.selectOption('[data-story-ev="tema"]', "navidad");
    await page.waitForFunction((a) => document.getElementById("story-out").src !== a, antes);
    await page.click('[data-action="storyGuardar"]');
    await page.waitForFunction(() => GS.state.data.torneos.find((t) => t.jugadores.length).tema === "navidad");
    assert.equal(await page.inputValue('[data-story-ev="tema"]'), "navidad");
    assert.deepEqual(await page.$$eval('[data-story-ev="tema"] option', (o) => o.map((x) => x.value)), ["", "navidad", "playa"]);
    // Bajo el nombre, la cantidad de jugadores del .tdf.
    const nJug = await page.evaluate(() => { const t = GS.state.data.torneos.find((x) => x.jugadores.length); return t.jugadores.filter((j) => j.lugar).length || t.jugadores.length; });
    assert.match(await page.locator("[data-story-jugadores]").textContent(), new RegExp("^" + nJug + " jugadores"));
    const fechaT = await page.evaluate(() => GS.state.data.torneos.find((t) => t.jugadores.length).fecha);
    assert.match(await page.inputValue('[data-story-ev="fecha"]'), new RegExp("^" + Number(fechaT.slice(8, 10)) + " de \\w+ de " + fechaT.slice(0, 4) + "$"));
    assert.equal(await page.inputValue('[data-story="0|w"]'), "4");
    assert.equal(await page.inputValue('[data-story="0|principal"]'), "Charizard");
    // Subir una imagen a Charizard: se reduce, se guarda en "Drive" y la Story la dibuja (pide solo esa imagen).
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGNgYGD4z8DAwMDAwMDAAAANAAH/1zLbAAAAAElFTkSuQmCC", "base64");
    const charizard = page.locator(".story-poke", { hasText: "Charizard" });
    // Un solo botón "Editar" por Pokémon, con sus opciones en un menú.
    assert.equal(await charizard.locator("button").count(), 1);
    await charizard.locator('[data-action="storyPokeMenu"]').click();
    assert.deepEqual(await charizard.locator(".story-menu button").allTextContents(), ["Subir imagen", "Editar nombre", "Eliminar todo"]);
    const [elegir] = await Promise.all([page.waitForEvent("filechooser"), charizard.locator('.story-menu [data-action="storyPokeImagen"]').click()]);
    await elegir.setFiles({ name: "charizard.png", mimeType: "image/png", buffer: png });
    await toast(page, /Imagen guardada para Charizard/);
    await page.waitForSelector('.story-poke:has-text("Charizard") img.story-thumb');
    assert.equal(await page.locator(".story-menu").count(), 0, "el menú se cierra");
    await charizard.locator('[data-action="storyPokeMenu"]').click();
    assert.deepEqual(await charizard.locator(".story-menu button").allTextContents(), ["Cambiar imagen", "Eliminar imagen", "Editar nombre", "Eliminar todo"]);
    await page.click(".page-head h1");
    await page.locator(".story-menu").waitFor({ state: "detached" });   // clic afuera cierra el menú
    // Editar nombre: el 3º (Gardevoir) pasa al nombre nuevo en la tabla.
    const gard = page.locator(".story-poke", { hasText: "Gardevoir" });
    await gard.locator('[data-action="storyPokeMenu"]').click();
    await gard.locator('.story-menu [data-action="storyPokeNombre"]').click();
    await modal(page).locator('input[name="nombre"]').fill("Gardevoir ex");
    await modal(page).locator(".modal-head h3").click();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Nombre cambiado a Gardevoir ex/);
    assert.equal(await page.inputValue('[data-story="2|principal"]'), "Gardevoir ex");
    // Cambiar el principal del 5º y el nombre que se muestra: queda marcado como cambio sin guardar.
    await page.selectOption('[data-story="4|principal"]', "Lucario");
    // El @ de Instagram del 1º (va arriba del nombre en la imagen) se guarda en su ficha de cliente.
    await page.fill('[data-story="0|instagram"]', "martin.tcg");
    await page.selectOption('[data-story-modo="nombre"]', "initial");
    await page.waitForSelector("[data-story-estado] .text-gold");
    await page.click('[data-action="storyGuardar"]');
    await toast(page, /Story guardada en el torneo/);
    const t = await page.evaluate(() => GS.state.data.torneos.find((x) => x.nombre === "Torneo Chill"));
    assert.deepEqual(t.jugadores.slice(0, 5).map((j) => j.principal), ["Charizard", "Dragapult", "Gardevoir ex", "Raging Bolt", "Lucario"]);
    const primero = t.jugadores.slice().sort((a, b) => a.lugar - b.lugar)[0];
    assert.equal(await page.evaluate((id) => GS.state.data.clientes.find((c) => c.id === id).instagram, primero.clienteId), "@martin.tcg");
    assert.equal(await page.inputValue('[data-story="0|instagram"]'), "@martin.tcg");
    // Descargar el PNG.
    const [descarga] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="storyDescargar"]')]);
    assert.match(descarga.suggestedFilename(), /^top5-torneo-chill-\d{4}-\d{2}-\d{2}\.png$/);
    // Agregar un Pokémon nuevo a la biblioteca.
    await page.fill("[data-story-nuevo]", "Kyogre");
    await page.click('[data-action="storyPokeAgregar"]');
    await toast(page, /Kyogre agregado/);
    await page.waitForSelector('.story-poke:has-text("Kyogre")');
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Dashboard: Por abonar (TUU) se despliega con la misma tabla de Caja → Abonos TUU", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const kpiTuu = page.locator('[data-action="verPorAbonar"]');
    const total = (await kpiTuu.locator(".kpi-value").textContent()).trim();
    await kpiTuu.click();
    const panel = page.locator(".panel", { hasText: "Por abonar (TUU)" });
    await panel.waitFor();
    // El total del resumen es la suma de los abonos estimados de ventas (sin cuotas) de la tabla.
    const filas = await panel.locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [tr.cells[1].textContent, tr.cells[3].textContent]));
    assert.ok(filas.length >= 1);
    const num = (x) => Number(x.replace(/[^0-9-]/g, ""));
    assert.equal(filas.filter(([d]) => d.startsWith("Ventas")).reduce((s, [, n]) => s + num(n), 0), num(total));
    await panel.locator('[data-action="irAbonosTuu"]').click();
    await page.waitForSelector('.tab.active[data-id="caja.tuu"]');
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("torneos: .tdf de inicio (solo inscritos) y luego el final: complementa, no duplica", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const jugadores = '<players><player userid="7001"><firstname>Pía</firstname><lastname>Mora</lastname></player><player userid="7002"><firstname>Leo</firstname><lastname>Paz</lastname></player><player userid="7003"><firstname>Ema</firstname><lastname>Ríos</lastname></player></players>';
    const inicio = '<?xml version="1.0"?><tournament type="2"><data><name>Chill 08-11</name><city>Santiago</city><startdate>11/08/2030</startdate></data>' + jugadores + '<pods></pods><standings></standings></tournament>';
    const final = '<?xml version="1.0"?><tournament type="2"><data><name>Chill 08-11</name><city>Santiago</city><startdate>11/08/2030</startdate></data>' + jugadores.replace('</players>', '<player userid="7004"><firstname>Tardío</firstname><lastname>X</lastname></player></players>') +
      '<pods><pod><rounds><round number="1"><matches><match outcome="2"><player1 userid="7001"/><player2 userid="7002"/></match><match outcome="5"><player userid="7003"/></match></matches></round></rounds></pod></pods>' +
      '<standings><pod category="2" type="finished"><player id="7002" place="1"/><player id="7003" place="2"/><player id="7001" place="3"/></pod></standings></tournament>';
    await page.click('[data-nav="torneos"]');
    // 1) Inicio: crea el torneo con sus inscripciones por cobrar, sin lugar ni récord.
    await page.locator("#tdf-input").setInputFiles({ name: "inicio.tdf", mimeType: "text/xml", buffer: Buffer.from(inicio) });
    const m = modal(page);
    await m.locator('input[name="inscripcion"]').fill("8000");
    assert.match(await m.locator("tbody").textContent(), /—Pía Mora70010-0-0/);
    await m.locator(".modal-head h3").click();
    await m.locator('button[type="submit"]').click();
    await toast(page, /3 jugadores, 3 inscripciones por cobrar/);
    await cerrado(page);
    const tickets = () => page.evaluate(() => GS.state.data.cajas.reduce((n, c) => n + c.tickets.filter((t) => t.lineas.some((l) => /Chill 08-11/.test(l.descripcion || ""))).length, 0));
    assert.equal(await tickets(), 3);
    let t = await page.evaluate(() => GS.state.data.torneos.find((x) => x.nombre === "Chill 08-11"));
    assert.deepEqual(t.jugadores.map((j) => j.lugar), [0, 0, 0], "sin resultados no hay lugar");
    // 2) Final: el mismo torneo se reconoce y se completa (lugar y récord); no hay torneo ni tickets nuevos.
    await page.locator("#tdf-input").setInputFiles({ name: "final.tdf", mimeType: "text/xml", buffer: Buffer.from(final) });
    assert.match(await modal(page).locator(".modal-head h3").textContent(), /Actualizar Chill 08-11/);
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Récord actualizado: 3 jugadores · no se agregaron 1 que no estaban inscritos: Tardío X/);
    await cerrado(page);
    t = await page.evaluate(() => GS.state.data.torneos.filter((x) => x.nombre === "Chill 08-11"));
    assert.equal(t.length, 1, "no se duplica el torneo");
    assert.deepEqual(t[0].jugadores.map((j) => [j.nombre, j.lugar, j.w, j.l, j.t]), [["Leo Paz", 1, 1, 0, 0], ["Ema Ríos", 2, 1, 0, 0], ["Pía Mora", 3, 0, 1, 0]]);
    assert.equal(await tickets(), 3, "no se duplican las inscripciones en la caja");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("torneos: .tdf con divisiones (Junior y Masters): el lugar es el del standing general", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const jug = (id, n, a) => '<player userid="' + id + '"><firstname>' + n + '</firstname><lastname>' + a + '</lastname></player>';
    const match = (o, a, b) => '<match outcome="' + o + '"><player1 userid="' + a + '"/><player2 userid="' + b + '"/></match>';
    // Cada división trae su standing numerado desde 1: el junior es 1º de su división pero 4º del torneo.
    const tdf = '<?xml version="1.0"?><tournament type="2"><data><name>Liga Div</name><city>Santiago</city><startdate>11/15/2030</startdate></data>' +
      '<players>' + jug("8101", "Mara", "Uno") + jug("8102", "Nico", "Dos") + jug("8103", "Olga", "Tres") + jug("8104", "Juanito", "Jr") + '</players>' +
      '<pods><pod><rounds><round number="1"><matches>' + match(1, "8101", "8104") + match(1, "8102", "8103") + '</matches></round>' +
      '<round number="2"><matches>' + match(1, "8101", "8102") + match(2, "8104", "8103") + '</matches></round></rounds></pod></pods>' +
      '<standings><pod category="0" type="finished"><player id="8104" place="1"/></pod>' +
      '<pod category="2" type="finished"><player id="8101" place="1"/><player id="8102" place="2"/><player id="8103" place="3"/></pod></standings></tournament>';
    await page.click('[data-nav="torneos"]');
    await page.locator("#tdf-input").setInputFiles({ name: "div.tdf", mimeType: "text/xml", buffer: Buffer.from(tdf) });
    await modal(page).locator("tbody tr", { hasText: "Juanito" }).waitFor();
    const filas = await modal(page).locator("tbody tr").allTextContents();
    assert.deepEqual(filas.slice(0, 4).map((t) => t.match(/^\d+/)[0] + " " + t.match(/Mara|Nico|Olga|Juanito/)[0]), ["1 Mara", "2 Nico", "3 Olga", "4 Juanito"]);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("orden de compra: desde Preventas queda en tránsito (no vendible) y al confirmar la factura se libera", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="preventas"]');
    const fila = (id) => page.locator(`#pv-tbody tr[data-pv="${id}"]`);
    for (const id of ["PVI-000001", "PVI-000002", "PVI-000003"]) await fila(id).locator("[data-sel]").check();
    await page.click('[data-action="abrirFactura"]');
    let panel = page.locator("#crear-factura");
    await panel.locator('[name="tipoDoc"]').selectOption("oc");
    panel = page.locator("#crear-factura");
    assert.match(await panel.textContent(), /N° de OC del proveedor.*en tránsito/s);
    await panel.locator('[name="factura"]').fill("4500123");
    await panel.locator('button[type="submit"]').click();
    await toast(page, /OC 4500123 registrada: 3 productos quedaron en tránsito/);

    // Compras: aparece como OC pendiente de factura, en tránsito.
    const cp = page.locator("#cp-tbody tr.fila-compra", { hasText: "OC 4500123" });
    assert.match(await cp.textContent(), /OC 4500123.*Pendiente de factura.*En tránsito/s);
    assert.match(await page.locator(".detalle-compra").textContent(), /orden de compra 4500123.*en tránsito/s);

    // Inventario: el Mini Tin está en tránsito, sin unidades para vender.
    await page.click('[data-nav="inventario"]');
    const tin = page.locator("#inv-tbody tr.fila-compra", { hasText: "Mini Tin" });
    assert.match(await tin.textContent(), /0\s*\+10 en tránsito/);
    assert.equal(await tin.locator('[data-action="agregarProductoVenta"]').count(), 0, "no se puede vender");
    assert.match(await tin.textContent(), /\$[1-9][\d.]* c\/u · en tránsito/, "muestra el margen proyectado aunque esté en tránsito");
    assert.doesNotMatch(await tin.textContent(), /obtenida/);

    // Productos: el stock disponible es 0, pero se ve lo que viene en tránsito (y entra en "Con stock").
    await page.click('[data-action="tab"][data-id$="productos"]');
    await page.selectOption('[data-filter="productos.rapido"]', "transito");
    assert.match(await page.locator("#prod-tbody").textContent(), /Mini Tin.*0\s*\+10 en tránsito/s);
    await page.selectOption('[data-filter="productos.rapido"]', "");
    await page.click('[data-action="tab"][data-id="inventario.stock"]');

    // Confirmar la factura: el stock se libera.
    await irFacturas(page);
    await page.locator(".detalle-compra").waitFor().catch(async () => { await cp.click(); });
    await page.click('.detalle-compra [data-action="confirmarFacturaOc"]');
    await modal(page).locator('input[name="factura"]').fill("F-778");
    await modal(page).locator(".modal-head h3").click();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Factura F-778 confirmada: 40 unidades disponibles/);
    await cerrado(page);
    assert.match(await page.locator("#cp-tbody tr.fila-compra", { hasText: "F-778" }).textContent(), /F-778.*OC 4500123.*Sin ventas/s);
    await page.click('[data-nav="inventario"]');
    assert.match(await page.locator("#inv-tbody tr.fila-compra", { hasText: "Mini Tin" }).textContent(), /^(?!.*en tránsito).*10/s);
    assert.equal(await page.locator("#inv-tbody tr.fila-compra", { hasText: "Mini Tin" }).locator('[data-action="agregarProductoVenta"]').count(), 1);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: + TUU dentro de la venta (Enter, pegar varios, quitar) y cerrar la caja directo", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.evaluate(async () => {
      const c = await GS.mutate("abrirCaja", { fecha: "2030-12-20" });
      GS.filters("caja", { caja: "", tab: "caja" }).caja = c.id;
      GS.go("caja");
    });
    await page.click('[data-action="nuevoTicket"]');
    const m = modal(page);
    assert.equal(await m.locator("[data-tk-lista] tr[data-tk-pick]").first().isVisible().catch(() => false), false, "la lista de sellados no se abre sola");
    assert.equal(await m.locator("[data-tk-tuu]").isVisible(), false, "Pasadas TUU solo en ventas de evento");
    await m.locator('select[name="canal"]').selectOption("Evento");
    assert.equal(await m.locator("[data-tk-tuu]").isVisible(), true);
    await m.locator('[name="evento"]').fill("Feria");
    // Sin líneas: la primera pasada crea "Singles" y las siguientes suman ahí. Enter no envía el formulario.
    const monto = m.locator("[data-tuu-monto]");
    for (const x of ["8000", "25.000", "12500"]) { await monto.fill(x); await monto.press("Enter"); }
    assert.match(await m.locator("[data-tuu-chips]").textContent(), /TUU: 3 pagos · \$45\.500/);
    assert.equal(await m.locator('[data-tk-monto] [name="tkMonto"]').inputValue(), "45500");
    assert.match(await m.locator("[data-tk-cuadre]").textContent(), /Total \$45\.500 · pagos cuadrados/);
    // Pegar varios y quitar una pasada mal marcada.
    await m.locator("[data-tuu-pegar-ver]").click();
    await m.locator("[data-tuu-lista]").fill("3000\n4.500, 2500");
    assert.match(await m.locator("[data-tuu-prev]").textContent(), /3 montos · \$10\.000/);
    await m.locator("[data-tuu-add-lista]").click();
    await m.locator(".chip", { hasText: "$25.000" }).locator("[data-tuu-quitar]").click();
    assert.match(await m.locator("[data-tuu-chips]").textContent(), /TUU: 5 pagos · \$30\.500/);
    assert.equal(await m.locator('[data-tk-monto] [name="tkMonto"]').inputValue(), "30500");
    // Bazar: tipos con precio propuesto (Agua $1.000, Bebida $1.200 por defecto, Energética $1.600).
    // Bazar tiene su botón propio; "Singles y otros" ya no ofrece Bazar ni Torneo.
    await m.locator("[data-tk-add-monto]").click();
    assert.deepEqual(await m.locator('[data-tk-monto]').last().locator('[name="tkCat"] option').allTextContents(), ["Singles", "Sobres sueltos", "Accesorios", "Otro"]);
    await m.locator('[data-tk-monto]').last().locator("[data-tk-quitar]").click();
    await m.locator("[data-tk-add-bazar]").click();
    const baz = m.locator('[data-tk-monto]').last();
    assert.deepEqual(await baz.locator('[name="tkTipo"] option').allTextContents(), ["Agua · $1.000", "Bebida · $1.200", "Energética · $1.600", "Chocolate · $500", "Chicle · $300", "Dulces · $500", "Brownie · $1.000", "Papas · $1.000"]);
    assert.deepEqual(await baz.locator('[name="tkTipo"] optgroup').evaluateAll((g) => g.map((x) => x.label)), ["Bebidas", "Snacks"]);
    assert.equal(await baz.locator('[name="tkTipo"]').inputValue(), "Bebida");
    assert.equal(await baz.locator('[name="tkMonto"]').inputValue(), "1200");
    await baz.locator('[name="tkTipo"]').selectOption("Agua");
    assert.equal(await baz.locator('[name="tkMonto"]').inputValue(), "1000");
    await baz.locator('[name="tkTipo"]').selectOption("Energética");
    assert.equal(await baz.locator('[name="tkMonto"]').inputValue(), "1600");
    await baz.locator('[name="tkTipo"]').selectOption("Chicle");
    assert.equal(await baz.locator('[name="tkMonto"]').inputValue(), "300");
    await baz.locator("[data-tk-quitar]").click();
    // Una venta en efectivo en el mismo ticket: el pago en efectivo se lleva lo que no cubre TUU.
    await m.locator("[data-tk-add-monto]").click();
    await m.locator('[data-tk-monto]').last().locator('[name="tkMonto"]').fill("5000");
    // El medio de pago parte en TUU débito (predeterminado): aquí se cambia a efectivo.
    const medio = m.locator('[data-tk-pago]:not([data-rapido]) [name="tkMedio"]').first();
    assert.equal(await medio.inputValue(), "debito");
    await medio.selectOption("efectivo");
    assert.match(await m.locator("[data-tk-cuadre]").textContent(), /Total \$35\.500 · pagos cuadrados/);
    await m.locator('button[type="submit"]').click();
    await toast(page, /Ticket TK-\d{8}-\d{2} registrado/);
    const fila = page.locator("#caja-cuerpo tr", { hasText: "Feria" });
    assert.match(await fila.textContent(), /Efectivo \$5\.000 \+ TUU débito \$30\.500 \(5 pagos\).*\$35\.500/s);
    // Al editar, las pasadas siguen como fichas.
    await fila.locator('[data-action="editarTicket"]').click();
    assert.match(await modal(page).locator("[data-tuu-chips]").textContent(), /TUU: 5 pagos · \$30\.500/);
    await modal(page).locator(".modal-head h3").click();
    await page.keyboard.press("Escape");
    await cerrado(page);
    // Cerrar caja: directo, sin ventana de resumen.
    await page.click('[data-action="cerrarCaja"]');
    await toast(page, /Caja cerrada: \d+ ventas/);
    assert.equal(await page.locator("#modal-root .modal-overlay").count(), 0);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: la ventana de productos de la venta tiene ordenar y filtrar por columna", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.evaluate(async () => {
      const c = await GS.mutate("abrirCaja", { fecha: "2030-12-21" });
      GS.filters("caja", { caja: "", tab: "caja" }).caja = c.id;
      GS.go("caja");
    });
    await page.click('[data-action="nuevoTicket"]');
    const m = modal(page);
    await m.locator("[data-tk-add-prod]").click();
    await m.locator("[data-tk-lista] tr[data-tk-pick]").first().waitFor();
    assert.equal(await m.locator("[data-tk-thead] .th-menu").count(), 6, "Producto, Edición, Idioma, Tipo, Disponible y Precio");
    // Filtro por idioma: solo ESP.
    await m.locator('[data-tk-thead] [data-action="menuColumna"][data-id="tkProductos|idioma"]').click();
    await page.locator(".col-menu [data-todos]").uncheck();
    await page.locator('.col-menu .col-menu-lista input[value="ESP"]').check();
    await page.click(".col-menu [data-aplicar]");
    const idiomas = await m.locator("[data-tk-lista] tr[data-tk-pick] td:nth-child(3)").allTextContents();
    assert.ok(idiomas.length > 0 && idiomas.every((t) => /ESP/.test(t)), "solo productos en español");
    // Orden por precio, de mayor a menor.
    await m.locator('[data-tk-thead] [data-action="menuColumna"][data-id="tkProductos|precio"]').click();
    await page.click('.col-menu [data-orden="desc"]');
    const precios = (await m.locator("[data-tk-lista] tr[data-tk-pick] td:nth-child(6)").allTextContents()).map((t) => Number(t.replace(/\D/g, "")));
    assert.deepEqual(precios, precios.slice().sort((a, b) => b - a));
    // Tocar un producto lo sigue agregando al ticket.
    await m.locator("[data-tk-lista] tr[data-tk-pick]").first().click();
    // Apretar de nuevo "+ Producto sellado" cierra la lista (sin botón Listo).
    assert.equal(await m.locator("[data-tk-listo]").count(), 0);
    await m.locator("[data-tk-add-prod]").click();
    assert.equal(await m.locator("[data-tk-picker]").isHidden(), true);
    await m.locator("[data-tk-add-prod]").click();
    assert.equal(await m.locator("[data-tk-picker]").isVisible(), true);
    assert.equal(await m.locator("[data-tk-prod]").count(), 1);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("finanzas: la comisión de una venta en cuotas TUU va dentro de cada cuota, no como egreso aparte", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const venta = await page.evaluate(async () => {
      const c = await GS.mutate("abrirCaja", { fecha: "2030-12-22" });
      await GS.mutate("guardarTicket", { cajaId: c.id, cliente: "Cuotas Prueba", lineas: [{ categoria: "Accesorios", monto: 30000 }], pagos: [{ medio: "credito", monto: 30000, cuotas: 3 }] });
      await GS.mutate("cerrarCaja", { id: c.id });
      const cuota = GS.state.data.tuu.cuotas.find((q) => q.numero === 1 && q.fechaEsperada >= "2030-12-22");
      await GS.mutate("recibirCuotaTuu", { id: cuota.id, fecha: cuota.fechaEsperada });
      return GS.state.data.ventas.find((v) => v.cliente === "Cuotas Prueba");
    });
    await page.click('[data-nav="finanzas"]');
    await page.fill('[data-filter="finanzas.q"]', "Cuotas Prueba");
    await page.waitForFunction(() => document.querySelectorAll("#mov-tbody tr").length >= 1);
    const filas = await page.locator("#mov-tbody tr").allTextContents();
    assert.ok(!filas.some((t) => /Comisión/.test(t) && /Egreso/.test(t)), "sin egreso de comisión aparte");
    // La venta se ve el día que se vendió, informativa (no suma al saldo).
    assert.ok(filas.some((t) => /Venta en cuotas TUU/.test(t) && /\$30\.000/.test(t) && /Cuotas por llegar · \$20\.000/.test(t)), "la venta en cuotas aparece en Finanzas");
    const cuota = filas.find((t) => /Cuota TUU/.test(t));
    const com = venta.comision;   // solo la de la cuota que llegó (la comisión se descuenta con cada cuota)
    assert.match(cuota, new RegExp("\\+\\$" + (10000 - com).toLocaleString("es-CL").replace(/\./g, "\\.")));
    assert.match(cuota, /cuota \$10\.000 − comisión/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Caja → Abonos TUU: el informe se lee con la cuota que llegó (CUOTA PAGADA) y el total (NÚMERO DE CUOTA)", { skip }, async () => {
  const { createRequire } = await import("node:module");
  const XLSX = createRequire(import.meta.url)("xlsx");
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.route("https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js", (r) =>
      r.fulfill({ path: path.join(ERP, "..", "node_modules", "xlsx", "dist", "xlsx.full.min.js"), contentType: "application/javascript" }));
    await page.evaluate(async () => {
      const c = await GS.mutate("abrirCaja", { fecha: "2030-12-23" });
      await GS.mutate("guardarTicket", { cajaId: c.id, cliente: "Informe Cuotas", lineas: [{ categoria: "Accesorios", monto: 34990 }], pagos: [{ medio: "credito", monto: 34990, cuotas: 3 }] });
      await GS.mutate("cerrarCaja", { id: c.id });
      GS.filters("caja", { caja: "", tab: "caja" }).tab = "tuu";
      GS.go("caja");
    });
    // Mismo formato que el "Detalle de transacciones abonadas" de TUU.
    const filas = [[], ["", "", "Total Abonado", "11531"], [], [],
      ["ORIGEN DE LA TRANSACCIÓN", "ID TRANSACCIÓN", "TIPO VENTA", "FECHA TRANSACCIÓN", "TIPO TRANSACCIÓN", "MONTO TRANSACCIÓN", "NÚMERO DE CUOTA", "CUOTA PAGADA", "MONTO PAREADO", "MONTO COMISIÓN", "FECHA ABONO", "MONTO ABONADO"],
      ["X1", "600078261261", "Venta", "23-12-2030", "Credito", "34990.0", "3", "1", "11663.0", "132", "26-12-2030", "11531.0"]];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(filas), "Worksheet");
    const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    await page.locator("[data-tuu-archivo]").setInputFiles({ name: "informe.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
    await page.waitForSelector("#modal-root .modal-overlay");
    const cuotas = await page.evaluate(() => GS.state.data.tuu.cuotas.filter((c) => c.fechaEsperada >= "2030-12-23").map((c) => [c.numero, c.estado, c.comision]));
    assert.deepEqual(cuotas, [[1, "recibida", 132], [2, "pendiente", 0], [3, "pendiente", 0]]);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Story IG: subir un fondo, elegirlo, oscurecerlo y guardarlo", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    await page.click('[data-action="tab"][data-id="torneos.story"]');
    await page.waitForSelector("#story-out[src^='data:image/png']");
    const antes = await page.getAttribute("#story-out", "src");
    // PNG de 2 × 2 (rojo) como fondo de prueba.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
    await page.fill("[data-story-fondo-nombre]", "Rojo");
    await page.locator("#story-fondo-file").setInputFiles({ name: "rojo.png", mimeType: "image/png", buffer: png });
    await toast(page, /Fondo "Rojo" agregado/);
    await page.waitForSelector('.story-fondo.activo:has-text("Rojo")');
    await page.waitForFunction((a) => document.getElementById("story-out").src !== a, antes);
    await page.locator('[data-story-ev="oscurecer"]').fill("40");
    assert.match(await page.locator("[data-story-osc]").textContent(), /40%/);
    await page.click('[data-action="storyGuardar"]');
    await toast(page, /Story guardada en el torneo/);
    const t = await page.evaluate(() => GS.state.data.torneos.find((x) => x.fondo));
    assert.equal(t.oscurecer, 40);
    // Editar el fondo (como la biblioteca de Pokémon): cambiar el nombre desde su menú.
    assert.equal(await page.locator('.story-fondo-item:has-text("Diseño GS Prime") [data-action="storyFondoMenu"]').count(), 0, "el diseño GS Prime no se edita");
    await page.click('.story-fondo-item:has-text("Rojo") [data-action="storyFondoMenu"]');
    assert.deepEqual(await page.$$eval(".story-menu button", (b) => b.map((x) => x.textContent)), ["Cambiar imagen", "Editar nombre", "Eliminar"]);
    await page.click('.story-menu [data-action="storyFondoNombre"]');
    await modal(page).locator('[name="nombre"]').fill("Rojo intenso");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Nombre cambiado a Rojo intenso/);
    await page.waitForSelector('.story-fondo.activo:has-text("Rojo intenso")');
    // Volver al diseño GS Prime.
    await page.click('.story-fondo:has-text("Diseño GS Prime")');
    await page.waitForSelector('.story-fondo.activo:has-text("Diseño GS Prime")');
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Finanzas → Créditos: registrar el crédito con su calendario, pagar una cuota y verla en el Dashboard", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="finanzas"]');
    await page.click('[data-action="tab"][data-id="finanzas.creditos"]');
    await page.click('[data-action="nuevoCredito"]');
    const m = modal(page);
    await m.locator('[name="banco"]').fill("Banco Ejemplo");
    await m.locator('[name="operacion"]').fill("000777");
    await m.locator('[name="montoLiquido"]').fill("3000000");
    await m.locator('[name="gastosIniciales"]').fill("15000");
    await m.locator('[name="tasaMensual"]').fill("1.5");
    await m.locator('[name="cuotas"]').fill("4");
    await m.locator('[name="valorCuota"]').fill("790000");
    await m.locator('[name="primerVencimiento"]').fill("2031-01-05");
    assert.match(await m.locator("[data-cr-prev]").textContent(), /Deuda total \$3\.160\.000 en 4 cuotas \(capital \$3\.015\.000 \+ costo \$145\.000\).*costo del crédito \$160\.000/s);
    assert.equal(await m.locator("[data-cr-prev] tbody tr").count(), 4);
    await m.locator('button[type="submit"]').click();
    await toast(page, /Crédito CRE-\d{4} registrado: 4 cuotas/);
    await cerrado(page);
    assert.match(await page.locator("#fin-cuerpo").textContent(), /Banco Ejemplo · Op\. 000777.*Depositado\$3\.000\.000.*Deuda total\$3\.160\.000capital \$3\.015\.000 \+ costo del crédito \$145\.000/s);
    // Pagar la primera cuota.
    await page.locator('#fin-cuerpo [data-action="pagarCuotaCredito"]').first().click();
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /Cuota 1 pagada/);
    assert.match(await page.locator("#fin-cuerpo tbody tr").first().textContent(), /Pagada/);
    // Dashboard: próxima cuota (la 2).
    await page.click('[data-nav="dashboard"]');
    assert.match(await page.locator('[data-action="verCuotas"]').textContent(), /Próxima cuota crédito\$790\.000.*05-02-2031.*cuota 2 de 4.*ver ▾/s);
    // Se despliega la lista de cuotas pendientes (2, 3 y 4) con el botón a Finanzas
    await page.click('[data-action="verCuotas"]');
    const panel = page.locator(".panel", { hasText: "Cuotas de crédito" });
    assert.equal(await panel.locator("tbody tr").count(), 3);
    assert.match(await panel.textContent(), /Banco Ejemplo.*2 de 4.*05-02-2031.*\$790\.000/s);
    await panel.locator('[data-action="irCreditos"]').click();
    assert.equal(await page.locator("#topbar-title").textContent(), "Finanzas");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: el efectivo queda en espera hasta cerrar y la comisión TUU no sale del efectivo", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const out = await page.evaluate(async () => {
      const R = () => { const r = GS.resumenDinero(); return { saldo: r.saldo, caja: r.caja, banco: r.banco }; };
      const antes = R();
      const caja = (await GS.api("abrirCaja", { fecha: "2025-06-10" })).result;
      let res = await GS.api("guardarTicket", { cajaId: caja.id, cliente: "Prueba", lineas: [{ categoria: "Singles", monto: 60000 }], pagos: [{ medio: "efectivo", monto: 50000 }, { medio: "debito", monto: 10000 }] });
      GS.setData(res.data);
      const abierta = R();
      res = await GS.api("cerrarCaja", { id: caja.id, saldoCierre: Math.round(GS.resumenDinero().saldo + 50000) });
      GS.setData(res.data);
      const v = GS.state.data.ventas.find((x) => x.cliente === "Prueba");
      return { antes, abierta, cerrada: R(), comision: v.comision, saldoCierre: GS.state.data.cajas.find((x) => x.id === caja.id).saldoCierre };
    });
    assert.equal(Number(out.saldoCierre), out.cerrada.saldo, "el respaldo guarda el saldo que quedó al cerrar");
    // Pestaña Cierres: validar con lo real y ver la diferencia.
    await page.evaluate(() => GS.render());
    await page.click('[data-nav="caja"]');
    await page.click('[data-action="tab"][data-id="caja.cierres"]');
    const fila = page.locator("#caja-cuerpo tbody tr", { hasText: "CJ-20250610" });
    assert.match(await fila.textContent(), /\$50\.000/);
    await fila.locator('[data-action="validarCierre"]').click();
    await page.locator('.modal input[name="efectivoReal"]').fill("49500");
    await page.locator('.modal input[name="saldoReal"]').fill(String(out.cerrada.saldo));
    await page.locator('.modal input[name="notas"]').fill("faltan 500");
    await page.locator('.modal button[type="submit"]').click();
    await toast(page, /Cierre validado/);
    assert.match(await fila.textContent(), /\$49\.500.*−\$500.*Cuadra.*faltan 500/s);
    await page.waitForSelector("text=1 cierre con diferencia");
    assert.deepEqual(out.abierta, out.antes, "la caja abierta no suma al saldo");
    assert.equal(out.cerrada.caja - out.antes.caja, 50000, "al cerrar entra el efectivo completo");
    assert.equal(out.cerrada.banco, out.antes.banco, "el débito queda por abonar");
    assert.ok(out.comision > 0);
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("caja: informe de venta por familia (día y mes) con gráfico", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.evaluate(async () => {
      const caja = (await GS.api("abrirCaja", { fecha: "2025-07-15" })).result;
      const t = (lineas, monto) => GS.api("guardarTicket", { cajaId: caja.id, lineas, pagos: [{ medio: "efectivo", monto }] });
      await t([{ categoria: "Singles", monto: 5000 }, { categoria: "Singles", juego: "MyL", monto: 2000 }], 7000);
      await t([{ categoria: "Bazar", descripcion: "Bebida", cantidad: 2, precio: 1500 }, { categoria: "Bazar", descripcion: "Snack", precio: 1000 }], 4000);
      const res = await t([{ categoria: "Torneo", monto: 8000 }], 8000);
      GS.setData(res.data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = caja.id;
    });
    await page.click('[data-nav="caja"]');
    await page.click('[data-action="tab"][data-id="caja.informe"]');
    const filas = await page.$$eval("#caja-cuerpo tbody tr", (a) => a.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
    assert.deepEqual(filas, ["Torneos 1 1 $8.000 42%", "Singles Pokémon 1 1 $5.000 26%", "Bazar 3 1 $4.000 21%", "Singles MyL 1 1 $2.000 11%", "Total 3 $19.000 100%"]);
    assert.equal(await page.locator(".inf-fila").count(), 4, "una barra por familia");
    await page.selectOption('[data-filter="caja.periodo"]', "mes");
    assert.match(await page.locator("#caja-cuerpo").textContent(), /Julio 2025 \(1 caja\)/);
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("Story MyL: mismo diseño con datos a mano, borrador y limpiar", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    await page.click('[data-action="tab"][data-id="torneos.storymyl"]');
    assert.equal(await page.inputValue('[data-story-ev="tipoEvento"]'), "Mitos y Leyendas");
    assert.match(await page.inputValue('[data-story-ev="fecha"]'), /^\d{1,2} de [a-z]+ de \d{4}$/, "fecha de hoy por defecto");
    assert.equal(await page.locator("[data-story-liga]").count(), 0, "sin lista de torneos del .tdf");
    await page.fill('[data-story-ev="nombre"]', "Liga GS Prime");
    await page.fill('[data-story-ev="jugadores"]', "12");
    await page.fill('[data-story="0|nombrePila"]', "Pedro");
    await page.fill('[data-story="0|apellido"]', "Prueba");
    await page.fill('[data-story="0|w"]', "4");
    // Biblioteca de MyL: aparte de la de Pokémon.
    assert.equal(await page.locator('[data-story="0|principal"] option', { hasText: "Charizard" }).count(), 0, "sin Pokémon en MyL");
    await page.fill("[data-story-nuevo]", "Faraones");
    await page.click('[data-action="storyPokeAgregar"]');
    await page.waitForSelector('.story-poke:has-text("Faraones")');
    await page.selectOption('[data-story="0|principal"]', "Faraones");
    // Fondo propio de MyL.
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
    await page.fill("[data-story-fondo-nombre]", "Fondo MyL");
    await page.locator("#story-fondo-file").setInputFiles({ name: "myl.png", mimeType: "image/png", buffer: png });
    await page.waitForSelector('.story-fondo.activo:has-text("Fondo MyL")');
    assert.equal(await page.evaluate(() => GS.state.data.fondos.find((f) => f.nombre === "Fondo MyL").juego), "MyL");
    await page.waitForFunction(() => document.getElementById("story-out").src.length > 1000);
    // Borrador: se mantiene al cambiar de pestaña y volver.
    await page.click('[data-action="tab"][data-id="torneos.story"]');
    assert.equal(await page.inputValue('[data-story-ev="tipoEvento"]'), "Liga Pokémon", "la Story Pokémon no se mezcla");
    assert.equal(await page.locator('.story-poke:has-text("Faraones")').count(), 0, "la biblioteca de MyL no aparece en la de Pokémon");
    assert.equal(await page.locator('.story-fondo-item:has-text("Fondo MyL")').count(), 0, "los fondos de MyL no aparecen en la Story Pokémon");
    await page.click('[data-action="tab"][data-id="torneos.storymyl"]');
    assert.equal(await page.inputValue('[data-story="0|principal"]'), "Faraones");
    assert.equal(await page.inputValue('[data-story-ev="jugadores"]'), "12");
    const [dl] = await Promise.all([page.waitForEvent("download"), page.click('[data-action="storyDescargar"]')]);
    assert.match(dl.suggestedFilename(), /^top5-myl-liga-gs-prime-\d{4}-\d{2}-\d{2}\.png$/);
    await page.click('[data-action="storyMylLimpiar"]');
    await modal(page).locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector('[data-story="0|principal"]').value === "");
    assert.equal(await page.locator('.story-poke:has-text("Faraones")').count(), 1, "limpiar no borra la biblioteca");
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("clientes: eliminar desde Editar, con confirmación", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const id = await page.evaluate(async () => { const r = await GS.mutate("guardarCliente", { nombre: "Cliente Para Borrar" }); return r.id; });
    await page.click('[data-nav="clientes"]');
    await page.click('[data-action="editarCliente"][data-id="' + id + '"]');
    await modal(page).locator('[data-action="eliminarCliente"]').click();
    const conf = page.locator(".modal").last();
    assert.match(await conf.textContent(), /Eliminar a Cliente Para Borrar/);
    await conf.locator('button[type="submit"]').click();
    await toast(page, /Cliente Para Borrar eliminado/);
    await page.waitForFunction(() => !document.querySelector(".modal"));
    assert.equal(await page.evaluate((x) => GS.state.data.clientes.some((c) => c.id === x), id), false);
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("caja: Buscar deuda en la venta y pagarla en el mismo ticket", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const deudaId = await page.evaluate(async () => {
      let c = (await GS.api("abrirCaja", { fecha: "2025-08-01" })).result;
      await GS.api("guardarTicket", { cajaId: c.id, cliente: "Deudor De Prueba", lineas: [{ categoria: "Singles", monto: 9000 }], pagos: [{ medio: "pendiente", monto: 9000 }] });
      await GS.api("cerrarCaja", { id: c.id });
      c = (await GS.api("abrirCaja", { fecha: "2025-08-02" })).result;
      const res = await GS.api("bootstrap");
      GS.setData(res.data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = c.id;
      return res.data.ventas.find((v) => v.cliente === "Deudor De Prueba").id;
    });
    await page.click('[data-nav="caja"]');
    await page.click('[data-action="nuevoTicket"]');
    const m = modal(page);
    await m.locator("[data-tk-buscar-deuda]").click();
    await toast(page, /Escribe primero el nombre del cliente/);
    await m.locator('[name="cliente"]').fill("Deudor De Prueba");
    await m.locator("[data-tk-buscar-deuda]").click();
    assert.match(await m.locator("[data-tk-deudas]").textContent(), new RegExp(deudaId + ".*debe \\$9\\.000"));
    await m.locator('[data-tk-abonar="' + deudaId + '"]').click();
    assert.match(await m.locator("[data-tk-deudas]").textContent(), /En el ticket/);
    const linea = m.locator('[data-tk-monto][data-venta="' + deudaId + '"]');
    assert.equal(await linea.locator('[name="tkMonto"]').inputValue(), "9000");
    await linea.locator('[name="tkMonto"]').fill("5000");
    await m.locator('[name="tkPagoMonto"]').first().fill("5000");
    await m.locator('button[type="submit"]').click();
    await toast(page, /Ticket TK-\d{8}-\d{2} registrado/);
    assert.match(await page.locator("#caja-cuerpo tbody").textContent(), new RegExp("Abono deuda · " + deudaId));
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test(".tdf con varias divisiones: dentro de cada división manda el orden oficial de TOM", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await abrir(browser);
    const xml = `<?xml version="1.0"?><tournament type="2"><data><name>Prueba</name><startdate>12/06/2026</startdate></data>
      <players>
        <player userid="1"><firstname>Ana</firstname><lastname>A</lastname></player>
        <player userid="2"><firstname>Beto</firstname><lastname>B</lastname></player>
        <player userid="3"><firstname>Caro</firstname><lastname>C</lastname></player>
        <player userid="4"><firstname>Dani</firstname><lastname>D</lastname></player>
        <player userid="5"><firstname>Juni</firstname><lastname>J</lastname></player>
      </players>
      <pods><pod><rounds>
        <round number="1"><matches><match outcome="1"><player1 userid="1"/><player2 userid="3"/></match><match outcome="1"><player1 userid="2"/><player2 userid="4"/></match><match outcome="5"><player userid="5"/></match></matches></round>
        <round number="2"><matches><match outcome="1"><player1 userid="3"/><player2 userid="4"/></match><match outcome="5"><player userid="1"/></match><match outcome="5"><player userid="2"/></match><match outcome="5"><player userid="5"/></match></matches></round>
      </rounds></pod></pods>
      <standings>
        <pod category="2" type="finished"><player id="2" place="1"/><player id="1" place="2"/><player id="3" place="3"/><player id="4" place="4"/></pod>
        <pod category="0" type="finished"><player id="5" place="1"/></pod>
      </standings></tournament>`;
    const orden = await page.evaluate((t) => GS.leerTdf(t).jugadores.map((j) => j.lugar + " " + j.nombrePila), xml);
    // Ana tiene mejor % de rivales que Beto, pero TOM puso a Beto 1° en su división: se respeta. Juni (otra división) se intercala por puntos.
    assert.deepEqual(orden, ["1 Beto", "2 Ana", "3 Juni", "4 Caro", "5 Dani"]);
  } finally { await browser.close(); }
});

test("torneos: la tabla tiene el menú ▾ de cada columna (filtrar y ordenar)", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    assert.equal(await page.locator('#view thead [data-action="menuColumna"][data-id^="torneos|"]').count(), 9);
    const total = await page.locator("#view tbody tr.fila-compra").count();
    assert.ok(total >= 1);
    await page.click('[data-action="menuColumna"][data-id="torneos|torneo"]');
    await page.locator(".col-menu [data-todos]").uncheck();
    await page.locator(".col-menu .col-menu-lista input").first().check();
    await page.click(".col-menu [data-aplicar]");
    assert.equal(await page.locator("#view tbody tr.fila-compra").count(), 1);
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("caja: compra de singles en abonos y Por pagar a clientes en el Dashboard", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.evaluate(async () => {
      const c = (await GS.api("abrirCaja", { fecha: "2025-09-01" })).result;
      GS.setData((await GS.api("bootstrap")).data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = c.id;
    });
    await page.click('[data-nav="caja"]');
    await page.click('[data-action="nuevaSalidaCaja"]');
    const m = modal(page);
    await m.locator('[name="cuenta"]').selectOption("abonos");
    assert.equal(await m.locator("[data-sal-total]").isVisible(), true);
    assert.equal(await m.locator("[data-sal-abono-cuenta]").isVisible(), true);
    assert.equal(await m.locator('[data-sal-monto-lbl]').textContent(), "Abono hoy (puede ser 0)");
    await m.locator('[name="total"]').fill("30000");
    await m.locator('[name="monto"]').fill("5000");
    await m.locator('[name="cliente"]').fill("Vendedor De Prueba");
    await m.locator('button[type="submit"]').click();
    await toast(page, /Compra CCL-\d{4} a Vendedor De Prueba registrada · por pagar \$25\.000/);
    await page.click('[data-nav="dashboard"]');
    const k = page.locator('[data-action="verComprasClientes"]');
    assert.equal((await k.locator(".kpi-value").textContent()).trim(), "$25.000");
    await k.click();
    // Link a su pestaña propia en Finanzas, con la misma lista
    await page.click('[data-action="irPagarClientes"]');
    assert.match(await page.locator(".tab.active").textContent(), /Por pagar a clientes.*\$25\.000/);
    assert.equal(await page.locator('#fin-cuerpo [data-action="abonarCompraCliente"]').count(), 1);
    await page.click('[data-nav="dashboard"]');
    if (!(await page.locator('[data-action="abonarCompraCliente"]').count())) await page.click('[data-action="verComprasClientes"]');
    await page.click('[data-action="abonarCompraCliente"]');
    await modal(page).locator('[name="monto"]').fill("25000");
    await modal(page).locator('button[type="submit"]').click();
    await toast(page, /compra pagada/);
    assert.equal((await page.locator('[data-action="verComprasClientes"] .kpi-value').textContent()).trim(), "$0");
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("torneos: filtro por mes y fila de totales", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.click('[data-nav="torneos"]');
    const opciones = await page.$$eval('[data-filter="torneos.mes"] option', (o) => o.map((x) => x.value));
    assert.equal(opciones[0], "");
    assert.match(await page.locator("#view tfoot").textContent(), /Total · \d+ torneos?/);
    const ts = await page.evaluate(() => GS.state.data.torneos.map((t) => ({ mes: t.fecha.slice(0, 7), ins: t.resultado.inscripciones })));
    const mes = opciones[1];
    await page.selectOption('[data-filter="torneos.mes"]', mes);
    const delMes = ts.filter((t) => t.mes === mes);
    assert.equal(await page.locator("#view tbody tr.fila-compra").count(), delMes.length);
    const total = delMes.reduce((s, t) => s + t.ins, 0).toLocaleString("es-CL");
    assert.match(await page.locator("#view tfoot").textContent(), new RegExp("\\$" + total.replace(/\./g, "\\.")));
    assert.deepEqual(errores, []);
  } finally { await browser.close(); }
});

test("rol vendedor: caja, inventario, torneos y clientes, sin costos ni finanzas", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser, { user: "vendedor@gsprime.cl" });
    assert.match(await page.textContent("#user-role"), /Vendedor/);
    assert.equal(await page.locator("#topbar-title").textContent(), "Caja del día", "entra a la caja");
    const nav = await page.locator("#nav [data-nav]").evaluateAll((els) => els.map((e) => e.dataset.nav));
    assert.deepEqual(nav, ["caja", "inventario", "torneos", "clientes"]);
    // Caja: solo la pestaña Caja, puede vender y registrar compras/gastos, no anular
    assert.deepEqual(await page.locator(".tabs .tab").evaluateAll((els) => els.map((e) => e.textContent.trim())), ["Caja"]);
    if (await page.locator('[data-action="abrirCaja"]').count()) { await page.click('[data-action="abrirCaja"]'); await page.waitForSelector('[data-action="nuevoTicket"]'); }
    assert.equal(await page.locator('[data-action="nuevaSalidaCaja"]').count(), 1);
    assert.equal(await page.locator('[data-action="anularTicket"], [data-action="cerrarCaja"], [data-action="abrirCajaFecha"]').count(), 0);
    // Inventario: sin costos ni ganancias; el lápiz cambia solo el precio
    await page.click('[data-nav="inventario"]');
    const cab = await page.textContent("#inv-thead");
    assert.match(cab, /Precio venta/);
    assert.doesNotMatch(cab, /Costo|Ganancia/);
    assert.doesNotMatch(await page.textContent("#inv-resumen"), /Valor a costo|Ganancia/);
    assert.equal(await page.locator('[data-action="editarProducto"], [data-action="agregarProductoVenta"], [data-action="exportarInventario"]').count(), 0);
    const id = await page.locator('#inv-tbody [data-action="precioProducto"]').first().getAttribute("data-id");
    await page.click('#inv-tbody [data-action="precioProducto"][data-id="' + id + '"]');
    await modal(page).locator('input[name="precioVenta"]').fill("12345");
    await modal(page).locator('[type="submit"]').click();
    await toast(page, /Precio actualizado/);
    assert.equal(await page.evaluate((pid) => GS.state.data.productos.find((p) => p.id === pid).precio, id), 12345);
    // Torneos: sin premios, juez ni márgenes
    await page.click('[data-nav="torneos"]');
    const cabT = await page.locator(".data-table thead").first().textContent();
    assert.match(cabT, /Inscripciones/);
    assert.doesNotMatch(cabT, /Premios|Juez|Margen/);
    assert.equal(await page.locator('[data-action="subirTdf"]').count(), 1);
    if (await page.locator('tr[data-action="verTorneo"]').count()) {
      await page.locator('tr[data-action="verTorneo"]').first().click();
      await page.waitForSelector(".detalle-row");
      assert.equal(await page.locator('.detalle-row [data-action="agregarPremio"], .detalle-row [data-juez]').count(), 0);
    }
    await page.click('[data-action="tab"][data-id="torneos.story"]');
    await page.click('[data-nav="clientes"]');
    const cabC = await page.textContent("#cl-thead");
    assert.match(cabC, /Nombre/);
    assert.doesNotMatch(cabC, /Compras|Total gastado|Deuda|Última compra/);
    // Si intenta ir a Finanzas, vuelve a la caja
    await page.evaluate(() => GS.go("finanzas"));
    assert.equal(await page.locator("#topbar-title").textContent(), "Caja del día");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("compras: al pinchar un producto de la factura se ven sus unidades vendidas y la ganancia", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await irFacturas(page);
    await page.locator('#cp-tbody tr[data-action="verCompra"]').first().click();
    const linea = page.locator('#cp-tbody tr[data-action="verLineaCompra"]').first();
    await linea.click();
    const det = page.locator('#cp-tbody .detalle-row .detalle-row').first();
    await det.waitFor();
    assert.match(await det.textContent(), /Ganancia/);
    assert.match(await det.textContent(), /Cliente/);
    assert.equal(await det.locator("[data-sel-unidad]").count(), 0, "solo para mirar");
    await page.locator('#cp-tbody tr[data-action="verLineaCompra"]').first().click();
    assert.equal(await page.locator('#cp-tbody .detalle-row .detalle-row').count(), 0, "se vuelve a plegar");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("dashboard: calculadora para cuadrar el saldo disponible con lo real", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const saldo = await page.evaluate(() => GS.resumenDinero().saldo);
    await page.click('[data-action="calcSaldo"]');
    await modal(page).locator('input[name="efectivo"]').fill("1000");
    await modal(page).locator('input[name="banco"]').fill(String(saldo - 1000 - 500));
    const res = await modal(page).locator("[data-calc-res]").textContent();
    assert.match(res, /−\$500|-\$500/);
    assert.match(res, /falta/);
    await modal(page).locator('input[name="banco"]').fill(String(saldo - 1000));
    assert.match(await modal(page).locator("[data-calc-res]").textContent(), /cuadra/);
    await modal(page).locator('[type="submit"]').click();
    await cerrado(page);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: al cerrar, el botón muestra 'Gestionando cierre…' mientras trabaja", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
    const errores = [];
    page.on("pageerror", (e) => errores.push(e.message));
    await page.goto("file://" + PREVIEW + "?delay=1200&user=admin%40gsprime.cl");
    await page.waitForSelector("#app:not(.hidden)");
    await page.click('[data-nav="caja"]');
    if (await page.locator('[data-action="abrirCaja"]').count()) { await page.click('[data-action="abrirCaja"]'); }
    const btn = page.locator('[data-action="cerrarCaja"]').first();
    await btn.waitFor();
    await btn.click();
    await page.waitForFunction(() => /Gestionando cierre/.test(document.querySelector('[data-action="cerrarCaja"]')?.textContent || ""));
    assert.equal(await page.locator('[data-action="cerrarCaja"]').first().isDisabled(), true);
    await page.waitForFunction(() => !document.querySelector('[data-action="cerrarCaja"]') || !/Gestionando/.test(document.querySelector('[data-action="cerrarCaja"]').textContent), null, { timeout: 15000 });
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("finanzas: por pagar a clientes consolida las deudas de un mismo cliente y despliega el detalle", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    await page.evaluate(async () => {
      await GS.api("crearCompraCliente", { fecha: "2025-06-10", cliente: "Deudor Doble", total: 10000, abono: 0, detalle: "lote 1" });
      const r = await GS.api("crearCompraCliente", { fecha: "2025-06-12", cliente: "Deudor Doble", total: 5000, abono: 1000, detalle: "lote 2" });
      GS.setData(r.data);
      GS.filters("finanzas", { tab: "movimientos", anio: "", q: "" }).tab = "pagarClientes";
      GS.go("finanzas");
    });
    const fila = page.locator('#fin-cuerpo tr[data-action="verDeudaCcl"]', { hasText: "Deudor Doble" });
    assert.equal(await fila.count(), 1, "una sola fila por cliente");
    assert.match(await fila.textContent(), /Deudor Doble\s*2.*10-06-2025.*\$15\.000.*−\$1\.000.*\$14\.000.*abonar en el detalle/s);
    await fila.click();
    const det = page.locator("#fin-cuerpo .detalle-row").first();
    assert.equal(await det.locator("tbody tr").count(), 2);
    assert.match(await det.textContent(), /lote 1.*\$10\.000.*lote 2.*\$4\.000/s);
    assert.equal(await det.locator('[data-action="abonarCompraCliente"]').count(), 2);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: al editar un ticket con pago pendiente, el pago se propone con TUU débito", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const id = await page.evaluate(async () => {
      const caja = (await GS.api("abrirCaja", { fecha: "2025-06-11" })).result;
      const r = await GS.api("guardarTicket", { cajaId: caja.id, cliente: "Pendiente Prueba", lineas: [{ categoria: "Singles", monto: 8000 }], pagos: [{ medio: "pendiente", monto: 8000 }] });
      GS.setData(r.data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = caja.id;
      GS.go("caja");
      return r.result.id;
    });
    await page.click('[data-action="editarTicket"][data-id="' + id + '"]');
    assert.equal(await modal(page).locator('select[name="tkMedio"]').first().inputValue(), "debito");
    assert.equal(await modal(page).locator('input[name="tkPagoMonto"]').first().inputValue(), "8000");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("saldo a favor: compra de singles con crédito, pago con saldo en un ticket, Dashboard y canje", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const saldo0 = await page.evaluate(async () => {
      const caja = (await GS.api("abrirCaja", { fecha: "2025-06-13" })).result;
      const r = await GS.api("bootstrap");
      GS.setData(r.data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = caja.id;
      GS.go("caja");
      return GS.resumenDinero().saldo;
    });
    // Compra de singles pagada con saldo a favor
    await page.click('[data-action="nuevaSalidaCaja"]');
    const m = modal(page);
    await m.locator('[name="monto"]').fill("10000");
    await m.locator('[name="cliente"]').fill("Saldo Cliente");
    await m.locator('[name="cuenta"]').selectOption("saldo");
    assert.equal(await m.locator("[data-sal-saldo]").isHidden(), false);
    await m.locator('button[type="submit"]').click();
    await page.waitForFunction(() => (GS.saldoFavorDe("Saldo Cliente") || {}).saldo === 10000, null, { timeout: 8000 });
    await cerrado(page);
    assert.equal(await page.evaluate(() => GS.resumenDinero().saldo), saldo0, "no mueve el saldo disponible");
    // Ticket pagado con saldo: el formulario muestra cuánto tiene
    await page.click('[data-action="nuevoTicket"]');
    const t = modal(page);
    await t.locator('[name="cliente"]').fill("Saldo Cliente");
    await t.locator("[data-tk-add-monto]").click();
    await t.locator('[name="tkMonto"]').last().fill("4000");
    await t.locator('[name="tkMedio"]').first().selectOption("saldo");
    await t.locator('[name="tkPagoMonto"]').first().fill("4000");
    await t.locator('[name="tkPagoMonto"]').first().dispatchEvent("input");
    assert.match(await t.locator("[data-tk-cuadre]").textContent(), /Saldo a favor de Saldo Cliente: \$10\.000 disponible.*quedan \$6\.000/s);
    await t.locator('button[type="submit"]').click();
    await page.waitForFunction(() => GS.saldoFavorDe("Saldo Cliente").saldo === 6000, null, { timeout: 8000 });
    // Dashboard: tarjeta y lista; link a Finanzas con canje
    await page.click('[data-nav="dashboard"]');
    assert.match(await page.locator('[data-action="verSaldosFavor"]').textContent(), /Saldo a favor de clientes\$6\.000/);
    await page.click('[data-action="verSaldosFavor"]');
    await page.click('[data-action="irSaldosFavor"]');
    assert.match(await page.locator(".tab.active").textContent(), /Saldo a favor/);
    assert.match(await page.locator("#fin-cuerpo").textContent(), /Saldo Cliente.*\+\$6\.000 en la caja abierta/s);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("dashboard: 'Replegar todo' cierra las listas abiertas de Dinero", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    assert.equal(await page.locator('[data-action="replegarDinero"]').count(), 0);
    await page.click('[data-action="verPorCobrar"]');
    await page.click('[data-action="verPorPagar"]');
    assert.ok((await page.locator("#view .panel-head h3").allTextContents()).includes("Cuentas por cobrar"));
    await page.click('[data-action="replegarDinero"]');
    const titulos = await page.locator("#view .panel-head h3").allTextContents();
    assert.ok(!titulos.includes("Cuentas por cobrar") && !titulos.includes("Facturas por pagar"));
    assert.equal(await page.locator('[data-action="replegarDinero"]').count(), 0);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("caja: un ticket pasado con pago pendiente muestra si la deuda ya se pagó", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const tid = await page.evaluate(async () => {
      const caja = (await GS.api("abrirCaja", { fecha: "2025-06-14" })).result;
      const t = (await GS.api("guardarTicket", { cajaId: caja.id, cliente: "Deudor Caja", lineas: [{ categoria: "Singles", monto: 4500 }], pagos: [{ medio: "pendiente", monto: 4500 }] })).result;
      const r = await GS.api("cerrarCaja", { id: caja.id });
      GS.setData(r.data);
      GS.filters("caja", { caja: "", tab: "caja" }).caja = caja.id;
      GS.go("caja");
      return t.id;
    });
    const fila = page.locator("#caja-cuerpo tr", { hasText: "Deudor Caja" });
    assert.match(await fila.textContent(), /Pendiente \(deuda\) \$4\.500.*debe \$4\.500/s);
    await page.evaluate(async (tid) => {
      const t = GS.state.data.cajas.flatMap((c) => c.tickets).find((x) => x.id === tid);
      const r = await GS.api("registrarCobro", { ventaId: t.documentos[0], monto: 4500, fecha: "2025-06-20", medioPago: "efectivo" });
      GS.setData(r.data); GS.render();
    }, tid);
    assert.match(await page.locator("#caja-cuerpo tr", { hasText: "Deudor Caja" }).textContent(), /deuda pagada el 20-06-2025/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("Compras: abre en Pedidos; pedido sin fecha, volver a comprar un producto en inventario y facturarlo", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    assert.equal(await page.locator("#nav .nav-item", { hasText: "Preventas" }).count(), 0);
    await page.locator("#nav .nav-item", { hasText: "Compras" }).click();
    assert.deepEqual(await page.locator(".tabs .tab").allTextContents(), ["Pedidos", "Facturas"]);
    assert.equal(await page.locator(".tabs .tab.active").textContent(), "Pedidos");

    // Marcar un producto en inventario y pedirlo de nuevo, sin fecha
    await page.click('[data-action="quitarFiltrosPv"]');
    const cb = page.locator("#pv-tbody [data-recompra]").first();
    const origen = await cb.getAttribute("data-recompra");
    await cb.check();
    await page.click('[data-action="recomprarPedido"]');
    await modal(page).locator("[data-rc-cant]").fill("4");
    await modal(page).locator('[type="submit"]').click();
    await toast(page, /Pedido PVI-\d+ creado/);
    const nuevo = await page.evaluate((o) => { const l = GS.state.data.preventas; const a = l.find((x) => x.id === o); return l.find((x) => x.estado === "solicitada" && x.productoId === a.productoId).id; }, origen);
    const fila = page.locator(`#pv-tbody tr[data-pv="${nuevo}"]`);
    assert.match(await fila.textContent(), /Sin fecha/);
    assert.match(await page.locator('.pedido-chip[data-pedido=""]').textContent(), /Sin fecha/);
    await page.click('[data-nav="dashboard"]');
    assert.match(await page.locator("#view").textContent(), /Pedidos por llegar.*Sin fecha/s);

    // Llega la factura: sin confirmar cantidades
    await page.click('[data-nav="preventas"]');
    await fila.locator("[data-sel]").check();
    await page.click('[data-action="abrirFactura"]');
    await page.fill("#cf-numero", "IMX-1");
    await page.click('#crear-factura [type="submit"]');
    await toast(page, /Factura IMX-1 registrada/);
    assert.equal(await page.locator(".tabs .tab.active").textContent(), "Facturas");
    assert.equal(await page.evaluate(() => GS.state.data.compras.find((c) => c.factura === "IMX-1").unidades), 4);

    // Compra con factura directa de un producto ya creado
    await page.click('[data-nav="preventas"]');
    await page.locator("#pv-tbody [data-recompra]").first().check();
    await page.click('[data-action="recomprarFactura"]');
    await modal(page).locator("[data-rc-cant]").fill("2");
    await modal(page).locator('[name="factura"]').fill("IMX-2");
    await modal(page).locator('[type="submit"]').click();
    await toast(page, /Compra CP-\d+ registrada/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("marca: se elige o se escribe al pedir; los productos antiguos quedan como pendiente prioritario", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const aviso = page.locator(".aviso-marcas");
    const total = await page.evaluate(() => GS.state.data.productos.length);
    assert.match(await aviso.textContent(), new RegExp(`Pendiente prioritario: ${total} productos no tienen marca`));

    // Pedido: la marca se detecta del nombre; "Otra" abre el campo para escribirla
    await page.click('[data-nav="preventas"]');
    const form = page.locator("#agregar-preventa");
    await form.locator('[name="producto"]').fill("MITOS Y LEYENDAS - Hijos de Daana - Booster Box ESP");
    assert.equal(await form.locator('[name="marca"]').inputValue(), "MyL");
    await form.locator('[name="producto"]').fill("Protectores Matte Negro");
    assert.equal(await form.locator('[name="marca"]').inputValue(), "");
    await form.locator('[name="solicitado"]').fill("10");
    await form.locator('[name="costoNeto"]').fill("5000");
    await form.locator('button[type="submit"]').click();
    await form.locator(".form-error.show", { hasText: "Elige la marca" }).waitFor();
    assert.equal(await form.locator('[name="marcaOtra"]').isVisible(), false);
    await form.locator('[name="marca"]').selectOption("__otra");
    assert.equal(await form.locator('[name="marcaOtra"]').evaluate((x) => x === document.activeElement), true);
    await form.locator('button[type="submit"]').click();
    await form.locator(".form-error.show", { hasText: "Escribe cuál es la marca" }).waitFor();
    await page.keyboard.press("Tab");
    await form.locator('[name="marcaOtra"]').pressSequentially("Dragon Shield");
    await form.locator('button[type="submit"]').click();
    await page.click('[data-action="guardarListaPv"]');
    await toast(page, /PVI-\d+ agregado/);
    assert.match(await page.locator("#pv-tbody tr", { hasText: "Protectores Matte Negro" }).textContent(), /Dragon Shield/);
    // La marca escrita queda en la lista para la próxima vez y como filtro
    assert.equal(await form.locator('[name="marca"] option[value="Dragon Shield"]').count(), 1);
    await page.locator('[data-filter="preventas.marca"]').selectOption("Dragon Shield");
    assert.equal(await page.locator("#pv-tbody tr").count(), 1);

    // Pendiente: propuestas revisables, y lo que queda sin asignar sigue pendiente
    await page.click('[data-nav="dashboard"]');
    await page.click('[data-action="asignarMarcas"]');
    const m = modal(page);
    assert.equal(await m.locator("[data-mm]").count(), total);
    await m.locator("[data-mm-q]").fill("mini tin");
    await m.locator('.marcas-barra select').selectOption("TopDeck");
    await m.locator("[data-mm-aplicar]").click();
    await m.locator("[data-mm-q]").fill("");
    await m.locator('[data-mm] select').first().selectOption("");
    await m.locator('[type="submit"]').click();
    await toast(page, new RegExp(`Marca guardada en ${total - 1} productos`));
    assert.match(await aviso.textContent(), /1 producto no tiene marca/);
    assert.equal(await page.evaluate(() => GS.state.data.productos.find((p) => p.nombre === "Mini Tin").marca), "TopDeck");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("marcas con color: MyL verde, Pokémon amarillo, las demás azul (etiquetas y lista)", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const r = await page.evaluate(() => {
      const pill = (m) => { const d = document.createElement("div"); d.innerHTML = GS.marcaPill(m); return d.firstChild.className; };
      return [pill("MyL"), pill("Pokémon"), pill("TopDeck")];
    });
    assert.deepEqual(r.map((c) => c.match(/marca-(\w+)/)[1]), ["myl", "pokemon", "otra"]);
    const color = await page.evaluate(async () => {
      const d = document.createElement("div"); d.innerHTML = GS.campoMarca(""); document.body.appendChild(d);
      await new Promise((res) => setTimeout(res, 20));
      GS.ponerMarca(d, "MyL");
      return d.querySelector("select").dataset.color;
    });
    assert.equal(color, "myl");
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("clasificar egresos: propuestas por categoría, guarda solo lo visible y el resumen se abre por subcategoría", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const crear = (x) => page.evaluate((m) => GS.mutate("guardarMovimiento", Object.assign({ fecha: GS.state.data.hoy, tipo: "egreso", cuenta: "banco" }, m), "ok"), x);
    await crear({ categoria: "gav", subcategoria: "Evento | Shibui | Stand", monto: 10000 });
    await crear({ categoria: "gav", subcategoria: "Arreglos Tienda", monto: 500000 });
    await crear({ categoria: "gopm", subcategoria: "Vicicooler", monto: 309980 });
    await page.click('[data-nav="finanzas"]');
    const aviso = page.locator(".aviso-egresos");
    const antes = Number((await aviso.textContent()).match(/(\d+) egreso/)[1]);
    const egresos = await page.evaluate(() => GS.resumenDinero().saldo);
    await aviso.locator("button").click();
    const m = modal(page);
    await m.locator("[data-eg-cat]").selectOption("gav");
    assert.equal(await m.locator('[data-eg][data-cat="gopm"]:visible').count(), 0);
    const fila = (t) => m.locator("[data-eg]", { hasText: t });
    assert.equal(await fila("Shibui").locator("select").inputValue(), "torneo|Ferias y eventos");
    assert.equal(await fila("Arreglos").locator("select").inputValue(), "");
    await m.locator("[data-eg-q]").fill("shibui");
    await m.locator("[data-eg-q]").press("Enter");
    assert.equal(await m.locator('[type="submit"]').textContent(), "Guardar 1 a la vista");
    await m.locator('[type="submit"]').click();
    await toast(page, /1 egreso clasificado/);
    await cerrado(page);
    assert.equal(Number((await aviso.textContent()).match(/(\d+) egreso/)[1]), antes - 1);
    const mov = (t) => page.evaluate((q) => GS.state.data.movimientos.find((x) => x.subcategoria === q), t);
    assert.deepEqual([(await mov("Evento | Shibui | Stand")).categoria, (await mov("Vicicooler")).categoria, (await mov("Vicicooler")).clase], ["torneo", "gopm", ""]);
    assert.equal(await page.evaluate(() => GS.resumenDinero().saldo), egresos);
    await page.click('[data-action="tab"][data-id="finanzas.resumen"]');
    await page.click('[data-action="verClases"][data-id="torneo"]');
    assert.match(await page.locator("tr.fin-clase", { hasText: "Ferias y eventos" }).first().textContent(), /10\.000/);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});

test("finanzas: dividir un egreso en arriendo, garantía y notaría", { skip }, async () => {
  const browser = await chromium.launch();
  try {
    const { page, errores } = await abrir(browser);
    const id = await page.evaluate(async () => {
      const r = await GS.api("guardarMovimiento", { fecha: "2025-06-09", tipo: "egreso", categoria: "gav", clase: "Arriendo", subcategoria: "Arriendo prueba", monto: 1715000, cuenta: "caja" });
      GS.setData(r.data); GS.filters("finanzas", { tab: "movimientos", anio: "", q: "" }).tab = "movimientos"; GS.go("finanzas");
      return r.result.id;
    });
    await page.click('[data-action="dividirMovimiento"][data-id="' + id + '"]');
    const m = modal(page);
    const filas = m.locator("[data-dv-fila]");
    await filas.nth(1).locator('[name="dvMonto"]').fill("850000");
    await filas.nth(1).locator('[name="dvCat"]').selectOption("garantia|Garantía de arriendo");
    await m.locator("[data-dv-add]").click();
    await filas.nth(2).locator('[name="dvMonto"]').fill("15000");
    await filas.nth(2).locator('[name="dvCat"]').selectOption("gopm|Notaría");
    assert.equal(await filas.nth(0).locator('[name="dvMonto"]').inputValue(), "850000", "la primera parte se ajusta sola");
    assert.match(await m.locator("[data-dv-cuadre]").textContent(), /cuadra/);
    await m.locator('button[type="submit"]').click();
    await toast(page, /dividido/);
    const partes = await page.evaluate((id) => GS.state.data.movimientos.filter((x) => x.id === id || (x.notas || "").includes("Dividido de " + id)).map((x) => [x.monto, x.categoria]), id);
    assert.deepEqual(partes.sort((a, b) => a[1].localeCompare(b[1])), [[850000, "garantia"], [850000, "gav"], [15000, "gopm"]]);
    assert.deepEqual(errores, []);
  } finally {
    await browser.close();
  }
});
