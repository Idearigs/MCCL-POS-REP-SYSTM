import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ThrottlerGuard } from '@nestjs/throttler';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { SmsService } from './sms.service';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { RolesGuard } from '../../shared/guards/roles.guard';
import { Roles } from '../../shared/decorators/roles.decorator';
import { CurrentUser } from '../../shared/decorators/user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';

class ConnectSmsDto {
  @IsString()
  @MinLength(4)
  @MaxLength(64)
  pairingCode: string;
}

class SendSmsDto {
  @IsString()
  @MinLength(5)
  @MaxLength(32)
  to: string;

  @IsString()
  @MinLength(1)
  @MaxLength(2000) // the real limit (459) is checked with a clear message
  message: string;

  @IsOptional()
  @IsString()
  repairId?: string;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  customerName?: string;
}

interface AuthedUser {
  id: string;
  tenantId: string;
  firstName?: string;
}

/**
 * Texts to customers. The shop is always the signed-in user's own shop (from
 * their login, not a request header), because every text costs that shop.
 */
@ApiTags('SMS')
@Controller('sms')
@UseGuards(ThrottlerGuard, JwtAuthGuard, TenantGuard)
@ApiBearerAuth('access-token')
export class SmsController {
  constructor(
    private readonly smsService: SmsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether this shop can send texts' })
  getStatus(@CurrentUser() user: AuthedUser) {
    return this.smsService.getStatus(user.tenantId);
  }

  @Post('connect')
  @HttpCode(HttpStatus.OK)
  @Roles('OWNER')
  @UseGuards(RolesGuard)
  @ApiOperation({
    summary: 'Connect this shop with a connection code from Truedesk (OWNER)',
  })
  async connect(@CurrentUser() user: AuthedUser, @Body() body: ConnectSmsDto) {
    try {
      return await this.smsService.connect(user.tenantId, body.pairingCode);
    } catch (error) {
      throw new BadRequestException(error?.message || 'Could not connect.');
    }
  }

  @Post('send')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a text to a customer' })
  async sendSMS(@CurrentUser() user: AuthedUser, @Body() body: SendSmsDto) {
    // A repair or customer from another shop is never attached to the text.
    const [repair, customer] = await Promise.all([
      body.repairId
        ? this.prisma.repairs.findFirst({
            where: { id: body.repairId, tenantId: user.tenantId },
            select: { id: true, customerId: true },
          })
        : null,
      body.customerId
        ? this.prisma.customers.findFirst({
            where: { id: body.customerId, tenantId: user.tenantId },
            select: { id: true },
          })
        : null,
    ]);

    const result = await this.smsService.sendSMS(user.tenantId, {
      to: body.to,
      message: body.message,
      customerName: body.customerName,
      senderName: user.firstName,
      repairId: repair?.id ?? null,
      customerId: customer?.id ?? repair?.customerId ?? null,
      userId: user.id,
    });
    return {
      success: result.success,
      queued: result.queued === true,
      messageId: result.messageId,
      message: result.success
        ? result.queued
          ? 'Saved. It will be sent as soon as Truedesk Cloud can be reached.'
          : 'Text handed to Truedesk Cloud'
        : 'Text not sent',
      error: result.error,
    };
  }

  @Get('messages')
  @ApiOperation({
    summary:
      'Texts and replies for a repair, or the conversation with a number',
  })
  async messages(
    @CurrentUser() user: AuthedUser,
    @Query('repairId') repairId?: string,
    @Query('phone') phone?: string,
    @Query('refresh') refresh?: string,
  ) {
    if (!repairId && !phone) {
      throw new BadRequestException('Give a repairId or a phone number.');
    }
    // Ask the cloud for the latest delivery results and replies first.
    if (refresh === 'true') await this.smsService.sync(user.tenantId);
    return this.smsService.listMessages(user.tenantId, { repairId, phone });
  }
}
