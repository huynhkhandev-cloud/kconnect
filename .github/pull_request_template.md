## Summary

<!-- Describe what changed and why. -->

## Requirement IDs

<!-- e.g. Refs: FR-AUTH-001, NFR-MNT-005 -->

## Verification Checklist

- [ ] Meets acceptance criteria of the referenced requirement IDs
- [ ] Unit/integration tests added (≥ 80% line coverage on touched modules)
- [ ] Inputs validated with strict Zod schemas; permissions enforced and tested (allowed & denied)
- [ ] No hardcoded secrets, no PII in logs, no `console.log`
- [ ] Relevant docs updated (`docs/05-data-model.md`, `docs/06-api-reference.md`, etc.)
- [ ] `npm run format:check`, `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` pass
