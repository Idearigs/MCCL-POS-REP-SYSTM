import axios from 'axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  SMS_DISCONNECTED,
  SMS_NOT_SET_UP,
  SMS_OPTED_OUT,
  SmsService,
} from './sms.service';

jest.mock('axios');
const http = axios as jest.Mocked<typeof axios>;

const TENANT = 'tenant-001';
const THREAD = '1b0010b5-83e9-545c-b391-755355fe1c41'; // +447700900123

/** A tiny in-memory stand-in for the three tables the service uses. */
function fakePrisma() {
  const state = {
    connection: null as any,
    threads: new Map<string, any>(),
    messages: new Map<string, any>(),
  };
  const prisma = {
    sms_connections: {
      findUnique: jest.fn(async () => state.connection),
      findMany: jest.fn(async () =>
        state.connection ? [state.connection] : [],
      ),
      upsert: jest.fn(async ({ create, update }: any) => {
        state.connection = state.connection
          ? { ...state.connection, ...update }
          : {
              profileVersion: 0,
              pullCursor: 0,
              disconnectedAt: null,
              ...create,
            };
        return state.connection;
      }),
      update: jest.fn(async ({ data }: any) => {
        state.connection = { ...state.connection, ...data };
        return state.connection;
      }),
    },
    sms_threads: {
      findUnique: jest.fn(
        async ({ where }: any) =>
          state.threads.get(where.tenantId_id.id) ?? null,
      ),
      findMany: jest.fn(async () => [...state.threads.values()]),
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const id = where.tenantId_id.id;
        const next = state.threads.has(id)
          ? { ...state.threads.get(id), ...update }
          : { optedOut: false, ...create };
        state.threads.set(id, next);
        return next;
      }),
    },
    sms_messages: {
      findUnique: jest.fn(
        async ({ where }: any) => state.messages.get(where.id) ?? null,
      ),
      findMany: jest.fn(async ({ where }: any = {}) =>
        [...state.messages.values()].filter(
          (m) =>
            (!where?.pushState || m.pushState === where.pushState) &&
            (!where?.repairId || m.repairId === where.repairId),
        ),
      ),
      create: jest.fn(async ({ data }: any) => {
        const row = { pushAttempts: 0, status: null, reply: null, ...data };
        state.messages.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const row = { ...state.messages.get(where.id), ...data };
        state.messages.set(where.id, row);
        return row;
      }),
    },
  };
  return { prisma, state };
}

function build(env: Record<string, string> = {}) {
  const { prisma, state } = fakePrisma();
  const config = {
    get: (key: string) =>
      ({ SMS_TOKEN_ENCRYPTION_KEY: 'k'.repeat(32), ...env })[key],
  };
  const service = new SmsService(
    config as unknown as ConfigService,
    prisma as unknown as PrismaService,
  );
  return { service, prisma, state };
}

const activation = {
  data: {
    device_id: 'dev-1',
    device_code: 'B',
    token: 'tdk_secret_token',
    tenant: { slug: 'shop-test', name: 'Test Jewellers' },
    profile: { sms: { enabled: true, number: '+447908000000' } },
    profile_version: 7,
  },
};
const accepted = {
  data: { results: [{ status: 'conflict' }, { status: 'applied' }] },
};
const httpError = (status?: number, message?: string) =>
  Object.assign(new Error('http'), {
    response: status ? { status, data: { message } } : undefined,
  });

async function connected(env?: Record<string, string>) {
  const ctx = build(env);
  http.post.mockResolvedValueOnce(activation);
  await ctx.service.connect(TENANT, 'ABCDE-23456');
  http.post.mockReset();
  return ctx;
}

const input = {
  to: '07700 900123',
  message: 'Your repair RMA-2026-001 is ready.',
  senderName: 'Rachel',
  customerName: 'Grace Hill',
  repairId: 'repair-1',
};

beforeEach(() => {
  http.post.mockReset();
  http.get.mockReset();
});

describe('connect', () => {
  it('stores the token encrypted, never in plain text', async () => {
    const { state } = await connected();
    expect(state.connection.tokenEncrypted).not.toContain('tdk_secret_token');
    expect(state.connection.smsEnabled).toBe(true);
    expect(state.connection.smsNumber).toBe('+447908000000');
  });

  it('refuses to connect when the server has no encryption key', async () => {
    const { service } = build({ SMS_TOKEN_ENCRYPTION_KEY: '' });
    await expect(service.connect(TENANT, 'ABCDE-23456')).rejects.toThrow(
      /encryption key/,
    );
    expect(http.post).not.toHaveBeenCalled();
  });

  it('explains a code that was not accepted', async () => {
    const { service } = build();
    http.post.mockRejectedValueOnce(httpError(404));
    await expect(service.connect(TENANT, 'WRONG')).rejects.toThrow(
      /not accepted/,
    );
  });
});

describe('status', () => {
  it('says texts are not set up when the shop is not connected', async () => {
    const { service } = build();
    const status = await service.getStatus(TENANT);
    expect(status).toMatchObject({ canSend: false, message: SMS_NOT_SET_UP });
  });

  it('says texts are not set up when the shop profile has texting off', async () => {
    const ctx = build();
    http.post.mockResolvedValueOnce({
      data: { ...activation.data, profile: {} },
    });
    await ctx.service.connect(TENANT, 'ABCDE-23456');
    const result = await ctx.service.sendSMS(TENANT, input);
    expect(result).toEqual({ success: false, error: SMS_NOT_SET_UP });
  });
});

describe('sendSMS', () => {
  it('sends the conversation and the message with the shop token', async () => {
    const { service, state } = await connected();
    http.post.mockResolvedValueOnce(accepted);

    const result = await service.sendSMS(TENANT, input);

    expect(result.success).toBe(true);
    const [url, body, options] = http.post.mock.calls[0] as any[];
    expect(url).toBe('https://cloud.truedesk.co.uk/v1/sync/push');
    expect(options.headers.Authorization).toBe('Bearer tdk_secret_token');
    const [thread, message] = body.mutations;
    expect(thread).toMatchObject({
      collection: 'sms_threads',
      id: THREAD,
      op: 'upsert',
      base_version: 0,
      fields: { phone: '+447700900123', name: 'Grace Hill' },
    });
    expect(message).toMatchObject({
      collection: 'sms_messages',
      op: 'upsert',
      fields: {
        threadID: THREAD,
        direction: 'outgoing',
        text: 'Your repair RMA-2026-001 is ready.',
        senderName: 'Rachel',
      },
    });
    expect(message.id).toBe(result.messageId);
    expect(state.messages.get(result.messageId).pushState).toBe('accepted');
    expect(state.messages.get(result.messageId).repairId).toBe('repair-1');
  });

  it('never sends the fields only the cloud may set', async () => {
    const { service } = await connected();
    http.post.mockResolvedValueOnce(accepted);
    await service.sendSMS(TENANT, input);

    const body = (http.post.mock.calls[0] as any[])[1];
    const [thread, message] = body.mutations;
    for (const field of ['status', 'statusDetail', 'reply']) {
      expect(message.fields).not.toHaveProperty(field);
    }
    for (const field of ['lastReply', 'lastReplyAt', 'optedOut']) {
      expect(thread.fields).not.toHaveProperty(field);
    }
  });

  it('refuses a bad number or a too-long text before calling the cloud', async () => {
    const { service } = await connected();
    expect(
      (await service.sendSMS(TENANT, { ...input, to: '12345' })).success,
    ).toBe(false);
    expect(
      (await service.sendSMS(TENANT, { ...input, message: 'a'.repeat(460) }))
        .success,
    ).toBe(false);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('does not text a customer who replied STOP', async () => {
    const { service, state } = await connected();
    state.threads.set(THREAD, {
      id: THREAD,
      phone: '+447700900123',
      optedOut: true,
    });
    const result = await service.sendSMS(TENANT, input);
    expect(result).toEqual({ success: false, error: SMS_OPTED_OUT });
    expect(http.post).not.toHaveBeenCalled();
  });

  it('keeps the text and retries with the very same IDs after a timeout', async () => {
    const { service, state } = await connected();
    http.post.mockRejectedValueOnce(httpError()); // no answer
    const result = await service.sendSMS(TENANT, input);
    expect(result).toMatchObject({ success: true, queued: true });
    const first = (http.post.mock.calls[0] as any[])[1];

    // Next minute: the retry.
    state.messages.get(result.messageId).updatedAt = new Date(
      Date.now() - 5 * 60_000,
    );
    http.post.mockResolvedValueOnce({
      data: { results: [{ status: 'duplicate' }, { status: 'duplicate' }] },
    });
    http.get.mockResolvedValue({ data: { changes: [], has_more: false } });
    await service.sync(TENANT);

    const second = (http.post.mock.calls[1] as any[])[1];
    expect(second).toEqual(first);
    expect(state.messages.get(result.messageId).pushState).toBe('accepted');
  });

  it('marks the shop disconnected on 401 and stops sending', async () => {
    const { service, state } = await connected();
    http.post.mockRejectedValueOnce(httpError(401));
    const result = await service.sendSMS(TENANT, input);
    expect(result).toMatchObject({ success: false, error: SMS_DISCONNECTED });
    expect(state.connection.disconnectedAt).toBeInstanceOf(Date);

    http.post.mockReset();
    const again = await service.sendSMS(TENANT, input);
    expect(again).toEqual({ success: false, error: SMS_DISCONNECTED });
    expect(http.post).not.toHaveBeenCalled();
  });

  it('does not retry a request the cloud refused as breaking a rule', async () => {
    const { service, state } = await connected();
    http.post.mockRejectedValueOnce(httpError(400, 'text too long'));
    const result = await service.sendSMS(TENANT, input);
    expect(result.success).toBe(false);
    expect(result.error).toContain('text too long');
    expect(state.messages.get(result.messageId)).toMatchObject({
      pushState: 'rejected',
      status: 'failed',
    });
  });

  it('gives up on a text the cloud could not be reached for in 2 days', async () => {
    const { service, state } = await connected();
    http.post.mockRejectedValueOnce(httpError(503));
    const result = await service.sendSMS(TENANT, input);
    state.messages.get(result.messageId).sentAt = new Date(
      Date.now() - 3 * 24 * 3600_000,
    );
    http.post.mockReset();
    http.get.mockResolvedValue({ data: { changes: [], has_more: false } });

    await service.sync(TENANT);

    expect(http.post).not.toHaveBeenCalled();
    expect(state.messages.get(result.messageId)).toMatchObject({
      pushState: 'rejected',
      status: 'failed',
    });
  });
});

describe('delivery and replies', () => {
  it('records delivery, the reply and an opt-out from the cloud', async () => {
    const { service, state } = await connected();
    http.post.mockResolvedValueOnce(accepted);
    const sent = await service.sendSMS(TENANT, input);

    http.get.mockResolvedValueOnce({
      data: {
        changes: [
          { collection: 'customers', id: 'ignored', fields: {} },
          {
            collection: 'sms_messages',
            id: sent.messageId,
            fields: { status: 'delivered' },
          },
          {
            collection: 'sms_messages',
            id: 'reply-1',
            fields: {
              threadID: THREAD,
              direction: 'incoming',
              text: 'Yes please',
              sentAt: new Date().toISOString(),
              reply: 'yes',
            },
          },
          {
            collection: 'sms_threads',
            id: THREAD,
            fields: {
              phone: '+447700900123',
              lastReply: 'yes',
              optedOut: true,
            },
          },
        ],
        next_cursor: 42,
        has_more: false,
        profile_version: 7,
      },
    });
    await service.sync(TENANT);

    expect(state.messages.get(sent.messageId).status).toBe('delivered');
    expect(state.messages.get('reply-1')).toMatchObject({
      direction: 'incoming',
      reply: 'yes',
      phone: '+447700900123',
    });
    expect(state.threads.get(THREAD).optedOut).toBe(true);
    expect(state.connection.pullCursor).toBe(42);
    expect((http.get.mock.calls[0] as any[])[1].params).toEqual({
      since: 0,
      limit: 500,
    });
  });
});
