import { formatDotenv, parseDotenv } from './dotenv';

const read = (text: string) => Object.fromEntries(parseDotenv(text).values);
const problems = (text: string) =>
  parseDotenv(text).problems.map(({ line, subject, text }) => [line, subject, text]);

it('reads what Docker Compose reads', () => {
  const text = `\uFEFF# Un comentario
API_PORT=3303
export LOG_LEVEL = debug   # nivel
CORS_ORIGINS=https://pre.radar.example/#inicio
EMPTY=
ONLY_COMMENT= # nada
PASSWORD='con $ y # y "comillas"'
MESSAGE="uno\\ndos"
PRICE=5$$
YAML_LIKE: valor
KEY="-----BEGIN-----
abc
-----END-----"
AFTER=1
`;
  expect(read(text.replaceAll('\n', '\r\n'))).toEqual({
    API_PORT: '3303',
    LOG_LEVEL: 'debug',
    CORS_ORIGINS: 'https://pre.radar.example/#inicio',
    EMPTY: '',
    ONLY_COMMENT: '',
    PASSWORD: 'con $ y # y "comillas"',
    MESSAGE: 'uno\ndos',
    PRICE: '5$',
    YAML_LIKE: 'valor',
    KEY: '-----BEGIN-----\nabc\n-----END-----',
    AFTER: '1',
  });
});

it('keeps the last value of a repeated variable', () => {
  expect(read('A=1\nA=2')).toEqual({ A: '2' });
});

it('tells every line that has to be corrected', () => {
  const text = `A=1
ORS_API KEY=x
suelta
PUBLIC_URL=https://$HOST/api
B="uno" dos
C="sin cerrar`;
  expect(problems(text)).toEqual([
    [2, 'ORS_API KEY', 'Nombre no válido'],
    [3, '', 'Falta el ='],
    [4, 'PUBLIC_URL', 'Usa $ de otra variable'],
    [5, 'B', 'Hay texto tras las comillas'],
    [6, 'C', 'Comillas sin cerrar'],
  ]);
});

it('reads what it writes', () => {
  const values = new Map([
    ['API_PORT', '3303'],
    ['EMPTY', ''],
    ['URL', 'mongodb://radar:a#b$c@mongo:27017/radar?x=1'],
    ['TEXT', ' con "comillas" y espacios '],
    ['QUOTE', "l'altra $HOME \\n \\"],
    ['KEY', '-----BEGIN-----\nabc$1\r\n\tdef\n-----END-----\n'],
  ]);
  const text = formatDotenv(values);
  expect(parseDotenv(text)).toEqual({ values, problems: [] });
  expect(text).toContain('API_PORT=3303\nEMPTY=\n');
});
