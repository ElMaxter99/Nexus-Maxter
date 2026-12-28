export type RuleKind = 'ciPassed' | 'proAfterPre' | 'noProOnWeekends' | 'noProInHours';
export type Rule = {
  id: string;
  kind: RuleKind;
  enabled: boolean;
  closesAt: string | null;
  opensAt: string | null;
  components: { id: string; name: string }[] | null;
};
export type RuleChange = 'added' | 'saved' | 'removed';

export const ruleNames: Record<RuleKind, string> = {
  ciPassed: 'CI en verde',
  proAfterPre: 'PRO solo tras PRE',
  noProOnWeekends: 'Sin PRO en fin de semana',
  noProInHours: 'Sin PRO a partir de una hora',
};

export const titleOf = ({ kind, closesAt }: Rule) =>
  closesAt ? `Sin PRO a partir de las ${closesAt}` : ruleNames[kind];

export function scopeOf({ components, opensAt }: Rule) {
  const names = components?.map(({ name }) => name).join(', ') || 'Ningún proyecto';
  const scope = components ? names : 'Todos los proyectos';
  return opensAt ? `Hasta las ${opensAt} · ${scope}` : scope;
}
