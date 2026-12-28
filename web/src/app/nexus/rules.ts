export type NexusRules = {
  avoidWeekends: boolean;
  avoidHours: boolean;
  closesAt: string;
  opensAt: string;
};
export type RuleBreak = 'weekend' | 'hours';

export const RULES_PATH = '/admin/nexus/rules';

export const breakNames: Record<RuleBreak, string> = {
  weekend: 'Fin de semana',
  hours: 'Fuera de horario',
};

export const ruleSummary = ({ avoidWeekends, avoidHours, closesAt, opensAt }: NexusRules) =>
  [
    ...(avoidWeekends ? ['Fin de semana'] : []),
    ...(avoidHours ? [`De ${closesAt} a ${opensAt}`] : []),
  ].join(' · ') || 'Sin reglas';

/** What the rules leave, told as one more condition. */
export const allowedTimes = ({ avoidWeekends, avoidHours, closesAt, opensAt }: NexusRules) => [
  ...(avoidWeekends ? ['Entre semana'] : []),
  ...(avoidHours ? [`De ${opensAt} a ${closesAt}`] : []),
];
