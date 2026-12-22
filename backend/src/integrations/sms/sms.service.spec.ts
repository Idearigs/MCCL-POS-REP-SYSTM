import axios from 'axios';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../core/prisma/prisma.service';
import { SMS_NOT_SET_UP, SmsService } from './sms.service';

jest.mock('axios');
const http = axios as jest.Mocked<typeof axios>;

const TENANT = 'tenant-001';

function build(env: Record<string, string> = {}) {
  const saved: any[] = [];
  const prisma = {
    sms_messages: {
      create: jest.fn(({ data }: any) => {
        saved.push(data);
        return Promise.resolve(data);
      }),
      findMany: jest.fn(({ where }: any) =>
        Promise.resolve(
          saved.filter(
            (m) =>
              m.tenantId === where.tenantId && m.repairId === where.repairId,
          ),
        ),
      ),
    },
  };
  const settings: Record<string, string> = {
    CLICKSEND_USERNAME: 'shop-user',
    CLICKSEND_API_KEY: 'secret-key',
    CLICKSEND_FROM: '+447908000000',
    ...env,
  };
  const service = new SmsService(
    { get: (key: string) => settings[key] } as unknown as ConfigService,
    prisma as unknown as PrismaService,
  );
  return { service, prisma, saved };
}

const clickSendAnswer = (status: string) => ({
  data: { data: { messages: [{ status, message_id: 'CS-1' }] } },
});
const httpError = (status?: number) =>
  Object.assign(new Error('http'), {
    response: status ? { status } : undefined,
  });

const input = {
  to: '07700 900123',
  message: '  Your repair A-1042 is ready.  ',
  senderName: 'Rachel',
  repairId: 'repair-1',
  customerId: 'cust-1',
  userId: 'user-1',
};

beforeEach(() => http.post.mockReset());

describe('status', () => {
  it('can send when the ClickSend login is set', () => {
    expect(build().service.getStatus()).toEqual({
      canSend: true,
      number: '+447908000000',
      message: null,
    });
  });

  it('says texts are not set up without the login, and sends nothing', async () => {
    const { service, saved } = build({ CLICKSEND_API_KEY: '' });
    expect(service.getStatus()).toMatchObject({
      canSend: false,
      message: SMS_NOT_SET_UP,
    });
    const result = await service.sendSMS(TENANT, input);
    expect(result).toEqual({ success: false, error: SMS_NOT_SET_UP });
    expect(http.post).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
  });
});

describe('sendSMS', () => {
  it('sends to ClickSend from the shop number and records the text', async () => {
    const { service, saved } = build();
    http.post.mockResolvedValueOnce(clickSendAnswer('SUCCESS'));

    const result = await service.sendSMS(TENANT, input);

    expect(result.success).toBe(true);
    const [url, body, options] = http.post.mock.calls[0] as any[];
    expect(url).toBe('https://rest.clicksend.com/v3/sms/send');
    expect(options.auth).toEqual({
      username: 'shop-user',
      password: 'secret-key',
    });
    expect(body.messages).toEqual([
      {
        source: 'truedesk-pos',
        to: '+447700900123',
        body: 'Your repair A-1042 is ready.',
        custom_string: result.messageId,
        from: '+447908000000',
      },
    ]);
    expect(saved[0]).toMatchObject({
      id: result.messageId,
      tenantId: TENANT,
      phone: '+447700900123',
      text: 'Your repair A-1042 is ready.',
      senderName: 'Rachel',
      status: 'sent',
      providerMessageId: 'CS-1',
      repairId: 'repair-1',
      customerId: 'cust-1',
      createdBy: 'user-1',
    });
  });

  it('refuses a bad number or a too-long text before calling ClickSend', async () => {
    const { service } = build();
    expect(
      (await service.sendSMS(TENANT, { ...input, to: '12345' })).success,
    ).toBe(false);
    expect(
      (await service.sendSMS(TENANT, { ...input, message: 'a'.repeat(460) }))
        .success,
    ).toBe(false);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('reports and records a text ClickSend did not send', async () => {
    const { service, saved } = build();
    http.post.mockResolvedValueOnce(clickSendAnswer('INSUFFICIENT_CREDIT'));
    const result = await service.sendSMS(TENANT, input);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/out of credit/);
    expect(saved[0]).toMatchObject({ status: 'failed' });
    expect(saved[0].statusDetail).toMatch(/out of credit/);
  });

  it('explains a refused login without leaking it', async () => {
    const { service } = build();
    http.post.mockRejectedValueOnce(httpError(401));
    const result = await service.sendSMS(TENANT, input);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/login was refused/);
    expect(result.error).not.toContain('secret-key');
  });

  it('says so when ClickSend cannot be reached', async () => {
    const { service, saved } = build();
    http.post.mockRejectedValueOnce(httpError());
    const result = await service.sendSMS(TENANT, input);
    expect(result.error).toMatch(/could not be reached/);
    expect(saved[0].status).toBe('failed');
  });

  it('still reports a sent text when recording it fails', async () => {
    const { service, prisma } = build();
    http.post.mockResolvedValueOnce(clickSendAnswer('SUCCESS'));
    prisma.sms_messages.create.mockRejectedValueOnce(new Error('db down'));
    expect((await service.sendSMS(TENANT, input)).success).toBe(true);
  });
});

describe('listMessages', () => {
  it("lists only this shop's texts for the repair", async () => {
    const { service } = build();
    http.post.mockResolvedValue(clickSendAnswer('SUCCESS'));
    await service.sendSMS(TENANT, input);
    await service.sendSMS('other-shop', input);
    const { messages } = await service.listMessages(TENANT, 'repair-1');
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ status: 'sent', senderName: 'Rachel' });
  });
});
