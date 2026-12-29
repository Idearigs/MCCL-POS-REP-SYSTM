import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../core/prisma/prisma.service';
import { generateId } from '../../shared/utils/id-generator';
import {
  CreateInstalmentPlanDto,
  InstalmentQueryDto,
  RecordInstalmentPaymentDto,
  UpdateInstalmentPlanDto,
} from './instalments.dto';

/** Pounds as whole pence, so sums never drift. */
const toPence = (value: unknown): number =>
  Math.round(Number(value ?? 0) * 100);
const toPounds = (pence: number): number => pence / 100;

export type InstalmentStatus = 'OUTSTANDING' | 'FULLY_PAID';

export interface InstalmentTotals {
  totalPrice: number;
  deposit: number;
  /** Deposit plus every payment received. */
  totalPaid: number;
  outstanding: number;
  status: InstalmentStatus;
}

/** What has been paid and what is still owed on a plan. */
export function instalmentTotals(
  totalPrice: unknown,
  deposit: unknown,
  paymentAmounts: unknown[],
): InstalmentTotals {
  const total = toPence(totalPrice);
  const dep = toPence(deposit);
  const paid =
    dep + paymentAmounts.reduce<number>((sum, a) => sum + toPence(a), 0);
  const outstanding = Math.max(0, total - paid);
  return {
    totalPrice: toPounds(total),
    deposit: toPounds(dep),
    totalPaid: toPounds(paid),
    outstanding: toPounds(outstanding),
    status: outstanding === 0 ? 'FULLY_PAID' : 'OUTSTANDING',
  };
}

type PlanRow = {
  id: string;
  tenantId: string;
  customerId: string;
  reference: string;
  itemDescription: string;
  totalPrice: unknown;
  deposit: unknown;
  depositMethod: string | null;
  agreedPlan: string;
  notes: string | null;
  startDate: Date;
  createdAt: Date;
  updatedAt: Date;
  payments: {
    id: string;
    paidAt: Date;
    amount: unknown;
    method: string;
    note: string | null;
    recordedBy: string;
  }[];
};

type CustomerRow = {
  id: string;
  title: string | null;
  firstName: string;
  lastName: string;
  phone: string;
  landline: string | null;
  email: string | null;
  houseNumber: string | null;
  address: string | null;
  postalCode: string | null;
};

const CUSTOMER_FIELDS = {
  id: true,
  title: true,
  firstName: true,
  lastName: true,
  phone: true,
  landline: true,
  email: true,
  houseNumber: true,
  address: true,
  postalCode: true,
} as const;

@Injectable()
export class InstalmentsService {
  private readonly logger = new Logger(InstalmentsService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * One plan as the shop sees it: the purchase, the customer, the full payment
   * history with the balance after each payment, and the totals.
   */
  private present(
    plan: PlanRow,
    customer: CustomerRow | undefined,
    staff: Map<string, string>,
  ) {
    const payments = [...plan.payments].sort(
      (a, b) => a.paidAt.getTime() - b.paidAt.getTime(),
    );
    const totals = instalmentTotals(
      plan.totalPrice,
      plan.deposit,
      payments.map((p) => p.amount),
    );

    let owed = toPence(plan.totalPrice) - toPence(plan.deposit);
    const history = payments.map((payment) => {
      owed = Math.max(0, owed - toPence(payment.amount));
      return {
        id: payment.id,
        paidAt: payment.paidAt.toISOString(),
        amount: toPounds(toPence(payment.amount)),
        method: payment.method,
        note: payment.note,
        recordedBy: staff.get(payment.recordedBy) ?? null,
        balanceAfter: toPounds(owed),
      };
    });

    return {
      id: plan.id,
      reference: plan.reference,
      itemDescription: plan.itemDescription,
      agreedPlan: plan.agreedPlan,
      notes: plan.notes,
      startDate: plan.startDate.toISOString(),
      depositMethod: plan.depositMethod,
      createdAt: plan.createdAt.toISOString(),
      updatedAt: plan.updatedAt.toISOString(),
      customer: customer
        ? {
            id: customer.id,
            title: customer.title,
            firstName: customer.firstName,
            lastName: customer.lastName,
            phone: customer.phone,
            landline: customer.landline,
            email: customer.email,
            houseNumber: customer.houseNumber,
            address: customer.address,
            postalCode: customer.postalCode,
          }
        : null,
      ...totals,
      balanceAfterDeposit: toPounds(
        Math.max(0, toPence(plan.totalPrice) - toPence(plan.deposit)),
      ),
      lastPaymentAt: history.at(-1)?.paidAt ?? null,
      payments: history,
    };
  }

  private async presentMany(tenantId: string, plans: PlanRow[]) {
    const customerIds = [...new Set(plans.map((p) => p.customerId))];
    const staffIds = [
      ...new Set(plans.flatMap((p) => p.payments.map((x) => x.recordedBy))),
    ];
    const customers: CustomerRow[] = customerIds.length
      ? await this.prisma.customers.findMany({
          where: { tenantId, id: { in: customerIds } },
          select: CUSTOMER_FIELDS,
        })
      : [];
    const staff: { id: string; firstName: string; lastName: string }[] =
      staffIds.length
        ? await this.prisma.users.findMany({
            where: { tenantId, id: { in: staffIds } },
            select: { id: true, firstName: true, lastName: true },
          })
        : [];
    const customerById = new Map(customers.map((c) => [c.id, c]));
    const staffById = new Map(
      staff.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]),
    );
    return plans.map((plan) =>
      this.present(plan, customerById.get(plan.customerId), staffById),
    );
  }

  private async load(tenantId: string, id: string): Promise<PlanRow> {
    const plan = await this.prisma.instalment_plans.findFirst({
      where: { id, tenantId },
      include: { payments: true },
    });
    if (!plan) throw new NotFoundException('Instalment record not found');
    return plan;
  }

  async findOne(tenantId: string, id: string) {
    const [view] = await this.presentMany(tenantId, [
      await this.load(tenantId, id),
    ]);
    return view;
  }

  /** The shop's instalment records, newest first, with a summary of what is owed. */
  async findAll(tenantId: string, query: InstalmentQueryDto) {
    const search = query.search?.trim();
    let customerIds: string[] | undefined;
    if (search) {
      const matches = await this.prisma.customers.findMany({
        where: {
          tenantId,
          OR: [
            { firstName: { contains: search, mode: 'insensitive' } },
            { lastName: { contains: search, mode: 'insensitive' } },
            { phone: { contains: search } },
            { landline: { contains: search } },
            { email: { contains: search, mode: 'insensitive' } },
          ],
        },
        select: { id: true },
        take: 500,
      });
      customerIds = matches.map((c) => c.id);
    }

    const plans = await this.prisma.instalment_plans.findMany({
      where: {
        tenantId,
        ...(search
          ? {
              OR: [
                { reference: { contains: search, mode: 'insensitive' } },
                { itemDescription: { contains: search, mode: 'insensitive' } },
                { customerId: { in: customerIds ?? [] } },
              ],
            }
          : {}),
      },
      include: { payments: true },
      orderBy: { createdAt: 'desc' },
    });

    // Paid or outstanding depends on the payments, so it is worked out here.
    const all = await this.presentMany(tenantId, plans);
    const wanted =
      query.status === 'paid'
        ? all.filter((p) => p.status === 'FULLY_PAID')
        : query.status === 'outstanding'
          ? all.filter((p) => p.status === 'OUTSTANDING')
          : all;

    const page = query.page ?? 1;
    const limit = Math.min(query.limit ?? 50, 200);
    return {
      data: wanted.slice((page - 1) * limit, page * limit),
      meta: {
        page,
        limit,
        total: wanted.length,
        totalPages: Math.max(1, Math.ceil(wanted.length / limit)),
      },
      summary: {
        records: all.length,
        outstandingRecords: all.filter((p) => p.status === 'OUTSTANDING')
          .length,
        totalOutstanding: toPounds(
          all.reduce((sum, p) => sum + toPence(p.outstanding), 0),
        ),
      },
    };
  }

  private async nextReference(tenantId: string): Promise<string> {
    const count = await this.prisma.instalment_plans.count({
      where: { tenantId },
    });
    for (let n = count + 1; ; n++) {
      const reference = `INS-${String(n).padStart(4, '0')}`;
      const taken = await this.prisma.instalment_plans.findFirst({
        where: { tenantId, reference },
        select: { id: true },
      });
      if (!taken) return reference;
    }
  }

  async create(tenantId: string, userId: string, dto: CreateInstalmentPlanDto) {
    const customer = await this.prisma.customers.findFirst({
      where: { id: dto.customerId, tenantId },
      select: { id: true },
    });
    if (!customer) throw new NotFoundException('Customer not found');

    const deposit = dto.deposit ?? 0;
    if (toPence(deposit) > toPence(dto.totalPrice)) {
      throw new BadRequestException(
        'The deposit cannot be more than the total price',
      );
    }
    if (toPence(deposit) > 0 && !dto.depositMethod) {
      throw new BadRequestException(
        'Say whether the deposit was paid by cash or card',
      );
    }

    const reference =
      dto.reference?.trim() || (await this.nextReference(tenantId));
    const clash = await this.prisma.instalment_plans.findFirst({
      where: { tenantId, reference },
      select: { id: true },
    });
    if (clash) {
      throw new ConflictException(
        `Reference ${reference} is already used on another instalment record`,
      );
    }

    const now = new Date();
    const plan = await this.prisma.instalment_plans.create({
      data: {
        id: generateId(),
        tenantId,
        customerId: customer.id,
        reference,
        itemDescription: dto.itemDescription.trim(),
        totalPrice: dto.totalPrice,
        deposit,
        depositMethod: toPence(deposit) > 0 ? dto.depositMethod : null,
        agreedPlan: dto.agreedPlan.trim(),
        notes: dto.notes?.trim() || null,
        startDate: dto.startDate ? new Date(dto.startDate) : now,
        createdBy: userId,
        updatedAt: now,
      },
    });
    this.logger.log(
      `Instalment record ${reference} created in tenant ${tenantId}`,
    );
    return this.findOne(tenantId, plan.id);
  }

  async update(tenantId: string, id: string, dto: UpdateInstalmentPlanDto) {
    await this.load(tenantId, id);
    if (dto.reference) {
      const clash = await this.prisma.instalment_plans.findFirst({
        where: { tenantId, reference: dto.reference.trim(), id: { not: id } },
        select: { id: true },
      });
      if (clash) {
        throw new ConflictException(
          `Reference ${dto.reference.trim()} is already used on another instalment record`,
        );
      }
    }
    await this.prisma.instalment_plans.update({
      where: { id },
      data: {
        ...(dto.itemDescription !== undefined
          ? { itemDescription: dto.itemDescription.trim() }
          : {}),
        ...(dto.reference !== undefined
          ? { reference: dto.reference.trim() }
          : {}),
        ...(dto.agreedPlan !== undefined
          ? { agreedPlan: dto.agreedPlan.trim() }
          : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes.trim() || null } : {}),
        updatedAt: new Date(),
      },
    });
    return this.findOne(tenantId, id);
  }

  /**
   * Record a payment. The plan row is locked while the balance is checked, so
   * two tills taking a payment at once cannot take more than is owed.
   */
  async recordPayment(
    tenantId: string,
    userId: string,
    id: string,
    dto: RecordInstalmentPaymentDto,
  ) {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM instalment_plans
        WHERE id = ${id} AND "tenantId" = ${tenantId}
        FOR UPDATE
      `;
      const plan = await tx.instalment_plans.findFirst({
        where: { id, tenantId },
        include: { payments: true },
      });
      if (!plan) throw new NotFoundException('Instalment record not found');

      const totals = instalmentTotals(
        plan.totalPrice,
        plan.deposit,
        plan.payments.map((p) => p.amount),
      );
      if (totals.status === 'FULLY_PAID') {
        throw new BadRequestException('This purchase is already fully paid');
      }
      if (toPence(dto.amount) > toPence(totals.outstanding)) {
        throw new BadRequestException(
          `Only £${totals.outstanding.toFixed(2)} is outstanding, so £${dto.amount.toFixed(2)} is too much`,
        );
      }

      const now = new Date();
      await tx.instalment_payments.create({
        data: {
          id: generateId(),
          planId: id,
          tenantId,
          paidAt: dto.paidAt ? new Date(dto.paidAt) : now,
          amount: dto.amount,
          method: dto.method,
          note: dto.note?.trim() || null,
          recordedBy: userId,
        },
      });
      await tx.instalment_plans.update({
        where: { id },
        data: { updatedAt: now },
      });
    });
    return this.findOne(tenantId, id);
  }
}
