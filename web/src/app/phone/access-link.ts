const CODE = /^[\w-]{22}$/;

export const approvalPath = (code: string) => `/approve#${code}`;

export const approvalLink = (code: string) => `${location.origin}${approvalPath(code)}`;

export const isAccessCode = (code: string | null) => CODE.test(code ?? '');

export function accessCodeIn(text: string) {
  if (!URL.canParse(text)) return null;
  const { origin, pathname, hash } = new URL(text);
  const code = hash.slice(1);
  return origin === location.origin && pathname === '/approve' && isAccessCode(code) ? code : null;
}
