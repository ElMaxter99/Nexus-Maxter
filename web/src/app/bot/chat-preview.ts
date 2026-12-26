import { Component, input } from '@angular/core';

@Component({
  selector: 'nx-chat-preview',
  template: `
    <h2>Vista previa</h2>
    <div class="chat-preview">
      <p class="bubble mine">{{ question() }}</p>
      <p class="bubble">{{ answer() }}</p>
    </div>
  `,
})
export class ChatPreview {
  readonly question = input.required<string>();
  readonly answer = input.required<string>();
}
