import { z } from 'zod';
import { defineTemplate, missingFiles } from '../template';
import { checksWorkflow } from '../workflow';

const defineProviderTemplate = (target: 'vercel' | 'render') =>
  defineTemplate({
    id: target,
    version: 1,
    target,
    reads: ['package.json', 'package-lock.json'],
    settings: z.object({}),
    obstacles: (repository) => missingFiles(repository, ['package.json', 'package-lock.json']),
    build: (_, repository) => ({ files: [checksWorkflow(repository)], secrets: [], workflows: {} }),
  });

export const vercelTemplate = defineProviderTemplate('vercel');
export const renderTemplate = defineProviderTemplate('render');
