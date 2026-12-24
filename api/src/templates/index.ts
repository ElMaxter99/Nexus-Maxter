import { mobileTemplate } from './catalog/mobile';
import { npmTemplate } from './catalog/npm';
import { renderTemplate, vercelTemplate } from './catalog/provider';
import { serverTemplate } from './catalog/server';

export const templates = [
  serverTemplate,
  vercelTemplate,
  renderTemplate,
  mobileTemplate,
  npmTemplate,
];

export const findTemplate = (id: string) => templates.find((template) => template.id === id);
