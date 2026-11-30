import type { Estado } from './riesgo';
import { horaActualLima } from './tiempo';

// Distrito de Tambogrande: caseríos y quebradas (OpenStreetMap) y cuáles se activarían con el pronóstico.
// Modelo simple y NO calibrado: compara la lluvia pronosticada en cada quebrada con umbrales fijos.

export type CauceDistrito = {
  n: string | null; // nombre ("Quebrada San Francisco")
  t: 'rio' | 'quebrada';
  km: number; // largo total
  p: [number, number]; // punto medio, donde se consulta la lluvia
  z: number;
  c: [number, number][][]; // tramos [lat, lon]
};
export type Caserio = {
  n: string;
  t: string; // town, village, hamlet...
  p: [number, number];
  z: number; // altura (m s.n.m.)
  q: number; // índice del cauce más cercano (-1 si no hay)
  d: number | null; // distancia a ese cauce (m)
  h: number | null; // altura sobre ese cauce (m)
};
export type Distrito = {
  meta: { generado: string; fuentes: string; limiteOSM: boolean };
  limite: [number, number][] | null;
  cauces: CauceDistrito[];
  caserios: Caserio[];
};

/** Lluvia por hora en cada cauce (mismas horas que el pronóstico del pueblo). */
export type LluviaCauces = { t: string[]; mm: number[][] };

// Lluvia acumulada (mm) desde ahora con la que una quebrada podría cargar agua o activarse.
// El río depende sobre todo de la lluvia en la sierra, por eso pide más lluvia local.
export const UMBRAL = {
  quebrada: { posible: 15, activa: 30 },
  rio: { posible: 40, activa: 80 },
};

export function nombreCauce(c: CauceDistrito) {
  return c.n ?? (c.t === 'rio' ? 'Río sin nombre' : 'Quebrada sin nombre');
}

export async function cargarDistrito(): Promise<Distrito> {
  const r = await fetch('./data/distrito-tambogrande.json');
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

/** Pide a Open-Meteo la lluvia de los 7 días en el punto de cada cauce (agrupando puntos cercanos). */
export async function obtenerLluviaCauces(cauces: CauceDistrito[]): Promise<LluviaCauces> {
  const CLAVE = 'ta:clima:cauces';
  // Puntos cercanos (≈ 5 km) comparten pronóstico: el modelo meteorológico no distingue menos que eso.
  const clave = (p: [number, number]) => `${Math.round(p[0] * 20) / 20},${Math.round(p[1] * 20) / 20}`;
  const unicos = [...new Set(cauces.map((c) => clave(c.p)))];
  const pts = unicos.map((k) => k.split(',').map(Number));
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${pts.map((p) => p[0]).join(',')}&longitude=${pts.map((p) => p[1]).join(',')}` +
      '&hourly=precipitation&forecast_days=7&timezone=America%2FLima';
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url, { signal: ctrl.signal });
    clearTimeout(to);
    if (!r.ok) throw new Error(String(r.status));
    const j = await r.json();
    const lista = Array.isArray(j) ? j : [j];
    const ahora = horaActualLima();
    const tiempos: string[] = lista[0].hourly.time;
    const desde = Math.max(0, tiempos.findIndex((t) => t >= ahora));
    const porPunto = new Map(unicos.map((k, i) => [k, (lista[i].hourly.precipitation as (number | null)[]).slice(desde).map((x) => x ?? 0)]));
    const res: LluviaCauces = { t: tiempos.slice(desde), mm: cauces.map((c) => porPunto.get(clave(c.p)) ?? []) };
    try { localStorage.setItem(CLAVE, JSON.stringify(res)); } catch {}
    return res;
  } catch (e) {
    try {
      const g = localStorage.getItem(CLAVE);
      if (g) {
        const res: LluviaCauces = JSON.parse(g);
        const ahora = horaActualLima();
        const k = Math.max(0, res.t.findIndex((t) => t >= ahora));
        return { t: res.t.slice(k), mm: res.mm.map((m) => m.slice(k)) };
      }
    } catch {}
    throw e;
  }
}

export type EstadoCauce = { estado: Estado; mm: number; cuando: string | null };
export type EstadoCaserio = { estado: Estado; motivo: string };

/** Estado de cada cauce con la lluvia acumulada hasta la hora `hasta` (incluida). */
export function estadosCauces(d: Distrito, ll: LluviaCauces | null, hasta: string | null): EstadoCauce[] {
  return d.cauces.map((c, i) => {
    const serie = ll?.mm[i] ?? [];
    const u = UMBRAL[c.t];
    let s = 0, mm = 0, cuando: string | null = null;
    for (let k = 0; k < serie.length; k++) {
      if (hasta && ll!.t[k] > hasta) break;
      s += serie[k];
      if (cuando == null && s >= u.activa) cuando = ll!.t[k];
      mm = s;
    }
    mm = Math.round(mm);
    return { estado: mm >= u.activa ? 'critico' : mm >= u.posible ? 'moderado' : 'bajo', mm, cuando };
  });
}

/** Un caserío corre peligro si está cerca y a poca altura de una quebrada o río que se activa. */
export function estadosCaserios(d: Distrito, cauces: EstadoCauce[]): EstadoCaserio[] {
  return d.caserios.map((k) => {
    if (k.q < 0 || k.d == null || k.h == null) return { estado: 'bajo', motivo: 'Lejos de ríos y quebradas.' };
    const c = d.cauces[k.q], e = cauces[k.q];
    const nombre = nombreCauce(c);
    const lugar = `a ${k.d >= 1000 ? (k.d / 1000).toFixed(1).replace('.', ',') + ' km' : k.d + ' m'} de ${nombre}, ${k.h <= 0 ? 'casi a su mismo nivel' : `${Math.round(k.h)} m más arriba`}`;
    const bajo = k.h <= 6, medio = k.h <= 12;
    if (e.estado === 'critico' && k.d <= 500 && bajo) return { estado: 'critico', motivo: `Se puede inundar: está ${lugar}, y esa ${c.t === 'rio' ? 'corriente' : 'quebrada'} se activaría.` };
    if (e.estado === 'critico' && k.d <= 1500 && medio) return { estado: 'moderado', motivo: `Cuidado: está ${lugar}, que se activaría. Puede cortarse el camino.` };
    if (e.estado === 'moderado' && k.d <= 500 && bajo) return { estado: 'moderado', motivo: `Cuidado: está ${lugar}, que podría cargar agua.` };
    return { estado: 'bajo', motivo: `Sin peligro con este pronóstico (${lugar}).` };
  });
}

export const FRASE_CAUCE: Record<Estado, string> = {
  bajo: 'Seca o con poca agua',
  moderado: 'Podría cargar agua',
  critico: 'Se activaría',
};
