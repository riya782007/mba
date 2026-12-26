import { z } from 'zod';

// A shop's staff: who works there, with which role, and open invitations.
export const staffRole = z.enum([
  'admin',
  'manager',
  'accountant',
  'member',
  'viewer',
]);
export type StaffRole = z.infer<typeof staffRole>;

const email = z.string().trim().toLowerCase().email().max(254);

export const teamCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('view') }),
  z.strictObject({ action: z.literal('invite'), email, role: staffRole }),
  z.strictObject({ action: z.literal('revoke'), id: z.uuid() }),
  z.strictObject({
    action: z.literal('role'),
    user: z.uuid(),
    role: staffRole,
  }),
  z.strictObject({ action: z.literal('remove'), user: z.uuid() }),
]);
export type TeamCommand = z.infer<typeof teamCommand>;

export const inviteCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('accept'), id: z.uuid() }),
]);
export type InviteCommand = z.infer<typeof inviteCommand>;
