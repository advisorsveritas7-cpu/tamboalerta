'use client';
import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Encabezado } from '@/components/Encabezado';
import { PanelPronostico } from '@/components/PanelPronostico';
import { PanelClima } from '@/components/PanelClima';
import { PanelAvisos } from '@/components/PanelAvisos';
import { ModalReporte } from '@/components/ModalReporte';
import { ListaReportes } from '@/components/ListaReportes';
import { AccesoCoordinador } from '@/components/AccesoCoordinador';
import { Bienvenida } from '@/components/Bienvenida';
import { VentanaSimulacion } from '@/components/VentanaSimulacion';
import { Vista3D } from '@/components/Vista3D';
import { SelectorCiudad } from '@/components/SelectorCiudad';
import { Buscador, type Resultado } from '@/components/Buscador';
import { PanelEvacuacion } from '@/components/PanelEvacuacion';
import { PanelDistrito } from '@/components/PanelDistrito';
import type { CapaDistrito } from '@/components/MapaRiesgo';
import { FRASE_CAUCE, cargarDistrito, estadosCaserios, estadosCauces, nombreCauce, obtenerLluviaCauces, type Distrito, type LluviaCauces } from '@/lib/distrito';
import { cuandoDia, diasPronostico, horaPorDefecto } from '@/lib/tiempo';
import { rutaEvacuacion, type Modo } from '@/lib/evacuacion';
import { CIUDAD_INICIAL, ciudadPorId, nombreCorto } from '@/lib/ciudades';
import type { Aviso, DatosTerritorio, Reporte } from '@/lib/tipos';
import { obtenerPronostico, type Pronostico } from '@/lib/clima';
import { aprobarReporte, borrarReporte, denunciarReporte, escucharAvisos, escucharReportes, listarAvisos, listarReportes, publicarAviso, retirarAviso, soyCoordinador } from '@/lib/datos';
import { COLOR_ESTADO, ETIQUETA_ESTADO } from '@/lib/riesgo';
import { MODO_SUPABASE } from '@/lib/config';
import { supabase } from '@/lib/supabase';

const MapaRiesgo = dynamic(() => import('@/components/MapaRiesgo'), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-texto-sec">Cargando mapa…</div>,
});

type Pestana = 'mapa' | 'clima' | 'avisos' | 'reportes';

export default function Inicio() {
  const [datos, setDatos] = useState<DatosTerritorio | null>(null);
  // Lluvia que pinta el mapa: siempre la del pronóstico (o la de un aviso SENAMHI elegido).
  const [lluvia, setLluvia] = useState(0);
  const [avisoMapa, setAvisoMapa] = useState<{ mm: number; titulo: string } | null>(null);
  const [guia, setGuia] = useState(false);
  const [animacion, setAnimacion] = useState(false);
  const [idCiudad, setIdCiudad] = useState<string | null>(null);
  const [selector, setSelector] = useState(false);
  const [sinDatos, setSinDatos] = useState(false);
  const [buscador, setBuscador] = useState(false);
  const [vista3d, setVista3d] = useState(false);
  const [destacar, setDestacar] = useState<{ n: string; sub: string; p: [number, number]; s?: number; k: number } | null>(null);
  const ciudad = ciudadPorId(idCiudad ?? CIUDAD_INICIAL);
  const [clima, setClima] = useState<Pronostico | null>(null);
  const [errorClima, setErrorClima] = useState(false);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [reportes, setReportes] = useState<Reporte[]>([]);
  const [modal, setModal] = useState(false);
  const [seleccionando, setSeleccionando] = useState(false);
  // Ruta de evacuación
  const [evac, setEvac] = useState(false);
  const [modoEvac, setModoEvac] = useState<Modo>('pie');
  const [origenEvac, setOrigenEvac] = useState<[number, number] | null>(null);
  const [eligiendoRuta, setEligiendoRuta] = useState(false);
  const [gps, setGps] = useState(false);
  const [punto, setPunto] = useState<[number, number] | null>(null);
  const [enfocar, setEnfocar] = useState<{ id: string; n: number } | null>(null);
  const [pestana, setPestana] = useState<Pestana>('mapa');
  const [enLinea, setEnLinea] = useState(true);
  const [coordinador, setCoordinador] = useState(!MODO_SUPABASE);
  const [loginAbierto, setLoginAbierto] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  // Distrito: caseríos y quebradas
  const [distrito, setDistrito] = useState<Distrito | null>(null);
  const [errorDistrito, setErrorDistrito] = useState(false);
  const [lluviaCauces, setLluviaCauces] = useState<LluviaCauces | null>(null);
  const [panelDist, setPanelDist] = useState(false);
  const [horaSel, setHoraSel] = useState<number | null>(null);
  const [irA, setIrA] = useState<{ b?: [number, number][]; p?: [number, number]; z?: number; abrir?: string; k: number } | null>(null);

  const notificar = useCallback((t: string) => {
    setAviso(t);
    setTimeout(() => setAviso(null), 3500);
  }, []);

  // Ciudad elegida: ?c= en el enlace, o la última usada en este teléfono
  useEffect(() => {
    let id: string | null = new URLSearchParams(location.search).get('c');
    try { id = id || localStorage.getItem('ta:ciudad'); } catch {}
    setIdCiudad(ciudadPorId(id).id);
  }, []);
  const cambiarCiudad = (id: string) => {
    setSelector(false);
    if (id === idCiudad) return;
    setClima(null);
    setIdCiudad(id);
    try { localStorage.setItem('ta:ciudad', id); } catch {}
    const u = new URL(location.href);
    u.searchParams.set('c', id);
    history.replaceState(null, '', u);
  };

  // Datos territoriales de la ciudad (estáticos, cacheados por el service worker)
  useEffect(() => {
    if (!idCiudad) return;
    let vivo = true;
    setDatos(null);
    setSinDatos(false);
    fetch(`./data/${idCiudad}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((d) => vivo && setDatos(d))
      .catch(() => vivo && setSinDatos(true));
    return () => { vivo = false; };
  }, [idCiudad]);

  // Pronóstico de la ciudad
  useEffect(() => {
    if (!idCiudad) return;
    let vivo = true;
    const cargar = () =>
      obtenerPronostico(ciudadPorId(idCiudad).centro, idCiudad)
        .then((p) => {
          if (!vivo) return;
          setClima(p);
          setErrorClima(false);
        })
        .catch(() => vivo && setErrorClima(true));
    cargar();
    const t = setInterval(cargar, 30 * 60_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [idCiudad]);

  // Caseríos y quebradas del distrito, y la lluvia pronosticada en cada quebrada
  useEffect(() => {
    cargarDistrito().then(setDistrito).catch(() => setErrorDistrito(true));
  }, []);
  useEffect(() => {
    if (!distrito) return;
    const cargar = () => obtenerLluviaCauces(distrito.cauces).then(setLluviaCauces).catch(() => {});
    cargar();
    const t = setInterval(cargar, 30 * 60_000);
    return () => clearInterval(t);
  }, [distrito]);

  // Avisos y reportes + tiempo real
  const recargarAvisos = useCallback(() => listarAvisos().then(setAvisos).catch(() => {}), []);
  useEffect(() => {
    recargarAvisos();
    return escucharAvisos(recargarAvisos);
  }, [recargarAvisos]);

  const recargarReportes = useCallback(() => listarReportes().then(setReportes).catch(() => {}), []);
  useEffect(() => {
    listarReportes()
      .then((rs) => {
        setReportes(rs);
        const id = new URLSearchParams(location.search).get('r');
        if (id) setEnfocar({ id, n: Date.now() });
      })
      .catch(() => notificar('No se pudieron cargar los reportes.'));
    return escucharReportes(recargarReportes);
  }, [notificar, recargarReportes]);
  // Lo que ve todo el mundo (aprobado) y lo que espera revisión.
  const publicos = useMemo(() => reportes.filter((r) => r.aprobado !== false), [reportes]);
  const porRevisar = useMemo(() => reportes.filter((r) => r.aprobado === false && !r.mio), [reportes]);
  const misPendientes = useMemo(() => reportes.filter((r) => r.aprobado === false && r.mio), [reportes]);

  // Guía de bienvenida la primera vez
  useEffect(() => {
    try {
      if (!localStorage.getItem('ta:guia')) setGuia(true);
    } catch {}
  }, []);
  const cerrarGuia = () => {
    setGuia(false);
    try { localStorage.setItem('ta:guia', '1'); } catch {}
  };

  // Conectividad
  useEffect(() => {
    const on = () => setEnLinea(true);
    const off = () => setEnLinea(false);
    setEnLinea(navigator.onLine);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  // Sesión de coordinador (solo en modo Supabase)
  useEffect(() => {
    const psb = supabase();
    if (!psb) return;
    let fin = () => {};
    psb.then((sb) => {
      // Coordinador = sesión iniciada y correo autorizado en la lista de coordinadores.
      const revisar = (hay: boolean) => {
        if (!hay) return setCoordinador(false);
        soyCoordinador().catch(() => false).then((ok) => { setCoordinador(ok); recargarReportes(); });
      };
      sb.auth.getSession().then(({ data }) => revisar(!!data.session));
      const { data } = sb.auth.onAuthStateChange((_e, s) => revisar(!!s));
      fin = () => data.subscription.unsubscribe();
    });
    return () => fin();
  }, []);

  const calles = useMemo(() => datos?.calles ?? [], [datos]);
  // Hora del pronóstico elegida (la comparten el mapa, el panel de caseríos y la vista 3D).
  const dias = useMemo(() => diasPronostico(clima?.horas ?? []), [clima]);
  const ultimaHora = Math.max(0, (clima?.horas.length ?? 1) - 1);
  const horaEf = Math.min(horaSel ?? horaPorDefecto(dias, ultimaHora), ultimaHora);
  const hasta = clima?.horas[horaEf]?.t ?? null;
  const estCauces = useMemo(() => (distrito ? estadosCauces(distrito, lluviaCauces, hasta) : []), [distrito, lluviaCauces, hasta]);
  const estCaserios = useMemo(() => (distrito ? estadosCaserios(distrito, estCauces) : []), [distrito, estCauces]);
  const capaDistrito = useMemo<CapaDistrito | null>(() => {
    if (!distrito || !estCauces.length) return null;
    const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const chip = (e: keyof typeof COLOR_ESTADO, t: string) => `<span class="ta-chip" style="background:${COLOR_ESTADO[e]};color:#0A192F">${esc(t)}</span>`;
    return {
      limite: distrito.limite,
      cauces: distrito.cauces.map((c, i) => {
        const e = estCauces[i];
        return {
          id: `c${i}`,
          n: nombreCauce(c),
          c: c.c,
          estado: e.estado,
          info: `<strong>${esc(nombreCauce(c))}</strong>${chip(e.estado, FRASE_CAUCE[e.estado])}
            <p>Lluvia pronosticada en su zona: <b>${e.mm} mm</b>${e.cuando ? `. Se activaría <b>${esc(cuandoDia(e.cuando))}</b>.` : '.'}</p>
            ${c.t === 'rio' ? '<small>El río crece sobre todo por la lluvia en la sierra. Mira los avisos de SENAMHI.</small>' : '<small>No cruces una quebrada cargada: el agua arrastra piedras y lodo.</small>'}`,
        };
      }),
      caserios: distrito.caserios.map((k, i) => {
        const e = estCaserios[i];
        return {
          id: `k${i}`,
          n: k.n,
          p: k.p,
          grande: k.t === 'town' || k.t === 'village',
          estado: e.estado,
          info: `<strong>${esc(k.n)}</strong>${chip(e.estado, ETIQUETA_ESTADO[e.estado])}<p>${esc(e.motivo)}</p><small style="opacity:.7">Altura ${Math.round(k.z)} m s.n.m.</small>`,
        };
      }),
    };
  }, [distrito, estCauces, estCaserios]);
  const abrirDistrito = () => {
    setPanelDist(true);
    setPestana('mapa');
    setDestacar(null);
    if (distrito?.limite) setIrA({ b: distrito.limite, k: Date.now() });
  };
  // En las ciudades nuevas solo se rotulan los lugares cercanos, para no saturar el mapa.
  const datosMapa = useMemo(() => {
    // Con el mapa del distrito, los caseríos se dibujan desde ahí (con su color de peligro).
    if (datos && distrito) return { ...datos, lugares: datos.lugares.filter((l) => !['town', 'village', 'hamlet', 'isolated_dwelling', 'locality'].includes(l.t)) };
    if (!datos || !(datos.meta as { ciudad?: string }).ciudad) return datos;
    const [la, lo] = ciudad.centro;
    const lim = ciudad.radioKm + 2;
    const km = ([a, b]: [number, number]) => Math.hypot((a - la) * 111.3, (b - lo) * 111.3 * Math.cos((la * Math.PI) / 180));
    return { ...datos, lugares: datos.lugares.filter((l) => km(l.p) <= lim) };
  }, [datos, ciudad, distrito]);


  const elegirPunto = (p: [number, number]) => {
    if (eligiendoRuta) {
      setOrigenEvac(p);
      setEligiendoRuta(false);
      setSeleccionando(false);
      return;
    }
    setPunto(p);
    setSeleccionando(false);
    setModal(true);
  };

  // La ruta se recalcula sola si cambia la lluvia, el modo, la ciudad o llegan reportes nuevos.
  const resultadoEvac = useMemo(
    () => (evac && origenEvac && calles.length ? rutaEvacuacion(calles, origenEvac, lluvia, modoEvac, publicos) : null),
    [evac, origenEvac, calles, lluvia, modoEvac, publicos],
  );
  const abrirEvac = () => {
    setEvac(true);
    setPestana('mapa');
    setDestacar(null);
  };
  const cerrarEvac = () => {
    setEvac(false);
    setOrigenEvac(null);
    setEligiendoRuta(false);
    setSeleccionando(false);
  };
  const usarGps = () => {
    if (!('geolocation' in navigator)) return notificar('Tu celular no comparte la ubicación. Toca tu casa en el mapa.');
    setGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGps(false);
        const p: [number, number] = [pos.coords.latitude, pos.coords.longitude];
        setOrigenEvac(p);
      },
      () => {
        setGps(false);
        notificar('No se pudo leer tu ubicación. Toca tu casa en el mapa.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  };

  const verReporte = (r: Reporte) => {
    setPestana('mapa');
    setEnfocar({ id: r.id, n: Date.now() });
  };

  const panelLateral = (
    <>
      <PanelAvisos
        avisos={avisos}
        onImpacto={(a) => { setAvisoMapa({ mm: a.lluvia_mm, titulo: `nivel ${a.nivel}, ${a.lluvia_mm} mm` }); setPestana('mapa'); }}
        onPublicar={async (a) => {
          await publicarAviso(a);
          await recargarAvisos();
          notificar('Aviso publicado');
        }}
        onRetirar={async (id) => {
          await retirarAviso(id);
          await recargarAvisos();
        }}
        puedePublicar={coordinador}
        onIngresar={() => setLoginAbierto(true)}
      />
      <PanelClima ciudad={nombreCorto(ciudad)} onAnimacion={() => setAnimacion(true)} p={clima} error={errorClima} onSimular={() => { setAvisoMapa(null); setPestana('mapa'); }} />
    </>
  );

  return (
    <div className="flex h-[100dvh] flex-col">
      <Encabezado enLinea={enLinea} onAyuda={() => setGuia(true)} onBuscar={() => setBuscador(true)} />

      {/* Banda de aviso vigente más alto */}
      {avisos[0] && (
        <button
          type="button"
          onClick={() => setPestana('avisos')}
          className={`flex items-center gap-2 px-4 py-1.5 text-left text-xs font-semibold lg:hidden ${
            avisos.some((a) => a.nivel === 'rojo') ? 'bg-aviso-rojo text-white' : avisos.some((a) => a.nivel === 'naranja') ? 'bg-aviso-naranja text-navy-900' : 'bg-aviso-amarillo text-navy-900'
          }`}
        >
          <span className="font-extrabold">AVISO SENAMHI</span>
          <span className="truncate">{avisos[0].titulo}</span>
        </button>
      )}

      <main className="relative flex min-h-0 flex-1 pb-[calc(3.75rem+env(safe-area-inset-bottom))] lg:pb-0">
        {/* Mapa (siempre montado) */}
        <div className={`relative min-w-0 flex-1 ${pestana === 'mapa' ? '' : 'hidden lg:block'}`}>
          {idCiudad && <MapaRiesgo
            datos={datosMapa}
            lluvia={lluvia}
            reportes={publicos}
            seleccionando={seleccionando}
            puntoElegido={punto}
            onElegirPunto={elegirPunto}
            enfocar={enfocar}
            vista={{ centro: ciudad.centro, zoom: ciudad.zoom, nombre: nombreCorto(ciudad) }}
            destacar={destacar}
            horas={clima ? clima.horas : null}
            ruta={resultadoEvac?.ok ? resultadoEvac.ruta : null}
            origenRuta={evac ? origenEvac : null}
            distrito={capaDistrito}
            irA={irA}
          />}

          {/* Simulador sobre el mapa */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1001] p-3 pb-[4.5rem] lg:left-auto lg:right-12 lg:top-0 lg:w-[410px] lg:pb-3">
            {evac && !eligiendoRuta ? (
              <PanelEvacuacion
                modo={modoEvac}
                setModo={setModoEvac}
                resultado={resultadoEvac}
                tieneOrigen={!!origenEvac}
                buscandoGps={gps}
                sinDatos={sinDatos}
                lluvia={lluvia}
                onGps={usarGps}
                onTocarMapa={() => { setEligiendoRuta(true); setSeleccionando(true); }}
                onCerrar={cerrarEvac}
              />
            ) : panelDist && !evac ? (
              <PanelDistrito
                distrito={distrito}
                error={errorDistrito}
                cauces={estCauces}
                caserios={estCaserios}
                sinLluvia={!lluviaCauces}
                dias={dias}
                horaSel={horaEf}
                onHoraSel={setHoraSel}
                onVerCauce={(i) => setIrA({ b: distrito!.cauces[i].c.flat(), abrir: `c${i}`, k: Date.now() })}
                onVerCaserio={(i) => setIrA({ p: distrito!.caserios[i].p, z: 15, abrir: `k${i}`, k: Date.now() })}
                onCerrar={() => setPanelDist(false)}
              />
            ) : (
            <div className={`pointer-events-auto ${evac ? 'hidden' : ''}`}>
              <PanelPronostico
                calles={calles}
                horas={clima ? clima.horas : null}
                error={errorClima}
                lluvia={lluvia}
                onLluvia={(mm) => setLluvia(Math.max(0, Math.min(150, mm)))}
                aviso={avisoMapa}
                onQuitarAviso={() => setAvisoMapa(null)}
                horaElegida={horaSel}
                onHoraSel={setHoraSel}
              />
            </div>
            )}
          </div>

          {/* Ciudad, leyenda y simulación (columna superior izquierda) */}
          <div className={`ta-col-izq absolute left-3 top-3 z-[500] flex max-w-[60%] flex-col items-start gap-2 transition-opacity ${evac ? 'ta-evac' : ''}`}>
            <button
              type="button"
              onClick={() => setIrA({ p: ciudad.centro, z: ciudad.zoom, k: Date.now() })}
              className="flex max-w-full items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-extrabold text-navy-900 shadow-lg"
              aria-label={`Ver el pueblo de ${ciudad.nombre}`}
            >
              <span aria-hidden="true">📍</span>
              <span className="truncate">{nombreCorto(ciudad)}</span>
            </button>
            <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 rounded-xl border border-white/10 bg-navy-900/85 px-2.5 py-1.5 text-[10px] text-texto-sec backdrop-blur">
              {(
                [
                  ['bajo', 'Sin peligro'],
                  ['moderado', 'Cuidado'],
                  ['critico', 'Se inunda'],
                ] as const
              ).map(([k, t]) => (
                <span key={k} className="flex items-center gap-1.5">
                  <i className="inline-block h-1 w-4 rounded" style={{ background: COLOR_ESTADO[k] }} />
                  {t}
                </span>
              ))}
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-1 w-4 rounded bg-[#1E6FD9]" />
                Río
              </span>
              <span className="flex items-center gap-1.5">
                <i className="ta-parpadeo inline-block h-1 w-4 rounded bg-aviso-rojo" />
                Quebrada activa
              </span>
              <span className="flex items-center gap-1.5">
                <i className="inline-block h-2 w-2 rounded-full bg-aviso-amarillo ring-1 ring-white" />
                Caserío
              </span>
            </div>
            <button
              type="button"
              onClick={abrirEvac}
              className="flex items-center gap-1.5 rounded-full bg-aviso-rojo px-3 py-1.5 text-[11px] font-extrabold text-white shadow-lg"
            >
              🏃 Ruta de evacuación
            </button>
            <button
              type="button"
              onClick={abrirDistrito}
              className="flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[11px] font-extrabold text-navy-900 shadow-lg"
            >
              🏘️ Caseríos y quebradas
              {estCauces.some((e) => e.estado === 'critico') && (
                <span className="rounded-full bg-aviso-rojo px-1.5 text-[10px] text-white">{estCauces.filter((e) => e.estado === 'critico').length} activas</span>
              )}
            </button>
            <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setAnimacion(true)}
              className="flex items-center gap-1.5 rounded-full bg-cian px-2.5 py-1.5 text-[11px] font-extrabold text-navy-900 shadow-lg"
            >
              ▶ Lluvia
            </button>
            <button
              type="button"
              onClick={() => setVista3d(true)}
              className="flex items-center gap-1.5 rounded-full border border-white/20 bg-navy-900/90 px-2.5 py-1.5 text-[11px] font-extrabold text-white shadow-lg"
            >
              🏔️ Vista 3D
            </button>
            </div>
          </div>

          {sinDatos && (
            <div className="absolute inset-x-3 top-[34%] z-[500] mx-auto max-w-sm rounded-2xl border border-white/10 bg-navy-800/95 p-4 text-center text-sm text-texto-sec shadow-xl">
              <p className="font-display font-bold text-white">Preparando el mapa de calles de {nombreCorto(ciudad)}</p>
              <p className="mt-1">Mientras tanto puedes ver el pronóstico, los avisos y el pronóstico animado, y reportar calles inundadas.</p>
            </div>
          )}

          {seleccionando && (
            <div className="absolute inset-x-3 top-3 z-[600] rounded-xl bg-cian px-4 py-3 text-center text-sm font-bold text-navy-900 shadow-xl">
              {eligiendoRuta ? 'Toca en el mapa desde dónde sales (tu casa)' : 'Toca la calle inundada en el mapa'}
              <button
                type="button"
                onClick={() => {
                  setSeleccionando(false);
                  if (eligiendoRuta) setEligiendoRuta(false);
                  else setModal(true);
                }}
                className="ml-3 underline"
              >
                Cancelar
              </button>
            </div>
          )}
        </div>

        {/* Paneles: pestañas en móvil, barra lateral en escritorio */}
        <aside
          className={`min-h-0 w-full overflow-y-auto bg-navy-900 lg:block lg:w-[380px] lg:border-l lg:border-white/10 ${pestana === 'mapa' ? 'hidden' : ''}`}
        >
          <div className="flex flex-col gap-3 p-3 pb-24 lg:pb-6">
            <div className={pestana === 'reportes' ? '' : 'contents'}>
              {pestana !== 'reportes' && panelLateral}
            </div>
            <div className={pestana === 'reportes' ? '' : 'hidden lg:block'}>
              <ListaReportes
                reportes={publicos}
                pendientes={misPendientes}
                porRevisar={coordinador && MODO_SUPABASE ? porRevisar : []}
                coordinador={coordinador && MODO_SUPABASE}
                onIngresar={() => setLoginAbierto(true)}
                onVer={verReporte}
                onAprobar={async (id) => { try { await aprobarReporte(id); notificar('Aprobado: ya lo ven todos'); } catch { notificar('No se pudo aprobar'); } recargarReportes(); }}
                onBorrar={async (id) => { try { await borrarReporte(id); notificar('Reporte borrado'); } catch { notificar('No se pudo borrar'); } recargarReportes(); }}
                onDenunciar={async (id) => { try { await denunciarReporte(id); } catch {} notificar('Gracias. Un coordinador lo revisará.'); recargarReportes(); }}
              />
            </div>
          </div>
        </aside>
      </main>

      {/* Botón flotante */}
      {!modal && !seleccionando && !evac && !panelDist && (
        <button
          type="button"
          onClick={() => setModal(true)}
          className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] right-4 z-[1500] flex items-center gap-2 rounded-full bg-cian px-5 py-3.5 font-display text-sm font-extrabold text-navy-900 shadow-2xl shadow-cian/30 hover:bg-cian-300 lg:bottom-6 lg:right-[400px]"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          Reportar Calle Inundada
        </button>
      )}

      {/* Navegación inferior (móvil) */}
      <nav className="fixed inset-x-0 bottom-0 z-[1400] grid grid-cols-4 border-t border-white/10 bg-navy-800/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Secciones">
        {(
          [
            ['mapa', 'Mapa', 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2Zm0 0v14m6-12v14'],
            ['avisos', 'Avisos', 'M12 3 2 20h20L12 3Zm0 6v5m0 3v.5'],
            ['clima', 'Clima', 'M7 18a5 5 0 1 1 1-9.9A6 6 0 0 1 19 10a4 4 0 0 1-1 8H7Zm1 3 1-2m3 2 1-2m3 2 1-2'],
            ['reportes', `En vivo${publicos.length ? ` (${publicos.length})` : ''}${coordinador && MODO_SUPABASE && porRevisar.length ? ` · ${porRevisar.length}🔔` : ''}`, 'M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12Zm0-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z'],
          ] as [Pestana, string, string][]
        ).map(([k, t, d]) => (
          <button
            key={k}
            type="button"
            onClick={() => setPestana(k)}
            aria-current={pestana === k ? 'page' : undefined}
            className={`flex flex-col items-center gap-0.5 py-2 text-[10px] font-semibold ${pestana === k ? 'text-cian' : 'text-texto-sec'}`}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={d} />
            </svg>
            {t}
          </button>
        ))}
      </nav>

      <ModalReporte
        abierto={modal}
        onCerrar={() => setModal(false)}
        punto={punto}
        setPunto={setPunto}
        onElegirEnMapa={() => {
          setModal(false);
          setPestana('mapa');
          setSeleccionando(true);
        }}
        onCreado={(r) => {
          setReportes((prev) => (prev.some((x) => x.id === r.id) ? prev : [r, ...prev]));
          if (r.aprobado === false) {
            // Espera revisión: se muestra en "En vivo" como pendiente solo en este teléfono.
            setPestana('reportes');
            notificar('Enviado. Se publicará cuando un coordinador lo revise.');
          } else {
            setPestana('mapa');
            setEnfocar({ id: r.id, n: Date.now() });
            notificar('Reporte enviado. ¡Gracias por avisar!');
          }
        }}
      />

      {animacion && <VentanaSimulacion centro={ciudad.centro} nombre={nombreCorto(ciudad)} onCerrar={() => setAnimacion(false)} />}

      {vista3d && (
        <Vista3D
          datos={datos}
          distrito={distrito}
          lluviaCauces={lluviaCauces}
          horas={clima ? clima.horas : null}
          horaSel={horaEf}
          onHoraSel={setHoraSel}
          centro={ciudad.centro}
          nombre={nombreCorto(ciudad)}
          onCerrar={() => setVista3d(false)}
        />
      )}

      {buscador && (
        <Buscador
          reportes={publicos}
          onCerrar={() => setBuscador(false)}
          onElegir={(r: Resultado) => {
            setBuscador(false);
            setPestana('mapa');
            cambiarCiudad(r.c);
            if (r.t !== 'ciudad') {
              const c = ciudadPorId(r.c);
              setDestacar({ n: r.n, sub: `${r.t === 'calle' ? 'Calle' : 'Barrio o caserío'} · ${nombreCorto(c)}`, p: r.p, s: r.s, k: Date.now() });
            }
          }}
        />
      )}

      {selector && <SelectorCiudad actual={ciudad.id} onElegir={(c) => cambiarCiudad(c.id)} onCerrar={() => setSelector(false)} />}

      {guia && <Bienvenida onCerrar={cerrarGuia} />}

      {loginAbierto && <AccesoCoordinador onCerrar={() => setLoginAbierto(false)} />}

      {aviso && (
        <div role="status" className="fixed left-1/2 top-20 z-[3000] -translate-x-1/2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-navy-900 shadow-xl">
          {aviso}
        </div>
      )}
    </div>
  );
}
