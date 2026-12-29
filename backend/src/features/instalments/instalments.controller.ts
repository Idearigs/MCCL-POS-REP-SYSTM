import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../shared/guards/jwt-auth.guard';
import { TenantGuard } from '../../shared/guards/tenant.guard';
import { CurrentUser } from '../../shared/decorators/user.decorator';
import { InstalmentsService } from './instalments.service';
import {
  CreateInstalmentPlanDto,
  InstalmentQueryDto,
  RecordInstalmentPaymentDto,
  UpdateInstalmentPlanDto,
} from './instalments.dto';

interface AuthedUser {
  id: string;
  tenantId: string;
}

/**
 * Purchases paid by instalments. Records always belong to the signed-in
 * user's own shop (taken from their login).
 */
@ApiTags('Instalments')
@Controller('instalments')
@UseGuards(JwtAuthGuard, TenantGuard)
@ApiBearerAuth('access-token')
export class InstalmentsController {
  constructor(private readonly instalments: InstalmentsService) {}

  @Get()
  @ApiOperation({ summary: 'List instalment records' })
  findAll(@CurrentUser() user: AuthedUser, @Query() query: InstalmentQueryDto) {
    return this.instalments.findAll(user.tenantId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One instalment record with its payment history' })
  findOne(@CurrentUser() user: AuthedUser, @Param('id') id: string) {
    return this.instalments.findOne(user.tenantId, id);
  }

  @Post()
  @ApiOperation({ summary: 'Start an instalment record' })
  create(
    @CurrentUser() user: AuthedUser,
    @Body() dto: CreateInstalmentPlanDto,
  ) {
    return this.instalments.create(user.tenantId, user.id, dto);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Change the description, reference, plan or notes' })
  update(
    @CurrentUser() user: AuthedUser,
    @Param('id') id: string,
    @Body() dto: UpdateInstalmentPlanDto,
  ) {
    return this.instalments.update(user.tenantId, id, dto);
  }

  @Post(':id/payments')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record a payment received' })
  recordPayment(
    @CurrentUser() user: AuthedUser,
    @Param('id') id: string,
    @Body() dto: RecordInstalmentPaymentDto,
  ) {
    return this.instalments.recordPayment(user.tenantId, user.id, id, dto);
  }
}
