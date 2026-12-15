import { createCannedResponseRequestSchema, renderCannedTemplate } from './canned-responses.schema';

describe('FR-KB-001 / T1.10.2 canned response schemas and template substitution', () => {
  const teamId = '6571a1f2c3d4e5f607182930';

  it('validates shortcuts without spaces and enforces scope/team_id rules', () => {
    const personal = createCannedResponseRequestSchema.parse({
      shortcut: 'Greeting_1',
      title: 'Greeting',
      content: 'Hello {{contact.name}}!',
      scope: 'personal',
    });
    expect(personal.shortcut).toBe('greeting_1');

    expect(
      createCannedResponseRequestSchema.safeParse({
        shortcut: 'has spaces',
        title: 'Bad',
        content: 'Hi',
        scope: 'personal',
      }).success,
    ).toBe(false);

    expect(
      createCannedResponseRequestSchema.safeParse({
        shortcut: 'team_hi',
        title: 'Team hi',
        content: 'Hi',
        scope: 'team',
      }).success,
    ).toBe(false);

    expect(
      createCannedResponseRequestSchema.parse({
        shortcut: 'team_hi',
        title: 'Team hi',
        content: 'Hi',
        scope: 'team',
        team_id: teamId,
      }).team_id,
    ).toBe(teamId);

    expect(
      createCannedResponseRequestSchema.safeParse({
        shortcut: 'global_hi',
        title: 'Global hi',
        content: 'Hi',
        scope: 'global',
        team_id: teamId,
      }).success,
    ).toBe(false);
  });

  it('replaces whitelisted placeholders, leaves unknown untouched, and escapes HTML when requested', () => {
    const template =
      'Hi {{contact.name}} ({{contact.email}}), I am {{agent.name}} handling {{ticket.code}}. Unknown: {{system.secret}} {{__proto__}}';

    const plain = renderCannedTemplate(template, {
      contact: { name: 'An <script>', email: 'an@example.com' },
      agent: { name: 'Linh' },
      ticket: { code: 'KC-000042' },
    });
    expect(plain).toBe(
      'Hi An <script> (an@example.com), I am Linh handling KC-000042. Unknown: {{system.secret}} {{__proto__}}',
    );

    const escaped = renderCannedTemplate(
      'Hello {{contact.name}}!',
      { contact: { name: '<b>"An" & Co</b>' } },
      { escapeHtml: true },
    );
    expect(escaped).toBe('Hello &lt;b&gt;&quot;An&quot; &amp; Co&lt;/b&gt;!');

    // Missing optional values become empty string
    expect(renderCannedTemplate('Hi {{contact.name}}!', {})).toBe('Hi !');
  });
});
