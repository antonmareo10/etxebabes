import { TEXTOS } from './i18n.js';

// ---------------------------------------------------------------------------
// Configuración
// ---------------------------------------------------------------------------
const API = 'https://api.euskadi.eus/energy-efficiency';
const NORA = 'https://api.euskadi.eus/nora/states/16';
const UDALMAP = 'https://api.euskadi.eus/udalmap/indicators';
// Fichero público de Euskalmet en Open Data Euskadi (sin clave).
const PREVISION = 'https://opendata.euskadi.eus/contenidos/prevision_tiempo/met_forecast/opendata/met_forecast.xml';
const LETRAS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const COLOR = { A: '#00843d', B: '#4cb847', C: '#bfd730', D: '#fff200', E: '#fcb814', F: '#f37021', G: '#d71920' };
// Ciudades del fichero de previsión que se usan: la capital de cada territorio.
const CIUDADES = [
  { cod: '2', c: '48', eu: 'Bilbo', es: 'Bilbao' },
  { cod: '18', c: '20', eu: 'Donostia', es: 'Donostia / San Sebastián' },
  { cod: '19', c: '01', eu: 'Vitoria-Gasteiz', es: 'Vitoria-Gasteiz' },
];
const CONSEJOS = {
  eu: 'https://www.euskadi.eus/informazioa/beroaren-ondorioak-saihesteko-plana-2017-gomendioak/web01-a3visol/eu/',
  es: 'https://www.euskadi.eus/informacion/plan-para-prevenir-los-efectos-del-calor-2017-recomendaciones/web01-a3visol/es/',
};

// ---------------------------------------------------------------------------
// Estado e idioma
// ---------------------------------------------------------------------------
const estado = { lang: 'eu', munis: [], eus: null, porId: new Map(), ultimo: null, edificios: [], prevision: null, centros: null };
const $ = (s, el = document) => el.querySelector(s);
const t = (k, v = {}) => (TEXTOS[estado.lang][k] ?? TEXTOS.es[k] ?? k).replace(/\{(\w+)\}/g, (_, x) => v[x] ?? '');
const fmt = (n, d = 0) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: d, minimumFractionDigits: d, useGrouping: 'always' }).format(n);
// En euskera el símbolo de porcentaje va delante: «% 92».
const pc = (txt) => (estado.lang === 'eu' ? `% ${txt}` : `${txt} %`);
const norm = (s) => (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function idiomaInicial() {
  const p = new URLSearchParams(location.search).get('lang');
  if (p === 'eu' || p === 'es') return p;
  try { const g = localStorage.getItem('lang'); if (g === 'eu' || g === 'es') return g; } catch {}
  const nav = (navigator.languages || [navigator.language || 'eu']).map((x) => x.toLowerCase());
  const eu = nav.findIndex((x) => x.startsWith('eu'));
  const es = nav.findIndex((x) => x.startsWith('es'));
  if (eu !== -1 && (es === -1 || eu < es)) return 'eu';
  return es !== -1 ? 'es' : 'eu';
}

function aplicarIdioma(lang) {
  estado.lang = lang;
  document.documentElement.lang = lang;
  try { localStorage.setItem('lang', lang); } catch {}
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll('.lang__btn').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
  document.title = t('doc_title');
  $('#cc-link').href = `https://creativecommons.org/licenses/by/4.0/deed.${lang}`;
  pintarPrevision();
  pintarDatosEuskadi();
  pintarFuenteDirectorio();
  if (estado.ultimo) repintarResultado();
}

// ---------------------------------------------------------------------------
// Llamadas a la API
// ---------------------------------------------------------------------------
async function pedir(url, intentos = 2) {
  for (let i = 0; i < intentos; i++) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url, { headers: { Accept: 'application/json' }, signal: ctl.signal });
      clearTimeout(to);
      if (r.ok) return await r.json();
      if (r.status === 404) return null;
    } catch (e) { clearTimeout(to); if (i === intentos - 1) throw e; }
    await new Promise((res) => setTimeout(res, 600));
  }
  throw new Error('api');
}

const urlBusca = (v2, c, m, q, pag, extra) => `${API}${v2 ? '/v2' : ''}/certificates/counties/${c}/municipalities/${m}?address=${encodeURIComponent(q)}&itemsOfPage=100&currentPage=${pag}${extra}`;

// Pide la primera página y, si hay más, hasta `maxPag` páginas en paralelo.
async function pedirPaginas(v2, c, m, q, extra = '', maxPag = 5) {
  const primera = await pedir(urlBusca(v2, c, m, q, 1, extra));
  if (!primera) return { items: [], total: 0 };
  const clave = (d) => d?.items || d?.certificates || [];
  let items = clave(primera);
  const paginas = Math.min(primera.totalPages || 1, maxPag);
  if (paginas > 1) {
    const resto = await Promise.all(Array.from({ length: paginas - 1 }, (_, i) => pedir(urlBusca(v2, c, m, q, i + 2, extra)).catch(() => null)));
    resto.forEach((d) => { items = items.concat(clave(d)); });
  }
  return { items, total: primera.totalItems || items.length };
}
async function buscarAmbos(c, m, q, extra, maxPag) {
  const [a, b] = await Promise.all([pedirPaginas(false, c, m, q, extra, maxPag), pedirPaginas(true, c, m, q, extra, maxPag).catch(() => ({ items: [], total: 0 }))]);
  return { certs: [...a.items.map(normLegacy), ...b.items.map(normV2)], total: a.total + b.total, leidos: a.items.length + b.items.length };
}

// ---------------------------------------------------------------------------
// Normalización de los dos esquemas de la API (histórico y V2)
// ---------------------------------------------------------------------------
const num = (x) => { const n = +x; return Number.isFinite(n) && n > 0 ? n : null; };

function normLegacy(it) {
  const loc = it.location || {};
  const dem = it.demand?.buildingObject || {};
  return {
    id: it.certificateId, reg: it.registrationNumber, letra: it.energyRating,
    epnr: num(it.consumption), anio: it.constructionYear, tipo: it.type,
    viviendas: Math.max(1, +it.numberOfHouses || 1), unidad: loc.addressDetail || it.name || '',
    via: loc.street, tipoVia: loc.roadType || '', portal: String(loc.portal ?? ''), cp: loc.postalCode, muni: loc.municipality,
    portalId: String(it.portalId || loc.portalId || ''), locId: String(loc.localityId || ''), calleId: String(loc.streetId || ''),
    fin: it.endDate, area: num(it.geometryGeneralData?.habitableArea),
    demCal: num(dem.heating), demRef: num(dem.refrigeration), v2: false,
  };
}

function normV2(it) {
  const loc = it.location || {}, b = it.buildingData || {}, c = it.certificateData || {}, ind = it.indicators || {};
  return {
    id: it.id, reg: it.registrationNumber, letra: it.rating?.nonRenewablePrimaryEnergyTotal,
    epnr: num(ind.nonRenewablePrimaryEnergyTotal), anio: b.constructionYear, tipo: b.scale || b.useCode,
    viviendas: Math.max(1, +b.numberOfDwellings || 1), unidad: loc.floorOrUnit || b.name || '',
    via: loc.street, tipoVia: loc.roadType || '', portal: String(loc.portalDescription ?? ''), cp: loc.postalCode, muni: loc.municipality,
    portalId: String(loc.portalId || ''), locId: String(loc.localityId || ''), calleId: String(loc.streetId || ''),
    fin: c.endDate, area: num(b.usefulArea) || num(b.calculationArea),
    demCal: null, demRef: null, v2: true,
  };
}

// ---------------------------------------------------------------------------
// Índice: vulnerabilidad de la vivienda y riesgo del día (pesos provisionales)
// ---------------------------------------------------------------------------
const entre01 = (x) => Math.max(0, Math.min(1, x));
function puntosConsumo(epnr) { return epnr == null ? null : 100 * entre01((epnr - 50) / 250); }
// Cambios de la normativa de aislamiento: NBE-CT-79 (en vigor en 1980), CTE (2006) y CTE DB-HE de 2013.
function puntosAnio(anio) {
  const a = +anio;
  if (!a || a < 1500 || a > 2100) return null;
  if (a < 1980) return 100;
  if (a <= 2006) return 60;
  if (a <= 2013) return 30;
  return 10;
}
function vulnerabilidad(c) {
  const k = puntosConsumo(c.epnr), a = puntosAnio(c.anio);
  if (k == null) return null;
  return Math.round(a == null ? k : 0.6 * k + 0.4 * a);
}
function factorDia(min, max) {
  const frio = entre01((15 - min) / 15), calor = entre01((max - 27) / 10);
  if (frio === 0 && calor === 0) return { f: 0, tipo: 'none' };
  return frio >= calor ? { f: frio, tipo: 'cold' } : { f: calor, tipo: 'heat' };
}
function riesgoDia(vul, min, max) {
  const { f, tipo } = factorDia(min, max);
  const r = vul * f;
  return { r, tipo, nivel: r >= 50 ? 'high' : r >= 25 ? 'mid' : 'low' };
}

// Planta, si se puede leer en el texto libre del certificado («3º E», «PLANTA 6G», «1 - D»).
function planta(unidad) {
  let s = norm(unidad).replace(/\b(esc|escalera|portal|bloque|blq|casa|puerta|pta|mano)\.?\s*\w+/g, ' ');
  if (/\b(bj|bajo|baja|behea|pb)\b/.test(s)) return 0;
  s = s.replace(/\b(vivienda|viv|piso|planta|solairua|etxebizitza)\b\.?/g, ' ').trim();
  const m = s.match(/^(\d{1,2})\s*(º|ª|o\b|\.|-|,|\s+\S|[a-z]\b)/);
  if (!m) return null;
  const n = +m[1];
  return n >= 1 && n <= 30 ? n : null;
}

// ---------------------------------------------------------------------------
// Previsión de Euskalmet (fichero público, XML en ISO-8859-1)
// ---------------------------------------------------------------------------
function leerPrevision(xml) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const raiz = doc.querySelector('weatherForecast');
  if (!raiz) throw new Error('prevision');
  const dias = [];
  doc.querySelectorAll('forecast').forEach((f) => {
    const [d, m, y] = (f.getAttribute('forecastDate') || '').split('/').map(Number);
    const ciudades = {};
    f.querySelectorAll('cityForecastData').forEach((c) => {
      const min = parseFloat(c.querySelector('tempMin')?.textContent), max = parseFloat(c.querySelector('tempMax')?.textContent);
      if (Number.isFinite(min) && Number.isFinite(max)) ciudades[c.getAttribute('cityCode')] = { min, max };
    });
    if (y && Object.keys(ciudades).length) dias.push({ clave: f.getAttribute('forecastDay'), fecha: new Date(y, m - 1, d), ciudades });
  });
  if (!dias.length) throw new Error('prevision');
  return { hecho: raiz.getAttribute('doneDate') || '', dias };
}

async function cargarPrevision() {
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 20000);
    const r = await fetch(PREVISION, { signal: ctl.signal });
    if (!r.ok) throw new Error('prevision');
    const buf = await r.arrayBuffer();
    clearTimeout(to);
    estado.prevision = leerPrevision(new TextDecoder('iso-8859-1').decode(buf));
  } catch (e) {
    console.warn('Euskalmet', e);
    estado.prevision = 'error';
  }
  pintarPrevision();
  if (estado.ultimo) repintarResultado();
}

const ASTEGUNAK = ['igandea', 'astelehena', 'asteartea', 'asteazkena', 'osteguna', 'ostirala', 'larunbata'];
const SEMANA = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
function nombreDia(dia) {
  const rel = { today: 'd_today', tomorrow: 'd_tomorrow', next: 'd_next' }[dia.clave];
  const n = dia.fecha.getDate();
  const sem = estado.lang === 'eu' ? `${ASTEGUNAK[dia.fecha.getDay()]}, ${n}` : `${SEMANA[dia.fecha.getDay()]} ${n}`;
  return { rel: rel ? t(rel) : '', sem };
}
// «20/12/2026 [12:00:07]» → «2026-12-20, 12:00» en euskera y «20-12-2026, 12:00» en castellano.
function fechaHecho(s) {
  const m = /(\d{2})\/(\d{2})\/(\d{4}) \[(\d{2}:\d{2})/.exec(s || '');
  if (!m) return s || '';
  return estado.lang === 'eu' ? `${m[3]}-${m[2]}-${m[1]}, ${m[4]}` : `${m[1]}-${m[2]}-${m[3]}, ${m[4]}`;
}
const temps = (c) => `<span class="sr-only">${esc(t('t_min'))} </span><span class="tmin">${fmt(c.min)}</span> / <span class="sr-only">${esc(t('t_max'))} </span><span class="tmax">${fmt(c.max)}</span>`;

function pintarPrevision() {
  const el = $('#fc-body');
  const p = estado.prevision;
  if (!el) return;
  if (!p) { el.innerHTML = `<p class="muted"><span class="spinner" aria-hidden="true"></span>${esc(t('fc_loading'))}</p>`; return; }
  if (p === 'error') { el.innerHTML = `<p class="status is-error">${esc(t('fc_error'))}</p>`; return; }
  el.innerHTML = `<div class="table-wrap"><table class="tbl">
    <caption>${esc(t('fc_caption'))}</caption>
    <thead><tr><th scope="col">${esc(t('fc_city'))}</th>${p.dias.map((d) => { const n = nombreDia(d); return `<th scope="col">${esc(n.rel || n.sem)}</th>`; }).join('')}</tr></thead>
    <tbody>${CIUDADES.map((c) => `<tr><th scope="row">${esc(c[estado.lang])}</th>${p.dias.map((d) => `<td class="nowrap">${d.ciudades[c.cod] ? temps(d.ciudades[c.cod]) : '–'}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div><p class="muted">${esc(t('fc_done', { d: fechaHecho(p.hecho) }))}</p>`;
}

// Días de previsión de la capital del territorio (código de dos cifras) o [] si no hay previsión.
function diasDe(territorio) {
  const p = estado.prevision;
  const ciudad = CIUDADES.find((c) => c.c === territorio);
  if (!p || p === 'error' || !ciudad) return { ciudad, dias: [] };
  return { ciudad, dias: p.dias.filter((d) => d.ciudades[ciudad.cod]).map((d) => ({ ...d, ...d.ciudades[ciudad.cod] })) };
}

// ---------------------------------------------------------------------------
// Búsqueda
// ---------------------------------------------------------------------------
// Otros nombres de uso común (euskera o castellano) que no figuran en el nombre oficial.
const ALIAS_MUNI = {
  bilbo: 'Bilbao', laguardia: 'Laguardia', biasteri: 'Laguardia', renteria: 'Errenteria', fuenterrabia: 'Hondarribia',
  pasajes: 'Pasaia', guernica: 'Gernika-Lumo', lequeitio: 'Lekeitio', vergara: 'Bergara', onate: 'Oñati', zarauz: 'Zarautz',
  motrico: 'Mutriku', deva: 'Deba', guetaria: 'Getaria', zumaya: 'Zumaia', plencia: 'Plentzia', guecho: 'Getxo',
  baracaldo: 'Barakaldo', santurce: 'Santurtzi', munguia: 'Mungia', galdacano: 'Galdakao', echevarri: 'Etxebarri',
  sondica: 'Sondika', lejona: 'Leioa', sopelana: 'Sopela', marquina: 'Markina-Xemein', azcoitia: 'Azkoitia',
  azpeitia: 'Azpeitia', legazpia: 'Legazpi', villafranca: 'Ordizia', mondragon: 'Arrasate / Mondragón',
  oyon: 'Oyón-Oion', trapaga: 'Valle de Trápaga-Trapagaran', trapagaran: 'Valle de Trápaga-Trapagaran',
};
function buscarMuni(txt) {
  const n = norm(txt);
  if (!n) return null;
  const partes = (m) => norm(m.n).split(/[\/-]/).map((s) => s.trim());
  const alias = ALIAS_MUNI[n] && norm(ALIAS_MUNI[n]);
  return estado.munis.find((m) => norm(m.n) === n)
    || estado.munis.find((m) => partes(m).includes(n))
    || (alias && estado.munis.find((m) => norm(m.n) === alias))
    || null;
}

// La API busca por el nombre de la vía sin su tipo («Libertad 10», no «Avenida de la Libertad 10»).
const TIPOS_VIA = new Set(['calle', 'c', 'cl', 'kalea', 'k', 'avenida', 'avda', 'av', 'etorbidea', 'etorb', 'hiribidea', 'plaza', 'pza', 'pl',
  'enparantza', 'plazuela', 'paseo', 'pso', 'pasealekua', 'camino', 'bidea', 'carretera', 'ctra', 'errepidea', 'ronda', 'travesia',
  'zeharkalea', 'alameda', 'zumarkalea', 'barrio', 'auzoa', 'bo', 'callejon', 'kalexka', 'cuesta', 'aldapa', 'ibilbidea', 'glorieta',
  'urbanizacion', 'urb', 'grupo', 'taldea', 'muelle', 'kaia', 'pasaje', 'pasabidea', 'parque', 'parkea']);
const ARTICULOS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'da', 'do']);
function limpiarCalle(calle) {
  const pal = (calle || '').replace(/[.,/]/g, ' ').split(/\s+/).filter(Boolean);
  const utiles = pal.filter((w) => !TIPOS_VIA.has(norm(w)) && !ARTICULOS.has(norm(w)));
  return (utiles.length ? utiles : pal).join(' ');
}
// Si no hay resultado: la palabra más larga, y sin la terminación vasca -ko/-eko («Algortako» → «Algorta»).
function alternativasCalle(calle) {
  const pal = calle.split(' ');
  const larga = [...pal].sort((x, y) => y.length - x.length)[0] || '';
  const out = [];
  if (pal.length > 1 && larga) out.push(larga);
  const sinKo = larga.replace(/(e?ko|ren)$/i, '');
  if (sinKo !== larga && sinKo.length >= 3) out.push(sinKo);
  // Grafía vasca y castellana: «Viteri» / «Biteri».
  const vb = { v: 'b', b: 'v', V: 'B', B: 'V' }[larga[0]];
  if (vb) out.push(vb + larga.slice(1));
  return out;
}

function estadoMsg(html, tipo = '') {
  const s = $('#status');
  s.className = `status ${tipo}`;
  s.innerHTML = html;
}

// Dirección con el tipo de vía: «La Florida kalea 1» en euskera y «Calle La Florida 1» en castellano.
function direccion(e) {
  const [eu, es] = (e.tipoVia || '').split('/').map((x) => x.trim());
  const tipo = estado.lang === 'eu' ? eu : (es || eu);
  if (!tipo) return `${e.via || ''} ${e.portal || ''}`.trim();
  return estado.lang === 'eu' ? `${e.via} ${tipo.toLowerCase()} ${e.portal}` : `${tipo} ${e.via} ${e.portal}`;
}

function esLocal(c) {
  return /terciario|otros ?usos|^local/i.test(c.tipo || '') || /^local|\blocal\b/i.test(c.unidad || '');
}
function vigente(c) { return c.fin ? new Date(c.fin) >= new Date() : true; }
// Vulnerabilidad más alta entre las viviendas del portal (null si ninguna se puede calcular).
function peor(certs) {
  const v = certs.filter((c) => !esLocal(c)).map(vulnerabilidad).filter((x) => x != null);
  return v.length ? Math.max(...v) : null;
}

function agrupar(certs) {
  const map = new Map();
  for (const c of certs) {
    const k = c.portalId || `${c.via}|${c.portal}`;
    if (!map.has(k)) map.set(k, { id: k, via: c.via, tipoVia: c.tipoVia, portal: c.portal, cp: c.cp, muni: c.muni, certs: [] });
    map.get(k).certs.push(c);
  }
  const lista = [...map.values()];
  const numPortal = (p) => parseInt(p, 10) || 0;
  // Primero los portales más vulnerables; a igualdad, por calle y número.
  lista.sort((a, b) => (peor(b.certs) ?? -1) - (peor(a.certs) ?? -1) || (a.via || '').localeCompare(b.via || '', 'es')
    || (a.tipoVia || '').localeCompare(b.tipoVia || '', 'es') || numPortal(a.portal) - numPortal(b.portal));
  return lista;
}

async function buscar({ muni, calle, num: numero }, empujar = true) {
  const via = limpiarCalle(calle);
  estado.ultimo = { muni, calle, num: numero, edificio: null };
  $('#results').innerHTML = '';
  estadoMsg(`<span class="spinner" aria-hidden="true"></span>${esc(t('st_searching'))}`, 'is-busy');
  if (empujar) actualizarURL();
  try {
    const resumido = numero ? '' : '&summarized=true';
    const consulta = (v) => buscarAmbos(muni.c, muni.m, numero ? `${v} ${numero}` : v, resumido, numero ? 5 : 3);
    let r = await consulta(via);
    for (const alt of alternativasCalle(via)) {
      if (r.certs.length) break;
      r = await consulta(alt);
    }
    let certs = r.certs;
    if (numero) certs = certs.filter((c) => norm(c.portal).replace(/\s/g, '') === norm(numero).replace(/\s/g, '') || norm(c.portal).startsWith(norm(numero) + ' '));
    const edificios = agrupar(certs);
    estado.edificios = edificios;
    if (!edificios.length) { estadoMsg(esc(t('st_none')), 'is-warn'); return; }
    if (edificios.length === 1) { await abrirEdificio(edificios[0], resumido !== ''); return; }
    estado.muchos = r.total > r.leidos;
    pintarLista(edificios, estado.muchos);
  } catch (e) {
    console.warn('API', e);
    estadoMsg(esc(t('st_error')), 'is-error');
  }
}

function pintarLista(edificios, muchos) {
  const max = 60;
  estadoMsg(esc(muchos ? t('st_many', { n: Math.min(max, edificios.length) }) : t('st_buildings', { n: edificios.length })));
  const ul = document.createElement('ul');
  ul.className = 'blist';
  for (const e of edificios.slice(0, max)) {
    const li = document.createElement('li');
    const letras = LETRAS.filter((l) => e.certs.some((c) => c.letra === l));
    const p = peor(e.certs);
    li.innerHTML = `<button type="button" class="bitem"><span class="bitem__addr">${esc(direccion(e))}</span>
      ${p != null ? `<span class="bitem__score">${esc(t('score_max', { x: p }))}</span>` : ''}
      <span class="bitem__meta">${esc(e.cp || '')} ${esc(e.muni || '')} · ${esc(e.certs.length === 1 ? t('b_certs_one') : t('b_certs', { n: e.certs.length }))}</span>
      <span class="bitem__letters" aria-hidden="true">${letras.map((l) => `<b class="pill l-${l}">${l}</b>`).join('')}</span></button>`;
    li.querySelector('button').addEventListener('click', () => abrirEdificio(e, true));
    ul.appendChild(li);
  }
  $('#results').innerHTML = '';
  $('#results').appendChild(ul);
}

async function abrirEdificio(e, recargar) {
  estado.ultimo.edificio = e;
  let certs = e.certs;
  if (recargar) {
    estadoMsg(`<span class="spinner" aria-hidden="true"></span>${esc(t('st_searching'))}`, 'is-busy');
    try {
      const { muni } = estado.ultimo;
      const { certs: todos } = await buscarAmbos(muni.c, muni.m, `${e.via} ${e.portal}`, '', 5);
      const mios = todos.filter((c) => (c.portalId || `${c.via}|${c.portal}`) === e.id);
      if (mios.length) certs = mios;
    } catch (err) { console.warn('API', err); }
  }
  e.certs = certs;
  if (!estado.ultimo.num) { estado.ultimo.numElegido = e.portal; actualizarURL(); }
  pintarEdificio(e, true);
}

// ---------------------------------------------------------------------------
// Pintar el portal
// ---------------------------------------------------------------------------
const HILAK = ['urtarrila', 'otsaila', 'martxoa', 'apirila', 'maiatza', 'ekaina', 'uztaila', 'abuztua', 'iraila', 'urria', 'azaroa', 'abendua'];
// true si el número, leído en euskera, acaba en consonante (bat, bost, hamar, ehun): pide «e» de apoyo (2025eko).
function kontsonantez(n) {
  const h = n % 100, u = n % 10, d = Math.floor(h / 10);
  if (h === 0) return n % 1000 !== 0;
  if (u === 1) return d % 2 === 0;
  if (u === 5) return true;
  if (u === 0) return d % 2 === 1;
  return false;
}
function fecha(s) {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(+d)) return '';
  if (estado.lang === 'eu') {
    const y = d.getFullYear(), g = d.getDate();
    return `${y}${kontsonantez(y) ? 'eko' : 'ko'} ${HILAK[d.getMonth()]}ren ${g}${g === 11 || g === 31 ? '' : 'a'}`;
  }
  return d.toLocaleDateString('es-ES', { year: 'numeric', month: 'long', day: 'numeric' });
}

function etiqueta(c) {
  const u = (c.unidad || '').trim();
  if (c.viviendas > 1 || (/bloquedevivienda|vivienda bloque/i.test(c.tipo || '') && !u)) return t('whole');
  return u || t('dwelling');
}

function textoRiesgo(r) { return r.tipo === 'none' ? t('risk_none') : t(`risk_${r.tipo}_${r.nivel}`); }
const colorVul = (v) => (v >= 70 ? '#b3261e' : v >= 40 ? '#b36b00' : '#1f5a33');

function tarjeta(c, dias) {
  const v = vulnerabilidad(c);
  const viva = vigente(c);
  const pl = c.viviendas > 1 ? null : planta(c.unidad);
  const k = puntosConsumo(c.epnr), a = puntosAnio(c.anio);
  const filas = [
    [t('k_points'), v == null ? null : a == null ? t('points_cons', { c: fmt(k) }) : t('points_both', { c: fmt(k), a: fmt(a) })],
    [t('k_consumption'), c.epnr ? `${fmt(c.epnr, 1)} kWh/m² ${t('per_year')}` : null],
    [t('k_year'), puntosAnio(c.anio) != null ? c.anio : null],
    [t('k_floor'), pl == null ? null : pl === 0 ? t('floor_ground') : pl],
    [t('k_demcal'), c.demCal ? `${fmt(c.demCal, 1)} kWh/m² ${t('per_year')}` : null],
    [t('k_demref'), c.demRef ? `${fmt(c.demRef, 1)} kWh/m² ${t('per_year')}` : null],
    [t('k_area'), c.area ? `${fmt(c.area / c.viviendas, 0)} m²` : null],
    [viva ? t('k_valid') : t('k_expired'), fecha(c.fin) || null],
    [t('k_reg'), c.reg],
  ].filter(([, x]) => x);
  const letra = LETRAS.includes(c.letra) ? c.letra : '?';
  const riesgos = v == null ? '' : dias.map((d) => {
    const r = riesgoDia(v, d.min, d.max);
    const n = nombreDia(d);
    return `<li class="risk risk--${r.tipo === 'none' ? 'low' : r.nivel}">${esc(n.rel || n.sem)}: ${esc(textoRiesgo(r))}</li>`;
  }).join('');
  return `<li class="unit card${viva ? '' : ' is-expired'}">
    <div class="unit__main">
      <div class="unit__letter l-${letra}" role="img" aria-label="${esc(t('letter_label'))}: ${esc(letra)}"><span aria-hidden="true">${esc(letra)}</span></div>
      <div class="unit__body">
        <h3 class="unit__name">${esc(etiqueta(c))}${viva ? '' : ` <span class="tag">${esc(t('k_expired'))}</span>`}</h3>
        ${v != null ? `<p class="unit__score">${esc(t('score_label'))}: <strong>${v}</strong> / 100</p>
          <span class="meter" aria-hidden="true"><span data-w="${v}" data-c="${colorVul(v)}"></span></span>`
    : `<p class="unit__sub">${esc(t('score_none'))}</p>`}
      </div>
    </div>
    ${riesgos ? `<ul class="risks">${riesgos}</ul>` : ''}
    <details class="unit__more"><summary>${esc(t('details'))}</summary>
      <dl class="kv">${filas.map(([x, y]) => `<div><dt>${esc(x)}</dt><dd>${esc(y)}</dd></div>`).join('')}</dl>
    </details>
  </li>`;
}

function pintarEdificio(e, enfocar = false) {
  const muni = estado.ultimo.muni;
  const viviendas = e.certs.filter((c) => !esLocal(c))
    .sort((a, b) => (vigente(b) - vigente(a)) || (vulnerabilidad(b) ?? -1) - (vulnerabilidad(a) ?? -1)
      || (a.unidad || '').localeCompare(b.unidad || '', 'es', { numeric: true }));
  const { ciudad, dias } = diasDe(muni.c);
  const bloqueDias = dias.length ? `<section aria-labelledby="days-title">
      <h3 id="days-title">${esc(t('days_title', { city: ciudad[estado.lang] }))}</h3>
      <ul class="days">${dias.map((d) => {
    const n = nombreDia(d), f = factorDia(d.min, d.max);
    const ft = f.tipo === 'none' ? t('f_none') : t(f.tipo === 'cold' ? 'f_cold' : 'f_heat', { x: fmt(f.f, 2) });
    return `<li class="day card"><p class="day__name">${esc(n.rel ? `${n.rel} · ${n.sem}` : n.sem)}</p>
          <p class="day__t">${temps(d)} °C</p><p class="day__f">${esc(ft)}</p></li>`;
  }).join('')}</ul>
      <p class="muted small">${esc(t('days_note'))}</p>
    </section>` : estado.prevision === 'error' ? `<p class="status is-error">${esc(t('fc_error'))}</p>` : '';

  $('#results').innerHTML = `
  <article class="building" aria-labelledby="b-title">
    <div class="building__head">
      <div>
        <h2 id="b-title" tabindex="-1">${esc(direccion(e))}</h2>
        <p class="muted">${esc(e.cp || '')} ${esc(e.muni || '')} · ${esc(e.certs.length === 1 ? t('b_certs_one') : t('b_certs', { n: e.certs.length }))}</p>
      </div>
      <div class="building__actions">
        ${estado.edificios.length > 1 ? `<button type="button" class="btn btn--ghost" id="b-back">${esc(t('b_back'))}</button>` : ''}
      </div>
    </div>
    ${bloqueDias}
    <p class="building__sum">${esc(viviendas.length ? t('b_sum') : t('b_none'))}</p>
    <ul class="units">${viviendas.map((c) => tarjeta(c, dias)).join('')}</ul>
    <div class="ctx">
      <section class="tip card" aria-labelledby="udal-title"><h3 id="udal-title">${esc(t('udal_title', { muni: muni.n }))}</h3>
        <div id="udal" data-muni="${esc(muni.id)}"><p class="muted">${esc(t('udal_loading'))}</p></div></section>
      <section class="tip card" aria-labelledby="near-title"><h3 id="near-title">${esc(t('near_title'))}</h3>
        <div id="near" data-portal="${esc(e.id)}"><p class="muted">${esc(t('near_loading'))}</p></div></section>
    </div>
    <section class="cmp card" aria-labelledby="adv-title"><h3 id="adv-title">${esc(t('adv_title'))}</h3><p>${esc(t('adv_text'))}</p>
      <ul class="links">
        <li><a href="${CONSEJOS[estado.lang]}" rel="noopener">${esc(t('adv_link1'))}</a></li>
        <li><a href="https://www.euskadi.eus/betion/" rel="noopener">${esc(t('adv_link2'))}</a></li>
        <li><a href="https://www.euskalmet.euskadi.eus/" rel="noopener">${esc(t('adv_link3'))}</a></li>
      </ul></section>
  </article>`;
  anchos($('#results'));
  estadoMsg('');
  pintarUdalmap(muni);
  pintarCentro(e);
  $('#b-back')?.addEventListener('click', () => {
    estado.ultimo.edificio = null; estado.ultimo.numElegido = null; actualizarURL();
    pintarLista(estado.edificios, estado.muchos); $('#results .bitem')?.focus();
  });
  if (enfocar) $('#b-title').focus();
}

// Datos en directo de la API de Udalmap: indicadores 43, 176 y 175 del municipio y de Euskadi.
const cacheUdal = new Map();
async function datoUdalmap(ind, ruta) {
  const k = `${ind}/${ruta}`;
  if (!cacheUdal.has(k)) cacheUdal.set(k, pedir(`${UDALMAP}/${k}`, 1).catch(() => null));
  const d = await cacheUdal.get(k);
  const lista = d?.municipalities || d?.entities || [];
  const anios = lista[0]?.years?.[0];
  if (!anios) return null;
  const y = Object.keys(anios).sort().pop();
  return { y, v: anios[y] };
}
async function pintarUdalmap(muni) {
  const inds = [['43', 'udal_65', 'pc'], ['176', 'udal_w75', 'pc'], ['175', 'udal_age', 'y']];
  const datos = await Promise.all(inds.map(async ([i]) => Promise.all([datoUdalmap(i, `municipalities/${muni.id}`), datoUdalmap(i, 'entities/00000')])));
  const el = document.getElementById('udal');
  if (!el || el.dataset.muni !== muni.id) return;
  const val = (x, tipo) => (tipo === 'pc' ? pc(fmt(x.v, 1)) : t('udal_years', { x: fmt(x.v, 1) }));
  const filas = inds.map(([, clave, tipo], i) => {
    const [m, e] = datos[i];
    if (!m) return '';
    return `<div><dt>${esc(t(clave))} (${esc(m.y)})</dt><dd><strong>${esc(val(m, tipo))}</strong>${e ? `<br><span class="muted">${esc(t('udal_eus', { x: val(e, tipo) }))}</span>` : ''}</dd></div>`;
  }).join('');
  el.innerHTML = filas ? `<dl class="kv">${filas}</dl><p class="muted small">${esc(t('udal_src'))}</p>` : `<p class="status is-error">${esc(t('udal_error'))}</p>`;
}

// Centro sanitario más cercano: coordenadas del portal (API de NORA) y centros del Directorio (data/centros.json).
const cacheNora = new Map();
let centrosListo = Promise.resolve();
function distancia(m) { return m < 1000 ? `${fmt(Math.round(m / 10) * 10)} m` : `${fmt(m / 1000, 1)} km`; }
function masCercano(centros, x, y) {
  let mejor = null;
  for (const c of centros) {
    const d = Math.hypot(c.x - x, c.y - y);
    if (!mejor || d < mejor.d) mejor = { c, d };
  }
  return mejor;
}
async function pintarCentro(e) {
  const muni = estado.ultimo.muni;
  const c = e.certs.find((x) => x.locId && x.calleId && x.portalId);
  let mejor = null;
  await centrosListo;
  if (c && estado.centros) {
    const url = `${NORA}/counties/${muni.c}/municipalities/${muni.m}/localities/${c.locId}/streets/${c.calleId}/portals/${c.portalId}`;
    if (!cacheNora.has(url)) cacheNora.set(url, pedir(url, 1).catch(() => null));
    const pos = (await cacheNora.get(url))?.geoLocation?.position?.ETRS89;
    if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) mejor = masCercano(estado.centros.centros, pos.x, pos.y);
  }
  const el = document.getElementById('near');
  if (!el || el.dataset.portal !== e.id) return;
  if (!mejor) { el.innerHTML = `<p class="status is-error">${esc(t('near_error'))}</p>`; return; }
  const u = mejor.c[`u_${estado.lang}`] || mejor.c.u_es;
  const nombre = mejor.c[estado.lang] || mejor.c.es;
  el.innerHTML = `<p><strong>${u ? `<a href="${esc(u)}" rel="noopener">${esc(nombre)}</a>` : esc(nombre)}</strong><br>${esc(mejor.c.a)}</p>
    <p>${esc(t('near_dist', { d: distancia(mejor.d) }))}</p><p class="muted small">${esc(t('near_note'))}</p>`;
}

function pintarFuenteDirectorio() {
  const el = $('#src-dir-how');
  if (!el) return;
  const c = estado.centros;
  if (!c) { el.textContent = '(Open Data Euskadi).'; return; }
  const [y, m, d] = c.fecha.split('-');
  el.textContent = t('src_dir_how', { n: fmt(c.centros.length), d: estado.lang === 'eu' ? c.fecha : `${d}-${m}-${y}` });
}

function tablaDetalles(cab, filas) {
  return `<details class="tbl-more"><summary>${esc(t('table_show'))}</summary><div class="table-wrap"><table class="tbl">
    <thead><tr>${cab.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${filas.map((f) => `<tr>${f.map((v, i) => (i === 0 ? `<th scope="row">${esc(v)}</th>` : `<td>${esc(v)}</td>`)).join('')}</tr>`).join('')}</tbody>
  </table></div></details>`;
}

function repintarResultado() {
  const u = estado.ultimo;
  if (!u) return;
  if (u.edificio) pintarEdificio(u.edificio);
  else if (estado.edificios.length > 1 && $('#results .blist')) pintarLista(estado.edificios, estado.muchos);
}

// ---------------------------------------------------------------------------
// Datos de Euskadi (gráficos)
// ---------------------------------------------------------------------------
function barras(id, titulo, filas) {
  const el = document.getElementById(id);
  if (!el) return null;
  const maxv = Math.max(...filas.map((f) => f.v));
  el.innerHTML = `<figcaption>${esc(titulo)}</figcaption><ul class="hb__list">${filas.map((f) => `<li class="hb__row">
      <span class="hb__l${f.ancho ? ' hb__l--wide' : ''}">${esc(f.l)}</span>
      <span class="hb__track"><span class="hb__bar" data-w="${(100 * f.v / maxv).toFixed(1)}" data-c="${f.c}"></span></span>
      <span class="hb__v">${esc(f.txt)}</span></li>`).join('')}</ul>`;
  anchos(el);
  return el;
}

// La política de seguridad (CSP) no permite estilos en línea: los anchos se ponen por JS.
function anchos(raiz = document) {
  raiz.querySelectorAll('[data-w]').forEach((b) => { b.style.width = `${Math.max(0.6, +b.dataset.w)}%`; if (b.dataset.c) b.style.background = b.dataset.c; });
}

function pintarDatosEuskadi() {
  const e = estado.eus;
  if (!e) return;
  const tot = LETRAS.reduce((a, l) => a + (e.dist[l] || 0), 0);
  const efg = (100 * ((e.dist.E || 0) + (e.dist.F || 0) + (e.dist.G || 0))) / tot;
  $('#big-n').textContent = pc(fmt(efg, 0));
  $('#big-t').textContent = t('data_big', { n: fmt(tot), p: fmt(efg, 0) });
  const f1 = LETRAS.map((l) => ({ l, v: e.dist[l] || 0, c: COLOR[l], txt: `${fmt(e.dist[l] || 0)} (${pc(fmt((100 * (e.dist[l] || 0)) / tot, 1))})` }));
  barras('chart-dist', t('chart_dist'), f1)?.insertAdjacentHTML('beforeend', tablaDetalles([t('col_letter'), t('col_count')], f1.map((f) => [f.l, fmt(f.v)])));
  const decs = Object.entries(e.decadas).filter(([d, x]) => +d >= 1900 && x.n >= 200).sort((a, b) => a[0] - b[0]);
  const f3 = decs.map(([d, x]) => {
    const n = LETRAS.reduce((a, l) => a + (x.dist[l] || 0), 0);
    const p = (100 * ((x.dist.E || 0) + (x.dist.F || 0) + (x.dist.G || 0))) / n;
    return { l: `${d}-${String((+d + 9) % 100).padStart(2, '0')}`, v: p, c: p > 80 ? COLOR.F : p > 40 ? COLOR.E : COLOR.B, txt: pc(fmt(p, 0)), ancho: 44 };
  });
  barras('chart-decade', t('chart_decade'), f3)?.insertAdjacentHTML('beforeend', tablaDetalles([t('col_decade'), t('col_pct')], f3.map((f) => [f.l, pc(fmt(f.v, 1))])));
  const [y, m, d] = e.fecha_datos.split('-');
  $('#chart-note').textContent = t('chart_note', { d: estado.lang === 'eu' ? e.fecha_datos : `${d}-${m}-${y}` });
}

// ---------------------------------------------------------------------------
// URL compartible
// ---------------------------------------------------------------------------
function actualizarURL() {
  const u = estado.ultimo;
  const p = new URLSearchParams();
  p.set('lang', estado.lang);
  if (u?.muni) { p.set('m', u.muni.id); p.set('k', u.calle); const n = u.num || u.numElegido; if (n) p.set('n', n); }
  history.replaceState(null, '', `${location.pathname}?${p}`);
}

// ---------------------------------------------------------------------------
// Arranque
// ---------------------------------------------------------------------------
async function iniciar() {
  document.querySelectorAll('.lang__btn').forEach((b) => b.addEventListener('click', () => { aplicarIdioma(b.dataset.lang); actualizarURL(); }));
  aplicarIdioma(idiomaInicial());
  cargarPrevision();
  const json = (ruta) => fetch(ruta).then((r) => { if (!r.ok) throw new Error(ruta); return r.json(); });
  centrosListo = json('data/centros.json').then((c) => { estado.centros = c; pintarFuenteDirectorio(); }).catch((e) => console.warn('centros', e));
  const [munis, eus] = await Promise.all([json('data/municipios.json'), json('data/euskadi.json')]);
  estado.munis = munis;
  estado.eus = eus;
  munis.forEach((m) => estado.porId.set(m.id, m));
  $('#muni-list').innerHTML = munis.map((m) => `<option value="${esc(m.n)}"></option>`).join('');
  pintarDatosEuskadi();

  const form = $('#form');
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const muni = buscarMuni($('#muni').value);
    const calle = $('#street').value.trim().replace(/^(calle|c\/|kalea|avenida|avda\.?|etorbidea|plaza|plaza de|enparantza)\s+/i, '');
    const numero = $('#num').value.trim();
    const err = (id, msg) => { const e = $(id); e.textContent = msg; e.hidden = !msg; };
    err('#muni-err', muni ? '' : t('err_muni'));
    err('#street-err', calle.length >= 3 ? '' : t('err_street'));
    $('#muni').setAttribute('aria-invalid', String(!muni));
    $('#street').setAttribute('aria-invalid', String(calle.length < 3));
    if (!muni) { $('#muni').focus(); return; }
    if (calle.length < 3) { $('#street').focus(); return; }
    buscar({ muni, calle, num: numero });
  });
  document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => {
    const [id, calle, numero] = b.dataset.ex.split('|');
    const m = estado.porId.get(id);
    $('#muni').value = m.n; $('#street').value = calle; $('#num').value = numero;
    form.requestSubmit();
  }));

  const p = new URLSearchParams(location.search);
  const m = estado.porId.get(p.get('m') || '');
  if (m && p.get('k')) {
    $('#muni').value = m.n; $('#street').value = p.get('k'); $('#num').value = p.get('n') || '';
    buscar({ muni: m, calle: p.get('k'), num: p.get('n') || '' }, false);
  }
}

// En el navegador arranca la web; en Node (pruebas) solo se importan las funciones.
if (typeof document !== 'undefined') {
  iniciar().catch((e) => { console.warn(e); estadoMsg(esc(t('st_error')), 'is-error'); });
}

export { estado, normLegacy, normV2, puntosConsumo, puntosAnio, vulnerabilidad, factorDia, riesgoDia, planta, masCercano, buscarMuni, limpiarCalle, alternativasCalle, agrupar, kontsonantez };
