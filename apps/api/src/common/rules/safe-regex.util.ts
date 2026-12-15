import { CONDITION_REGEX_MAX_LENGTH } from '@kconnect/shared';

export type SafeRegexCheckResult = { safe: true } | { safe: false; reason: string };

const COMPILED_CACHE = new Map<string, RegExp>();
const MAX_CACHE_SIZE = 500;
const MAX_TEST_INPUT_LENGTH = 10_000;

interface GroupFrame {
  hasQuantifierInside: boolean;
  hasAlternation: boolean;
  branchStarts: string[];
  currentBranchStart: string | null;
}

function isQuantifierChar(ch: string): boolean {
  return ch === '*' || ch === '+' || ch === '?';
}

function parseBraceQuantifierEnd(pattern: string, startIndex: number): number | null {
  if (pattern[startIndex] !== '{') return null;
  let i = startIndex + 1;
  let sawDigit = false;
  while (i < pattern.length && pattern[i]! >= '0' && pattern[i]! <= '9') {
    sawDigit = true;
    i++;
  }
  if (!sawDigit) return null;
  if (pattern[i] === ',') {
    i++;
    while (i < pattern.length && pattern[i]! >= '0' && pattern[i]! <= '9') {
      i++;
    }
  }
  if (pattern[i] === '}') {
    return i;
  }
  return null;
}

function checkQuantifiedGroupSafety(frame: GroupFrame): SafeRegexCheckResult {
  if (frame.hasQuantifierInside) {
    return {
      safe: false,
      reason: 'Nested quantifiers are rejected to prevent ReDoS backtracking',
    };
  }
  if (!frame.hasAlternation) {
    return { safe: true };
  }
  const uniqueStarts = new Set(frame.branchStarts);
  const hasWildcardClass = frame.branchStarts.some(
    (s) => s === '.' || s === '\\w' || s === '\\d' || s === '\\s' || s === '[',
  );
  if (uniqueStarts.size < frame.branchStarts.length || hasWildcardClass) {
    return {
      safe: false,
      reason: 'Ambiguous quantified alternation is rejected to prevent ReDoS',
    };
  }
  return { safe: true };
}

/**
 * Static ReDoS safety analyzer (docs/08 §2 & docs/11 §4):
 * - Enforces length <= 200 chars
 * - Rejects backreferences (\1..\9, \k<...>)
 * - Rejects nested quantifiers e.g. (a+)+, (a*)*, ([a-z]+){2,}, (.+)+
 * - Rejects overlapping quantified alternations e.g. (a|a)+, (a|ab)+, (\w|\d)+
 * - Verifies valid JS RegExp syntax
 */
export function isSafeRegexPattern(pattern: string): SafeRegexCheckResult {
  if (typeof pattern !== 'string' || pattern.length === 0) {
    return { safe: false, reason: 'Regex pattern must be a non-empty string' };
  }
  if (pattern.length > CONDITION_REGEX_MAX_LENGTH) {
    return {
      safe: false,
      reason: `Regex pattern exceeds maximum length of ${CONDITION_REGEX_MAX_LENGTH} characters`,
    };
  }

  let inCharClass = false;
  const stack: GroupFrame[] = [];
  let consecutiveQuantifiableWildcards = 0;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;

    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!next) {
        return { safe: false, reason: 'Trailing escape in regex pattern' };
      }
      if (!inCharClass) {
        if ((next >= '1' && next <= '9') || next === 'k') {
          return { safe: false, reason: 'Backreferences are not allowed in rule regexes' };
        }
        const top = stack[stack.length - 1];
        if (top && top.currentBranchStart === null) {
          top.currentBranchStart = `\\${next}`;
        }
      }
      i++;
      continue;
    }

    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
      }
      continue;
    }

    if (ch === '[') {
      inCharClass = true;
      const top = stack[stack.length - 1];
      if (top && top.currentBranchStart === null) {
        top.currentBranchStart = '[';
      }
      continue;
    }

    if (ch === '(') {
      // Reject lookbehind (?<= or (?<!)
      if (
        pattern[i + 1] === '?' &&
        pattern[i + 2] === '<' &&
        (pattern[i + 3] === '=' || pattern[i + 3] === '!')
      ) {
        return { safe: false, reason: 'Lookbehind assertions are not allowed in rule regexes' };
      }
      stack.push({
        hasQuantifierInside: false,
        hasAlternation: false,
        branchStarts: [],
        currentBranchStart: null,
      });
      continue;
    }

    if (ch === '|') {
      const top = stack[stack.length - 1];
      if (top) {
        top.hasAlternation = true;
        top.branchStarts.push(top.currentBranchStart ?? '');
        top.currentBranchStart = null;
      }
      consecutiveQuantifiableWildcards = 0;
      continue;
    }

    if (ch === ')') {
      const frame = stack.pop();
      if (!frame) {
        return { safe: false, reason: 'Unbalanced closing parenthesis' };
      }
      if (frame.hasAlternation) {
        frame.branchStarts.push(frame.currentBranchStart ?? '');
      }

      // Check if this group is followed by a quantifier
      const nextCh = pattern[i + 1];
      const braceEnd = nextCh === '{' ? parseBraceQuantifierEnd(pattern, i + 1) : null;
      const groupQuantified =
        (nextCh !== undefined && (nextCh === '*' || nextCh === '+')) || braceEnd !== null;

      if (groupQuantified) {
        const groupCheck = checkQuantifiedGroupSafety(frame);
        if (!groupCheck.safe) {
          return groupCheck;
        }
      }

      const parent = stack[stack.length - 1];
      if (parent && (frame.hasQuantifierInside || groupQuantified)) {
        parent.hasQuantifierInside = true;
      }
      continue;
    }

    // Track quantifiers on atoms inside groups
    const braceEnd = ch === '{' ? parseBraceQuantifierEnd(pattern, i) : null;
    if (isQuantifierChar(ch) || braceEnd !== null) {
      const isRepeating = ch === '*' || ch === '+' || braceEnd !== null;
      const top = stack[stack.length - 1];
      if (isRepeating && top) {
        top.hasQuantifierInside = true;
      }
      const prev = pattern[i - 1];
      if (isRepeating && (prev === '.' || prev === ']')) {
        consecutiveQuantifiableWildcards += 1;
        if (consecutiveQuantifiableWildcards >= 3) {
          return {
            safe: false,
            reason: 'Too many chained wildcard quantifiers can cause quadratic backtracking',
          };
        }
      }
      if (braceEnd !== null) {
        i = braceEnd;
      }
      continue;
    }

    const top = stack[stack.length - 1];
    if (top && top.currentBranchStart === null) {
      top.currentBranchStart = ch;
    }
  }

  try {
    new RegExp(pattern, 'i');
  } catch (err) {
    return {
      safe: false,
      reason: err instanceof Error ? err.message : 'Invalid regular expression syntax',
    };
  }

  return { safe: true };
}

export function compileSafeRegex(pattern: string, flags = 'i'): RegExp {
  const cacheKey = `${flags}::${pattern}`;
  const cached = COMPILED_CACHE.get(cacheKey);
  if (cached) {
    return cached;
  }

  const check = isSafeRegexPattern(pattern);
  if (!check.safe) {
    throw new Error(check.reason);
  }

  const compiled = new RegExp(pattern, flags);
  if (COMPILED_CACHE.size >= MAX_CACHE_SIZE) {
    const oldest = COMPILED_CACHE.keys().next().value;
    if (oldest !== undefined) {
      COMPILED_CACHE.delete(oldest);
    }
  }
  COMPILED_CACHE.set(cacheKey, compiled);
  return compiled;
}

export function testSafeRegex(pattern: string, input: string, flags = 'i'): boolean {
  const regex = compileSafeRegex(pattern, flags);
  const bounded =
    input.length > MAX_TEST_INPUT_LENGTH ? input.slice(0, MAX_TEST_INPUT_LENGTH) : input;
  return regex.test(bounded);
}
