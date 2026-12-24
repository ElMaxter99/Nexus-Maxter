import { z } from 'zod';

export const branch = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/)
  .refine((name) => !/\.\.|\/\/|\.lock(\/|$)|[/.]$/.test(name));

export const address = z
  .url({ protocol: /^https$/ })
  .refine((value) => /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~/-]*)?$/i.test(value));

export const scriptName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,99}$/);

export const homeDirectory = z
  .string()
  .regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/)
  .refine((path) => !path.split('/').includes('..'));

export const runnerLabel = z.string().regex(/^[A-Za-z0-9._-]{1,100}$/);
