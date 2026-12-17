import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type {
  CampaignChannel,
  CampaignWebhookEventRequest,
  CreateCampaignRequest,
  CreateMessageTemplateRequest,
  CreateSendingDomainRequest,
  CreateSuppressionRequest,
} from '@kconnect/shared';
import type { AuthenticatedUser } from '../../../common/auth/auth-user.types';
import {
  ENTITLEMENT_SERVICE,
  type EntitlementServicePort,
} from '../../../common/billing/entitlement.port';
import { AppConfigService } from '../../../common/config/app-config.service';
import { AppError } from '../../../common/errors/app-error.util';
import {
  DOMAIN_EVENTS,
  type AuditRecordEvent,
} from '../../../common/events/domain-events.constants';
import { TenantContext } from '../../../common/tenancy/tenant-context.util';
import { CDP_REPOSITORY, CdpService, type CdpCustomerEntity, type CdpRepository } from '../../cdp';
import { CAMPAIGN_MAIL_PROVIDER, type CampaignMailProvider } from '../domain/campaign-mail.port';
import {
  compileEmailBlocks,
  extractTemplateVariables,
  renderCampaignContent,
  sanitizeCampaignHtml,
} from '../domain/campaign-template.util';
import type {
  CampaignEntity,
  CampaignRecipientEntity,
  MessageTemplateEntity,
  SendingDomainEntity,
  SuppressionEntryEntity,
} from '../domain/campaigns.entity';
import { CAMPAIGNS_REPOSITORY, type CampaignsRepository } from '../domain/campaigns.repository';
import { signUnsubscribeToken, verifyUnsubscribeToken } from '../domain/unsubscribe-token.util';

const UNIT_COST_VND: Record<CampaignChannel, number> = {
  email: 15,
  zalo_zns: 250,
  zalo_oa: 55,
  facebook_messenger: 180,
};

function mapChannelToConsentChannel(
  channel: CampaignChannel,
): 'email' | 'zalo_oa' | 'facebook_page' {
  if (channel === 'email') return 'email';
  if (channel === 'facebook_messenger') return 'facebook_page';
  return 'zalo_oa';
}

function mapChannelToMeterBucket(channel: CampaignChannel): string {
  if (channel === 'email') return 'campaign_emails';
  if (channel === 'facebook_messenger') return 'campaign_facebook';
  return 'campaign_zalo';
}

function extractRecipientAddress(
  customer: CdpCustomerEntity,
  channel: CampaignChannel,
): string | null {
  if (channel === 'email') {
    const email = customer.attributes.email;
    return typeof email === 'string' && email.includes('@') ? email.toLowerCase().trim() : null;
  }
  if (channel === 'zalo_zns' || channel === 'zalo_oa') {
    const phone = customer.attributes.phone ?? customer.attributes.phone_number;
    return typeof phone === 'string' && phone.trim().length >= 9 ? phone.trim() : null;
  }
  const psid = customer.attributes.facebook_psid;
  return typeof psid === 'string' && psid.trim().length > 0 ? psid.trim() : null;
}

export interface CampaignPreflightReport {
  campaign_id: string;
  channel: CampaignChannel;
  targeted: number;
  eligible: number;
  skipped_no_consent: number;
  skipped_suppressed: number;
  skipped_no_address: number;
  estimated_cost_vnd: number;
  warnings: string[];
}

@Injectable()
export class CampaignsService {
  constructor(
    @Inject(CAMPAIGNS_REPOSITORY)
    private readonly repo: CampaignsRepository,
    @Inject(CAMPAIGN_MAIL_PROVIDER)
    private readonly mailProvider: CampaignMailProvider,
    @Inject(CDP_REPOSITORY)
    private readonly cdpRepo: CdpRepository,
    private readonly cdpService: CdpService,
    private readonly config: AppConfigService,
    private readonly events: EventEmitter2,
    @Optional()
    @Inject(ENTITLEMENT_SERVICE)
    private readonly entitlements?: EntitlementServicePort,
  ) {}

  private requireWorkspaceId(): string {
    return TenantContext.requireWorkspaceId();
  }

  private getUnsubscribeSecret(): string {
    return this.config.get('JWT_ACCESS_SECRET');
  }

  // ---- Templates (S10.1) ----

  async listTemplates(): Promise<MessageTemplateEntity[]> {
    return this.repo.listTemplates(this.requireWorkspaceId());
  }

  async createTemplate(
    actor: AuthenticatedUser,
    input: CreateMessageTemplateRequest,
  ): Promise<MessageTemplateEntity> {
    const workspaceId = this.requireWorkspaceId();

    let html = input.html ? sanitizeCampaignHtml(input.html) : '';
    let text = input.text ?? '';
    let warnings: string[] = [];

    if (input.channel === 'email' && input.blocks && input.blocks.length > 0) {
      const compiled = compileEmailBlocks({
        subject: input.subject ?? input.name,
        preheader: input.preheader,
        blocks: input.blocks,
      });
      html = compiled.html;
      text = compiled.text;
      warnings = compiled.warnings;
    }

    const detectedVars = extractTemplateVariables(`${input.subject ?? ''} ${html} ${text}`);
    const variables = Array.from(new Set([...input.variables, ...detectedVars]));

    return this.repo.createTemplate({
      workspaceId,
      channel: input.channel,
      name: input.name,
      subject: input.subject ?? null,
      preheader: input.preheader ?? null,
      blocks: input.blocks ?? [],
      html,
      text,
      externalTemplateId: input.external_template_id ?? null,
      variables,
      warnings,
      createdBy: actor.id,
    });
  }

  // ---- Sending Domains (S10.2) ----

  async listSendingDomains(): Promise<SendingDomainEntity[]> {
    return this.repo.listSendingDomains(this.requireWorkspaceId());
  }

  async createSendingDomain(input: CreateSendingDomainRequest): Promise<SendingDomainEntity> {
    const workspaceId = this.requireWorkspaceId();
    if (this.entitlements) {
      await this.entitlements.assertWithinLimit('sending_domains', { delta: 1, workspaceId });
    }
    const token = randomBytes(8).toString('hex');
    return this.repo.createSendingDomain({
      workspaceId,
      domain: input.domain,
      dnsRecords: [
        { type: 'TXT', host: input.domain, value: 'v=spf1 include:spf.kconnect.vn ~all' },
        {
          type: 'CNAME',
          host: `kc1._domainkey.${input.domain}`,
          value: `dkim.${token}.kconnect.vn`,
        },
        { type: 'TXT', host: `_dmarc.${input.domain}`, value: 'v=DMARC1; p=quarantine;' },
      ],
    });
  }

  async verifySendingDomain(id: string): Promise<SendingDomainEntity> {
    const updated = await this.repo.verifySendingDomain(this.requireWorkspaceId(), id);
    if (!updated) {
      throw new AppError('not_found', 'Sending domain not found');
    }
    return updated;
  }

  // ---- Suppressions (S10.7) ----

  async listSuppressions(channel?: CampaignChannel): Promise<SuppressionEntryEntity[]> {
    return this.repo.listSuppressions(this.requireWorkspaceId(), channel);
  }

  async addSuppression(input: CreateSuppressionRequest): Promise<SuppressionEntryEntity> {
    return this.repo.upsertSuppression({
      workspaceId: this.requireWorkspaceId(),
      channel: input.channel,
      address: input.address,
      reason: input.reason,
    });
  }

  // ---- Campaigns, Preflight & Sending Engine (S10.3–S10.6) ----

  async listCampaigns(): Promise<CampaignEntity[]> {
    return this.repo.listCampaigns(this.requireWorkspaceId());
  }

  async createCampaign(
    actor: AuthenticatedUser,
    input: CreateCampaignRequest,
  ): Promise<CampaignEntity> {
    const workspaceId = this.requireWorkspaceId();
    const template = await this.repo.findTemplateById(workspaceId, input.template_id);
    if (!template) {
      throw new AppError('not_found', 'Message template not found');
    }

    return this.repo.createCampaign({
      workspaceId,
      name: input.name,
      objective: input.objective ?? null,
      channel: input.channel,
      templateId: input.template_id,
      segmentId: input.segment_id,
      sendingDomainId: input.sending_domain_id ?? null,
      scheduledAt: input.scheduled_at ? new Date(input.scheduled_at) : null,
      timezone: input.timezone,
      isOtp: input.is_otp,
      createdBy: actor.id,
    });
  }

  async preflightCampaign(campaignId: string): Promise<CampaignPreflightReport> {
    const workspaceId = this.requireWorkspaceId();
    const campaign = await this.repo.findCampaignById(workspaceId, campaignId);
    if (!campaign) {
      throw new AppError('not_found', 'Campaign not found');
    }

    const preview = await this.cdpService.previewSegment(campaign.segmentId);
    const consentChannel = mapChannelToConsentChannel(campaign.channel);

    let eligible = 0;
    let skippedNoConsent = 0;
    let skippedSuppressed = 0;
    let skippedNoAddress = 0;
    const warnings: string[] = [];

    if (campaign.channel === 'email' && campaign.sendingDomainId) {
      const dom = await this.repo.findSendingDomainById(workspaceId, campaign.sendingDomainId);
      if (dom && !dom.verified) {
        warnings.push(`Sending domain ${dom.domain} is not verified yet.`);
      }
    }

    for (const customer of preview.sample) {
      const address = extractRecipientAddress(customer, campaign.channel);
      if (!address) {
        skippedNoAddress += 1;
        continue;
      }
      const suppressed = await this.repo.isSuppressed(workspaceId, campaign.channel, address);
      if (suppressed) {
        skippedSuppressed += 1;
        continue;
      }
      const consents = await this.cdpRepo.listConsentsByCustomer(workspaceId, customer.id);
      const optedIn = consents.some(
        (c) => c.channel === consentChannel && c.purpose === 'marketing' && c.status === 'opted_in',
      );
      if (!optedIn) {
        skippedNoConsent += 1;
        continue;
      }
      eligible += 1;
    }

    return {
      campaign_id: campaign.id,
      channel: campaign.channel,
      targeted: preview.count,
      eligible,
      skipped_no_consent: skippedNoConsent,
      skipped_suppressed: skippedSuppressed,
      skipped_no_address: skippedNoAddress,
      estimated_cost_vnd: eligible * UNIT_COST_VND[campaign.channel],
      warnings,
    };
  }

  async sendCampaign(actor: AuthenticatedUser, campaignId: string): Promise<CampaignEntity> {
    const workspaceId = this.requireWorkspaceId();
    const campaign = await this.repo.findCampaignById(workspaceId, campaignId);
    if (!campaign) {
      throw new AppError('not_found', 'Campaign not found');
    }
    if (campaign.status === 'cancelled' || campaign.status === 'completed') {
      throw new AppError('business_rule_violated', `Campaign is already ${campaign.status}`);
    }

    const template = await this.repo.findTemplateById(workspaceId, campaign.templateId);
    if (!template) {
      throw new AppError('not_found', 'Campaign template not found');
    }

    let senderFrom = 'campaigns@mail.kconnect.vn';
    if (campaign.channel === 'email' && campaign.sendingDomainId) {
      const dom = await this.repo.findSendingDomainById(workspaceId, campaign.sendingDomainId);
      if (dom?.verified) {
        senderFrom = `hello@${dom.domain}`;
      }
    }

    await this.repo.updateCampaign(workspaceId, campaign.id, {
      status: 'sending',
      startedAt: new Date(),
    });

    const preview = await this.cdpService.previewSegment(campaign.segmentId);
    const consentChannel = mapChannelToConsentChannel(campaign.channel);
    const meterBucket = mapChannelToMeterBucket(campaign.channel);
    const dashboardUrl = this.config.get('DASHBOARD_URL').replace(/\/+$/, '');
    const totals = { ...campaign.totals, targeted: preview.count };

    for (const customer of preview.sample) {
      const address = extractRecipientAddress(customer, campaign.channel);
      if (!address) {
        totals.skipped += 1;
        await this.repo.upsertRecipientIdempotent({
          workspaceId,
          campaignId: campaign.id,
          customerId: customer.id,
          stepIndex: 0,
          channel: campaign.channel,
          address: 'missing',
          status: 'skipped_no_address',
        });
        continue;
      }

      const suppressed = await this.repo.isSuppressed(workspaceId, campaign.channel, address);
      if (suppressed) {
        totals.skipped += 1;
        await this.repo.upsertRecipientIdempotent({
          workspaceId,
          campaignId: campaign.id,
          customerId: customer.id,
          stepIndex: 0,
          channel: campaign.channel,
          address,
          status: 'skipped_suppressed',
        });
        continue;
      }

      const consents = await this.cdpRepo.listConsentsByCustomer(workspaceId, customer.id);
      const optedIn = consents.some(
        (c) => c.channel === consentChannel && c.purpose === 'marketing' && c.status === 'opted_in',
      );
      if (!optedIn) {
        totals.skipped += 1;
        await this.repo.upsertRecipientIdempotent({
          workspaceId,
          campaignId: campaign.id,
          customerId: customer.id,
          stepIndex: 0,
          channel: campaign.channel,
          address,
          status: 'skipped_no_consent',
        });
        continue;
      }

      totals.eligible += 1;

      if (this.entitlements) {
        await this.entitlements.consume(meterBucket, 1, {
          workspaceId,
          idempotencyKey: `cmp_send:${campaign.id}:${customer.id}`,
          refType: 'campaign_recipient',
          refId: campaign.id,
        });
      }

      const unsubToken = signUnsubscribeToken(
        {
          workspaceId,
          customerId: customer.id,
          channel: campaign.channel,
          address,
          campaignId: campaign.id,
        },
        this.getUnsubscribeSecret(),
      );
      const unsubUrl = `${dashboardUrl}/api/v1/u/${unsubToken}`;

      let providerMessageId = `${campaign.channel}_${randomBytes(8).toString('hex')}`;
      if (campaign.channel === 'email') {
        const subject = renderCampaignContent(
          template.subject ?? campaign.name,
          customer.attributes,
          unsubUrl,
        );
        const html = renderCampaignContent(template.html, customer.attributes, unsubUrl);
        const text = renderCampaignContent(template.text, customer.attributes, unsubUrl);
        const sent = await this.mailProvider.sendBulkEmail({
          from: senderFrom,
          to: address,
          subject,
          html,
          text,
          listUnsubscribeUrl: unsubUrl,
          headers: {
            'List-Unsubscribe': `<${unsubUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        });
        providerMessageId = sent.providerMessageId;
      }

      const unitCost = UNIT_COST_VND[campaign.channel];
      const { isDuplicate } = await this.repo.upsertRecipientIdempotent({
        workspaceId,
        campaignId: campaign.id,
        customerId: customer.id,
        stepIndex: 0,
        channel: campaign.channel,
        address,
        status: 'sent',
        providerMessageId,
        costVnd: unitCost,
      });

      if (!isDuplicate) {
        totals.sent += 1;
        totals.cost_vnd += unitCost;
      }
    }

    const completed = await this.repo.updateCampaign(workspaceId, campaign.id, {
      status: 'completed',
      totals,
      finishedAt: new Date(),
    });

    this.events.emit(DOMAIN_EVENTS.AUDIT_RECORD, {
      actorType: 'user',
      actorId: actor.id,
      action: 'campaign.sent',
      entityType: 'campaign',
      entityId: campaign.id,
      changes: { before: null, after: totals },
    } satisfies AuditRecordEvent);

    return completed!;
  }

  async transitionCampaignStatus(
    campaignId: string,
    target: 'paused' | 'sending' | 'cancelled',
  ): Promise<CampaignEntity> {
    const workspaceId = this.requireWorkspaceId();
    const updated = await this.repo.updateCampaign(workspaceId, campaignId, { status: target });
    if (!updated) {
      throw new AppError('not_found', 'Campaign not found');
    }
    return updated;
  }

  async getCampaignStats(campaignId: string): Promise<{
    campaign: CampaignEntity;
    recipients: CampaignRecipientEntity[];
  }> {
    const workspaceId = this.requireWorkspaceId();
    const campaign = await this.repo.findCampaignById(workspaceId, campaignId);
    if (!campaign) {
      throw new AppError('not_found', 'Campaign not found');
    }
    const recipients = await this.repo.listRecipients(workspaceId, campaign.id, 200);
    return { campaign, recipients };
  }

  /**
   * Idempotent provider webhook event handler (delivered/opened/clicked/bounced/complained/unsubscribed).
   * Bounces, complaints, and unsubscribes immediately update suppression_entries & CDP consent.
   */
  async recordProviderEvent(
    input: CampaignWebhookEventRequest,
  ): Promise<{ updated: boolean; recipient_status?: string }> {
    const recipient = await this.repo.findRecipientByProviderMessageId(input.provider_message_id);
    if (!recipient) {
      return { updated: false };
    }

    await this.repo.updateRecipientStatus(recipient.workspaceId, recipient.id, input.event);
    const campaign = await this.repo.findCampaignById(recipient.workspaceId, recipient.campaignId);
    if (campaign) {
      const totals = { ...campaign.totals };
      if (input.event === 'delivered') totals.delivered += 1;
      else if (input.event === 'opened') totals.opened += 1;
      else if (input.event === 'clicked') totals.clicked += 1;
      else if (input.event === 'bounced') totals.bounced += 1;
      else if (input.event === 'complained') totals.complained += 1;
      else if (input.event === 'unsubscribed') totals.unsubscribed += 1;
      await this.repo.updateCampaign(recipient.workspaceId, campaign.id, { totals });
    }

    if (
      input.event === 'bounced' ||
      input.event === 'complained' ||
      input.event === 'unsubscribed'
    ) {
      const reason =
        input.event === 'bounced'
          ? 'hard_bounce'
          : input.event === 'complained'
            ? 'complaint'
            : 'unsubscribe';
      await this.repo.upsertSuppression({
        workspaceId: recipient.workspaceId,
        channel: recipient.channel,
        address: recipient.address,
        reason,
      });
      await this.cdpRepo.upsertConsent({
        workspaceId: recipient.workspaceId,
        customerId: recipient.customerId,
        channel: mapChannelToConsentChannel(recipient.channel),
        purpose: 'marketing',
        status: 'opted_out',
        source: `campaign_${input.event}`,
        evidence: recipient.providerMessageId,
        recordedBy: null,
      });
    }

    return { updated: true, recipient_status: input.event };
  }

  /**
   * Public one-click unsubscribe handler (`GET/POST /api/v1/u/:token`, S10.7).
   */
  async processPublicUnsubscribe(
    token: string,
  ): Promise<{ unsubscribed: true; address: string; channel: CampaignChannel }> {
    const payload = verifyUnsubscribeToken(token, this.getUnsubscribeSecret());
    if (!payload) {
      throw new AppError('validation_failed', 'Invalid or tampered unsubscribe token');
    }

    await this.repo.upsertSuppression({
      workspaceId: payload.workspaceId,
      channel: payload.channel,
      address: payload.address,
      reason: 'unsubscribe',
    });

    await this.cdpRepo.upsertConsent({
      workspaceId: payload.workspaceId,
      customerId: payload.customerId,
      channel: mapChannelToConsentChannel(payload.channel),
      purpose: 'marketing',
      status: 'opted_out',
      source: 'public_unsubscribe_link',
      evidence: payload.campaignId ?? null,
      recordedBy: null,
    });

    return { unsubscribed: true, address: payload.address, channel: payload.channel };
  }
}
