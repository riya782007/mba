import { z } from 'zod';

export const accountLocale = z.enum(['en-IN', 'hi-IN']);
export const accountTheme = z.enum(['dark', 'light']);
export const accountBootstrapSchema = z.strictObject({
  stepUp: z.boolean().optional(),
});
const timeZone = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
export const accountPatchSchema = z
  .strictObject({
    fullName: z.string().trim().min(1).max(128).nullable().optional(),
    locale: accountLocale.optional(),
    timezone: timeZone.optional(),
    theme: accountTheme.optional(),
  })
  .refine((value) => Object.keys(value).length > 0);
export const organizationSummarySchema = z.object({
  slug: z.string(),
  name: z.string(),
});
export const accountViewSchema = z.object({
  id: z.uuid(),
  email: z.email(),
  fullName: z.string().nullable(),
  locale: accountLocale,
  timezone: z.string(),
  theme: accountTheme,
  memberships: z.array(
    organizationSummarySchema.extend({
      role: z.enum([
        'owner',
        'admin',
        'manager',
        'accountant',
        'member',
        'viewer',
      ]),
      plan: z.string(),
    }),
  ),
  securityEvents: z.array(
    z.object({
      id: z.uuid(),
      type: z.enum([
        'sign_in',
        'step_up',
        'sign_out',
        'global_sign_out',
        'passkey_added',
        'passkey_removed',
        'account_deleted',
      ]),
      createdAt: z.iso.datetime(),
      ip: z.string().nullable(),
      userAgent: z.string().nullable(),
    }),
  ),
});
export type AccountView = z.infer<typeof accountViewSchema>;
export type AccountPatch = z.infer<typeof accountPatchSchema>;
export const passkeyListSchema = z.object({
  passkeys: z.array(
    z.object({
      credentialId: z.string(),
      friendlyName: z.string(),
      createdAt: z.iso.datetime(),
    }),
  ),
});
export type PasskeyList = z.infer<typeof passkeyListSchema>;
// Preserve the browser's WebAuthn extension outputs and optional registration fields.
const binary = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(700000);
export const credentialIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]+$/)
  .max(4096);
export const passkeyRegistrationSchema = z.strictObject({
  credential: z
    .object({
      id: credentialIdSchema,
      rawId: credentialIdSchema,
      type: z.literal('public-key'),
      response: z
        .object({ clientDataJSON: binary, attestationObject: binary })
        .catchall(z.json()),
      clientExtensionResults: z.record(z.string(), z.json()).optional(),
    })
    .catchall(z.json()),
});
export type Registration = z.infer<
  typeof passkeyRegistrationSchema
>['credential'];
