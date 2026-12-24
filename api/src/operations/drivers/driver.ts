import type { components, environments, operations } from '../../db/schema';
import type { Outcome, Stage } from '../../domain/stages';
import type { Services } from '../../services';

export type Component = typeof components.$inferSelect;
export type Environment = typeof environments.$inferSelect;
export type Operation = typeof operations.$inferSelect;

export type Task = {
  services: Services;
  component: Component;
  environment: Environment;
  operation: Operation;
};

export type Launch = { externalId: string | null; url: string | null; attempt?: number };

export type Progress = {
  outcome: Outcome;
  stages: Stage[];
  url?: string | null;
  externalId?: string;
  switchRequested?: boolean;
  failure?: string;
};

export type LogLine = { text: string; failed: boolean };

export type Driver = {
  launch(task: Task): Promise<Launch>;
  retry?(task: Task, previous: Operation): Promise<Launch>;
  follow(task: Task): Promise<Progress>;
  log(task: Task, stageId: string | null): Promise<LogLine[] | null>;
  cancel(task: Task): Promise<void>;
};

const LOG_LINES = 300;
const FAILURE = /\b(error|fatal|not ok|failed)\b|exit code [1-9]/i;

export function logLines(texts: string[]): LogLine[] {
  return texts
    .slice(-LOG_LINES)
    .map((text) => ({ text, failed: FAILURE.test(text) && !/\b0 (errors?|failed)\b/i.test(text) }));
}
