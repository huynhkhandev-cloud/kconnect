import { filterAgentsBySkillAndLanguage, normalizeLanguageCode } from './skill-matching.util';

describe('skill-matching.util (S4.2 / FR-RTE-007)', () => {
  const agents = [
    { id: 'a1', skills: ['Billing', 'Refunds'], languages: ['vi-VN', 'en'], locale: 'vi' },
    { id: 'a2', skills: ['technical', 'api'], languages: ['en-US'], locale: 'en' },
    { id: 'a3', skills: ['billing'], languages: [], locale: 'en' },
  ];

  it('normalizes language codes and filters agents by required skills + language', () => {
    expect(normalizeLanguageCode('vi-VN')).toBe('vi');
    expect(normalizeLanguageCode('en_US')).toBe('en');

    // Requires billing + vi -> only a1
    expect(filterAgentsBySkillAndLanguage(agents, ['billing'], 'vi').map((a) => a.id)).toEqual([
      'a1',
    ]);

    // Requires billing + en -> a1 (has en) and a3 (fallback locale en)
    expect(filterAgentsBySkillAndLanguage(agents, ['billing'], 'en-US').map((a) => a.id)).toEqual([
      'a1',
      'a3',
    ]);

    // Requires technical + vi -> none
    expect(filterAgentsBySkillAndLanguage(agents, ['technical'], 'vi')).toEqual([]);

    // No requirements -> all eligible agents
    expect(filterAgentsBySkillAndLanguage(agents, [], null).map((a) => a.id)).toEqual([
      'a1',
      'a2',
      'a3',
    ]);
  });
});
