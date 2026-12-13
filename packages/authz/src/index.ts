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

export const billingActions = [
  'sell',
  'estimate',
  'hold',
  'convert',
  'confirm',
  'dispatch',
  'discount',
  'override',
  'credit',
  'receive',
  'refund',
  'return',
  'void',
  'history',
  'export',
  'settings',
  'openReturn',
  'writeOff',
] as const;
export type BillingAction = (typeof billingActions)[number];
export function canBill(
  role: string,
  grants: readonly string[],
  action: BillingAction,
) {
  return (
    role === 'owner' ||
    (['admin', 'accountant', 'manager', 'member', 'viewer'].includes(role) &&
      !['settings', 'openReturn', 'writeOff'].includes(action) &&
      grants.includes(action))
  );
}
