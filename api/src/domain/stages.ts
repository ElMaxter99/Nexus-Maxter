export type StageStatus = 'waiting' | 'running' | 'succeeded' | 'failed' | 'skipped';

export type Step = {
  name: string;
  status: StageStatus;
  startedAt: string | null;
  finishedAt: string | null;
};

export type Stage = Step & { id: string; steps: Step[] };

export type Outcome = 'running' | 'succeeded' | 'failed' | 'cancelled';

export function planStages(names: readonly string[]): Stage[] {
  return names.map((name) => ({
    id: name,
    name,
    status: 'waiting',
    startedAt: null,
    finishedAt: null,
    steps: [],
  }));
}

export function moveTo(stages: Stage[], current: string, outcome: Outcome, now: Date): Stage[] {
  const position = stages.findIndex(({ id }) => id === current);
  const time = now.toISOString();
  return stages.map((stage, index) => {
    if (index > position) return stage;
    const startedAt = stage.startedAt ?? time;
    if (index < position || outcome === 'succeeded') {
      return { ...stage, status: 'succeeded', startedAt, finishedAt: stage.finishedAt ?? time };
    }
    if (outcome === 'running') return { ...stage, status: 'running', startedAt };
    const status = outcome === 'failed' ? 'failed' : 'skipped';
    return { ...stage, status, startedAt, finishedAt: time };
  });
}
