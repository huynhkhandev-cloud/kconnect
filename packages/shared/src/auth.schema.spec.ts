import {
  acceptInviteRequestSchema,
  createTeamRequestSchema,
  createUserRequestSchema,
  deleteTeamQuerySchema,
  forgotPasswordRequestSchema,
  listTeamsQuerySchema,
  listUsersQuerySchema,
  loginRequestSchema,
  logoutRequestSchema,
  refreshRequestSchema,
  replaceTeamMembersRequestSchema,
  resetPasswordRequestSchema,
  updateAvailabilityRequestSchema,
  updateTeamRequestSchema,
  updateUserRequestSchema,
} from './index';

describe('FR-AUTH / FR-USR / FR-TEAM shared Zod contract schemas', () => {
  const validId = '6571a0ee0000000000000001';

  it('validates auth schemas strictly and rejects unknown keys or short passwords', () => {
    expect(loginRequestSchema.parse({ email: '  Agent@Example.com ', password: 'secret' })).toEqual(
      {
        email: 'Agent@Example.com',
        password: 'secret',
      },
    );
    expect(
      loginRequestSchema.safeParse({ email: 'a@b.com', password: 'x', extra: 1 }).success,
    ).toBe(false);

    expect(refreshRequestSchema.safeParse({ refresh_token: 'a'.repeat(32) }).success).toBe(true);
    expect(logoutRequestSchema.safeParse({}).success).toBe(true);
    expect(forgotPasswordRequestSchema.safeParse({ email: 'a@b.com' }).success).toBe(true);

    expect(
      resetPasswordRequestSchema.safeParse({ token: 't'.repeat(32), new_password: 'short' })
        .success,
    ).toBe(false);
    expect(
      resetPasswordRequestSchema.safeParse({
        token: 't'.repeat(32),
        new_password: 'LongEnoughPassword1',
      }).success,
    ).toBe(true);

    expect(
      acceptInviteRequestSchema.safeParse({
        token: 't'.repeat(32),
        password: 'LongEnoughPassword1',
        full_name: 'Linh',
      }).success,
    ).toBe(true);
  });

  it('validates user and team schemas with defaults and strict boundaries', () => {
    expect(
      createUserRequestSchema.safeParse({
        email: 'new@kconnect.test',
        full_name: 'New User',
        role: 'agent',
        team_ids: [validId],
      }).success,
    ).toBe(true);

    expect(updateUserRequestSchema.safeParse({ locale: 'en', skills: ['billing'] }).success).toBe(
      true,
    );
    expect(updateAvailabilityRequestSchema.safeParse({ availability: 'busy' }).success).toBe(true);
    expect(listUsersQuerySchema.parse({ page: '2', limit: '25' })).toMatchObject({
      page: 2,
      limit: 25,
    });

    const parsedTeam = createTeamRequestSchema.parse({ name: 'Support' });
    expect(parsedTeam).toMatchObject({
      name: 'Support',
      assignment_strategy: 'manual',
      no_agent_behavior: 'queue',
      fallback_after_minutes: 10,
      queue_notify_after_minutes: 5,
    });

    expect(updateTeamRequestSchema.safeParse({ is_sticky_assignment: true }).success).toBe(true);
    expect(listTeamsQuerySchema.safeParse({ scope: 'all' }).success).toBe(true);
    expect(deleteTeamQuerySchema.safeParse({ reassign_to_team_id: validId }).success).toBe(true);
    expect(
      replaceTeamMembersRequestSchema.safeParse({
        members: [{ user_id: validId, role: 'lead' }],
      }).success,
    ).toBe(true);
  });
});
