import { z } from 'zod';
export const waitSchema = z
  .object({
    route: z.string().min(1).optional(),
    selector: z.string().min(1).optional(),
    text: z.string().min(1).optional(),
    hidden: z.boolean().optional(),
    timeoutMs: z.number().int().min(1).max(60000).optional(),
  })
  .refine(
    (x) => !x.hidden || Boolean(x.route || x.selector || x.text),
    'A hidden condition needs route, selector or text',
  );
