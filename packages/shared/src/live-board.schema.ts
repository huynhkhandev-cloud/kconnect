import { z } from 'zod';
import { isoDateTimeSchema, objectIdSchema } from './common.schema';
import { userAvailabilitySchema, slaStatusSchema } from './enums.constants';
import { ticketResponseSchema } from './tickets.schema';

export const liveBoardQuerySchema = z
  .object({
    view: z.enum(['active', 'queue', 'at_risk', 'breached']).default('active'),
    page: z.coerce.number().int().min(1).max(1000000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .strict();

export const liveAssignmentSchema = z
  .object({
    assignee_id: objectIdSchema,
    expected_version: z.number().int().nonnegative(),
  })
  .strict();

const count = z.number().int().nonnegative();
const liveTicketSchema = ticketResponseSchema
  .pick({
    id: true,
    code: true,
    subject: true,
    channel_type: true,
    priority: true,
    status: true,
    assignee_id: true,
    version: true,
    last_message_at: true,
    queued_at: true,
    created_at: true,
  })
  .extend({ sla_status: slaStatusSchema, due_at: isoDateTimeSchema.nullable() })
  .strict();

export const liveBoardSchema = z
  .object({
    totals: z.object({ active: count, queue: count, at_risk: count, breached: count }).strict(),
    tickets: z.array(liveTicketSchema),
    agents: z.array(
      z
        .object({
          id: objectIdSchema,
          full_name: z.string(),
          availability: userAvailabilitySchema,
          max_concurrent_tickets: count,
          open_ticket_count: count,
        })
        .strict(),
    ),
  })
  .strict();

export type LiveBoardQuery = z.infer<typeof liveBoardQuerySchema>;
export type LiveAssignment = z.infer<typeof liveAssignmentSchema>;
export type LiveBoard = z.infer<typeof liveBoardSchema>;
export type LiveTicket = z.infer<typeof liveTicketSchema>;
