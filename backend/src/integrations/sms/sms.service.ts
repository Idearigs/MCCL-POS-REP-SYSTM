import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { PrismaService } from '../../core/prisma/prisma.service';
import {
  RepairStatusSMSData,
  buildRepairStatusMessage,
  checkText,
  newId,
  toE164,
} from './sms.util';

export type { RepairStatusSMSData } from './sms.util';

/**
 * Texts to customers, sent straight to ClickSend from the POS server.
 *
 * The ClickSend login lives only in the server's settings
 * (CLICKSEND_USERNAME, CLICKSEND_API_KEY) and is never sent to the browser.
 * Every text is recorded in `sms_messages` with what ClickSend answered.
 */

export const SMS_NOT_SET_UP = "Texts aren't set up. Ask Truedesk.";

export interface SmsStatus {
  /** True when a text can be sent. */
  canSend: boolean;
  /** The number or name texts are sent from. */
  number: string | null;
  /** What to show staff when texts can't be sent. */
  message: string | null;
}

export interface SMSResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export interface SendSmsInput {
  to: string;
  message: string;
  senderName?: string | null;
  repairId?: string | null;
  customerId?: string | null;
  userId?: string | null;
}

/** ClickSend's per-message answers that mean "not sent", in words for staff. */
const CLICKSEND_REASONS: Record<string, string> = {
  INVALID_RECIPIENT: 'ClickSend did not accept that phone number.',
  INSUFFICIENT_CREDIT: 'The text account is out of credit. Ask Truedesk.',
  INVALID_SENDER_ID:
    "The shop's sending number was not accepted. Ask Truedesk.",
  COUNTRY_NOT_ENABLED: 'Texts to that country are not switched on.',
  THROTTLED: 'Too many texts at once. Try again in a minute.',
  OPTED_OUT: 'This customer has opted out of texts.',
};

@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);
  private readonly sendUrl = 'https://rest.clicksend.com/v3/sms/send';

  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  private credentials(): { username: string; apiKey: string } | null {
    const username = this.configService.get<string>('CLICKSEND_USERNAME');
    const apiKey = this.configService.get<string>('CLICKSEND_API_KEY');
    return username && apiKey ? { username, apiKey } : null;
  }

  /** The number (or name) texts are sent from. */
  private sender(): string | null {
    return this.configService.get<string>('CLICKSEND_FROM')?.trim() || null;
  }

  getStatus(): SmsStatus {
    const ready = this.credentials() !== null;
    return {
      canSend: ready,
      number: ready ? this.sender() : null,
      message: ready ? null : SMS_NOT_SET_UP,
    };
  }

  /** Send one text and record it, whether or not it went. */
  async sendSMS(tenantId: string, input: SendSmsInput): Promise<SMSResult> {
    const credentials = this.credentials();
    if (!credentials) return { success: false, error: SMS_NOT_SET_UP };

    const phone = toE164(input.to);
    if (!phone) {
      return {
        success: false,
        error: "That phone number doesn't look right, so the text wasn't sent.",
      };
    }
    const checked = checkText(input.message);
    if (checked.ok === false) return { success: false, error: checked.error };

    const id = newId();
    const outcome = await this.callClickSend(credentials, {
      to: phone,
      body: checked.text,
      reference: id,
    });

    const now = new Date();
    try {
      await this.prisma.sms_messages.create({
        data: {
          id,
          tenantId,
          phone,
          text: checked.text,
          senderName: input.senderName?.trim() || null,
          sentAt: now,
          status: outcome.success ? 'sent' : 'failed',
          statusDetail: outcome.success ? null : outcome.error,
          providerMessageId: outcome.providerMessageId ?? null,
          repairId: input.repairId ?? null,
          customerId: input.customerId ?? null,
          createdBy: input.userId ?? null,
          updatedAt: now,
        },
      });
    } catch (error) {
      // The text itself is what matters; a failed record must not hide it.
      this.logger.error(`Could not record a text: ${error?.message}`);
    }

    return outcome.success
      ? { success: true, messageId: id }
      : { success: false, messageId: id, error: outcome.error };
  }

  private async callClickSend(
    credentials: { username: string; apiKey: string },
    message: { to: string; body: string; reference: string },
  ): Promise<{ success: boolean; providerMessageId?: string; error?: string }> {
    const from = this.sender();
    try {
      const response = await axios.post(
        this.sendUrl,
        {
          messages: [
            {
              source: 'truedesk-pos',
              to: message.to,
              body: message.body,
              custom_string: message.reference,
              ...(from ? { from } : {}),
            },
          ],
        },
        {
          auth: {
            username: credentials.username,
            password: credentials.apiKey,
          },
          headers: { 'Content-Type': 'application/json' },
          timeout: 15000,
        },
      );

      const result = response.data?.data?.messages?.[0];
      const status: string | undefined = result?.status;
      if (status === 'SUCCESS') {
        this.logger.log(`Text accepted by ClickSend (${result.message_id})`);
        return { success: true, providerMessageId: String(result.message_id) };
      }
      this.logger.warn(`ClickSend did not send the text: ${status}`);
      return {
        success: false,
        error:
          CLICKSEND_REASONS[status ?? ''] ??
          `ClickSend did not send the text (${status ?? 'no reason given'}).`,
      };
    } catch (error) {
      const httpStatus: number | undefined = error?.response?.status;
      this.logger.error(
        `ClickSend request failed [HTTP ${httpStatus ?? 'none'}]`,
      );
      if (httpStatus === 401 || httpStatus === 403) {
        return {
          success: false,
          error: 'The text account login was refused. Ask Truedesk.',
        };
      }
      return {
        success: false,
        error: httpStatus
          ? `The text service answered with an error (${httpStatus}). Try again.`
          : 'The text service could not be reached. Check the connection and try again.',
      };
    }
  }

  /** The texts sent for a repair, oldest first. */
  async listMessages(tenantId: string, repairId: string) {
    const rows = await this.prisma.sms_messages.findMany({
      where: { tenantId, repairId },
      orderBy: { sentAt: 'asc' },
      take: 200,
    });
    return {
      messages: rows.map((m) => ({
        id: m.id,
        text: m.text,
        senderName: m.senderName,
        sentAt: m.sentAt.toISOString(),
        status: m.status,
        statusDetail: m.statusDetail,
        repairId: m.repairId,
      })),
    };
  }

  sendRepairStatusSMS(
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
      senderName: context.senderName,
      repairId: context.repairId,
      customerId: context.customerId,
      userId: context.userId,
    });
  }
}
