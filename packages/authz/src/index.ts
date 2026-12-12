type Actor = { platformAdmin: boolean; role?: string };
type Action = 'console' | 'checkout' | 'access';
export function can(actor: Actor, action: Action) {
  if (actor.platformAdmin) return true;
  if (action === 'access')
    return [
      'owner',
      'admin',
      'manager',
      'accountant',
      'member',
      'viewer',
    ].includes(actor.role ?? '');
  return action === 'checkout' && actor.role === 'owner';
}
export function assertCan(actor: Actor, action: Action) {
  if (!can(actor, action)) throw new Error('FORBIDDEN');
}
