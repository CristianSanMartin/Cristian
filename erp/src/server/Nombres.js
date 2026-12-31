/**
 * Interpreta el nombre de un producto tal como viene del proveedor:
 *   "POKEMON TCG 30TH CELEBRATION - BINDER COLLECTION ENGLISH"
 *   → { edicion: '30th Celebration', nombre: 'Binder Collection', idioma: 'ENG', tipo: 'Binder Colección', marca: 'Pokémon' }
 *
 * Con modo 'titulo' solo devuelve el texto en formato título ("binder COLLECTION" →
 * "Binder Collection"), que es como se guardan siempre nombres y ediciones.
 *
 * Es autocontenida a propósito: index.html entrega su código fuente al navegador
 * (interpretarNombre_.toString()), así la pantalla muestra exactamente la misma
 * interpretación que usará el servidor al guardar.
 */
function interpretarNombre_(raw, modo) {
  var TIPOS = [
    [/BOOSTER\s+BOX/, 'Booster Box'],
    [/ELITE\s+TRAINER|\bETB\b/, 'Elite Trainer Box'],
    [/BOOSTER\s+BUNDLE/, 'Booster Bundle'],
    [/BATTLE\s+DECK/, 'Battle Deck'],
    [/\bTIN\b/, 'Tin / Mini Tin'],
    [/ULTRA\s+PREMIUM|\bUPC\b/, 'UPC'],
    [/POSTER\s+COLLECTION/, 'Poster Collection'],
    [/TECH\s+STICKER/, 'Tech Sticker'],
    [/PREMIUM\s+COLLECTION/, 'Premium Collection'],
    [/BINDER|COLLECTION|COLECCI[OÓ]N/, 'Binder Colección'],
    [/BLISTER/, 'Blister'],
    [/SLEEVED\s+BOOSTER|BOOSTER\s+PACK|\bSOBRE\b/, 'Sobre'],
    [/SLEEVES|DECK\s+BOX|PLAYMAT|TAPETE|PORTACARTAS/, 'Accesorios'],
    [/\bBOX\b/, 'Box'],
  ];
  var IDIOMAS = [
    [/\b(ENGLISH|INGL[EÉ]S|ENG|ING)\b/i, 'ENG'],
    [/\b(ESPA[NÑ]OL|EPA[NÑ]OL|SPANISH|ESP)\b|\(ES\)/i, 'ESP'],
    [/\b(JAPANESE|JAPON[EÉ]S|JPN|JP)\b/i, 'JPN'],
  ];
  var SIGLAS = ['TCG', 'ETB', 'EX', 'GX', 'V', 'VMAX', 'VSTAR', 'SV'];
  var titulo = function (s) {
    return s.toLowerCase().split(' ').filter(Boolean).map(function (w) {
      if (SIGLAS.indexOf(w.toUpperCase()) !== -1) return w.toUpperCase();
      if (/^\d+(st|nd|rd|th)$/.test(w)) return w;
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(' ');
  };

  var s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (modo === 'titulo') return titulo(s);
  // "Edición – Nombre · ENG" (como lo muestra el ERP) se lee igual que "Edición - Nombre ENG".
  s = s.replace(/\s+·\s+/g, ' ');
  var idioma = '';
  IDIOMAS.forEach(function (x) {
    if (!idioma && x[0].test(s)) { idioma = x[1]; s = s.replace(x[0], ' ').replace(/\s+/g, ' ').trim(); }
  });
  s = s.replace(/\(\s*\)/g, ' ').replace(/\s+/g, ' ').trim();
  // Marca, si el nombre la dice (si no, queda vacía: no se asume).
  var marca = '';
  [[/\bPOK[EÉ]MON\b/i, 'Pokémon'], [/\b(MITOS\s+Y\s+LEYENDAS|MYL)\b/i, 'MyL'], [/\bTOP\s?DECK\b/i, 'TopDeck'], [/\bGAME\s?GENIC\b/i, 'GameGenic']]
    .forEach(function (x) { if (x[0].test(s) && (!marca || x[1] !== 'Pokémon')) marca = x[1]; });
  s = s.replace(/^POK[EÉ]MON\s+(TCG\s+)?/i, '').replace(/[\s-]+$/, '');
  var edicion = '';
  var nombre = s;
  // Separador entre edición y nombre: " - ", " – " o " | ".
  // "MITOS Y LEYENDAS - ..." es la marca, no la edición.
  if (marca === 'MyL') s = s.replace(/^(MITOS\s+Y\s+LEYENDAS|MYL)\b[\s\-–|:]*(?=\S)/i, '');
  var sep = /\s(-|–|\|)\s/.exec(s);
  if (sep && sep.index > 0) { edicion = s.slice(0, sep.index); nombre = s.slice(sep.index + sep[0].length); }
  var upper = s.toUpperCase();
  var tipo = 'Otro';
  for (var i = 0; i < TIPOS.length; i++) {
    if (TIPOS[i][0].test(upper)) { tipo = TIPOS[i][1]; break; }
  }
  return { nombre: titulo(nombre), edicion: titulo(edicion), idioma: idioma, tipo: tipo, marca: marca };
}
