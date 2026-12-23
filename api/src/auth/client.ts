export function addressRange(address: string): string {
  const embedded = address.match(/^::ffff:([\d.]+)$/i)?.[1];
  if (embedded) return embedded;
  if (!address.includes(':')) return address;
  const [head = '', tail] = address.toLowerCase().split('::');
  const start = head.split(':').filter(Boolean);
  const end = tail?.split(':').filter(Boolean) ?? [];
  const missing = Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0');
  return `${[...start, ...missing, ...end].slice(0, 4).join(':')}::/64`;
}

const systems: [RegExp, string][] = [
  [/iPhone/, 'iPhone'],
  [/iPad/, 'iPad'],
  [/Android/, 'Android'],
  [/Mac OS X/, 'Mac'],
  [/Windows/, 'Windows'],
  [/Linux/, 'Linux'],
];

const browsers: [RegExp, string][] = [
  [/Edg/, 'Edge'],
  [/OPR/, 'Opera'],
  [/Firefox|FxiOS/, 'Firefox'],
  [/Chrome|CriOS/, 'Chrome'],
  [/Safari/, 'Safari'],
];

export function deviceName(userAgent: string): string {
  const match = (options: [RegExp, string][]) =>
    options.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [match(systems), match(browsers)].filter(Boolean).join(', ') || 'Dispositivo desconocido';
}
