export interface SkillCandidateAgent {
  id: string;
  skills: readonly string[];
  languages: readonly string[];
  locale: string;
}

export function normalizeSkillToken(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeLanguageCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return normalized.length >= 2 ? normalized : null;
}

/**
 * Filters eligible agents by required skills (ALL required) and optional language match.
 */
export function filterAgentsBySkillAndLanguage<T extends SkillCandidateAgent>(
  agents: readonly T[],
  requiredSkills: readonly string[],
  requiredLanguage: string | null | undefined,
): T[] {
  const normalizedSkills = Array.from(
    new Set(requiredSkills.map(normalizeSkillToken).filter((s) => s.length > 0)),
  );
  const normalizedLang = normalizeLanguageCode(requiredLanguage);

  if (normalizedSkills.length === 0 && !normalizedLang) {
    return [...agents];
  }

  return agents.filter((agent) => {
    if (normalizedSkills.length > 0) {
      const agentSkills = new Set(agent.skills.map(normalizeSkillToken));
      const hasAllSkills = normalizedSkills.every((skill) => agentSkills.has(skill));
      if (!hasAllSkills) return false;
    }

    if (normalizedLang) {
      const agentLangs = new Set(
        agent.languages.map((l) => normalizeLanguageCode(l)).filter((l): l is string => l !== null),
      );
      if (agentLangs.size === 0) {
        const fallbackLocale = normalizeLanguageCode(agent.locale);
        if (fallbackLocale !== normalizedLang) return false;
      } else if (!agentLangs.has(normalizedLang)) {
        return false;
      }
    }

    return true;
  });
}
