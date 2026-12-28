import { computed, Injectable, signal } from '@angular/core';
import type { Session } from './session';

const PAGE = 'nexus.copy/';
const OWNER = 'nexus.copy.owner';
const OFF = 'nexus.copy.off';
const DAY = 86_400_000;
const LASTS = 7 * DAY;
const MAX_CHARACTERS = 2_000_000;

type Owner = { username: string; seenAt: number };
export type Copy = { savedAt: Date; value: unknown };

const readable = [
  /^\/(projects|schedules|rules|libraries)$/,
  /^\/projects\/[^/?]+(\/history)?$/,
  /^\/schedules\/(?!targets$)[^/?]+$/,
  /^\/components\/[^/?]+(\/(pending|operations|version|dependents|history(\/[^?]+)?)(\?.*)?)?$/,
];

/** Logs, connections and accounts never stay on the device. */
export const isCopied = (path: string) => readable.some((pattern) => pattern.test(path));

/** What was last seen, kept on the device to be read without a connection. */
@Injectable({ providedIn: 'root' })
export class Copies {
  private readonly changes = signal(0);
  private readonly state = signal(read(OFF) === null);
  readonly enabled = this.state.asReadonly();

  readonly summary = computed(() => {
    this.changes();
    const pages = this.pages();
    if (pages.length === 0) return undefined;
    return {
      savedAt: new Date(Math.max(...pages.map(({ savedAt }) => savedAt))),
      size: pages.reduce((total, { size }) => total + size, 0),
    };
  });

  owner(): string | undefined {
    return this.readOwner()?.username;
  }

  expired() {
    const owner = this.readOwner();
    if (!owner) return false;
    const age = Date.now() - owner.seenAt;
    return age > LASTS || age < -DAY;
  }

  keepFor({ stage, user }: Session) {
    if (!this.enabled() || stage !== 'active' || user.role !== 'user') return this.clear();
    if (this.owner() !== user.username || this.expired()) this.clear();
    this.writeOwner(user.username);
  }

  /** An answer that arrives after its session is over is not kept. */
  save(path: string, value: unknown, owner: string | undefined) {
    if (!owner || !isCopied(path) || this.owner() !== owner) return;
    const text = `${Date.now()} ${JSON.stringify(value)}`;
    this.makeRoom(text.length, PAGE + path);
    if (!write(PAGE + path, text)) localStorage.removeItem(PAGE + path);
    this.writeOwner(owner);
    this.changed();
  }

  find(path: string): Copy | undefined {
    if (!this.owner()) return undefined;
    if (this.expired()) {
      this.empty();
      return undefined;
    }
    const text = read(PAGE + path);
    if (!text) return undefined;
    return { savedAt: new Date(savedAt(text)), value: JSON.parse(text.slice(text.indexOf(' '))) };
  }

  empty() {
    for (const { key } of this.pages()) localStorage.removeItem(key);
    this.changed();
  }

  clear() {
    this.empty();
    remove(OWNER);
  }

  enable(session: Session) {
    remove(OFF);
    this.state.set(true);
    this.keepFor(session);
  }

  disable() {
    write(OFF, 'true');
    this.state.set(false);
    this.clear();
  }

  private makeRoom(needed: number, key: string) {
    const pages = this.pages()
      .filter((page) => page.key !== key)
      .sort((one, other) => one.savedAt - other.savedAt);
    let total = pages.reduce((sum, { size }) => sum + size, needed);
    for (const page of pages) {
      if (total <= MAX_CHARACTERS) return;
      localStorage.removeItem(page.key);
      total -= page.size;
    }
  }

  private pages() {
    try {
      return Object.keys(localStorage)
        .filter((key) => key.startsWith(PAGE))
        .map((key) => {
          const text = localStorage.getItem(key) ?? '';
          return { key, savedAt: savedAt(text), size: text.length };
        });
    } catch {
      return [];
    }
  }

  private readOwner(): Owner | undefined {
    const text = read(OWNER);
    return text ? JSON.parse(text) : undefined;
  }

  private writeOwner(username: string) {
    write(OWNER, JSON.stringify({ username, seenAt: Date.now() } satisfies Owner));
  }

  private changed() {
    this.changes.update((count) => count + 1);
  }
}

const savedAt = (text: string) => Number(text.slice(0, text.indexOf(' ')));

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function remove(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    return;
  }
}
