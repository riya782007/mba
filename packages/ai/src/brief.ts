import { z } from 'zod';

// A summary is plain prose or a key selection, never markup or model instructions.
export const summaryNote = z
  .string()
  .trim()
  .min(1)
  .max(900)
  .refine((s) => !/[<>{}`]|https?:\/\//i.test(s) && !s.startsWith('['))
  .transform((t) => t.replace(/\s+/g, ' '));
export const questionKeys = z.array(z.string().trim().min(1).max(32)).max(3);
