'use client';
import { useMemo, useState } from 'react';
import { COLOR_ESTADO, type Estado } from '@/lib/riesgo';
import { FRASE_CAUCE, nombreCauce, type Distrito, type EstadoCauce, type EstadoCaserio } from '@/lib/distrito';
import { cuandoDia, fechaDia, type DiaPronostico } from '@/lib/tiempo';

// Hoja inferior: qué quebradas se activarían y qué caseríos del distrito corren peligro con el pronóstico.
type Props = {
  distrito: Distrito | null;
  error: boolean;
  cauces: EstadoCauce[];
  caserios: EstadoCaserio[];
  sinLluvia: boolean; // aún no llega el pronóstico de las quebradas
  dias: DiaPronostico[];
  horaSel: number;
  onHoraSel: (i: number) => void;
  onVerCauce: (i: number) => void;
  onVerCaserio: (i: number) => void;
  onCerrar: () => void;
};

const ORDEN: Record<Estado, number> = { critico: 0, moderado: 1, bajo: 2 };
const normal = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function PanelDistrito({ distrito, error, cauces, caserios, sinLluvia, dias, horaSel, onHoraSel, onVerCauce, onVerCaserio, onCerrar }: Props) {
  const [ver, setVer] = useState<'peligro' | 'todos'>('peligro');
  const [q, setQ] = useState('');
  const diaSel = dias.findIndex((d) => horaSel >= d.ini && horaSel <= d.fin);

  const listaCauces = useMemo(
    () => (distrito ? distrito.cauces.map((c, i) => ({ c, i, e: cauces[i] })).filter((x) => x.e).sort((a, b) => ORDEN[a.e.estado] - ORDEN[b.e.estado] || (a.c.n ? 0 : 1) - (b.c.n ? 0 : 1) || b.c.km - a.c.km) : []),
    [distrito, cauces],
  );
  const enPeligro = caserios.filter((c) => c.estado !== 'bajo').length;
  const activas = cauces.filter((c) => c.estado === 'critico').length;
  const listaCaserios = useMemo(() => {
    if (!distrito) return [];
    const t = normal(q.trim());
    return distrito.caserios
      .map((k, i) => ({ k, i, e: caserios[i] }))
      .filter((x) => x.e && (t ? normal(x.k.n).includes(t) : ver === 'todos' || x.e.estado !== 'bajo'))
      .sort((a, b) => ORDEN[a.e.estado] - ORDEN[b.e.estado] || a.k.n.localeCompare(b.k.n, 'es'));
  }, [distrito, caserios, q, ver]);

  return (
    <div className="pointer-events-auto flex max-h-[52dvh] flex-col overflow-hidden rounded-2xl border border-white/10 bg-navy-800/95 shadow-2xl backdrop-blur animate-[ta-sube_.25s_ease-out] lg:max-h-[calc(100dvh-7rem)]" role="region" aria-label="Caseríos y quebradas">
      <div className="flex shrink-0 items-center gap-2 px-3 pt-3">
        <div className="min-w-0">
          <h2 className="font-display text-sm font-extrabold text-white">🏘️ Caseríos y quebradas</h2>
          <p className="text-[10px] leading-tight text-texto-sec">Distrito de Tambogrande, con el pronóstico de lluvia.</p>
        </div>
        <button type="button" onClick={onCerrar} aria-label="Cerrar" className="ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-full bg-navy-700 text-lg text-white">
          ×
        </button>
      </div>

      {/* ¿Hasta qué día? */}
      {dias.length > 0 && (
        <div className="mt-2 flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-1" role="radiogroup" aria-label="Hasta qué día">
          {dias.map((d, k) => (
            <button
              key={d.fecha}
              type="button"
              role="radio"
              aria-checked={k === diaSel}
              onClick={() => onHoraSel(d.fin)}
              className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${k === diaSel ? 'bg-cian text-navy-900' : 'bg-navy-900 text-texto-sec'}`}
            >
              {k === 0 ? 'Hoy' : k === 1 ? 'Mañana' : fechaDia(d.fecha + 'T12:00', true).split(' ').slice(0, 2).join(' ')}
            </button>
          ))}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {!distrito ? (
          <p className="mt-3 text-sm text-texto-sec">{error ? 'No se pudo cargar el mapa del distrito. Revisa tu conexión.' : 'Cargando caseríos y quebradas…'}</p>
        ) : (
          <>
            <p className="mt-1 text-[11px] text-texto-sec">
              {diaSel >= 0 ? `Lluvia desde ahora hasta el final de ${fechaDia(dias[diaSel].fecha + 'T12:00')}.` : ''}
              {sinLluvia ? ' Leyendo el pronóstico de las quebradas…' : ''}
            </p>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <div className="rounded-xl p-2" style={{ background: (activas ? COLOR_ESTADO.critico : COLOR_ESTADO.bajo) + '26' }}>
                <p className="font-display text-xl font-extrabold text-white">{activas}</p>
                <p className="text-[11px] leading-tight text-white">{activas === 1 ? 'quebrada se activaría' : 'quebradas se activarían'}</p>
              </div>
              <div className="rounded-xl p-2" style={{ background: (enPeligro ? COLOR_ESTADO.moderado : COLOR_ESTADO.bajo) + '26' }}>
                <p className="font-display text-xl font-extrabold text-white">{enPeligro}</p>
                <p className="text-[11px] leading-tight text-white">{enPeligro === 1 ? 'caserío en peligro' : 'caseríos en peligro'} de {distrito.caserios.length}</p>
              </div>
            </div>

            <h3 className="mt-3 text-[11px] font-extrabold uppercase tracking-wide text-texto-sec">Quebradas y ríos</h3>
            <ul className="mt-1 flex flex-col gap-1">
              {listaCauces.map(({ c, i, e }) => (
                <li key={i}>
                  <button type="button" onClick={() => onVerCauce(i)} className="flex w-full items-center gap-2 rounded-lg bg-navy-900/70 px-2 py-1.5 text-left">
                    <i className={`inline-block h-1.5 w-5 shrink-0 rounded ${e.estado === 'critico' ? 'ta-parpadeo' : ''}`} style={{ background: e.estado === 'bajo' ? '#38BDF8' : COLOR_ESTADO[e.estado] }} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-bold text-white">{nombreCauce(c)}</span>
                      <span className="block text-[10px] leading-tight text-texto-sec">
                        {FRASE_CAUCE[e.estado]}
                        {e.cuando ? ` desde ${cuandoDia(e.cuando)}` : ''} · {e.mm} mm
                      </span>
                    </span>
                    <span className="shrink-0 text-[10px] text-cian">Ver ›</span>
                  </button>
                </li>
              ))}
            </ul>
            {listaCauces.some((x) => x.c.t === 'rio') && (
              <p className="mt-1 text-[10px] leading-snug text-texto-sec/80">El Río Piura crece sobre todo por la lluvia en la sierra (Huancabamba, Morropón). Mira también los avisos de SENAMHI.</p>
            )}

            <div className="mt-3 flex items-center gap-2">
              <h3 className="text-[11px] font-extrabold uppercase tracking-wide text-texto-sec">Caseríos</h3>
              <div className="ml-auto flex rounded-full bg-navy-900 p-0.5 text-[10px] font-bold" role="radiogroup" aria-label="Qué caseríos ver">
                {(
                  [
                    ['peligro', `En peligro (${enPeligro})`],
                    ['todos', 'Todos'],
                  ] as const
                ).map(([k, t]) => (
                  <button key={k} type="button" role="radio" aria-checked={ver === k} onClick={() => setVer(k)} className={`rounded-full px-2 py-0.5 ${ver === k ? 'bg-cian text-navy-900' : 'text-texto-sec'}`}>
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Busca tu caserío…"
              aria-label="Buscar caserío"
              className="mt-1.5 w-full rounded-lg border border-white/15 bg-navy-900 px-2.5 py-1.5 text-xs text-white placeholder:text-texto-sec/60"
            />
            {listaCaserios.length === 0 ? (
              <p className="mt-2 rounded-lg bg-[#22C55E]/15 px-2.5 py-2 text-xs text-white">
                {q ? 'No encontramos ese caserío. Puede que aún no esté en el mapa.' : '✅ Ningún caserío en peligro con este pronóstico.'}
              </p>
            ) : (
              <ul className="mt-1.5 flex flex-col gap-1">
                {listaCaserios.slice(0, 80).map(({ k, i, e }) => (
                  <li key={i}>
                    <button type="button" onClick={() => onVerCaserio(i)} className="flex w-full items-start gap-2 rounded-lg bg-navy-900/70 px-2 py-1.5 text-left">
                      <i className="mt-1 inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: COLOR_ESTADO[e.estado] }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-bold text-white">{k.n}</span>
                        <span className="block text-[10px] leading-tight text-texto-sec">{e.motivo}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[10px] leading-snug text-texto-sec/80">
              Cálculo aproximado con el pronóstico de lluvia (Open-Meteo, no es SENAMHI) y el mapa de OpenStreetMap. Aún no está calibrado con lo que pasó en otros años. ¿Falta un caserío o una quebrada? Avísanos.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
