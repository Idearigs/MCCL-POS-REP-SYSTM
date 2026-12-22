import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import axios from 'axios';
import * as crypto from 'crypto';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  RepairStatusSMSData,
  buildRepairStatusMessage,
  checkText,
  conversationId,
  isoWithOffset,
  newId,
  toE164,
} from './sms.util';

export type { RepairStatusSMSData } from './sms.util';

/**
 * Texts to customers, sent through Truedesk Cloud.
 *
 * The POS never talks to the text provider. It hands each text to Truedesk
 * Cloud with the shop's device token; the cloud sends it from the shop's own
 * number, tracks delivery and files the customer's reply. See
 * truedesk-cloud `contract/POS_SMS.md`.
 */

export const SMS_NOT_SET_UP =
  "Texts aren't set up for this shop. Ask Truedesk.";
export const SMS_DISCONNECTED =
  'Texts are disconnected. Ask Truedesk to reconnect.';
export const SMS_OPTED_OUT =
  "This customer replied STOP, so they can't be texted until they reply START.";

/** The cloud refuses a text that arrives more than 2 days after it was written. */
const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const PROFILE_MAX_AGE_MS = 60 * 60 * 1000;
const PULL_PAGE_SIZE = 500;
const PULL_MAX_PAGES = 10;

export type SmsState = 'not_connected' | 'disconnected' | 'off' | 'ready';

export interface SmsStatus {
  state: SmsState;
  /** True only when a text can be sent right now. */
  canSend: boolean;
  /** The shop's own number, when texting is on. */
  number: string | null;
  shopName: string | null;
  /** What to show staff when texts can't be sent. */
  message: string | null;
}

export interface SMSResult {
  success: boolean;
  messageId?: string;
  /** True when the text is saved and will be sent when the cloud is reachable. */
  queued?: boolean;
  error?: string;
}

export interface SendSmsInput {
  to: string;
  message: string;
  senderName?: string | null;
  customerName?: string | null;
  repairId?: string | null;
  customerId?: string | null;
  userId?: string | null;
}

type Connection = {
  tenantId: string;
  tokenEncrypted: string;
  smsEnabled: boolean;
  smsNumber: string | null;
  cloudTenantName: string | null;
  profileVersion: number;
  profileCheckedAt: Date | null;
  pullCursor: number;
  disconnectedAt: Date | null;
};

type MessageRow = {
  id: string;
  tenantId: string;
  threadId: string;
  phone: string;
  text: string;
  senderName: string | null;
  sentAt: Date;
  threadMutationId: string | null;
  messageMutationId: string | null;
  pushAttempts: number;
};

type PushOutcome = 'accepted' | 'rejected' | 'disconnected' | 'retry';

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private syncing = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  // ─── Connection ────────────────────────────────────────────────────────────

  private get cloudUrl(): string {
    return (
      this.configService.get<string>('TRUEDESK_CLOUD_URL') ||
      'https://cloud.truedesk.co.uk'
    ).replace(/\/+$/, '');
  }

  /** Key that protects the shop's device token at rest; null when not configured. */
  private tokenKey(): Buffer | null {
    const secret =
      this.configService.get<string>('SMS_TOKEN_ENCRYPTION_KEY') ||
      this.configService.get<string>('ENCRYPTION_KEY') ||
      this.configService.get<string>('HRMS_ENCRYPTION_KEY');
    if (!secret || secret.length < 16) return null;
    return crypto.createHash('sha256').update(`sms-token:${secret}`).digest();
  }

  private encryptToken(token: string): string {
    const key = this.tokenKey();
    if (!key) {
      throw new Error(
        'The server has no encryption key for the texts connection (SMS_TOKEN_ENCRYPTION_KEY).',
      );
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data]
      .map((part) => part.toString('hex'))
      .join(':');
  }

  private decryptToken(stored: string): string | null {
    try {
      const key = this.tokenKey();
      const [iv, tag, data] = stored
        .split(':')
        .map((p) => Buffer.from(p, 'hex'));
      if (!key || !iv || !tag || !data) return null;
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(tag);
      return decipher.update(data).toString('utf8') + decipher.final('utf8');
    } catch {
      return null;
    }
  }

  private authHeaders(conn: Connection): Record<string, string> | null {
    const token = this.decryptToken(conn.tokenEncrypted);
    return token ? { Authorization: `Bearer ${token}` } : null;
  }

  private getConnection(tenantId: string): Promise<Connection | null> {
    return this.prisma.sms_connections.findUnique({ where: { tenantId } });
  }

  private statusOf(conn: Connection | null): SmsStatus {
    const base = {
      number: conn?.smsEnabled ? conn.smsNumber : null,
      shopName: conn?.cloudTenantName ?? null,
    };
    if (!conn) {
      return {
        ...base,
        state: 'not_connected',
        canSend: false,
        message: SMS_NOT_SET_UP,
      };
    }
    if (conn.disconnectedAt) {
      return {
        ...base,
        state: 'disconnected',
        canSend: false,
        message: SMS_DISCONNECTED,
      };
    }
    if (!conn.smsEnabled) {
      return { ...base, state: 'off', canSend: false, message: SMS_NOT_SET_UP };
    }
    return { ...base, state: 'ready', canSend: true, message: null };
  }

  /** Whether this shop can text, refreshing the shop profile when it is stale. */
  async getStatus(tenantId: string): Promise<SmsStatus> {
    let conn = await this.getConnection(tenantId);
    if (conn && !conn.disconnectedAt) {
      const age = conn.profileCheckedAt
        ? Date.now() - conn.profileCheckedAt.getTime()
        : Infinity;
      if (age > PROFILE_MAX_AGE_MS) {
        await this.refreshProfile(conn);
        conn = await this.getConnection(tenantId);
      }
    }
    return this.statusOf(conn);
  }

  /**
   * Connect this shop with a one-time connection code from Truedesk Console.
   * The token it returns is stored encrypted and never leaves the server.
   */
  async connect(tenantId: string, pairingCode: string): Promise<SmsStatus> {
    const code = (pairingCode || '').trim();
    if (!code) throw new Error('Enter the connection code from Truedesk.');
    if (!this.tokenKey()) {
      throw new Error(
        'The server has no encryption key for the texts connection (SMS_TOKEN_ENCRYPTION_KEY). Ask Truedesk.',
      );
    }

    let data: any;
    try {
      const response = await axios.post(
        `${this.cloudUrl}/v1/devices/activate`,
        {
          pairing_code: code,
          device_name: 'Truedesk POS',
          user_name: 'POS',
          device_kind: 'till',
        },
        { timeout: 15000 },
      );
      data = response.data;
    } catch (error) {
      const status = error?.response?.status;
      this.logger.warn(`Texts connection failed [HTTP ${status ?? 'none'}]`);
      if (status && status >= 400 && status < 500) {
        throw new Error(
          'That connection code was not accepted. Codes work once and expire after 24 hours. Ask Truedesk for a new one.',
        );
      }
      throw new Error('Could not reach Truedesk Cloud. Please try again.');
    }

    if (!data?.token) {
      throw new Error('Truedesk Cloud did not return a connection. Try again.');
    }

    const sms = data.profile?.sms;
    const fields = {
      tokenEncrypted: this.encryptToken(String(data.token)),
      deviceId: data.device_id ?? null,
      deviceCode: data.device_code ?? null,
      cloudTenantSlug: data.tenant?.slug ?? null,
      cloudTenantName: data.tenant?.name ?? null,
      smsEnabled: sms?.enabled === true,
      smsNumber: sms?.number ?? null,
      profileVersion: Number(data.profile_version) || 0,
      profileCheckedAt: new Date(),
      disconnectedAt: null,
      updatedAt: new Date(),
    };
    const conn = await this.prisma.sms_connections.upsert({
      where: { tenantId },
      // A new connection starts reading the shop's changes from the beginning.
      create: { tenantId, pullCursor: 0, ...fields },
      update: fields,
    });
    this.logger.log(
      `Texts connected for tenant ${tenantId} (${fields.cloudTenantSlug ?? 'unknown shop'})`,
    );
    return this.statusOf(conn);
  }

  private async markDisconnected(conn: Connection): Promise<void> {
    this.logger.warn(
      `Texts connection switched off for tenant ${conn.tenantId}`,
    );
    await this.prisma.sms_connections.update({
      where: { tenantId: conn.tenantId },
      data: { disconnectedAt: new Date(), updatedAt: new Date() },
    });
  }

  private async refreshProfile(conn: Connection): Promise<void> {
    const headers = this.authHeaders(conn);
    if (!headers) return;
    try {
      const { data } = await axios.get(`${this.cloudUrl}/v1/profile`, {
        headers,
        timeout: 15000,
      });
      const profile = data?.profile ?? data;
      const sms = profile?.sms;
      await this.prisma.sms_connections.update({
        where: { tenantId: conn.tenantId },
        data: {
          smsEnabled: sms?.enabled === true,
          smsNumber: sms?.number ?? null,
          profileVersion:
            Number(data?.profile_version ?? profile?.version) ||
            conn.profileVersion,
          profileCheckedAt: new Date(),
          updatedAt: new Date(),
        },
      });
    } catch (error) {
      if (error?.response?.status === 401) {
        await this.markDisconnected(conn);
      } else {
        this.logger.warn(
          `Could not refresh the shop profile [HTTP ${error?.response?.status ?? 'none'}]`,
        );
      }
    }
  }

  // ─── Sending ───────────────────────────────────────────────────────────────

  /** Send one text. The record is saved first, so a failed request is retried safely. */
  async sendSMS(tenantId: string, input: SendSmsInput): Promise<SMSResult> {
    const status = await this.getStatus(tenantId);
    if (!status.canSend) {
      return { success: false, error: status.message ?? SMS_NOT_SET_UP };
    }
    const conn = await this.getConnection(tenantId);
    if (!conn) return { success: false, error: SMS_NOT_SET_UP };

    const phone = toE164(input.to);
    if (!phone) {
      return {
        success: false,
        error: "That phone number doesn't look right, so the text wasn't sent.",
      };
    }
    const checked = checkText(input.message);
    if (checked.ok === false) return { success: false, error: checked.error };

    const threadId = conversationId(phone);
    const thread = await this.prisma.sms_threads.findUnique({
      where: { tenantId_id: { tenantId, id: threadId } },
    });
    if (thread?.optedOut) return { success: false, error: SMS_OPTED_OUT };

    const now = new Date();
    const name = input.customerName?.trim() || null;
    await this.prisma.sms_threads.upsert({
      where: { tenantId_id: { tenantId, id: threadId } },
      create: {
        tenantId,
        id: threadId,
        phone,
        name,
        lastMessageAt: now,
        updatedAt: now,
      },
      update: { lastMessageAt: now, updatedAt: now, ...(name ? { name } : {}) },
    });

    // Saved before sending: a retry must repeat these exact IDs so the cloud
    // recognises it and the customer gets the text once.
    const row = await this.prisma.sms_messages.create({
      data: {
        id: newId(),
        tenantId,
        threadId,
        phone,
        direction: 'outgoing',
        text: checked.text,
        senderName: input.senderName?.trim() || 'Shop',
        sentAt: now,
        repairId: input.repairId ?? null,
        customerId: input.customerId ?? null,
        createdBy: input.userId ?? null,
        threadMutationId: newId(),
        messageMutationId: newId(),
        pushState: 'pending',
        updatedAt: now,
      },
    });

    const outcome = await this.push(conn, row);
    if (outcome.result === 'accepted') {
      return { success: true, messageId: row.id };
    }
    if (outcome.result === 'retry') {
      return { success: true, messageId: row.id, queued: true };
    }
    return {
      success: false,
      messageId: row.id,
      error:
        outcome.result === 'disconnected'
          ? SMS_DISCONNECTED
          : `The text wasn't sent: ${outcome.error ?? 'it was refused'}`,
    };
  }

  /** Hand one saved text to the cloud. Safe to call again for the same row. */
  private async push(
    conn: Connection,
    row: MessageRow,
  ): Promise<{ result: PushOutcome; error?: string }> {
    const headers = this.authHeaders(conn);
    if (!headers) {
      await this.markDisconnected(conn);
      return { result: 'disconnected' };
    }
    const sentAt = isoWithOffset(row.sentAt);
    // The customer's name is read from the saved conversation, so a retry
    // sends the same request as the first attempt.
    const thread = await this.prisma.sms_threads.findUnique({
      where: { tenantId_id: { tenantId: row.tenantId, id: row.threadId } },
    });
    const customerName = thread?.name ?? null;
    // Only the fields the POS may write. The cloud owns status, replies and
    // opt-outs, and refuses the whole request if they are sent.
    const body = {
      mutations: [
        {
          mutation_id: row.threadMutationId,
          collection: 'sms_threads',
          id: row.threadId,
          op: 'upsert',
          base_version: 0,
          fields: {
            phone: row.phone,
            ...(customerName ? { name: customerName } : {}),
            createdAt: sentAt,
            lastMessageAt: sentAt,
          },
        },
        {
          mutation_id: row.messageMutationId,
          collection: 'sms_messages',
          id: row.id,
          op: 'upsert',
          base_version: 0,
          fields: {
            threadID: row.threadId,
            direction: 'outgoing',
            text: row.text,
            senderName: row.senderName,
            sentAt,
          },
        },
      ],
    };

    const finish = async (
      result: PushOutcome,
      error?: string,
    ): Promise<{ result: PushOutcome; error?: string }> => {
      await this.prisma.sms_messages.update({
        where: { id: row.id },
        data: {
          pushAttempts: row.pushAttempts + 1,
          pushError: error ?? null,
          updatedAt: new Date(),
          ...(result === 'accepted' ? { pushState: 'accepted' } : {}),
          ...(result === 'rejected'
            ? {
                pushState: 'rejected',
                status: 'failed',
                statusDetail: error ?? 'The text was refused.',
              }
            : {}),
        },
      });
      return { result, error };
    };

    try {
      const { data } = await axios.post(`${this.cloudUrl}/v1/sync/push`, body, {
        headers,
        timeout: 15000,
      });
      const results: Array<{ status?: string }> = data?.results ?? [];
      const accepted = ['applied', 'duplicate', 'conflict'];
      // `conflict` on the conversation only means a phone wrote to it first.
      const messageResult = results[1]?.status;
      if (messageResult && accepted.includes(messageResult)) {
        return finish('accepted');
      }
      return finish(
        'rejected',
        `Truedesk Cloud answered "${messageResult ?? 'nothing'}" for the text.`,
      );
    } catch (error) {
      const status: number | undefined = error?.response?.status;
      if (status === 401) {
        await this.markDisconnected(conn);
        return finish('disconnected', SMS_DISCONNECTED);
      }
      if (status === 400) {
        const detail =
          typeof error.response?.data?.message === 'string'
            ? error.response.data.message
            : 'The request broke a rule.';
        this.logger.error(`Text refused by Truedesk Cloud: ${detail}`);
        return finish('rejected', detail);
      }
      // 429, 5xx or no answer: a passing problem. Keep it and try again.
      this.logger.warn(
        `Text not handed over yet [HTTP ${status ?? 'no answer'}], will retry`,
      );
      return finish('retry', 'Truedesk Cloud could not be reached.');
    }
  }

  /** Try again for texts that have not reached the cloud yet. */
  private async retryPending(conn: Connection): Promise<void> {
    const pending = await this.prisma.sms_messages.findMany({
      where: { tenantId: conn.tenantId, pushState: 'pending' },
      orderBy: { sentAt: 'asc' },
      take: 50,
    });
    for (const row of pending) {
      if (Date.now() - row.sentAt.getTime() > MAX_AGE_MS) {
        // The cloud refuses a text this old, so an out-of-date update never
        // reaches a customer by surprise.
        await this.prisma.sms_messages.update({
          where: { id: row.id },
          data: {
            pushState: 'rejected',
            status: 'failed',
            statusDetail:
              'Not sent: Truedesk Cloud could not be reached for 2 days.',
            updatedAt: new Date(),
          },
        });
        continue;
      }
      // Wait longer after each failed attempt (1, 2, 4 … up to 30 minutes).
      const waitMs =
        Math.min(2 ** Math.max(row.pushAttempts - 1, 0), 30) * 60 * 1000;
      if (
        row.pushAttempts > 0 &&
        Date.now() - row.updatedAt.getTime() < waitMs
      ) {
        continue;
      }
      const outcome = await this.push(conn, row);
      if (outcome.result === 'disconnected' || outcome.result === 'retry') {
        return; // no point trying the rest right now
      }
    }
  }

  // ─── Delivery and replies ──────────────────────────────────────────────────

  /** Read the cloud's changes: delivery results, replies and opt-outs. */
  private async pull(conn: Connection): Promise<void> {
    const headers = this.authHeaders(conn);
    if (!headers) return;
    let cursor = conn.pullCursor;
    let profileVersion = conn.profileVersion;

    for (let page = 0; page < PULL_MAX_PAGES; page++) {
      let data: any;
      try {
        const response = await axios.get(`${this.cloudUrl}/v1/sync/pull`, {
          headers,
          params: { since: cursor, limit: PULL_PAGE_SIZE },
          timeout: 20000,
        });
        data = response.data;
      } catch (error) {
        if (error?.response?.status === 401) await this.markDisconnected(conn);
        else {
          this.logger.warn(
            `Could not read changes [HTTP ${error?.response?.status ?? 'none'}]`,
          );
        }
        return;
      }

      const changes: any[] = Array.isArray(data?.changes) ? data.changes : [];
      // Conversations first, so a reply in the same page can find its number.
      for (const change of changes) {
        if (change?.collection === 'sms_threads') {
          await this.applyThread(conn.tenantId, change);
        }
      }
      for (const change of changes) {
        if (change?.collection === 'sms_messages') {
          await this.applyMessage(conn.tenantId, change);
        }
      }

      const next = Number(data?.next_cursor);
      if (Number.isFinite(next) && next > cursor) cursor = next;
      await this.prisma.sms_connections.update({
        where: { tenantId: conn.tenantId },
        data: { pullCursor: cursor, updatedAt: new Date() },
      });

      const version = Number(data?.profile_version);
      if (Number.isFinite(version) && version > profileVersion) {
        profileVersion = version;
        await this.refreshProfile(conn);
      }
      if (!data?.has_more) return;
    }
  }

  private toDate(value: unknown): Date | null {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private async applyThread(tenantId: string, change: any): Promise<void> {
    const fields = change?.fields ?? {};
    const id = String(change?.id ?? '');
    if (!id) return;
    const data = {
      ...(typeof fields.phone === 'string' ? { phone: fields.phone } : {}),
      ...(typeof fields.name === 'string' ? { name: fields.name } : {}),
      ...(typeof fields.optedOut === 'boolean'
        ? { optedOut: fields.optedOut }
        : {}),
      ...(fields.lastReply !== undefined
        ? { lastReply: fields.lastReply ? String(fields.lastReply) : null }
        : {}),
      ...(fields.lastReplyAt !== undefined
        ? { lastReplyAt: this.toDate(fields.lastReplyAt) }
        : {}),
      ...(fields.lastMessageAt !== undefined
        ? { lastMessageAt: this.toDate(fields.lastMessageAt) }
        : {}),
      updatedAt: new Date(),
    };
    await this.prisma.sms_threads.upsert({
      where: { tenantId_id: { tenantId, id } },
      create: { tenantId, id, phone: '', ...data },
      update: data,
    });
  }

  private async applyMessage(tenantId: string, change: any): Promise<void> {
    const fields = change?.fields ?? {};
    const id = String(change?.id ?? '');
    if (!id) return;
    const cloudFields = {
      ...(fields.status !== undefined
        ? { status: fields.status ? String(fields.status) : null }
        : {}),
      ...(fields.statusDetail !== undefined
        ? {
            statusDetail: fields.statusDetail
              ? String(fields.statusDetail)
              : null,
          }
        : {}),
      ...(fields.reply !== undefined
        ? { reply: fields.reply ? String(fields.reply) : null }
        : {}),
    };

    const existing = await this.prisma.sms_messages.findUnique({
      where: { id },
    });
    if (existing) {
      if (existing.tenantId !== tenantId) return;
      await this.prisma.sms_messages.update({
        where: { id },
        data: { ...cloudFields, pushState: 'accepted', updatedAt: new Date() },
      });
      return;
    }

    // A text we didn't write: the customer's reply, or one sent from a phone.
    const threadId = typeof fields.threadID === 'string' ? fields.threadID : '';
    const sentAt = this.toDate(fields.sentAt);
    if (!threadId || !sentAt || typeof fields.text !== 'string') return;
    const thread = await this.prisma.sms_threads.findUnique({
      where: { tenantId_id: { tenantId, id: threadId } },
    });
    await this.prisma.sms_messages.create({
      data: {
        id,
        tenantId,
        threadId,
        phone: thread?.phone ?? '',
        direction: fields.direction === 'incoming' ? 'incoming' : 'outgoing',
        text: fields.text,
        senderName:
          typeof fields.senderName === 'string' ? fields.senderName : null,
        sentAt,
        pushState: 'accepted',
        updatedAt: new Date(),
        ...cloudFields,
      },
    });
  }

  /** Send anything waiting and read the latest results for one shop. */
  async sync(tenantId: string): Promise<void> {
    const conn = await this.getConnection(tenantId);
    if (!conn || conn.disconnectedAt) return;
    await this.retryPending(conn);
    const fresh = await this.getConnection(tenantId);
    if (fresh && !fresh.disconnectedAt) await this.pull(fresh);
  }

  /** Every minute: retry waiting texts and collect delivery results and replies. */
  @Cron(CronExpression.EVERY_MINUTE)
  async syncAll(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    try {
      const connections = await this.prisma.sms_connections.findMany({
        where: { disconnectedAt: null },
        select: { tenantId: true },
      });
      for (const { tenantId } of connections) {
        try {
          await this.sync(tenantId);
        } catch (error) {
          this.logger.error(
            `Texts sync failed for tenant ${tenantId}: ${error?.message}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(`Texts sync failed: ${error?.message}`);
    } finally {
      this.syncing = false;
    }
  }

  // ─── Reading ───────────────────────────────────────────────────────────────

  /**
   * The texts for a repair (and the customer's replies to them), or the whole
   * conversation with a number.
   */
  async listMessages(
    tenantId: string,
    filter: { repairId?: string; phone?: string },
  ) {
    let threadIds: string[] = [];
    let since: Date | null = null;

    if (filter.repairId) {
      const sent = await this.prisma.sms_messages.findMany({
        where: { tenantId, repairId: filter.repairId },
        orderBy: { sentAt: 'asc' },
      });
      threadIds = [...new Set(sent.map((m) => m.threadId))];
      since = sent[0]?.sentAt ?? null;
    }
    const phone = toE164(filter.phone);
    if (phone) threadIds = [...new Set([...threadIds, conversationId(phone)])];
    if (threadIds.length === 0) return { messages: [], optedOut: false };

    const [rows, threads] = await Promise.all([
      this.prisma.sms_messages.findMany({
        where: {
          tenantId,
          threadId: { in: threadIds },
          // For a repair: its own texts, plus replies from the first one on.
          ...(filter.repairId && !phone
            ? {
                OR: [
                  { repairId: filter.repairId },
                  {
                    direction: 'incoming',
                    ...(since ? { sentAt: { gte: since } } : {}),
                  },
                ],
              }
            : {}),
        },
        orderBy: { sentAt: 'asc' },
        take: 200,
      }),
      this.prisma.sms_threads.findMany({
        where: { tenantId, id: { in: threadIds } },
      }),
    ]);

    return {
      optedOut: threads.some((t) => t.optedOut),
      messages: rows.map((m) => ({
        id: m.id,
        direction: m.direction,
        text: m.text,
        senderName: m.senderName,
        sentAt: m.sentAt.toISOString(),
        // What staff see: waiting → sent → delivered, or failed with the reason.
        status:
          m.direction === 'incoming'
            ? null
            : m.pushState === 'rejected'
              ? 'failed'
              : (m.status ?? 'queued'),
        statusDetail: m.statusDetail,
        reply: m.reply,
        repairId: m.repairId,
      })),
    };
  }

  // ─── Repairs ───────────────────────────────────────────────────────────────

  async sendRepairStatusSMS(
    tenantId: string,
    data: RepairStatusSMSData,
    context: {
      repairId?: string;
      customerId?: string | null;
      userId?: string;
      senderName?: string | null;
    } = {},
  ): Promise<SMSResult> {
    return this.sendSMS(tenantId, {
      to: data.customerPhone,
      message: buildRepairStatusMessage(data),
      customerName: data.customerName,
      senderName: context.senderName,
      repairId: context.repairId,
      customerId: context.customerId,
      userId: context.userId,
    });
  }
}
