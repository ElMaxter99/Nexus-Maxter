import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Field } from './field';
import { SubmitButton } from './submit-button';

@Component({
  imports: [Field, SubmitButton],
  template: `
    <form (submit)="$event.preventDefault(); submitted.push(code())">
      <nx-field label="Código" kind="code" [(value)]="code" [error]="error()" [disabled]="busy()" />
      <button nxSubmit [busy]="busy()" [disabled]="locked() || code().length < 6">Entrar</button>
    </form>
  `,
})
class CodeForm {
  readonly code = signal('');
  readonly error = signal<string | undefined>(undefined);
  readonly busy = signal(false);
  readonly locked = signal(false);
  readonly submitted: string[] = [];
}

describe('Field with a code', () => {
  async function render() {
    const fixture = TestBed.createComponent(CodeForm);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const form = fixture.componentInstance;
    const box: HTMLInputElement = fixture.nativeElement.querySelector('input');
    const button: HTMLButtonElement = fixture.nativeElement.querySelector('button');
    const type = async (code: string) => {
      box.value = code;
      box.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    return { fixture, form, button, type };
  }

  it('is sent with its last digit, however it is written', async () => {
    const { form, type } = await render();
    await type('12345');
    expect(form.submitted).toEqual([]);
    await type('123456');
    await type('');
    await type('654 321');
    expect(form.submitted).toEqual(['123456', '654321']);
  });

  it('is sent once, until another code is written', async () => {
    const { fixture, form, button, type } = await render();
    await type('123456');
    await type('123456');
    form.busy.set(true);
    await fixture.whenStable();
    form.busy.set(false);
    form.error.set('Código incorrecto');
    await fixture.whenStable();
    await type('12345');
    await type('123456');
    expect(form.submitted).toEqual(['123456']);

    button.click();
    await type('123457');
    expect(form.submitted).toEqual(['123456', '123456', '123457']);
  });

  it('is not sent while the form cannot be', async () => {
    const { form, type } = await render();
    form.locked.set(true);
    await type('123456');
    expect(form.submitted).toEqual([]);
  });
});
