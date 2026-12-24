import { TestBed } from '@angular/core/testing';
import { Passwords } from '../core/password';
import { PasswordFields } from './password-fields';

describe('PasswordFields', () => {
  afterEach(() => vi.useRealTimers());

  it('ignores the lookup of a password that has already changed', async () => {
    vi.useFakeTimers();
    const lookups = new Map<string, (known: boolean) => void>();
    const isKnown = (password: string) =>
      new Promise<boolean>((resolve) => lookups.set(password, resolve));
    TestBed.configureTestingModule({
      providers: [{ provide: Passwords, useValue: { isKnown } }],
    });
    const fixture = TestBed.createComponent(PasswordFields);
    const type = async (password: string) => {
      fixture.componentRef.setInput('password', password);
      fixture.detectChanges();
      await vi.advanceTimersByTimeAsync(500);
    };
    const state = () => fixture.nativeElement.querySelector('li:last-child').textContent;

    await type('una frase larga');
    await type('una frase más larga');
    lookups.get('una frase más larga')?.(false);
    await vi.advanceTimersByTimeAsync(0);
    lookups.get('una frase larga')?.(true);
    await vi.advanceTimersByTimeAsync(0);
    fixture.detectChanges();

    expect(state()).toContain('Cumplido');
  });
});
