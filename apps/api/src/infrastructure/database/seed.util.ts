import { createCipheriv, randomBytes } from 'node:crypto';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { PasswordHasherService } from '../../modules/auth/domain/password-hasher.service';

export interface SeedOptions {
  uri: string;
  dbName: string;
  nodeEnv: string;
  appEncryptionKey: string;
}

export interface SeededCredential {
  email: string;
  role: 'admin' | 'manager' | 'agent';
  password: string;
}

export interface SeedResult {
  createdTeam: boolean;
  createdUsers: SeededCredential[];
  createdMemberships: number;
  createdChannel: boolean;
  channelPublicToken: string | null;
  createdCannedResponses: number;
}

function generatePassword(): string {
  return `Kc!${randomBytes(12).toString('base64url')}`;
}

function encryptSecret(plaintext: string, base64Key: string): string {
  const key = Buffer.from(base64Key, 'base64');
  if (key.byteLength !== 32) {
    throw new Error('APP_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${ciphertext.toString('base64')}`;
}

async function seedDatabase(db: Db, appEncryptionKey: string): Promise<SeedResult> {
  const now = new Date();
  const hasher = new PasswordHasherService();

  // 1. Demo team (idempotent by name)
  const teamsCol = db.collection('teams');
  let teamDoc = await teamsCol.findOne({ name: 'General Support', deleted_at: null });
  let createdTeam = false;

  if (!teamDoc) {
    const teamId = new ObjectId();
    await teamsCol.insertOne({
      _id: teamId,
      name: 'General Support',
      description: 'Default omnichannel support queue for local development',
      assignment_strategy: 'round_robin',
      is_sticky_assignment: true,
      no_agent_behavior: 'queue',
      fallback_team_id: null,
      fallback_after_minutes: 10,
      allow_after_hours_assignment: false,
      agent_unavailable_policy: 'keep',
      queue_notify_after_minutes: 5,
      business_hours_id: null,
      round_robin_cursor: { last_user_id: null, updated_at: now },
      is_active: true,
      deleted_at: null,
      created_at: now,
      updated_at: now,
      version: 0,
    });
    teamDoc = { _id: teamId };
    createdTeam = true;
  }

  const teamId = teamDoc._id;

  // 2. Demo users (idempotent by email; credentials generated once and never overwritten)
  const usersCol = db.collection('users');
  const demoUsers: Array<{
    email: string;
    fullName: string;
    role: 'admin' | 'manager' | 'agent';
    teamRole?: 'lead' | 'member';
  }> = [
    { email: 'admin@kconnect.local', fullName: 'KConnect Admin', role: 'admin' },
    {
      email: 'manager@kconnect.local',
      fullName: 'Support Manager',
      role: 'manager',
      teamRole: 'lead',
    },
    {
      email: 'agent@kconnect.local',
      fullName: 'Linh Support Agent',
      role: 'agent',
      teamRole: 'member',
    },
  ];

  const createdUsers: SeededCredential[] = [];
  const userIdByEmail = new Map<string, ObjectId>();

  for (const spec of demoUsers) {
    const existing = await usersCol.findOne({ email: spec.email, deleted_at: null });
    if (existing) {
      userIdByEmail.set(spec.email, existing._id);
      continue;
    }

    const password = generatePassword();
    const passwordHash = await hasher.hash(password);
    const userId = new ObjectId();
    await usersCol.insertOne({
      _id: userId,
      email: spec.email,
      password_hash: passwordHash,
      full_name: spec.fullName,
      avatar_url: null,
      role: spec.role,
      status: 'active',
      availability: 'offline',
      availability_changed_at: now,
      max_concurrent_tickets: 5,
      open_ticket_count: 0,
      last_assigned_at: null,
      skills: ['general'],
      languages: ['vi', 'en'],
      locale: 'vi',
      time_zone: 'Asia/Ho_Chi_Minh',
      two_factor: { is_enabled: false, secret_encrypted: null, recovery_code_hashes: [] },
      failed_login_count: 0,
      locked_until: null,
      last_login_at: null,
      last_seen_at: null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
      version: 0,
    });
    userIdByEmail.set(spec.email, userId);
    createdUsers.push({ email: spec.email, role: spec.role, password });
  }

  // 3. Team memberships (idempotent by team_id + user_id)
  const membersCol = db.collection('team_members');
  let createdMemberships = 0;

  for (const spec of demoUsers) {
    if (!spec.teamRole) continue;
    const userId = userIdByEmail.get(spec.email);
    if (!userId) continue;

    const result = await membersCol.updateOne(
      { team_id: teamId, user_id: userId },
      {
        $setOnInsert: {
          _id: new ObjectId(),
          team_id: teamId,
          user_id: userId,
          role: spec.teamRole,
          created_at: now,
          updated_at: now,
          version: 0,
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount > 0) {
      createdMemberships += 1;
    }
  }

  // 4. Demo web chat channel (idempotent by name + type)
  const channelsCol = db.collection('channels');
  const existingChannel = await channelsCol.findOne({
    name: 'Website Live Chat',
    type: 'web_chat',
  });
  let createdChannel = false;
  let channelPublicToken: string | null = null;

  if (!existingChannel) {
    const publicToken = `kc_ch_${randomBytes(16).toString('hex')}`;
    const rawIdentitySecret = randomBytes(32).toString('hex');
    const encryptedSecret = encryptSecret(rawIdentitySecret, appEncryptionKey);

    await channelsCol.insertOne({
      _id: new ObjectId(),
      name: 'Website Live Chat',
      type: 'web_chat',
      public_token: publicToken,
      identity_secret_encrypted: encryptedSecret,
      allowed_origins: ['http://localhost:5173', 'http://localhost:3000'],
      is_identity_verification_required: false,
      requires_consent: false,
      default_team_id: teamId,
      business_hours_id: null,
      widget_settings: {
        primary_color: '#1d4ed8',
        greeting: 'Hi! How can we help you today?',
        offline_message: 'We are currently offline. Leave your email and we will follow up soon.',
        position: 'bottom_right',
        locale_default: 'vi',
        show_agent_avatars: true,
        pre_chat_form: { is_enabled: false, fields: [] },
      },
      config: {},
      is_active: true,
      created_at: now,
      updated_at: now,
      version: 0,
    });
    createdChannel = true;
    channelPublicToken = publicToken;
  }

  // 5. Sample global canned responses (idempotent by shortcut + scope)
  const cannedCol = db.collection('canned_responses');
  const adminUserId = userIdByEmail.get('admin@kconnect.local') ?? null;
  const sampleCanned = [
    {
      shortcut: 'hello',
      title: 'Greeting',
      content:
        'Hello {{contact.name}}, thanks for reaching out to KConnect support! How can I help you today?',
    },
    {
      shortcut: 'investigating',
      title: 'Checking issue',
      content:
        'Thanks for the details. I am checking your account and will get back to you shortly.',
    },
    {
      shortcut: 'closing',
      title: 'Closing summary',
      content:
        'Glad we could get that sorted out! Feel free to reply here if anything else comes up.',
    },
  ];

  let createdCannedResponses = 0;
  for (const item of sampleCanned) {
    const res = await cannedCol.updateOne(
      { scope: 'global', shortcut: item.shortcut },
      {
        $setOnInsert: {
          _id: new ObjectId(),
          scope: 'global',
          owner_id: adminUserId,
          shortcut: item.shortcut,
          title: item.title,
          content: item.content,
          usage_count: 0,
          created_at: now,
          updated_at: now,
          version: 0,
        },
      },
      { upsert: true },
    );
    if (res.upsertedCount > 0) {
      createdCannedResponses += 1;
    }
  }

  return {
    createdTeam,
    createdUsers,
    createdMemberships,
    createdChannel,
    channelPublicToken,
    createdCannedResponses,
  };
}

/**
 * Seeds local/staging demo data idempotently.
 * Strictly refuses to run when NODE_ENV is 'production'.
 */
export async function runSeed(options: SeedOptions): Promise<SeedResult> {
  if (options.nodeEnv === 'production') {
    throw new Error('Refusing to run demo seed script in NODE_ENV=production');
  }

  const client = new MongoClient(options.uri);
  await client.connect();
  try {
    const db = client.db(options.dbName);
    return await seedDatabase(db, options.appEncryptionKey);
  } finally {
    await client.close();
  }
}
