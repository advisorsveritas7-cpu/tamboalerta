// Genera public/data/distrito-tambogrande.json: límite del distrito, caseríos y quebradas/ríos
// de OpenStreetMap, con la altura de cada caserío sobre el cauce más cercano (relieve Terrarium AWS).
// Uso:  node scripts/generar-distrito.mjs      (necesita internet; corre en GitHub Actions)
import { writeFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';

// Caja de respaldo del distrito de Tambogrande (por si OSM no tiene el límite).
const CAJA = [-5.2, -80.65, -4.55, -79.9];
const fmt = (b) => b.map((x) => x.toFixed(4)).join(',');

const query = `[out:json][timeout:300];
rel["boundary"="administrative"]["name"~"^Tambo ?[Gg]rande$"](${fmt(CAJA)})->.d;
.d out geom;
.d map_to_area->.a;
(
  node["place"~"^(town|village|hamlet|isolated_dwelling|locality|suburb|neighbourhood|quarter)$"](area.a);
  way["waterway"~"^(river|stream)$"](area.a);
);
out tags geom;`;
const respaldo = `[out:json][timeout:300];(
  node["place"~"^(town|village|hamlet|isolated_dwelling|locality|suburb|neighbourhood|quarter)$"](${fmt(CAJA)});
  way["waterway"~"^(river|stream)$"](${fmt(CAJA)});
);out tags geom;`;

const ESPEJOS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
];
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function overpass(q) {
  for (let intento = 0; intento < 3; intento++) {
    for (const url of ESPEJOS) {
      try {
        console.log(`Overpass: ${url}`);
        const r = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'User-Agent': 'TamboAlerta/1.0 (github.com/advisorsveritas7-cpu/tamboalerta)' } });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json();
        return j.elements ?? [];
      } catch (e) {
        console.log(`  falló (${e.message})`);
      }
    }
    await espera(20000);
  }
  throw new Error('Ningún servidor Overpass respondió');
}

// ---- Relieve (teselas Terrarium, AWS Open Data) ----
function decodificarPNG(buf) {
  let p = 8, ancho = 0, alto = 0, tipo = 0;
  const idat = [];
  while (p < buf.length) {
    const largo = buf.readUInt32BE(p), nombre = buf.toString('ascii', p + 4, p + 8);
    const datos = buf.subarray(p + 8, p + 8 + largo);
    if (nombre === 'IHDR') { ancho = datos.readUInt32BE(0); alto = datos.readUInt32BE(4); tipo = datos[9]; }
    else if (nombre === 'IDAT') idat.push(datos);
    p += 12 + largo;
  }
  const bpp = tipo === 6 ? 4 : 3;
  const crudo = inflateSync(Buffer.concat(idat));
  const fila = ancho * bpp, out = Buffer.alloc(alto * fila);
  for (let y = 0; y < alto; y++) {
    const f = crudo[y * (fila + 1)], src = crudo.subarray(y * (fila + 1) + 1, (y + 1) * (fila + 1));
    for (let x = 0; x < fila; x++) {
      const a = x >= bpp ? out[y * fila + x - bpp] : 0, b = y > 0 ? out[(y - 1) * fila + x] : 0, c = x >= bpp && y > 0 ? out[(y - 1) * fila + x - bpp] : 0;
      let v = src[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[y * fila + x] = v & 255;
    }
  }
  return { ancho, bpp, px: out };
}
const Z = 13;
const teselas = new Map();
function tesela(x, y) {
  const k = `${x}/${y}`;
  if (!teselas.has(k)) {
    teselas.set(k, (async () => {
      for (let i = 0; i < 5; i++) {
        const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`).catch(() => null);
        if (r?.ok) return decodificarPNG(Buffer.from(await r.arrayBuffer()));
        await espera(3000);
      }
      throw new Error('tesela ' + k);
    })());
  }
  return teselas.get(k);
}
async function cota([la, lo]) {
  const n = 2 ** Z;
  const fx = ((lo + 180) / 360) * n;
  const r = (la * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx), ty = Math.floor(fy);
  const t = await tesela(tx, ty);
  const px = Math.min(255, Math.floor((fx - tx) * 256)), py = Math.min(255, Math.floor((fy - ty) * 256));
  const o = (py * t.ancho + px) * t.bpp;
  return Math.round((t.px[o] * 256 + t.px[o + 1] + t.px[o + 2] / 256 - 32768) * 10) / 10;
}

// ---- Geometría ----
const R = 6371000;
const metros = (a, b) => {
  const x = ((b[1] - a[1]) * Math.PI) / 180 * Math.cos(((a[0] + b[0]) / 2) * Math.PI / 180);
  const y = ((b[0] - a[0]) * Math.PI) / 180;
  return Math.hypot(x, y) * R;
};
const largo = (c) => c.reduce((s, p, i) => (i ? s + metros(c[i - 1], p) : 0), 0);
function simplificar(c, tol) {
  if (c.length <= 2) return c;
  const [a, b] = [c[0], c[c.length - 1]];
  let dmax = 0, idx = 0;
  for (let i = 1; i < c.length - 1; i++) {
    const p = c[i], dx = b[1] - a[1], dy = b[0] - a[0], L = Math.hypot(dx, dy) || 1e-12;
    const d = Math.abs(dy * p[1] - dx * p[0] + b[1] * a[0] - b[0] * a[1]) / L;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= tol) return [a, b];
  return [...simplificar(c.slice(0, idx + 1), tol).slice(0, -1), ...simplificar(c.slice(idx), tol)];
}
function muestrear(c, paso) {
  const out = [c[0]];
  for (let i = 1; i < c.length; i++) {
    const d = metros(c[i - 1], c[i]), n = Math.floor(d / paso);
    for (let k = 1; k <= n; k++) out.push([c[i - 1][0] + ((c[i][0] - c[i - 1][0]) * k) / (n + 1), c[i - 1][1] + ((c[i][1] - c[i - 1][1]) * k) / (n + 1)]);
    out.push(c[i]);
  }
  return out;
}
const r5 = (x) => Math.round(x * 1e5) / 1e5;

// ---- Descarga ----
let el = await overpass(query);
let limite = null;
const rel = el.find((e) => e.type === 'relation');
if (rel) {
  // Anillo exterior: se encadenan los tramos "outer".
  const tramos = rel.members.filter((m) => m.type === 'way' && m.role !== 'inner' && m.geometry).map((m) => m.geometry.map((g) => [g.lat, g.lon]));
  const anillo = tramos.shift() ?? [];
  while (tramos.length) {
    const fin = anillo[anillo.length - 1];
    let k = tramos.findIndex((t) => metros(t[0], fin) < 1 || metros(t[t.length - 1], fin) < 1);
    if (k < 0) k = 0;
    const t = tramos.splice(k, 1)[0];
    anillo.push(...(metros(t[0], fin) < 1 ? t : t.reverse()).slice(1));
  }
  // El anillo es cerrado: se simplifica en dos mitades para que no se reduzca a un punto.
  const mitad = Math.floor(anillo.length / 2);
  limite = [...simplificar(anillo.slice(0, mitad + 1), 0.0005).slice(0, -1), ...simplificar(anillo.slice(mitad), 0.0005)].map(([a, b]) => [r5(a), r5(b)]);
  console.log(`Límite del distrito: ${limite.length} puntos`);
} else {
  console.log('Sin límite en OSM; uso caja de respaldo');
  el = await overpass(respaldo);
}

// Solo el tramo de cada cauce dentro del distrito (el Río Piura mide casi 300 km).
const cajaD = limite
  ? [Math.min(...limite.map((p) => p[0])) - 0.01, Math.min(...limite.map((p) => p[1])) - 0.01, Math.max(...limite.map((p) => p[0])) + 0.01, Math.max(...limite.map((p) => p[1])) + 0.01]
  : CAJA;
function dentroDistrito([la, lo]) {
  if (la < cajaD[0] || la > cajaD[2] || lo < cajaD[1] || lo > cajaD[3]) return false;
  if (!limite) return true;
  let in_ = false; // punto en polígono (con 1 km de margen se acepta igual)
  for (let i = 0, j = limite.length - 1; i < limite.length; j = i++) {
    const [ai, oi] = limite[i], [aj, oj] = limite[j];
    if (oi > lo !== oj > lo && la < ((aj - ai) * (lo - oi)) / (oj - oi) + ai) in_ = !in_;
  }
  if (in_) return true;
  for (const q of limite) if (metros(q, [la, lo]) < 1000) return true;
  return false;
}
function recortar(c) {
  const partes = [];
  let cur = [];
  for (const p of c) {
    if (dentroDistrito(p)) cur.push(p);
    else if (cur.length) { partes.push(cur); cur = []; }
  }
  if (cur.length) partes.push(cur);
  return partes.filter((x) => x.length >= 2);
}

// Cauces agrupados por nombre. Los sin nombre solo si son largos (≥ 3 km).
const grupos = new Map();
for (const e of el.filter((e) => e.type === 'way' && e.geometry)) {
  const nombre = e.tags?.name?.trim() || null;
  // En Piura muchas quebradas están marcadas como "river" en OSM: manda el nombre.
  const t = nombre ? (/^r[ií]o\b/i.test(nombre) ? 'rio' : 'quebrada') : e.tags.waterway === 'river' ? 'rio' : 'quebrada';
  for (const c of recortar(e.geometry.map((g) => [g.lat, g.lon]))) {
    const L = largo(c);
    if (!nombre && L < 2000) continue;
    const k = nombre ?? `__${e.id}`;
    if (!grupos.has(k)) grupos.set(k, { n: nombre, t, tramos: [], largo: 0 });
    const g = grupos.get(k);
    g.tramos.push(c);
    g.largo += L;
  }
}
const cauces = [];
const muestras = []; // puntos de cauce con su cota, para medir la altura de los caseríos
for (const g of grupos.values()) {
  const tramos = g.tramos.map((c) => simplificar(c, 0.00025).map(([a, b]) => [r5(a), r5(b)]));
  // Punto representativo: el del medio del tramo más largo (ahí se consulta la lluvia).
  const mayor = g.tramos.reduce((a, b) => (largo(b) > largo(a) ? b : a));
  const medio = mayor[Math.floor(mayor.length / 2)];
  const idx = cauces.length;
  cauces.push({ n: g.n, t: g.t, km: Math.round(g.largo / 100) / 10, p: [r5(medio[0]), r5(medio[1])], c: tramos });
  for (const c of g.tramos) for (const p of muestrear(c, 250)) muestras.push({ p, i: idx });
}
console.log(`${cauces.length} cauces, ${muestras.length} puntos de muestra`);
for (const m of muestras) m.z = await cota(m.p);
for (const c of cauces) c.z = await cota(c.p);

// Caseríos con su cauce más cercano y la altura sobre él.
const lugares = el.filter((e) => e.type === 'node' && e.tags?.name);
const caserios = [];
for (const e of lugares) {
  const p = [e.lat, e.lon];
  let mejor = null, dm = Infinity;
  for (const m of muestras) {
    if (Math.abs(m.p[0] - p[0]) > 0.05 || Math.abs(m.p[1] - p[1]) > 0.05) continue;
    const d = metros(p, m.p);
    if (d < dm) { dm = d; mejor = m; }
  }
  const z = await cota(p);
  caserios.push({
    n: e.tags.name.trim(),
    t: e.tags.place,
    p: [r5(p[0]), r5(p[1])],
    z,
    q: mejor ? mejor.i : -1, // índice del cauce más cercano
    d: mejor ? Math.round(dm) : null, // distancia a ese cauce (m)
    h: mejor ? Math.round((z - mejor.z) * 10) / 10 : null, // altura sobre ese cauce (m)
  });
}
caserios.sort((a, b) => a.n.localeCompare(b.n, 'es'));

const salida = {
  meta: { generado: new Date().toISOString(), fuentes: '© OpenStreetMap contributors (ODbL) · Relieve: AWS Terrain Tiles (SRTM)', limiteOSM: !!limite },
  limite,
  cauces,
  caserios,
};
await writeFile(new URL('../public/data/distrito-tambogrande.json', import.meta.url), JSON.stringify(salida));
console.log(`Listo: ${caserios.length} caseríos, ${cauces.length} cauces (${cauces.filter((c) => c.n).map((c) => c.n).join(', ')})`);
