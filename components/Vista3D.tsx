'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DatosTerritorio } from '@/lib/tipos';
import { COLOR_ESTADO, estadoCalle, umbralMm, type Estado } from '@/lib/riesgo';
import type { Hora } from '@/lib/clima';
import { acumulado, cuandoDia, diasPronostico, fechaDia } from '@/lib/tiempo';
import { estadosCaserios, estadosCauces, nombreCauce, type Distrito, type LluviaCauces } from '@/lib/distrito';

// Vista 3D: relieve real con foto satelital, agua que sube en las calles día a día según el pronóstico,
// quebradas que se activan, caseríos en peligro, lluvia animada y recorrido de cámara.
// MapLibre se descarga solo al abrir esta ventana, para que la app siga liviana.
const VERSION = '4.7.1';
type ML = any; // eslint-disable-line @typescript-eslint/no-explicit-any

function cargarMapLibre(): Promise<ML> {
  const w = window as unknown as { maplibregl?: ML };
  if (w.maplibregl) return Promise.resolve(w.maplibregl);
  return new Promise((ok, mal) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `https://unpkg.com/maplibre-gl@${VERSION}/dist/maplibre-gl.css`;
    document.head.appendChild(css);
    const s = document.createElement('script');
    s.src = `https://unpkg.com/maplibre-gl@${VERSION}/dist/maplibre-gl.js`;
    s.onload = () => ok(w.maplibregl);
    s.onerror = () => mal(new Error('sin conexión'));
    document.head.appendChild(s);
  });
}

type Props = {
  datos: DatosTerritorio | null;
  distrito: Distrito | null;
  lluviaCauces: LluviaCauces | null;
  horas: Hora[] | null;
  horaSel: number;
  onHoraSel: (i: number) => void;
  centro: [number, number];
  nombre: string;
  onCerrar: () => void;
};

const AGUA = '#2F80ED';
// Ancho en píxeles de una franja de `m` metros, según el zoom (para la zona que cubre una quebrada).
// (MapLibre exige que el zoom vaya en la expresión de más afuera.)
const anchoZona = ['interpolate', ['exponential', 2], ['zoom'], 8, ['match', ['get', 'e'], 'critico', (160 * 256) / 78271, (60 * 256) / 78271], 18, ['match', ['get', 'e'], 'critico', (160 * 262144) / 78271, (60 * 262144) / 78271]];

export function Vista3D({ datos, distrito, lluviaCauces, horas, horaSel, onHoraSel, centro, nombre, onCerrar }: Props) {
  const div = useRef<HTMLDivElement>(null);
  const lienzo = useRef<HTMLCanvasElement>(null);
  const mapa = useRef<ML>(null);
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'error'>('cargando');
  const [relieve, setRelieve] = useState(3);
  const [mas, setMas] = useState(false);
  const [animando, setAnimando] = useState(false);
  const [girando, setGirando] = useState(false);
  const marcasCaserio = useRef<{ el: HTMLDivElement; i: number }[]>([]);
  const marcasCauce = useRef<{ el: HTMLDivElement; i: number }[]>([]);

  // ---- Lo que muestra la hora elegida ----
  const acum = useMemo(() => (horas ? acumulado(horas) : []), [horas]);
  const ultima = Math.max(0, acum.length - 1);
  const sel = Math.min(horaSel, ultima);
  const lluvia = acum.length ? Math.round(acum[sel]) : 0;
  const mmHora = horas?.[sel]?.mm ?? 0;
  const hasta = horas?.[sel]?.t ?? null;
  const dias = useMemo(() => diasPronostico(horas ?? []), [horas]);
  const diaSel = dias.findIndex((d) => sel >= d.ini && sel <= d.fin);
  const estCauces = useMemo(() => (distrito ? estadosCauces(distrito, lluviaCauces, hasta) : []), [distrito, lluviaCauces, hasta]);
  const estCaserios = useMemo(() => (distrito ? estadosCaserios(distrito, estCauces) : []), [distrito, estCauces]);
  const callesBajoAgua = useMemo(() => (datos?.calles ?? []).filter((c) => estadoCalle(c, lluvia) === 'critico').length, [datos, lluvia]);
  const activas = estCauces.filter((e) => e.estado === 'critico').length;
  const enPeligro = estCaserios.filter((e) => e.estado !== 'bajo').length;

  // ---- Capas en GeoJSON ----
  const geoCalles = () => ({
    type: 'FeatureCollection',
    features: (datos?.calles ?? []).map((c) => ({
      type: 'Feature',
      properties: { color: COLOR_ESTADO[estadoCalle(c, lluvia)], n: c.n ?? 'Calle sin nombre', e: estadoCalle(c, lluvia) },
      geometry: { type: 'LineString', coordinates: c.c.map(([la, lo]) => [lo, la]) },
    })),
  });
  // Agua en la calle: una franja en 3D cuyo ancho y alto crecen con la lluvia por encima del umbral de la calle.
  const geoAgua = () => {
    const features: object[] = [];
    for (const c of datos?.calles ?? []) {
      const r = lluvia / umbralMm(c.s);
      if (r < 0.6) continue;
      const hondo = r >= 1 ? 0.3 + Math.min(1.5, (r - 1) * 1.2) : 0.08; // metros de agua (aprox.)
      const medio = r >= 1 ? 4 + Math.min(18, (r - 1) * 22) : 3; // medio ancho en metros
      const cos = Math.cos((c.c[0][0] * Math.PI) / 180);
      for (let k = 1; k < c.c.length; k++) {
        const [a0, o0] = c.c[k - 1], [a1, o1] = c.c[k];
        const dy = (a1 - a0) * 111320, dx = (o1 - o0) * 111320 * cos;
        const L = Math.hypot(dx, dy) || 1;
        const nla = ((dx / L) * medio) / 111320, nlo = ((-dy / L) * medio) / (111320 * cos);
        features.push({
          type: 'Feature',
          properties: { h: hondo, r },
          geometry: { type: 'Polygon', coordinates: [[[o0 + nlo, a0 + nla], [o1 + nlo, a1 + nla], [o1 - nlo, a1 - nla], [o0 - nlo, a0 - nla], [o0 + nlo, a0 + nla]]] },
        });
      }
    }
    return { type: 'FeatureCollection', features };
  };
  const geoCauces = () => ({
    type: 'FeatureCollection',
    features: [
      ...(distrito?.cauces ?? []).flatMap((c, i) =>
        c.c.map((tramo) => ({
          type: 'Feature',
          properties: { e: estCauces[i]?.estado ?? 'bajo', rio: c.t === 'rio', n: nombreCauce(c) },
          geometry: { type: 'LineString', coordinates: tramo.map(([la, lo]) => [lo, la]) },
        })),
      ),
      // Drenes y canales del pueblo
      ...(datos?.agua ?? [])
        .filter((w) => w.t === 'dren' || w.t === 'canal')
        .map((w) => ({ type: 'Feature', properties: { e: 'bajo', rio: false, n: w.n ?? 'Dren' }, geometry: { type: 'LineString', coordinates: w.c.map(([la, lo]) => [lo, la]) } })),
    ],
  });

  // ---- Mapa ----
  useEffect(() => {
    let vivo = true;
    cargarMapLibre()
      .then((maplibregl) => {
        if (!vivo || !div.current) return;
        const m = new maplibregl.Map({
          container: div.current,
          center: [centro[1], centro[0]],
          zoom: 14.2,
          pitch: 64,
          bearing: -25,
          maxPitch: 80,
          attributionControl: false,
          style: {
            version: 8,
            sources: {
              sat: {
                type: 'raster',
                tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
                tileSize: 256,
                maxzoom: 18,
                attribution: 'Imágenes © Esri · Relieve: AWS Terrain Tiles · © OpenStreetMap',
              },
              dem: {
                type: 'raster-dem',
                tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
                tileSize: 256,
                encoding: 'terrarium',
                maxzoom: 14,
              },
              'dem-sombras': {
                type: 'raster-dem',
                tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
                tileSize: 256,
                encoding: 'terrarium',
                maxzoom: 14,
              },
            },
            layers: [
              { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.15 } },
              { id: 'sombras', type: 'hillshade', source: 'dem-sombras', paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#0A192F', 'hillshade-highlight-color': '#FFF7E0' } },
            ],
            terrain: { source: 'dem', exaggeration: 3 },
            sky: {},
          },
        });
        m.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
        m.addControl(new maplibregl.AttributionControl({ compact: true }), 'top-right');
        let hecho = false;
        const alCargar = () => {
          if (hecho || !m.style?._loaded) return;
          hecho = true;
          try { dibujarCapas(); } catch (e) { console.warn('3D capas', e); }
          setEstado('listo');
        };
        const dibujarCapas = () => {
          setTimeout(() => div.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 800);
          if (distrito?.limite) {
            m.addSource('limite', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: distrito.limite.map(([la, lo]) => [lo, la]) } } });
            m.addLayer({ id: 'limite', type: 'line', source: 'limite', paint: { 'line-color': '#FFFFFF', 'line-width': 2.5, 'line-opacity': 0.7, 'line-dasharray': [3, 2] } });
          }
          m.addSource('cauces', { type: 'geojson', data: geoCauces() });
          // Zona que cubriría una quebrada activa (franja de agua a cada lado del cauce)
          m.addLayer({
            id: 'cauces-zona',
            type: 'line',
            source: 'cauces',
            filter: ['!=', ['get', 'e'], 'bajo'],
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': AGUA, 'line-opacity': ['match', ['get', 'e'], 'critico', 0.5, 0.28], 'line-width': anchoZona, 'line-blur': 4 },
          });
          m.addLayer({
            id: 'cauces',
            type: 'line',
            source: 'cauces',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: {
              'line-color': ['match', ['get', 'e'], 'critico', '#EF4444', 'moderado', '#FACC15', '#5BC8F5'],
              'line-width': ['case', ['get', 'rio'], 6, ['==', ['get', 'e'], 'critico'], 5, 3],
              'line-opacity': 0.95,
            },
          });
          // Corriente animada sobre las quebradas activas
          m.addLayer({
            id: 'cauces-flujo',
            type: 'line',
            source: 'cauces',
            filter: ['==', ['get', 'e'], 'critico'],
            paint: { 'line-color': '#FFFFFF', 'line-width': 2, 'line-opacity': 0.9, 'line-dasharray': [0, 4, 3] },
          });
          m.addSource('calles', { type: 'geojson', data: geoCalles() });
          m.addLayer({
            id: 'calles',
            type: 'line',
            source: 'calles',
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.2, 16, 4.5], 'line-opacity': 0.9 },
          });
          m.addSource('agua', { type: 'geojson', data: geoAgua() });
          m.addLayer({
            id: 'agua',
            type: 'fill-extrusion',
            source: 'agua',
            paint: {
              'fill-extrusion-color': ['case', ['>=', ['get', 'r'], 1], AGUA, '#7DB9F0'],
              'fill-extrusion-height': ['*', ['get', 'h'], 4],
              'fill-extrusion-base': 0,
              'fill-extrusion-opacity': 0.78,
            },
          });

          // Rótulos de quebradas y caseríos
          marcasCauce.current = (distrito?.cauces ?? []).flatMap((c, i) => {
            if (!c.n) return [];
            const el = document.createElement('div');
            el.className = 'ta3-q';
            new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([c.p[1], c.p[0]]).addTo(m);
            return [{ el, i }];
          });
          marcasCaserio.current = (distrito?.caserios ?? []).flatMap((k, i) => {
            if (!['town', 'village', 'hamlet'].includes(k.t)) return [];
            const el = document.createElement('div');
            el.className = 'ta3-k';
            el.innerHTML = '<i></i><span></span>';
            (el.querySelector('span') as HTMLSpanElement).textContent = k.n;
            el.title = k.n;
            new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([k.p[1], k.p[0]]).addTo(m);
            return [{ el, i }];
          });

          // Detalle al tocar
          const popup = (e: ML, html: string) => new maplibregl.Popup({ closeButton: false, maxWidth: '240px' }).setLngLat(e.lngLat).setHTML(html).addTo(m);
          const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
          m.on('click', 'calles', (e: ML) => {
            const p = e.features[0].properties;
            popup(e, `<b>${esc(p.n)}</b><br>${p.e === 'critico' ? '🌊 El agua cubriría esta calle' : p.e === 'moderado' ? '⚠️ Puede haber charcos' : '✅ No debería inundarse'}`);
          });
          m.on('click', 'cauces', (e: ML) => {
            const p = e.features[0].properties;
            popup(e, `<b>${esc(p.n)}</b><br>${p.e === 'critico' ? '🔴 Se activaría con el pronóstico' : p.e === 'moderado' ? '🟡 Podría cargar agua' : 'Seca o con poca agua'}`);
          });
          for (const capa of ['calles', 'cauces']) {
            m.on('mouseenter', capa, () => (m.getCanvas().style.cursor = 'pointer'));
            m.on('mouseleave', capa, () => (m.getCanvas().style.cursor = ''));
          }
          const rotulos = () => div.current?.classList.toggle('ta3-lejos', m.getZoom() < 11.5);
          m.on('zoom', rotulos);
          rotulos();
        };
        // Se dibuja apenas está listo el estilo, sin esperar a que bajen todas las fotos satelitales.
        m.on('style.load', alCargar);
        m.on('load', alCargar);
        m.on('idle', alCargar);
        m.on('error', (e: ML) => { if (!String(e?.error?.message ?? '').includes('Failed to fetch') && e?.error?.status == null) console.warn('3D', e?.error?.message); });
        // Si la persona toca el mapa, se detiene el recorrido.
        m.on('dragstart', () => setGirando(false));
        mapa.current = m;
      })
      .catch(() => vivo && setEstado('error'));
    return () => {
      vivo = false;
      mapa.current?.remove();
      mapa.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La hora cambia: sube o baja el agua, se repintan calles, quebradas y caseríos, y cambia el cielo.
  useEffect(() => {
    const m = mapa.current;
    if (!m || estado !== 'listo') return;
    m.getSource('calles')?.setData(geoCalles());
    m.getSource('agua')?.setData(geoAgua());
    m.getSource('cauces')?.setData(geoCauces());
    for (const { el, i } of marcasCaserio.current) {
      const e: Estado = estCaserios[i]?.estado ?? 'bajo';
      el.style.setProperty('--c', COLOR_ESTADO[e]);
      el.classList.toggle('alerta', e !== 'bajo');
      el.classList.toggle('grave', e === 'critico');
    }
    for (const { el, i } of marcasCauce.current) {
      const e = estCauces[i];
      if (!e) continue;
      el.textContent = `${e.estado === 'critico' ? '🌊 ' : ''}${nombreCauce(distrito!.cauces[i])}${e.estado === 'critico' ? ' · se activa' : e.estado === 'moderado' ? ' · podría cargar' : ''}`;
      el.style.setProperty('--c', e.estado === 'bajo' ? '#0EA5E9' : COLOR_ESTADO[e.estado]);
      el.classList.toggle('activa', e.estado === 'critico');
    }
    // Cielo: gris y con neblina si llueve, despejado si no.
    const llueve = mmHora > 0.2 || lluvia >= 15;
    m.setSky?.(
      llueve
        ? { 'sky-color': '#5B6675', 'horizon-color': '#8E99A6', 'fog-color': '#A3ADB8', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.35, 'atmosphere-blend': 0.6 }
        : { 'sky-color': '#5AA9E6', 'horizon-color': '#DDEFFB', 'fog-color': '#EAF4FB', 'sky-horizon-blend': 0.5, 'horizon-fog-blend': 0.5, 'fog-ground-blend': 0.6, 'atmosphere-blend': 0.8 },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado, lluvia, mmHora, estCauces, estCaserios, datos, distrito]);

  useEffect(() => {
    mapa.current?.setTerrain?.({ source: 'dem', exaggeration: relieve });
  }, [relieve]);

  // Corriente de las quebradas activas (se cambian los guiones de la línea)
  useEffect(() => {
    if (estado !== 'listo' || !activas) return;
    const pasos = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
    let k = 0;
    const t = setInterval(() => {
      k = (k + 1) % pasos.length;
      mapa.current?.setPaintProperty?.('cauces-flujo', 'line-dasharray', pasos[k]);
    }, 80);
    return () => clearInterval(t);
  }, [estado, activas]);

  // Lluvia animada encima del mapa, más fuerte cuanto más llueve en esa hora.
  useEffect(() => {
    const cv = lienzo.current;
    if (!cv) return;
    const n = mmHora > 0.1 ? Math.min(500, 60 + mmHora * 70) : lluvia >= 15 ? 40 : 0;
    const ctx = cv.getContext('2d');
    if (!ctx || !n) { ctx?.clearRect(0, 0, cv.width, cv.height); return; }
    const ajustar = () => { cv.width = cv.clientWidth; cv.height = cv.clientHeight; };
    ajustar();
    const gotas = Array.from({ length: n }, () => ({ x: Math.random() * cv.width, y: Math.random() * cv.height, v: 9 + Math.random() * 8, l: 10 + Math.random() * 12 }));
    let raf = 0;
    const dibujar = () => {
      if (cv.width !== cv.clientWidth) ajustar();
      ctx.clearRect(0, 0, cv.width, cv.height);
      ctx.strokeStyle = 'rgba(210,228,255,.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (const g of gotas) {
        ctx.moveTo(g.x, g.y);
        ctx.lineTo(g.x - g.l * 0.18, g.y + g.l);
        g.y += g.v;
        g.x -= g.v * 0.18;
        if (g.y > cv.height) { g.y = -g.l; g.x = Math.random() * (cv.width + 60); }
      }
      ctx.stroke();
      raf = requestAnimationFrame(dibujar);
    };
    dibujar();
    return () => cancelAnimationFrame(raf);
  }, [mmHora, lluvia]);

  // Recorrido: la cámara gira despacio alrededor del centro.
  useEffect(() => {
    if (!girando) return;
    let raf = 0;
    const paso = () => {
      const m = mapa.current;
      if (m) m.setBearing(m.getBearing() + 0.12);
      raf = requestAnimationFrame(paso);
    };
    paso();
    return () => cancelAnimationFrame(raf);
  }, [girando]);

  // "Ver cómo sube el agua": recorre el pronóstico hora por hora.
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const parar = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setAnimando(false);
  };
  const animar = () => {
    if (animando) return parar();
    setAnimando(true);
    let i = 0;
    onHoraSel(0);
    timer.current = setInterval(() => {
      i += 1;
      if (i > ultima) return parar();
      onHoraSel(i);
    }, 110);
  };
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const volar = (a: 'pueblo' | 'distrito') => {
    const m = mapa.current;
    if (!m) return;
    if (a === 'pueblo' || !distrito?.limite) {
      m.flyTo({ center: [centro[1], centro[0]], zoom: 14.2, pitch: 64, bearing: m.getBearing(), duration: 2000 });
    } else {
      const la = distrito.limite.map((p) => p[0]), lo = distrito.limite.map((p) => p[1]);
      const c = [(Math.min(...lo) + Math.max(...lo)) / 2, (Math.min(...la) + Math.max(...la)) / 2 - 0.04];
      m.flyTo({ center: c, zoom: window.innerWidth < 700 ? 10.4 : 11, pitch: 55, bearing: 0, duration: 2200 });
    }
  };

  const textoHora = hasta ? cuandoDia(hasta) : '';

  return (
    <div className="fixed inset-0 z-[3500] flex flex-col bg-navy-900" role="dialog" aria-modal="true" aria-labelledby="v3d-titulo">
      <div className="flex items-center gap-2 px-4 pb-2 pt-[calc(0.75rem+env(safe-area-inset-top))]">
        <div className="min-w-0">
          <h2 id="v3d-titulo" className="font-display text-base font-extrabold text-white">Vista 3D · {nombre}</h2>
          <p className="truncate text-[11px] text-texto-sec">
            {horas ? <>Hasta <b className="text-white">{textoHora}</b> · {lluvia} mm de lluvia</> : 'Leyendo el pronóstico…'}
          </p>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy-700 text-lg text-white">
          ×
        </button>
      </div>
      <div className="ta3 relative min-h-0 flex-1">
        <div ref={div} className="h-full w-full" />
        <canvas ref={lienzo} className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true" />
        {estado === 'cargando' && <p className="absolute inset-0 grid place-items-center text-sm text-texto-sec">Cargando vista 3D…</p>}
        {estado === 'error' && (
          <p className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-texto-sec">No se pudo cargar la vista 3D. Revisa tu conexión.</p>
        )}

        {/* Cámara */}
        <div className="absolute left-3 top-3 flex flex-col items-start gap-1.5">
          <button type="button" onClick={() => volar('pueblo')} className="rounded-full bg-white px-3 py-1.5 text-[11px] font-extrabold text-navy-900 shadow-lg">🏙️ Pueblo</button>
          {distrito && (
            <button type="button" onClick={() => volar('distrito')} className="rounded-full bg-white px-3 py-1.5 text-[11px] font-extrabold text-navy-900 shadow-lg">🗺️ Todo el distrito</button>
          )}
          <button
            type="button"
            onClick={() => setGirando(!girando)}
            aria-pressed={girando}
            className={`rounded-full px-3 py-1.5 text-[11px] font-extrabold shadow-lg ${girando ? 'bg-cian text-navy-900' : 'border border-white/25 bg-navy-900/85 text-white'}`}
          >
            {girando ? '⏸ Parar giro' : '🎥 Girar'}
          </button>
        </div>

        {/* Línea de tiempo y resumen */}
        <div className="absolute inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] mx-auto max-w-xl rounded-2xl border border-white/10 bg-navy-800/95 p-3 text-xs text-texto-sec backdrop-blur">
          <div className="grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-lg px-1 py-1" style={{ background: (callesBajoAgua ? AGUA : '#22C55E') + '33' }}>
              <p className="font-display text-lg font-extrabold leading-none text-white">{callesBajoAgua}</p>
              <p className="mt-0.5 text-[10px] leading-tight text-white">calles con agua</p>
            </div>
            <div className="rounded-lg px-1 py-1" style={{ background: (activas ? '#EF4444' : '#22C55E') + '33' }}>
              <p className="font-display text-lg font-extrabold leading-none text-white">{distrito ? activas : '–'}</p>
              <p className="mt-0.5 text-[10px] leading-tight text-white">quebradas activas</p>
            </div>
            <div className="rounded-lg px-1 py-1" style={{ background: (enPeligro ? '#FACC15' : '#22C55E') + '33' }}>
              <p className="font-display text-lg font-extrabold leading-none text-white">{distrito ? enPeligro : '–'}</p>
              <p className="mt-0.5 text-[10px] leading-tight text-white">caseríos en peligro</p>
            </div>
          </div>

          {horas && horas.length > 0 && (
            <>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={animar}
                  className={`shrink-0 rounded-full px-3 py-1.5 text-[11px] font-extrabold ${animando ? 'bg-white text-navy-900' : 'bg-cian text-navy-900'}`}
                >
                  {animando ? '⏸ Parar' : '▶ Ver cómo sube el agua'}
                </button>
                <div className="flex min-w-0 gap-1 overflow-x-auto" role="radiogroup" aria-label="Hasta qué día">
                  {dias.map((d, k) => (
                    <button
                      key={d.fecha}
                      type="button"
                      role="radio"
                      aria-checked={k === diaSel}
                      onClick={() => { parar(); onHoraSel(d.fin); }}
                      className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${k === diaSel ? 'bg-white text-navy-900' : 'bg-navy-900 text-texto-sec'}`}
                    >
                      {k === 0 ? 'Hoy' : k === 1 ? 'Mañana' : fechaDia(d.fecha + 'T12:00', true).split(' ').slice(0, 2).join(' ')}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="range"
                min={0}
                max={ultima}
                value={sel}
                onChange={(e) => { parar(); onHoraSel(Number(e.target.value)); }}
                aria-label="Hora del pronóstico"
                className="ta-slider mt-2 w-full"
              />
            </>
          )}

          <button type="button" onClick={() => setMas(!mas)} aria-expanded={mas} className="mt-1 text-[11px] font-bold text-cian">
            {mas ? 'Ocultar leyenda ▲' : 'Leyenda y relieve ▼'}
          </button>
          {mas && (
            <>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                <span className="flex items-center gap-1"><i className="inline-block h-2 w-4 rounded" style={{ background: AGUA }} />Agua en la calle</span>
                <span className="flex items-center gap-1"><i className="inline-block h-1 w-4 rounded" style={{ background: COLOR_ESTADO.moderado }} />Cuidado</span>
                <span className="flex items-center gap-1"><i className="inline-block h-1 w-4 rounded bg-[#5BC8F5]" />Quebrada seca</span>
                <span className="flex items-center gap-1"><i className="ta-parpadeo inline-block h-1 w-4 rounded bg-[#EF4444]" />Quebrada activa</span>
                <span className="flex items-center gap-1"><i className="inline-block h-2.5 w-2.5 rounded-full bg-[#FACC15]" />Caserío en peligro</span>
              </div>
              <label className="mt-2 flex items-center gap-2">
                <span className="shrink-0">Relieve ×{relieve}</span>
                <input type="range" min={1} max={8} value={relieve} onChange={(e) => setRelieve(Number(e.target.value))} className="ta-slider w-full" />
              </label>
              <p className="mt-1 text-[10px] text-texto-sec/70">
                El relieve y la altura del agua están exagerados para que se noten las zonas bajas. Es un cálculo aproximado con el pronóstico, no está calibrado.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
