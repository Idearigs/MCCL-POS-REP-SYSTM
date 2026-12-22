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
import { CurrentUser } from '../../shared/decorators/user.decorator';
import { PrismaService } from '../../core/prisma/prisma.service';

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
  getStatus() {
    return this.smsService.getStatus();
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
      senderName: user.firstName,
      repairId: repair?.id ?? null,
      customerId: customer?.id ?? repair?.customerId ?? null,
      userId: user.id,
    });
    return {
      success: result.success,
      messageId: result.messageId,
      message: result.success ? 'Text sent' : 'Text not sent',
      error: result.error,
    };
  }

  @Get('messages')
  @ApiOperation({ summary: 'Texts sent for a repair' })
  messages(
    @CurrentUser() user: AuthedUser,
    @Query('repairId') repairId?: string,
  ) {
    if (!repairId) throw new BadRequestException('Give a repairId.');
    return this.smsService.listMessages(user.tenantId, repairId);
  }
}
