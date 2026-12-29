import { Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export const PAYMENT_METHODS = ['CASH', 'CARD'];

export class CreateInstalmentPlanDto {
  @IsString()
  @MinLength(1)
  customerId: string;

  @IsString()
  @MinLength(1, { message: 'Item description is required' })
  @MaxLength(500)
  itemDescription: string;

  /** The shop's reference number. One is made up when this is left empty. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;

  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Total price must be an amount in pounds and pence' },
  )
  @Min(0.01, { message: 'Total price must be more than zero' })
  totalPrice: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Deposit must be an amount in pounds and pence' },
  )
  @Min(0, { message: 'Deposit cannot be negative' })
  deposit?: number;

  @IsOptional()
  @IsIn(PAYMENT_METHODS, { message: 'Deposit method must be CASH or CARD' })
  depositMethod?: string;

  @IsString()
  @MinLength(1, { message: 'The agreed payment plan is required' })
  @MaxLength(500)
  agreedPlan: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;
}

export class UpdateInstalmentPlanDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  itemDescription?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  reference?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  agreedPlan?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

export class RecordInstalmentPaymentDto {
  @Type(() => Number)
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Amount must be in pounds and pence' },
  )
  @Min(0.01, { message: 'Amount must be more than zero' })
  amount: number;

  @IsIn(PAYMENT_METHODS, { message: 'Payment method must be CASH or CARD' })
  method: string;

  /** When the payment was received. Today when left empty. */
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class InstalmentQueryDto {
  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsIn(['outstanding', 'paid'])
  status?: 'outstanding' | 'paid';

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  limit?: number;
}
