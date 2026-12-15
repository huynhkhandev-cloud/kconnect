import {
  createWorkspaceInvitationRequestSchema,
  signupRequestSchema,
  switchWorkspaceRequestSchema,
  transferOwnershipRequestSchema,
  workspaceSlugSchema,
} from './workspaces.schema';

describe('S6.2 / S6.4 workspaces.schema validation', () => {
  it('validates workspace slug format and blocks reserved words', () => {
    expect(workspaceSlugSchema.safeParse('acme-support').success).toBe(true);
    expect(workspaceSlugSchema.safeParse('AB').success).toBe(false);
    expect(workspaceSlugSchema.safeParse('acme--co').success).toBe(false);
    expect(workspaceSlugSchema.safeParse('admin').success).toBe(false);
    expect(workspaceSlugSchema.safeParse('webhooks').success).toBe(false);
    expect(workspaceSlugSchema.safeParse('billing').success).toBe(false);
  });

  it('validates signup, invitation, switch-workspace, and ownership transfer DTOs strictly', () => {
    expect(
      signupRequestSchema.safeParse({
        email: 'founder@acme.vn',
        password: 'StrongPassword#2026',
        full_name: 'Minh Nguyen',
        workspace_name: 'Acme Support',
        workspace_slug: 'acme-vn',
      }).success,
    ).toBe(true);

    expect(
      createWorkspaceInvitationRequestSchema.safeParse({
        email: 'agent@acme.vn',
        role: 'agent',
      }).success,
    ).toBe(true);

    expect(
      createWorkspaceInvitationRequestSchema.safeParse({
        email: 'owner@acme.vn',
        role: 'owner',
      }).success,
    ).toBe(false);

    expect(
      switchWorkspaceRequestSchema.safeParse({
        workspace_id: '6571a0ee0000000000000001',
      }).success,
    ).toBe(true);

    expect(
      transferOwnershipRequestSchema.safeParse({
        target_user_id: '6571a0ee0000000000000002',
      }).success,
    ).toBe(true);
  });
});
