export type RuleKind = 'ciPassed' | 'proAfterPre' | 'noProOnWeekends';
export type Rule = {
  id: string;
  kind: RuleKind;
  enabled: boolean;
  components: { id: string; name: string }[] | null;
};
export type RuleChange = 'added' | 'saved' | 'removed';

export const ruleNames: Record<RuleKind, string> = {
  ciPassed: 'CI en verde',
  proAfterPre: 'PRO solo tras PRE',
  noProOnWeekends: 'Sin PRO en fin de semana',
};

export function scopeOf({ components }: Rule) {
  if (!components) return 'Todos los proyectos';
  return components.map(({ name }) => name).join(', ') || 'Ningún proyecto';
}
