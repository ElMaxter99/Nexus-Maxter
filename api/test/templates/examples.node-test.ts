import { describe, expect, it } from 'vitest';
import { templates } from '../../src/templates';
import { propose } from '../../src/templates/proposal';
import { samples } from './samples';

describe('generated examples', () => {
  it.each(templates)('$id matches its reviewed example', async (template) => {
    const { repository, settings } = samples[template.id as keyof typeof samples];
    const { files, obstacles } = await propose(template, settings, repository);

    expect(obstacles).toEqual([]);
    for (const { path, content } of files) {
      await expect(content).toMatchFileSnapshot(`examples/${template.id}/${path}`);
    }
  });
});
