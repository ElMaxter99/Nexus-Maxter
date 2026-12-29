import type { Hideout } from './vault';

export const hideoutLabels = [
  { value: 'manager', label: 'Gestor de contraseñas', short: 'Gestor', icon: 'lock' },
  { value: 'paper', label: 'Papel en casa', short: 'Papel', icon: 'file' },
  { value: 'usb', label: 'USB guardado', short: 'USB', icon: 'usb' },
  { value: 'other', label: 'Otro sitio', short: 'Otro sitio', icon: 'plus' },
] as const;

export function placesText(places: Hideout[]) {
  const names = hideoutLabels
    .filter(({ value }) => places.includes(value))
    .map(({ short }, index) => (index === 0 || short === 'USB' ? short : short.toLowerCase()));
  return new Intl.ListFormat('es').format(names);
}
