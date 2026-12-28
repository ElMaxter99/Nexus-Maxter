function deviceName() {
  const agent = navigator.userAgent;
  if (agent.includes('iPhone')) return 'iPhone';
  if (agent.includes('iPad') || (agent.includes('Macintosh') && navigator.maxTouchPoints > 1))
    return 'iPad';
  return agent.includes('Android') ? 'Este móvil' : 'Este ordenador';
}

const name = deviceName();

export const device = {
  name,
  icon: name === 'Este ordenador' ? 'laptop' : 'phone',
} as const;
