import { z } from 'zod';
import { id } from './platform.dto';
export const supportPolicyBody = z
  .strictObject({
    notify_owner_on_support_access: z.boolean().nullable().optional(),
    support_access_requires_approval: z.boolean().optional(),
    allow_support_to_reply: z.boolean().optional(),
    approve_actor_id: id.nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0);
