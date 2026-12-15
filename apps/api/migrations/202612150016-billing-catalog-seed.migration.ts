import type { Db, IndexDescription } from 'mongodb';
import {
  INITIAL_ADD_ON_PACKS_SEED,
  INITIAL_FEATURE_CATALOG,
  INITIAL_PLANS_SEED,
} from '../src/modules/billing/domain/billing-catalog.constants';

const USAGE_EVENT_TTL_SECONDS = 120 * 24 * 60 * 60;

async function ensureIndexesSafe(
  db: Db,
  collectionName: string,
  specs: IndexDescription[],
): Promise<void> {
  const col = db.collection(collectionName);
  for (const spec of specs) {
    try {
      await col.createIndex(spec.key, {
        ...(spec.name ? { name: spec.name } : {}),
        ...(spec.unique !== undefined ? { unique: spec.unique } : {}),
        ...(spec.partialFilterExpression
          ? { partialFilterExpression: spec.partialFilterExpression }
          : {}),
        ...(spec.expireAfterSeconds !== undefined
          ? { expireAfterSeconds: spec.expireAfterSeconds }
          : {}),
      });
    } catch (err) {
      const code = (err as { code?: number }).code;
      // Code 85 = IndexOptionsConflict (same key already created by Mongoose autoIndex under default name)
      if (code !== 85) {
        throw err;
      }
    }
  }
}

/**
 * S6.5 / S6.6 Migration: create billing indexes and idempotently seed
 * features catalog, Free/Starter/Business/Enterprise/restricted plans,
 * VND plan_prices, and initial add_on_packs (docs/18 §2, §3, §6).
 */
export async function up(db: Db): Promise<void> {
  const now = new Date();

  await ensureIndexesSafe(db, 'features', [
    { key: { key: 1 }, name: 'features_key_uq', unique: true },
    { key: { sort: 1, key: 1 }, name: 'features_sort_idx' },
  ]);

  await ensureIndexesSafe(db, 'plans', [
    { key: { code: 1 }, name: 'plans_code_uq', unique: true },
    { key: { status: 1, visibility: 1, sort: 1 }, name: 'plans_status_vis_sort_idx' },
    {
      key: { is_default_plan: 1 },
      name: 'plans_default_uq',
      unique: true,
      partialFilterExpression: { is_default_plan: true },
    },
  ]);

  await ensureIndexesSafe(db, 'plan_prices', [
    {
      key: { plan_id: 1, interval: 1, is_active: 1 },
      name: 'plan_prices_active_interval_uq',
      unique: true,
      partialFilterExpression: { is_active: true },
    },
    { key: { plan_id: 1, created_at: -1 }, name: 'plan_prices_history_idx' },
  ]);

  await ensureIndexesSafe(db, 'add_on_packs', [
    { key: { code: 1 }, name: 'add_on_packs_code_uq', unique: true },
    { key: { is_active: 1, bucket_key: 1 }, name: 'add_on_packs_active_bucket_idx' },
  ]);

  await ensureIndexesSafe(db, 'subscriptions', [
    { key: { workspace_id: 1 }, name: 'subscriptions_workspace_uq', unique: true },
    { key: { plan_id: 1 }, name: 'subscriptions_plan_idx' },
    { key: { status: 1, current_period_end: 1 }, name: 'subscriptions_status_period_end_idx' },
    { key: { status: 1, grace_ends_at: 1 }, name: 'subscriptions_status_grace_idx' },
    { key: { override_expires_at: 1 }, name: 'subscriptions_override_expires_idx' },
  ]);

  await ensureIndexesSafe(db, 'subscription_events', [
    { key: { workspace_id: 1, created_at: -1 }, name: 'subscription_events_ws_created_idx' },
    { key: { subscription_id: 1 }, name: 'subscription_events_sub_idx' },
  ]);

  await ensureIndexesSafe(db, 'usage_buckets', [
    {
      key: { workspace_id: 1, bucket_key: 1, expires_at: 1 },
      name: 'usage_buckets_ws_key_exp_idx',
    },
    {
      key: { workspace_id: 1, bucket_key: 1, source: 1, period_start: 1 },
      name: 'usage_buckets_plan_period_uq',
      unique: true,
      partialFilterExpression: { source: 'plan' },
    },
  ]);

  await ensureIndexesSafe(db, 'usage_events', [
    {
      key: { workspace_id: 1, idempotency_key: 1 },
      name: 'usage_events_ws_idempotency_uq',
      unique: true,
    },
    { key: { bucket_id: 1 }, name: 'usage_events_bucket_idx' },
    {
      key: { created_at: 1 },
      name: 'usage_events_ttl_120d_idx',
      expireAfterSeconds: USAGE_EVENT_TTL_SECONDS,
    },
  ]);

  await ensureIndexesSafe(db, 'invoices', [
    { key: { number: 1 }, name: 'invoices_number_uq', unique: true },
    { key: { payment_code: 1 }, name: 'invoices_payment_code_uq', unique: true },
    { key: { workspace_id: 1, created_at: -1 }, name: 'invoices_ws_created_idx' },
    { key: { status: 1, expires_at: 1 }, name: 'invoices_status_expires_idx' },
  ]);

  await ensureIndexesSafe(db, 'payments', [
    { key: { workspace_id: 1, paid_at: -1 }, name: 'payments_ws_paid_idx' },
    { key: { invoice_id: 1 }, name: 'payments_invoice_idx' },
  ]);

  await ensureIndexesSafe(db, 'payment_transactions', [
    { key: { sepay_id: 1 }, name: 'payment_tx_sepay_id_uq', unique: true },
    { key: { status: 1, received_at: -1 }, name: 'payment_tx_status_received_idx' },
    { key: { invoice_id: 1 }, name: 'payment_tx_invoice_idx' },
    {
      key: { transfer_amount: 1, transaction_date: -1 },
      name: 'payment_tx_amount_date_idx',
    },
  ]);

  // Idempotent seed: features
  for (const feature of INITIAL_FEATURE_CATALOG) {
    await db.collection('features').updateOne(
      { key: feature.key },
      {
        $setOnInsert: {
          key: feature.key,
          type: feature.type,
          unit: feature.unit,
          description: feature.description,
          default_value: feature.defaultValue,
          allowed_values: feature.allowedValues,
          bucket_key: feature.bucketKey,
          overage_policy: feature.overagePolicy,
          is_public: feature.isPublic,
          sort: feature.sort,
          created_at: now,
          updated_at: now,
          version: 1,
        },
      },
      { upsert: true },
    );
  }

  // Idempotent seed: plans + prices
  for (const plan of INITIAL_PLANS_SEED) {
    await db.collection('plans').updateOne(
      { code: plan.code },
      {
        $setOnInsert: {
          code: plan.code,
          name: plan.name,
          description: plan.description,
          status: plan.status,
          visibility: plan.visibility,
          trial_days: plan.trialDays,
          is_default_plan: plan.isDefaultPlan,
          sort: plan.sort,
          entitlements: plan.entitlements,
          plan_version: 1,
          version_history: [
            {
              plan_version: 1,
              entitlements: plan.entitlements,
              saved_at: now,
            },
          ],
          created_at: now,
          updated_at: now,
          version: 1,
        },
      },
      { upsert: true },
    );

    const planDoc = await db.collection('plans').findOne({ code: plan.code });
    if (planDoc) {
      for (const price of plan.prices) {
        const existingPrice = await db.collection('plan_prices').findOne({
          plan_id: planDoc._id,
          interval: price.interval,
          is_active: true,
        });
        if (!existingPrice) {
          await db.collection('plan_prices').insertOne({
            plan_id: planDoc._id,
            interval: price.interval,
            currency: 'VND',
            amount: price.amount,
            is_active: true,
            created_at: now,
            updated_at: now,
            version: 1,
          });
        }
      }
    }
  }

  // Idempotent seed: add-on packs
  for (const pack of INITIAL_ADD_ON_PACKS_SEED) {
    await db.collection('add_on_packs').updateOne(
      { code: pack.code },
      {
        $setOnInsert: {
          code: pack.code,
          name: pack.name,
          description: pack.description,
          bucket_key: pack.bucketKey,
          quantity: pack.quantity,
          price_amount: pack.priceAmount,
          currency: 'VND',
          validity_days: pack.validityDays,
          is_active: true,
          created_at: now,
          updated_at: now,
          version: 1,
        },
      },
      { upsert: true },
    );
  }
}

export async function down(db: Db): Promise<void> {
  // Keep catalog data safe; only drop secondary non-unique indexes if rolled back.
  await db
    .collection('usage_events')
    .dropIndex('usage_events_ttl_120d_idx')
    .catch(() => undefined);
}
