import lista from './ciudades.json';

export type Ciudad = {
  id: string;
  nombre: string;
  corto?: string;
  provincia: string;
  centro: [number, number];
  zoom: number;
  radioKm: number;
  oculta?: boolean; // por ahora la app es solo para Tambogrande; las demás quedan guardadas
};

export const CIUDADES = (lista as Ciudad[]).filter((c) => !c.oculta);
export const CIUDAD_INICIAL = 'tambogrande';
export const ciudadPorId = (id: string | null | undefined) => CIUDADES.find((c) => c.id === id) ?? CIUDADES[0];
export const nombreCorto = (c: Ciudad) => c.corto ?? c.nombre;
