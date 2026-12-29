export type LineProblem = { line: number; subject: string; text: string };
export type Dotenv = { values: Map<string, string>; problems: LineProblem[] };

const NAME = /^[A-Z][A-Z0-9_]{0,99}$/;
const ENTRY = /^\s*(?:export\s+)?([^=:]*?)\s*[=:][ \t]*/;
const ESCAPES: Partial<Record<string, string>> = { n: '\n', r: '\r', t: '\t' };
const OTHER_VARIABLE = /\$[A-Za-z_{]/;

/** Reads a file as Docker Compose does, telling every line that has to be corrected. */
export function parseDotenv(text: string): Dotenv {
  const lines = text
    .replace(/^\uFEFF/, '')
    .replaceAll('\r\n', '\n')
    .split('\n');
  const values = new Map<string, string>();
  const problems: LineProblem[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = index + 1;
    const content = lines[index] ?? '';
    index += 1;
    if (!content.trim() || content.trimStart().startsWith('#')) continue;
    const entry = ENTRY.exec(content);
    const report = (subject: string, text: string) => problems.push({ line, subject, text });
    if (!entry) {
      report('', 'Falta el =');
      continue;
    }
    const name = entry[1] ?? '';
    const rest = content.slice(entry[0].length);
    const quote = /^["']/.exec(rest)?.[0];
    let value = quote ? '' : rest.replace(/(^|\s+)#.*$/, '').trimEnd();
    if (quote) {
      const quoted = readQuoted(lines, index, rest.slice(1), quote);
      if (!quoted) {
        report(name, 'Comillas sin cerrar');
        continue;
      }
      index = quoted.next;
      value = quoted.value;
      if (!/^\s*(#.*)?$/.test(quoted.after)) {
        report(name, 'Hay texto tras las comillas');
        continue;
      }
    }
    if (!NAME.test(name)) report(name, 'Nombre no válido');
    else if (quote === "'") values.set(name, value.replaceAll("\\'", "'"));
    else if (OTHER_VARIABLE.test(value.replaceAll('$$', ''))) {
      report(name, 'Usa $ de otra variable');
    } else {
      const expanded = value.replaceAll('$$', '$');
      values.set(name, quote ? readEscapes(expanded) : expanded);
    }
  }
  return { values, problems };
}

const PLAIN = /^[^\s"'#$\\=:][^\s"'#$\\]*$/;

/** Written so that Docker Compose and this same reader understand every value. */
export const formatDotenv = (values: Iterable<readonly [string, string]>) =>
  [...values].map(([name, value]) => `${name}=${formatValue(value)}\n`).join('');

function formatValue(value: string) {
  if (!value || PLAIN.test(value)) return value;
  if (!/['\\\r\n]/.test(value)) return `'${value}'`;
  const escaped = value
    .replace(/["\\]/g, '\\$&')
    .replaceAll('$', '$$$$')
    .replaceAll('\r', '\\r')
    .replaceAll('\n', '\\n')
    .replaceAll('\t', '\\t');
  return `"${escaped}"`;
}

const readEscapes = (text: string) =>
  text.replace(/\\([nrt"\\])/g, (_, code: string) => ESCAPES[code] ?? code);

function readQuoted(lines: string[], start: number, first: string, quote: string) {
  let next = start;
  let text = first;
  let end = closingOf(text, quote);
  while (end < 0) {
    if (next >= lines.length) return undefined;
    text += `\n${lines[next]}`;
    next += 1;
    end = closingOf(text, quote);
  }
  return { next, value: text.slice(0, end), after: text.slice(end + 1) };
}

function closingOf(text: string, quote: string) {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '\\') index += 1;
    else if (text[index] === quote) return index;
  }
  return -1;
}
