import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXTOS } from '../js/i18n.js';
import { puntosConsumo, puntosAnio, vulnerabilidad, factorDia, riesgoDia, planta, masCercano, normLegacy, limpiarCalle } from '../js/app.js';

test('cada texto existe en los dos idiomas', () => {
  assert.deepEqual(Object.keys(TEXTOS.eu).sort(), Object.keys(TEXTOS.es).sort());
  for (const lang of ['eu', 'es']) for (const [k, v] of Object.entries(TEXTOS[lang])) assert.ok(v.trim(), `${lang}.${k}`);
});

test('puntos de consumo y de año', () => {
  assert.equal(puntosConsumo(50), 0);
  assert.equal(puntosConsumo(175), 50);
  assert.equal(puntosConsumo(400), 100);
  assert.equal(puntosConsumo(null), null);
  assert.deepEqual([1900, 1979, 1980, 2006, 2007, 2013, 2014].map(puntosAnio), [100, 100, 60, 60, 30, 30, 10]);
  assert.equal(puntosAnio(0), null);
});

test('vulnerabilidad', () => {
  assert.equal(vulnerabilidad({ epnr: 300, anio: 1960 }), 100);
  assert.equal(vulnerabilidad({ epnr: 175, anio: 1982 }), 54);
  assert.equal(vulnerabilidad({ epnr: 175, anio: null }), 50);
  assert.equal(vulnerabilidad({ epnr: null, anio: 1960 }), null);
});

test('factor del día y riesgo', () => {
  assert.deepEqual(factorDia(0, 8), { f: 1, tipo: 'cold' });
  assert.deepEqual(factorDia(20, 37), { f: 1, tipo: 'heat' });
  assert.deepEqual(factorDia(16, 24), { f: 0, tipo: 'none' });
  assert.equal(riesgoDia(100, 6, 10).nivel, 'high');
  assert.equal(riesgoDia(50, 6, 10).nivel, 'mid');
  assert.equal(riesgoDia(20, 6, 10).nivel, 'low');
});

test('planta en el texto libre del certificado', () => {
  const casos = { '3º E': 3, '1G': 1, 'Vivienda 3ºA': 3, 'PLANTA 6G': 6, '1 - D': 1, '2º-E': 2, 'BAJO B': 0, 'Esc. 2, 4º C': null, 'Licenciado Poza nº 69': null, '': null, '12': null };
  for (const [txt, esperado] of Object.entries(casos)) assert.equal(planta(txt), esperado, txt);
});

test('centro más cercano', () => {
  const r = masCercano([{ es: 'a', x: 0, y: 0 }, { es: 'b', x: 300, y: 400 }], 290, 400);
  assert.equal(r.c.es, 'b');
  assert.equal(r.d, 10);
});

test('lectura del esquema histórico de la API', () => {
  const c = normLegacy({ certificateId: 'x', consumption: 124.2, energyRating: 'E', constructionYear: 1982, numberOfHouses: 1,
    location: { street: 'Licenciado Poza', portal: '69', addressDetail: '3º E', portalId: 84802000053983, streetId: 134802000007040, localityId: '14802000000011' },
    demand: { buildingObject: { heating: 43.82, refrigeration: 0 } } });
  assert.equal(c.epnr, 124.2);
  assert.equal(c.demCal, 43.82);
  assert.equal(c.demRef, null);
  assert.equal(c.portalId, '84802000053983');
  assert.equal(limpiarCalle('Calle de Licenciado Poza'), 'Licenciado Poza');
});
