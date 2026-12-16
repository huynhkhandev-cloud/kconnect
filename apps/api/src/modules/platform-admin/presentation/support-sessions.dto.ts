import { z } from 'zod';
import { reasonBody } from './platform.dto';

export const extendSupportBody = reasonBody.extend({ confirm_elevation: z.boolean().optional() });
export const startSupportBody = extendSupportBody.extend({
  mode: z.enum(['read_only', 'elevated']).default('read_only'),
  ticket_ref: z.string().trim().min(1).max(128).optional(),
});
