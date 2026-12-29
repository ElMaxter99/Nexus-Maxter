import { fullDay } from '../core/text';
import { groupsOf } from './recovery-code';

type Text = { x: number; y: number; size: number; font: 'F1' | 'F2' | 'F3'; text: string };

const LEFT = 64;
const INK = '0.165 0.141 0.125';

/** What the paper says, besides the code. */
export const codeFacts = (host: string, createdAt: Date) => [
  { label: 'Creado', value: fullDay(createdAt) },
  { label: 'Se usa en', value: host },
  { label: 'Al perder', value: 'Tus passkeys' },
  { label: 'Hace falta', value: 'Entrar en Nexus' },
];

/** Made here, because the code must not leave the device. */
export function writeCodePdf(code: string, host: string, createdAt: Date) {
  const texts: Text[] = [
    { x: LEFT, y: 770, size: 13, font: 'F2', text: 'Nexus' },
    { x: LEFT, y: 730, size: 24, font: 'F2', text: 'Código de recuperación' },
    ...groupsOf(code).flatMap((group, index): Text[] => {
      const x = LEFT + (index % 3) * 156;
      const y = 660 - Math.floor(index / 3) * 44;
      return [
        { x, y, size: 10, font: 'F1', text: `${index + 1}` },
        { x: x + 14, y, size: 24, font: 'F3', text: group },
      ];
    }),
    ...codeFacts(host, createdAt).flatMap(({ label, value }, index): Text[] => [
      { x: LEFT, y: 548 - index * 24, size: 12, font: 'F1', text: label },
      { x: LEFT + 96, y: 548 - index * 24, size: 12, font: 'F2', text: value },
    ]),
  ];
  const lines = [700, 580].map((y) => `${LEFT} ${y} m 531 ${y} l S`);
  const content = [
    `${INK} rg 0.89 0.86 0.83 RG`,
    ...lines,
    ...texts.map(
      ({ x, y, size, font, text }) => `BT /${font} ${size} Tf ${x} ${y} Td (${quoted(text)}) Tj ET`,
    ),
  ].join('\n');
  return assemble([
    '<< /Type /Catalog /Pages 2 0 R /Lang (es) >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R /F3 7 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    ...['Helvetica', 'Helvetica-Bold', 'Courier-Bold'].map(
      (name) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding >>`,
    ),
  ]);
}

const quoted = (text: string) => text.replace(/[^\u0020-\u00ff]/g, '?').replace(/[\\()]/g, '\\$&');

function assemble(objects: string[]) {
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${offset}`.padStart(10, '0');
  });
  const start = file.length;
  const entries = offsets.map((offset) => `${offset} 00000 n \n`).join('');
  const size = objects.length + 1;
  return `${file}xref\n0 ${size}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
}
