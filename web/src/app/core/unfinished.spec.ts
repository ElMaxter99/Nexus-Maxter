import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Chrome } from '../shell/chrome';
import { Api } from './api';
import { Unfinished } from './unfinished';

describe('Unfinished', () => {
  const router = { url: '/projects' };
  let unfinished: Unfinished;

  beforeEach(() => {
    router.url = '/projects';
    TestBed.configureTestingModule({ providers: [{ provide: Router, useValue: router }] });
    unfinished = TestBed.inject(Unfinished);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });

  function type(value: string) {
    const field = document.createElement('input');
    document.body.append(field);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return field;
  }

  it('keeps what was typed until its page is left', () => {
    expect(unfinished.any()).toBe(false);
    const field = type('Tienda');
    expect(unfinished.any({ leftAlone: true })).toBe(true);
    field.remove();
    expect(unfinished.any()).toBe(false);
  });

  it('ignores a field left empty', () => {
    type('');
    expect(unfinished.any()).toBe(false);
  });

  it('does not take a moved switch for something written', () => {
    type('Tienda').remove();
    const field = type('on');
    expect(unfinished.isWritten()).toBe(true);
    field.type = 'checkbox';
    expect(unfinished.any()).toBe(true);
    expect(unfinished.isWritten()).toBe(false);
  });

  it('keeps a task and an open dialog unless they were left alone', () => {
    TestBed.inject(Chrome).focusedTask.set(true);
    expect(unfinished.any()).toBe(true);
    expect(unfinished.any({ leftAlone: true })).toBe(false);
    TestBed.inject(Chrome).focusedTask.set(false);

    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    expect(unfinished.any()).toBe(true);
  });

  it.each([
    ['/login', false],
    ['/connections', false],
    ['/second-factor', true],
    ['/recover/code', true],
    ['/setup/app', true],
  ])('at %s says %s', (url, expected) => {
    router.url = url;
    expect(unfinished.any()).toBe(expected);
  });

  it('waits for what is being saved', async () => {
    let answer = (_: Response) => {};
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
    const saved = TestBed.inject(Api).post('/projects', {});
    expect(unfinished.any({ leftAlone: true })).toBe(true);
    answer(Response.json({}));
    await saved;
    expect(unfinished.any()).toBe(false);
  });
});
