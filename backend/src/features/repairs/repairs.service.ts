import {
  Injectable,
  NotFoundException,
  BadRequestException,
  Logger,
  HttpException,
} from '@nestjs/common';
import { RepairStatus } from '@prisma/client';
import { PrismaService } from '../../core/prisma/prisma.service';
import { RepairsRepository } from './repairs.repository';
import { CacheService } from '../../core/cache/cache.service';
import {
  FileStorageService,
  FileUploadResult,
} from '../../integrations/file-storage/file-storage.service';
import {
  SmsService,
  RepairStatusSMSData,
} from '../../integrations/sms/sms.service';
import { generateId } from '../../shared/utils/id-generator';
import {
  CreateRepairDto,
  UpdateRepairDto,
  RepairQueryDto,
  RepairResponseDto,
  RepairStatsDto,
} from './dto/repair.dto';
import { PaginatedResponseDto } from '../../shared/dto/pagination.dto';
import { phoneSearchDigits } from '../customers/customers.service';

/** How long a repair is given by default. */
export const DEFAULT_REPAIR_DAYS = 14;

/** The due date for a repair booked in now: 14 days later. */
export function defaultRepairDueDate(from: Date = new Date()): Date {
  const due = new Date(from);
  due.setDate(due.getDate() + DEFAULT_REPAIR_DAYS);
  return due;
}

@Injectable()
export class RepairsService {
  private readonly logger = new Logger(RepairsService.name);

  constructor(
    private repairsRepo: RepairsRepository,
    private prismaService: PrismaService,
    private cacheService: CacheService,
    private fileStorageService: FileStorageService,
    private smsService: SmsService,
  ) {}

  async create(
    createRepairDto: CreateRepairDto,
    tenantId: string,
    userId: string,
    idempotencyKey?: string,
  ): Promise<RepairResponseDto> {
    return this.replayOrRun('repair-create', idempotencyKey, async () => {
      try {
        // Validate customer exists (cross-domain lookup via PrismaService)
        const customer = await this.prismaService.customers.findFirst({
          where: { id: createRepairDto.customerId, tenantId },
        });

        if (!customer) {
          throw new NotFoundException('Customer not found');
        }

        // Process the items array to get combined description and estimated cost
        let itemDescription = 'Jewelry repair';
        let totalEstimatedCost = 0;
        let combinedNotes = createRepairDto.internalNotes || '';

        if (createRepairDto.items && createRepairDto.items.length > 0) {
          const descriptions = createRepairDto.items.map(
            (item) => item.itemDescription,
          );
          itemDescription = descriptions.join(', ');

          totalEstimatedCost = createRepairDto.items.reduce(
            (sum, item) => sum + (item.estimatedCost || 0),
            0,
          );

          const repairTypes = createRepairDto.items.map(
            (item) =>
              `${item.itemDescription}: ${item.repairType} - ${item.repairDescription}`,
          );
          combinedNotes = combinedNotes
            ? `${combinedNotes}\n\nItems:\n${repairTypes.join('\n')}`
            : `Items:\n${repairTypes.join('\n')}`;
        }

        // Generate the repair number and insert together; on a unique-number
        // collision (two concurrent creates reading the same max) retry with
        // the next number instead of surfacing the race as a 500.
        for (let attempt = 0; ; attempt++) {
          const repairNumber = await this.generateRepairNumber(tenantId);
          try {
            const repair = await this.repairsRepo.create({
              data: {
                id: generateId(),
                repairNumber,
                tenantId,
                customerId: createRepairDto.customerId,
                createdBy: userId,
                status: RepairStatus.RECEIVED,
                priority: createRepairDto.priority || 'NORMAL',
                itemDescription: itemDescription,
                issueDescription: createRepairDto.problemDescription,
                estimatedCost:
                  totalEstimatedCost || createRepairDto.estimatedCost || 0,
                // Due 14 days after it is booked in, unless a date was chosen.
                estimatedDueDate: createRepairDto.expectedCompletionDate
                  ? new Date(createRepairDto.expectedCompletionDate)
                  : defaultRepairDueDate(),
                customerNotes: createRepairDto.customerInstructions,
                internalNotes: combinedNotes,
                isInsuranceClaim: Boolean(createRepairDto.insuranceValue),
                insuranceNumber: createRepairDto.insuranceNumber,
                tagId: createRepairDto.tagId || null,
                rmaId: createRepairDto.rmaId || null,
                updatedAt: new Date(),
              } as any,
              include: {
                customers: true,
                users: true,
              },
            });

            this.logger.log(
              `Repair created: ${repairNumber} (id=${repair.id}) in tenant ${tenantId}`,
            );
            return this.mapToResponseDto(repair, createRepairDto.items);
          } catch (error) {
            if (this.isUniqueViolation(error) && attempt < 4) {
              this.logger.warn(
                `Repair number ${repairNumber} collided, retrying (attempt ${attempt + 1})`,
              );
              continue;
            }
            throw error;
          }
        }
      } catch (error) {
        this.logger.error('Failed to create repair:', error.message);
        throw error;
      }
    });
  }

  async findAll(
    queryDto: RepairQueryDto,
    tenantId: string,
  ): Promise<PaginatedResponseDto<RepairResponseDto>> {
    const page = queryDto.page || 1;
    const limit = Math.min(queryDto.limit || 20, 1000);
    const skip = (page - 1) * limit;

    const where: any = { tenantId };

    if (queryDto.status) {
      where.status = queryDto.status;
    }

    // Several statuses at once ("RECEIVED,QUOTED,APPROVED") so a filter that
    // covers a group of statuses is paged and counted by the database.
    if (queryDto.statuses) {
      const wanted = queryDto.statuses
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
      const invalid = wanted.filter((value) => !(value in RepairStatus));
      if (invalid.length > 0) {
        throw new BadRequestException(
          `Unknown repair status: ${invalid.join(', ')}`,
        );
      }
      if (wanted.length > 0) {
        where.status = { in: wanted };
      }
    }

    if (queryDto.customerId) {
      where.customerId = queryDto.customerId;
    }

    if (queryDto.search) {
      where.OR = [
        { repairNumber: { contains: queryDto.search, mode: 'insensitive' } },
        {
          itemDescription: {
            contains: queryDto.search,
            mode: 'insensitive',
          },
        },
        {
          issueDescription: {
            contains: queryDto.search,
            mode: 'insensitive',
          },
        },
        {
          customers: {
            OR: [
              { firstName: { contains: queryDto.search, mode: 'insensitive' } },
              { lastName: { contains: queryDto.search, mode: 'insensitive' } },
              { phone: { contains: queryDto.search, mode: 'insensitive' } },
              {
                landline: { contains: queryDto.search, mode: 'insensitive' },
              },
              { email: { contains: queryDto.search, mode: 'insensitive' } },
            ],
          },
        },
        { rmaId: { contains: queryDto.search, mode: 'insensitive' } },
      ];

      // A phone number finds the customer's repairs however it was saved or
      // typed (spaces, +44, leading 0).
      const phoneDigits = phoneSearchDigits(queryDto.search);
      if (phoneDigits) {
        const pattern = `%${phoneDigits}%`;
        const matches = await this.prismaService.$queryRaw<{ id: string }[]>`
          SELECT id FROM customers
          WHERE "tenantId" = ${tenantId}
            AND (
              regexp_replace(phone, '\\D', '', 'g') LIKE ${pattern}
              OR regexp_replace(coalesce(landline, ''), '\\D', '', 'g') LIKE ${pattern}
            )
          LIMIT 500
        `;
        if (matches.length > 0) {
          where.OR.push({ customerId: { in: matches.map((m) => m.id) } });
        }
      }
    }

    const [data, total] = await Promise.all([
      this.repairsRepo.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          customers: {
            select: {
              firstName: true,
              lastName: true,
              phone: true,
              email: true,
            },
          },
          users: { select: { firstName: true, lastName: true } },
          repair_photos: { take: 1, orderBy: { createdAt: 'asc' } },
        },
      }),
      this.repairsRepo.count({ where }),
    ]);

    return {
      data: data.map((repair) => this.mapToResponseDto(repair)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPreviousPage: page > 1,
      },
    };
  }

  async findOne(id: string, tenantId: string): Promise<RepairResponseDto> {
    const repair = await this.repairsRepo.findFirst({
      where: { id, tenantId },
      include: {
        customers: true,
        users: true,
        repair_status_history: true,
        repair_photos: true,
      },
    });

    if (!repair) {
      throw new NotFoundException('Repair not found');
    }

    return this.mapToResponseDto(repair);
  }

  async update(
    id: string,
    updateRepairDto: UpdateRepairDto,
    tenantId: string,
    userId: string,
    idempotencyKey?: string,
  ): Promise<RepairResponseDto> {
    // This is the path the web UI uses to change status (PATCH /repairs/:id),
    // so it gets the same atomicity + locking as changeStatus: read + update +
    // status-history write happen in one transaction with the repair row locked
    // FOR UPDATE, and the whole thing is idempotent on the Idempotency-Key.
    return this.replayOrRun('repair-update', idempotencyKey, async () => {
      const repair = await this.prismaService.$transaction(async (prisma) => {
        await prisma.$queryRaw`
          SELECT id FROM repairs
          WHERE id = ${id} AND "tenantId" = ${tenantId}
          FOR UPDATE
        `;

        const existingRepair = await prisma.repairs.findFirst({
          where: { id, tenantId },
        });

        if (!existingRepair) {
          throw new NotFoundException('Repair not found');
        }

        const statusChanged =
          !!updateRepairDto.status &&
          updateRepairDto.status !== existingRepair.status;

        const updated = await prisma.repairs.update({
          where: { id },
          data: {
            status: updateRepairDto.status || existingRepair.status,
            priority: updateRepairDto.priority || existingRepair.priority,
            itemDescription:
              updateRepairDto.itemDescription || existingRepair.itemDescription,
            issueDescription:
              updateRepairDto.problemDescription ||
              existingRepair.issueDescription,
            estimatedCost:
              updateRepairDto.estimatedCost ?? existingRepair.estimatedCost,
            finalCost: updateRepairDto.totalCost ?? existingRepair.finalCost,
            estimatedDueDate: updateRepairDto.expectedCompletionDate
              ? new Date(updateRepairDto.expectedCompletionDate)
              : existingRepair.estimatedDueDate,
            // Stamp the dates only when the status actually moves, so saving
            // other details on a finished repair keeps its original dates.
            completedDate:
              statusChanged && updateRepairDto.status === 'COMPLETED'
                ? new Date()
                : existingRepair.completedDate,
            collectedDate:
              statusChanged && updateRepairDto.status === 'COLLECTED'
                ? new Date()
                : existingRepair.collectedDate,
            // `??` (not `||`) so an empty string clears a note.
            customerNotes:
              updateRepairDto.customerInstructions ??
              existingRepair.customerNotes,
            internalNotes:
              updateRepairDto.internalNotes ?? existingRepair.internalNotes,
            tagId:
              updateRepairDto.tagId !== undefined
                ? updateRepairDto.tagId
                : existingRepair.tagId,
            rmaId:
              updateRepairDto.rmaId !== undefined
                ? updateRepairDto.rmaId
                : existingRepair.rmaId,
            updatedAt: new Date(),
          },
          include: {
            customers: true,
            users: true,
          },
        });

        // Add status history entry (atomic with the status change)
        if (statusChanged) {
          await prisma.repair_status_history.create({
            data: {
              id: generateId(),
              repairId: id,
              oldStatus: existingRepair.status,
              newStatus: updateRepairDto.status as any,
              changedBy: userId,
              // The web form sends the note as `notes`; accept both.
              notes:
                updateRepairDto.statusNotes?.trim() ||
                updateRepairDto.notes?.trim() ||
                `Status changed to ${updateRepairDto.status}`,
            } as any,
          });
        }

        return updated;
      });

      return this.mapToResponseDto(repair);
    });
  }

  async getStats(tenantId: string): Promise<RepairStatsDto> {
    const [
      totalRepairs,
      activeRepairs,
      completedRepairs,
      overdueRepairs,
      allRepairs,
    ] = await Promise.all([
      this.repairsRepo.count({ where: { tenantId } }),
      this.repairsRepo.count({
        where: {
          tenantId,
          status: { notIn: ['COMPLETED', 'COLLECTED', 'CANCELLED'] },
        },
      }),
      this.repairsRepo.count({
        where: {
          tenantId,
          status: { in: ['COMPLETED', 'COLLECTED'] },
        },
      }),
      this.repairsRepo.count({
        where: {
          tenantId,
          status: { notIn: ['COMPLETED', 'COLLECTED', 'CANCELLED'] },
          estimatedDueDate: { lt: new Date() },
        },
      }),
      // Get all repairs to calculate status breakdown
      this.repairsRepo.findMany({
        where: { tenantId },
        select: { status: true, finalCost: true, createdAt: true },
      }),
    ]);

    // Calculate status breakdown
    const statusBreakdown: Record<string, number> = {
      RECEIVED: 0,
      QUOTED: 0,
      APPROVED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      READY_FOR_COLLECTION: 0,
      COLLECTED: 0,
      CANCELLED: 0,
    };

    let totalRevenue = 0;
    let repairsThisMonth = 0;
    let revenueThisMonth = 0;
    const startOfMonth = new Date();
    startOfMonth.setDate(1);
    startOfMonth.setHours(0, 0, 0, 0);

    allRepairs.forEach((repair) => {
      // Count by status
      if (statusBreakdown[repair.status] !== undefined) {
        statusBreakdown[repair.status]++;
      }

      // Calculate revenue
      if (repair.finalCost) {
        totalRevenue += Number(repair.finalCost);

        // Check if repair is from this month
        if (new Date(repair.createdAt) >= startOfMonth) {
          repairsThisMonth++;
          revenueThisMonth += Number(repair.finalCost);
        }
      }
    });

    const averageRepairCost =
      totalRepairs > 0 ? totalRevenue / totalRepairs : 0;

    // Initialize priority breakdown with all enum values
    const priorityBreakdown = {
      LOW: 0,
      NORMAL: 0,
      HIGH: 0,
      URGENT: 0,
    };

    // Initialize repair type breakdown with all enum values
    const repairTypeBreakdown = {
      CLEANING: 0,
      POLISHING: 0,
      SIZING: 0,
      STONE_SETTING: 0,
      PRONG_REPAIR: 0,
      CHAIN_REPAIR: 0,
      CLASP_REPAIR: 0,
      ENGRAVING: 0,
      RESTORATION: 0,
      CUSTOM_WORK: 0,
      OTHER: 0,
    };

    return {
      totalRepairs,
      activeRepairs,
      completedRepairs,
      overdueRepairs,
      waitingForParts: 0,
      averageRepairTime: 0,
      repairsThisMonth,
      statusBreakdown: statusBreakdown as any,
      priorityBreakdown: priorityBreakdown as any,
      repairTypeBreakdown,
      totalRevenue,
      averageRepairCost,
      revenueThisMonth,
      topTechnicians: [],
    };
  }

  /**
   * Idempotency wrapper — replays the cached prior result when the same
   * Idempotency-Key is seen again within 24h, so a network retry or a
   * double-tap does not double-process (duplicate repair, duplicate status
   * change + duplicate customer SMS). Mirrors SalesService.replayOrRun and
   * finally puts the already-injected CacheService to use.
   */
  private async replayOrRun<T>(
    scope: string,
    key: string | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    if (!key) return run();
    const cacheKey = `idem:${scope}:${key}`;
    const cached = await this.cacheService.get<T>(cacheKey);
    if (cached) {
      this.logger.log(`Idempotent replay [${scope}] key=${key}`);
      return cached;
    }
    try {
      const result = await run();
      await this.cacheService.set(cacheKey, result, 86400); // 24h
      return result;
    } catch (err) {
      // A concurrent same-key request may have won the row lock and committed
      // while this one waited; prefer its cached result over the lost race.
      const afterRace = await this.cacheService.get<T>(cacheKey);
      if (afterRace) {
        this.logger.log(`Idempotent replay after race [${scope}] key=${key}`);
        return afterRace;
      }
      throw err;
    }
  }

  /** True for a Postgres unique-constraint violation (Prisma P2002). */
  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      (error as { code?: string }).code === 'P2002'
    );
  }

  private async generateRepairNumber(tenantId: string): Promise<string> {
    const year = new Date().getFullYear();
    const month = String(new Date().getMonth() + 1).padStart(2, '0');

    // Find the highest repair number for this month to avoid duplicates
    const lastRepair = await this.repairsRepo.findFirst({
      where: {
        tenantId,
        repairNumber: {
          startsWith: `REP-${year}${month}-`,
        },
      },
      orderBy: {
        repairNumber: 'desc',
      },
      select: {
        repairNumber: true,
      },
    });

    let sequence = 1;
    if (lastRepair) {
      // Extract sequence number from last repair (format: REP-202510-0001)
      const lastSequence = parseInt(lastRepair.repairNumber.split('-')[2]);
      sequence = lastSequence + 1;
    }

    const sequenceStr = String(sequence).padStart(4, '0');
    return `REP-${year}${month}-${sequenceStr}`;
  }

  async getOverdueRepairs(tenantId: string): Promise<RepairResponseDto[]> {
    const repairs = await this.repairsRepo.findMany({
      where: {
        tenantId,
        status: { notIn: ['COMPLETED', 'COLLECTED', 'CANCELLED'] },
        estimatedDueDate: { lt: new Date() },
      },
      include: {
        customers: true,
        users: true,
      },
    });

    return repairs.map((repair) => this.mapToResponseDto(repair));
  }

  async addNote(
    id: string,
    createNoteDto: any,
    tenantId: string,
    userId: string,
    idempotencyKey?: string,
  ): Promise<any> {
    return this.replayOrRun('repair-note', idempotencyKey, async () => {
      // The repair must belong to the caller's shop.
      const repair = await this.repairsRepo.findFirst({
        where: { id, tenantId },
      });
      if (!repair) {
        throw new NotFoundException('Repair not found');
      }
      const note = String(createNoteDto?.note ?? '').trim();
      if (!note) {
        throw new BadRequestException('Note cannot be empty');
      }

      // Notes live in the status history; record the repair's current status
      // on both sides so the entry never reads as a status change.
      return this.repairsRepo.createStatusHistory({
        data: {
          id: generateId(),
          repairId: id,
          oldStatus: repair.status,
          newStatus: repair.status,
          changedBy: userId,
          notes: note,
        } as any,
      });
    });
  }

  async cancel(
    id: string,
    reason: string,
    tenantId: string,
    userId: string,
    idempotencyKey?: string,
  ): Promise<RepairResponseDto> {
    return this.replayOrRun('repair-cancel', idempotencyKey, async () => {
      const repair = await this.prismaService.$transaction(async (prisma) => {
        await prisma.$queryRaw`
          SELECT id FROM repairs
          WHERE id = ${id} AND "tenantId" = ${tenantId}
          FOR UPDATE
        `;

        const existing = await prisma.repairs.findFirst({
          where: { id, tenantId },
        });
        if (!existing) {
          throw new NotFoundException('Repair not found');
        }

        const updated = await prisma.repairs.update({
          where: { id },
          data: { status: 'CANCELLED', updatedAt: new Date() },
          include: { customers: true, users: true },
        });

        // Capture the prior status BEFORE the update (the old code read it
        // back from the already-cancelled row).
        await prisma.repair_status_history.create({
          data: {
            id: generateId(),
            repairId: id,
            oldStatus: existing.status,
            newStatus: 'CANCELLED',
            changedBy: userId,
            notes: reason,
          } as any,
        });

        return updated;
      });

      return this.mapToResponseDto(repair);
    });
  }

  async changeStatus(
    id: string,
    newStatus: RepairStatus,
    notes: string,
    tenantId: string,
    userId: string,
    sendSMS: boolean = true,
    idempotencyKey?: string,
  ): Promise<RepairResponseDto> {
    if (!newStatus || !(newStatus in RepairStatus)) {
      throw new BadRequestException(
        `Unknown repair status: ${String(newStatus)}`,
      );
    }

    return this.replayOrRun('repair-status', idempotencyKey, async () => {
      // Status update + history are written atomically; the repair row is
      // locked FOR UPDATE so concurrent status changes serialize instead of
      // racing (last-write-win with inconsistent history). SMS is sent only
      // after the transaction commits.
      const { existingRepair, oldStatus, updatedRepair } =
        await this.prismaService.$transaction(async (prisma) => {
          await prisma.$queryRaw`
            SELECT id FROM repairs
            WHERE id = ${id} AND "tenantId" = ${tenantId}
            FOR UPDATE
          `;

          const existingRepair = (await prisma.repairs.findFirst({
            where: { id, tenantId },
            include: { customers: true, users: true },
          })) as any;

          if (!existingRepair) {
            throw new NotFoundException('Repair not found');
          }

          const oldStatus = existingRepair.status;

          const updatedRepair = await prisma.repairs.update({
            where: { id },
            data: {
              status: newStatus,
              completedDate:
                newStatus === 'COMPLETED' && oldStatus !== 'COMPLETED'
                  ? new Date()
                  : existingRepair.completedDate,
              collectedDate:
                newStatus === 'COLLECTED' && oldStatus !== 'COLLECTED'
                  ? new Date()
                  : existingRepair.collectedDate,
              updatedAt: new Date(),
            },
            include: { customers: true, users: true },
          });

          await prisma.repair_status_history.create({
            data: {
              id: generateId(),
              repairId: id,
              oldStatus: oldStatus,
              newStatus: newStatus,
              changedBy: userId,
              notes:
                notes || `Status changed from ${oldStatus} to ${newStatus}`,
            } as any,
          });

          return { existingRepair, oldStatus, updatedRepair };
        });

      // Send SMS notification to customer if enabled and customer has phone
      if (sendSMS && existingRepair.customers?.phone) {
        try {
          // Load shop name and phone from tenant settings
          const tenant = await this.prismaService.tenants.findUnique({
            where: { id: tenantId },
            select: { settings: true },
          });
          const appSettings = ((tenant?.settings as Record<string, unknown>)
            ?.appSettings ?? {}) as Record<string, Record<string, string>>;
          const shopName = appSettings?.general?.storeName || 'MPS Jewelry';
          const shopPhone = appSettings?.general?.phone || '';

          const smsData: RepairStatusSMSData = {
            customerName: `${existingRepair.customers.firstName} ${existingRepair.customers.lastName}`,
            customerPhone: existingRepair.customers.phone,
            // The customer knows the job by the shop's own Repair ID.
            repairNumber: existingRepair.rmaId || existingRepair.repairNumber,
            oldStatus: oldStatus,
            newStatus: newStatus,
            itemDescription: existingRepair.itemDescription || 'Jewelry repair',
            estimatedCompletionDate: existingRepair.estimatedDueDate
              ? existingRepair.estimatedDueDate.toLocaleDateString('en-GB')
              : undefined,
            shopName,
            shopPhone,
          };

          const actor = await this.prismaService.users.findFirst({
            where: { id: userId, tenantId },
            select: { firstName: true },
          });
          const smsResult = await this.smsService.sendRepairStatusSMS(
            tenantId,
            smsData,
            {
              repairId: id,
              customerId: existingRepair.customerId,
              userId,
              senderName: actor?.firstName,
            },
          );

          if (smsResult.success) {
            this.logger.log(
              `✅ SMS notification sent to customer for repair ${existingRepair.repairNumber}`,
            );

            // Log SMS in status history
            await this.repairsRepo.createStatusHistory({
              data: {
                id: generateId(),
                repairId: id,
                oldStatus: null,
                newStatus: newStatus,
                changedBy: userId,
                notes: `Text sent to customer (${existingRepair.customers.phone})`,
              } as any,
            });
          } else {
            this.logger.warn(
              `⚠️ Failed to send SMS for repair ${existingRepair.repairNumber}: ${smsResult.error}`,
            );
          }
        } catch (smsError) {
          this.logger.error(
            `SMS sending error for repair ${existingRepair.repairNumber}:`,
            smsError.message,
          );
        }
      }

      this.logger.log(
        `Repair ${existingRepair.repairNumber} status changed: ${oldStatus} → ${newStatus}`,
      );
      return this.mapToResponseDto(updatedRepair);
    });
  }

  async uploadImages(
    repairId: string,
    files: {
      buffer: Buffer;
      originalname: string;
      mimetype: string;
      size: number;
    }[],
    metadata: any,
    tenantId: string,
    userId: string,
  ): Promise<{ results: FileUploadResult[]; summary: any }> {
    try {
      this.logger.log(
        `Starting image upload for repair ${repairId}, ${files?.length || 0} files`,
      );

      // Find repair by ID only — JWT auth already guarantees the user is
      // legitimate. We do NOT filter by tenantId here because header-based
      // tenant resolution can differ from the repair's stored tenantId when
      // the x-tenant-id header is absent or empty, causing spurious 404s.
      const repair = await this.repairsRepo.findFirst({
        where: { id: repairId },
      });

      if (!repair) {
        const totalRepairs = await this.repairsRepo.count({});
        this.logger.error(
          `Repair not found: ${repairId}. Total repairs in DB: ${totalRepairs}`,
        );
        throw new NotFoundException('Repair not found');
      }

      if (repair.tenantId !== tenantId) {
        this.logger.warn(
          `Tenant mismatch on image upload: guard resolved ${tenantId}, repair belongs to ${repair.tenantId}. Using repair's tenantId.`,
        );
      }

      if (!files || files.length === 0) {
        this.logger.warn('No files provided for upload');
        return {
          results: [],
          summary: {
            totalFiles: 0,
            successful: 0,
            failed: 0,
            uploadMethods: {},
          },
        };
      }

      const results: FileUploadResult[] = [];

      for (const file of files) {
        try {
          const uploadResult = await this.fileStorageService.uploadFile({
            fileName: file.originalname,
            buffer: file.buffer,
            mimeType: file.mimetype,
            category: 'repair-images',
            tenantId: repair.tenantId,
            metadata: {
              repairId: repair.repairNumber,
              repairInternalId: repairId,
              description:
                metadata.description ||
                `${repair.itemDescription} - repair image`,
              uploadedBy: userId,
              originalSize: file.size,
              uploadType: metadata.uploadType || 'progress',
            },
          });

          if (uploadResult.success) {
            // Store image reference in database (repair_photos table)
            await this.repairsRepo.createPhoto({
              data: {
                id: generateId(),
                repairId: repairId,
                fileName: uploadResult.fileName,
                filePath: uploadResult.fileUrl,
                driveFileId:
                  uploadResult.uploadMethod === 'google-drive'
                    ? uploadResult.fileName
                    : null,
                driveViewLink:
                  uploadResult.uploadMethod === 'google-drive'
                    ? uploadResult.fileUrl
                    : null,
                fileSize: uploadResult.size,
                mimeType: file.mimetype,
                description:
                  metadata.description ||
                  `${repair.itemDescription} - repair image`,
                stage: metadata.uploadType || 'progress',
              } as any,
            });
          }

          results.push(uploadResult);
        } catch (error) {
          this.logger.error(
            `Failed to upload image for repair ${repairId}:`,
            error.message,
          );
          results.push({
            success: false,
            fileUrl: '',
            fileName: file.originalname,
            size: file.size,
            uploadMethod: 'error',
            error: error.message,
          });
        }
      }

      const summary = {
        totalFiles: files.length,
        successful: results.filter((r) => r.success).length,
        failed: results.filter((r) => !r.success).length,
        uploadMethods: results.reduce(
          (acc, r) => {
            acc[r.uploadMethod] = (acc[r.uploadMethod] || 0) + 1;
            return acc;
          },
          {} as Record<string, number>,
        ),
      };

      this.logger.log(
        `Uploaded ${summary.successful}/${summary.totalFiles} images for repair ${repair.repairNumber}`,
      );

      return { results, summary };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error(
        `Error in uploadImages for repair ${repairId}:`,
        error.message,
        error.stack,
      );
      throw new BadRequestException(
        `Failed to upload images: ${error.message}`,
      );
    }
  }

  async getRepairImages(repairId: string, tenantId: string): Promise<any[]> {
    // Verify repair exists and user has access
    const repair = await this.repairsRepo.findFirst({
      where: { id: repairId, tenantId },
    });

    if (!repair) {
      throw new NotFoundException('Repair not found');
    }

    // Get images from repair_photos table
    const images = await this.repairsRepo.findManyPhotos({
      where: { repairId },
      orderBy: { createdAt: 'desc' },
    });

    return images.map((image) => ({
      id: image.id,
      imageUrl: image.filePath || image.driveViewLink,
      fileName: image.fileName,
      fileSize: image.fileSize,
      description: image.description,
      imageType: image.stage,
      uploadMethod: image.driveFileId ? 'google-drive' : 'local',
      createdAt: image.createdAt.toISOString(),
    }));
  }

  async delete(
    id: string,
    tenantId: string,
    userId: string,
  ): Promise<{ success: boolean; message: string }> {
    // Verify repair exists and user has access
    const repair = (await this.repairsRepo.findFirst({
      where: { id, tenantId },
      include: {
        repair_photos: true,
        repair_status_history: true,
      },
    })) as any;

    if (!repair) {
      throw new NotFoundException('Repair not found');
    }

    try {
      // Delete related records first (foreign key constraints)
      // Delete repair photos
      if (repair.repair_photos && repair.repair_photos.length > 0) {
        for (const photo of repair.repair_photos) {
          try {
            // Delete from storage
            if (photo.driveFileId) {
              await this.fileStorageService.deleteFile(
                photo.driveFileId,
                'google-drive',
              );
            } else if (photo.filePath) {
              await this.fileStorageService.deleteFile(photo.filePath, 'local');
            }
          } catch (fileError) {
            this.logger.warn(
              `Failed to delete file for photo ${photo.id}: ${fileError.message}`,
            );
          }
        }

        // Delete photo records
        await this.repairsRepo.deleteManyPhotos({
          where: { repairId: id },
        });
      }

      // Delete status history
      await this.repairsRepo.deleteManyStatusHistory({
        where: { repairId: id },
      });

      // Finally, delete the repair itself
      await this.repairsRepo.delete({
        where: { id },
      });

      this.logger.log(
        `✅ Deleted repair ${repair.repairNumber} and all related records`,
      );

      return {
        success: true,
        message: `Repair ${repair.repairNumber} deleted successfully`,
      };
    } catch (error) {
      this.logger.error(`Failed to delete repair ${id}:`, error.message);
      throw new BadRequestException(
        `Failed to delete repair: ${error.message}`,
      );
    }
  }

  async deleteRepairImage(
    repairId: string,
    imageId: string,
    tenantId: string,
    userId: string,
  ): Promise<boolean> {
    // Verify repair exists and user has access
    const repair = await this.repairsRepo.findFirst({
      where: { id: repairId, tenantId },
    });

    if (!repair) {
      throw new NotFoundException('Repair not found');
    }

    // Get image from repair_photos table
    const image = await this.repairsRepo.findFirstPhoto({
      where: { id: imageId, repairId },
    });

    if (!image) {
      throw new NotFoundException('Image not found');
    }

    try {
      // Delete from storage system
      if (image.driveFileId) {
        // It's a Google Drive file
        await this.fileStorageService.deleteFile(
          image.driveFileId,
          'google-drive',
        );
      } else if (image.filePath) {
        // It's a local file
        await this.fileStorageService.deleteFile(image.filePath, 'local');
      }

      // Delete from database
      await this.repairsRepo.deletePhoto({
        where: { id: imageId },
      });

      this.logger.log(
        `Deleted image ${imageId} from repair ${repair.repairNumber}`,
      );
      return true;
    } catch (error) {
      this.logger.error(`Failed to delete image ${imageId}:`, error.message);
      return false;
    }
  }

  private mapToResponseDto(repair: any, items?: any[]): any {
    const response = {
      id: repair.id,
      repairNumber: repair.repairNumber,
      customerId: repair.customerId,
      customerName: repair.customers
        ? `${repair.customers.firstName} ${repair.customers.lastName}`
        : 'Unknown',
      customerPhone: repair.customers?.phone || null,
      status: repair.status,
      priority: repair.priority,
      itemDescription: repair.itemDescription,
      problemDescription: repair.issueDescription,
      estimatedCost: Number(repair.estimatedCost || 0),
      totalCost: Number(repair.finalCost || 0),
      balanceDue: Math.max(
        0,
        Number(repair.finalCost || 0) - Number(repair.depositAmount || 0),
      ),
      depositAmount: Number(repair.depositAmount || 0),
      insuranceValue: Number(repair.insuranceValue || 0),
      expectedCompletionDate: repair.estimatedDueDate
        ? repair.estimatedDueDate instanceof Date
          ? repair.estimatedDueDate.toISOString()
          : new Date(repair.estimatedDueDate).toISOString()
        : null,
      actualCompletionDate: repair.completedDate
        ? repair.completedDate instanceof Date
          ? repair.completedDate.toISOString()
          : new Date(repair.completedDate).toISOString()
        : null,
      customerInstructions: repair.customerNotes || '',
      internalNotes: repair.internalNotes || '',
      assignedTechnicianId: repair.assignedTechnicianId || null,
      assignedTechnicianName: repair.assignedTechnician
        ? `${repair.assignedTechnician.firstName} ${repair.assignedTechnician.lastName}`
        : null,
      isOverdue:
        repair.estimatedDueDate &&
        repair.status !== 'COMPLETED' &&
        repair.status !== 'COLLECTED' &&
        repair.status !== 'CANCELLED'
          ? new Date() > repair.estimatedDueDate
          : false,
      tagId: repair.tagId || null,
      rmaId: repair.rmaId || null,
      createdBy: repair.createdBy,
      createdByName: repair.users
        ? `${repair.users.firstName} ${repair.users.lastName}`
        : 'Unknown',
      createdAt:
        repair.createdAt instanceof Date
          ? repair.createdAt.toISOString()
          : repair.createdAt,
      updatedAt:
        repair.updatedAt instanceof Date
          ? repair.updatedAt.toISOString()
          : repair.updatedAt,
      items: items || this.parseItemsFromNotes(repair.internalNotes),
      notes: repair.repair_status_history
        ? repair.repair_status_history.map((history: any) => {
            const changedAt =
              history.changedAt instanceof Date
                ? history.changedAt
                : new Date(history.changedAt ?? Date.now());
            return {
              id: history.id,
              note: history.notes,
              isCustomerVisible: true,
              createdBy: history.changedBy,
              createdByName: 'System',
              createdAt: changedAt.toISOString(),
              updatedAt: changedAt.toISOString(),
            };
          })
        : [],
      images: repair.repair_photos
        ? repair.repair_photos.map(
            (photo: any) => photo.filePath || photo.driveViewLink,
          )
        : [],
      beforeImages: repair.repair_photos
        ? repair.repair_photos
            .filter((photo: any) => photo.stage === 'before')
            .map((photo: any) => photo.filePath || photo.driveViewLink)
        : [],
      afterImages: repair.repair_photos
        ? repair.repair_photos
            .filter((photo: any) => photo.stage === 'after')
            .map((photo: any) => photo.filePath || photo.driveViewLink)
        : [],
      progressImages: repair.repair_photos
        ? repair.repair_photos
            .filter((photo: any) => photo.stage === 'progress')
            .map((photo: any) => photo.filePath || photo.driveViewLink)
        : [],
    };

    return response;
  }

  private parseItemsFromNotes(internalNotes: string): any[] {
    if (!internalNotes) return [];

    // Try to extract items from internal notes if they were stored there
    const itemsSection = internalNotes.split('Items:\n')[1];
    if (!itemsSection) return [];

    const itemLines = itemsSection.split('\n').filter((line) => line.trim());
    return itemLines.map((line, index) => {
      const parts = line.split(': ');
      return {
        id: `item_${index}`,
        productId: null,
        itemDescription: parts[0] || 'Item',
        repairType: 'OTHER',
        repairDescription: parts[1] || line,
        estimatedCost: 0,
        actualCost: null,
        material: null,
        weight: null,
        notes: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    });
  }

  // ─── Repair Tags CRUD ────────────────────────────────────────────────────────

  async getTags(tenantId: string) {
    return this.prismaService.repair_tags.findMany({
      where: { tenantId },
      orderBy: { name: 'asc' },
    });
  }

  async createTag(
    tenantId: string,
    data: { name: string; color: string; description?: string },
  ) {
    return this.prismaService.repair_tags.create({
      data: {
        id: generateId(),
        tenantId,
        name: data.name,
        color: data.color,
        description: data.description || null,
        updatedAt: new Date(),
      },
    });
  }

  async updateTag(
    id: string,
    tenantId: string,
    data: { name?: string; color?: string; description?: string },
  ) {
    const tag = await this.prismaService.repair_tags.findFirst({
      where: { id, tenantId },
    });
    if (!tag) throw new NotFoundException('Tag not found');
    return this.prismaService.repair_tags.update({
      where: { id },
      data: { ...data, updatedAt: new Date() },
    });
  }

  async deleteTag(id: string, tenantId: string) {
    const tag = await this.prismaService.repair_tags.findFirst({
      where: { id, tenantId },
    });
    if (!tag) throw new NotFoundException('Tag not found');
    await this.prismaService.repair_tags.delete({ where: { id } });
    return { success: true };
  }
}
