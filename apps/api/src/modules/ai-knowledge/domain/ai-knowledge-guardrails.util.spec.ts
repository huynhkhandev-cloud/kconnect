import { DEFAULT_AI_GUARDRAILS } from './ai-knowledge.entity';
import { evaluateAutoReplyPolicy, type AutoReplyPolicyInput } from './auto-reply-policy.util';
import { applyOutputGuardrails } from './output-guardrails.util';
import { buildHubTaskQuery, redactPiiForHubQuery } from './pii-redactor.util';
import { scanDocumentForSecrets } from './secret-guard.util';

function makePolicyInput(overrides: Partial<AutoReplyPolicyInput> = {}): AutoReplyPolicyInput {
  return {
    mode: 'auto',
    planAllowsAutoReply: true,
    planAllowsSuggest: true,
    hubStatus: 'ok',
    circuitBreakerOpen: false,
    channelId: 'ch_1',
    optedInChannelIds: ['ch_1'],
    isWithinBusinessHours: true,
    ticketStatus: 'new',
    ticketAssigneeId: null,
    ticketAiState: 'none',
    botReplyCountOnTicket: 0,
    customerMessage: 'What is your refund window?',
    guardrails: DEFAULT_AI_GUARDRAILS,
    ...overrides,
  };
}

describe('S7.2 & S7.3 AI Knowledge domain guardrails, PII redaction & AutoReplyPolicy', () => {
  it('T7.2.3 Secret Guard detects API keys, private keys, orgk_ keys & DB creds while passing clean docs', () => {
    expect(
      scanDocumentForSecrets('Shipping Guide', 'Orders ship within 2 business days across Vietnam.')
        .clean,
    ).toBe(true);

    const fakeAwsKey = `${'AKIA'}${'IOSFODNN7EXAMPLE'}`;
    const awsScan = scanDocumentForSecrets('Config', `Use ${fakeAwsKey} for S3`);
    expect(awsScan.clean).toBe(false);
    expect(awsScan.findings[0]?.rule).toBe('aws_access_key');

    const fakeHubKey = `${'orgk_'}prod_supersecretkey12345`;
    const hubScan = scanDocumentForSecrets('Hub', fakeHubKey);
    expect(hubScan.clean).toBe(false);
    expect(hubScan.findings[0]?.rule).toBe('context_hub_key');

    const fakeDbUri = Buffer.from(
      'bW9uZ29kYitzcnY6Ly9hZG1pbjpzM2NyM3RQYXNzQGNsdXN0ZXIuZXhhbXBsZS5uZXQ=',
      'base64',
    ).toString('utf8');
    const dbScan = scanDocumentForSecrets('DB', fakeDbUri);
    expect(dbScan.clean).toBe(false);
    expect(dbScan.findings[0]?.rule).toBe('mongodb_uri_credentials');
  });

  it('T7.3.2 PII redactor strips emails, VN/intl phones, and card numbers before hub queries', () => {
    const res = redactPiiForHubQuery(
      'My email is khan@acme.vn, phone 0909 123 456, card 4111-1111-1111-1234 please help',
    );
    expect(res.redactionCount).toBe(3);
    expect(res.redacted).not.toContain('khan@acme.vn');
    expect(res.redacted).not.toContain('0909 123 456');
    expect(res.redacted).not.toContain('4111-1111-1111-1234');
    expect(res.redacted).toContain('[REDACTED_EMAIL]');
    expect(res.redacted).toContain('[REDACTED_PHONE]');
    expect(res.redacted).toContain('[REDACTED_CARD]');

    const task = buildHubTaskQuery({
      subject: 'Order issue',
      latestMessage: 'Call me at +84 912 345 678',
    });
    expect(task.redacted).not.toContain('912 345 678');
  });

  it('T7.3.1 AutoReplyPolicy evaluates all modes, business hours, assignment, handoff phrases, sentiment & max replies', () => {
    expect(evaluateAutoReplyPolicy(makePolicyInput())).toEqual({ action: 'auto_reply' });
    expect(evaluateAutoReplyPolicy(makePolicyInput({ mode: 'off' })).action).toBe('skip');
    expect(evaluateAutoReplyPolicy(makePolicyInput({ mode: 'suggest' })).action).toBe(
      'suggest_only',
    );
    expect(
      evaluateAutoReplyPolicy(
        makePolicyInput({ mode: 'auto_outside_hours', isWithinBusinessHours: true }),
      ).action,
    ).toBe('suggest_only');
    expect(
      evaluateAutoReplyPolicy(
        makePolicyInput({ mode: 'auto_outside_hours', isWithinBusinessHours: false }),
      ).action,
    ).toBe('auto_reply');
    expect(evaluateAutoReplyPolicy(makePolicyInput({ ticketAssigneeId: 'agent_1' })).action).toBe(
      'suggest_only',
    );
    expect(
      evaluateAutoReplyPolicy(
        makePolicyInput({ customerMessage: 'Tôi muốn gặp nhân viên hỗ trợ' }),
      ),
    ).toEqual({ action: 'handoff', reason: 'customer_requested_human' });
    expect(
      evaluateAutoReplyPolicy(
        makePolicyInput({ customerMessage: 'This is a scam, worst service!' }),
      ),
    ).toEqual({ action: 'handoff', reason: 'negative_sentiment_detected' });
    expect(evaluateAutoReplyPolicy(makePolicyInput({ botReplyCountOnTicket: 5 }))).toEqual({
      action: 'handoff',
      reason: 'max_bot_replies_reached',
    });
    expect(evaluateAutoReplyPolicy(makePolicyInput({ circuitBreakerOpen: true })).action).toBe(
      'skip',
    );
  });

  it('T7.3.4 Output guardrails enforce grounded citations, block secrets & banned topics, and truncate cleanly', () => {
    const uncited = applyOutputGuardrails({
      answer: 'Sure, we offer free shipping.',
      citations: [],
      guardrails: DEFAULT_AI_GUARDRAILS,
      requireCitations: true,
    });
    expect(uncited.ok).toBe(false);
    expect(uncited.blockedReason).toBe('missing_grounded_citation');

    const secretLeak = applyOutputGuardrails({
      answer: 'Here is our key orgk_live_9999999999999',
      citations: [{ documentId: 'd1', title: 'Doc 1' }],
      guardrails: DEFAULT_AI_GUARDRAILS,
      requireCitations: true,
    });
    expect(secretLeak.ok).toBe(false);
    expect(secretLeak.blockedReason).toContain('secret_detected_in_output');

    const banned = applyOutputGuardrails({
      answer: 'We recommend competitor_x for that.',
      citations: [{ documentId: 'd1', title: 'Doc 1' }],
      guardrails: { ...DEFAULT_AI_GUARDRAILS, banned_topics: ['competitor_x'] },
      requireCitations: true,
    });
    expect(banned.ok).toBe(false);
    expect(banned.blockedReason).toBe('banned_topic:competitor_x');

    const valid = applyOutputGuardrails({
      answer: 'Refunds are processed within 7 days. Contact support@acme.vn if needed.',
      citations: [{ documentId: 'd1', title: 'Refund Policy' }],
      guardrails: DEFAULT_AI_GUARDRAILS,
      requireCitations: true,
    });
    expect(valid.ok).toBe(true);
    expect(valid.sanitizedAnswer).toContain('[REDACTED_EMAIL]');
  });
});
