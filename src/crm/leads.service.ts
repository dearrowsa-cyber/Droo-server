import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { LeadStatus, Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma.service.js";
import { IsOptional } from "class-validator";

export class CreateLeadDto {
  companyId!: string;
  name!: string;
  companyName?: string;
  company?: string;
  email?: string;
  phone?: string;
  status?: string;
  source?: string;
  sourceOther?: string;
  serviceCategory?: string;
  priority?: string;
  assignedToId?: string;
  assignedTo?: string;
  contactId?: string;
  notes?: string;
  tags?: string[];
}

export class ConvertLeadBody {
  contactId!: string;

  @IsOptional()
  contactName?: string;

  @IsOptional()
  contactEmail?: string;

  @IsOptional()
  contactPhone?: string;
}

export function normalizeBackendStatus(status?: string): LeadStatus {
  if (!status) return LeadStatus.NEW;
  const s = status.toUpperCase();
  if (s === "PROPOSAL_SENT" || s === "PROPOSAL") return LeadStatus.PROPOSAL;
  if (s === "WON" || s === "CLOSED_WON") return LeadStatus.CLOSED_WON;
  if (s === "LOST" || s === "CLOSED_LOST") return LeadStatus.CLOSED_LOST;
  if (Object.values(LeadStatus).includes(s as LeadStatus)) {
    return s as LeadStatus;
  }
  return LeadStatus.NEW;
}

@Injectable()
export class LeadsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateLeadDto, requestingUserCompanyId: string) {
    if (data.companyId !== requestingUserCompanyId) {
      throw new ForbiddenException("Cannot create a lead in a company you are not a member of");
    }

    const company = await this.prisma.company.findUnique({
      where: { id: data.companyId, deletedAt: null },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    if (data.contactId) {
      const contact = await this.prisma.customer.findFirst({
        where: { id: data.contactId, companyId: data.companyId, deletedAt: null },
      });
      if (!contact) {
        throw new BadRequestException("Referenced customer/contact does not exist or does not belong to your company");
      }
    }

    let assignedToId: string | null = null;
    const rawAssigned = data.assignedToId || data.assignedTo;
    if (rawAssigned && rawAssigned.trim() !== "") {
      const assignedUser = await this.prisma.user.findFirst({
        where: {
          id: rawAssigned.trim(),
          deletedAt: null,
          memberships: {
            some: {
              companyId: data.companyId,
              status: "ACTIVE",
            },
          },
        },
      });
      if (!assignedUser) {
        throw new BadRequestException("Assigned user does not exist or does not belong to your company");
      }
      assignedToId = assignedUser.id;
    }

    return this.prisma.lead.create({
      data: {
        companyId: data.companyId,
        name: data.name,
        companyName: data.companyName ?? data.company ?? null,
        email: data.email ?? null,
        phone: data.phone ?? null,
        status: normalizeBackendStatus(data.status),
        source: data.source ?? null,
        sourceOther: data.sourceOther ?? null,
        serviceCategory: data.serviceCategory ?? null,
        priority: data.priority ?? "medium",
        assignedToId,
        contactId: data.contactId ?? null,
        notes: data.notes ?? null,
        tags: data.tags ?? Prisma.DbNull,
      },
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
        contact: { select: { id: true, firstName: true, lastName: true, accountName: true } },
      },
    });
  }

  async findAll(companyId: string) {
    return this.prisma.lead.findMany({
      where: { companyId, deletedAt: null },
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
        contact: { select: { id: true, firstName: true, lastName: true, accountName: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOne(id: string, companyId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, companyId, deletedAt: null },
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
        contact: { select: { id: true, firstName: true, lastName: true, accountName: true } },
      },
    });
    if (!lead) {
      throw new NotFoundException("Lead not found");
    }
    return lead;
  }

  async update(id: string, data: Partial<CreateLeadDto>, companyId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, companyId, deletedAt: null },
    });
    if (!lead) {
      throw new NotFoundException("Lead not found");
    }

    const companyNameVal = data.companyName !== undefined ? data.companyName : data.company;
    const assignedVal = data.assignedToId !== undefined ? data.assignedToId : data.assignedTo;

    if (data.contactId) {
      const contact = await this.prisma.customer.findFirst({
        where: { id: data.contactId, companyId, deletedAt: null },
      });
      if (!contact) {
        throw new BadRequestException("Referenced customer/contact does not exist or does not belong to your company");
      }
    }

    let assignedToId: string | null | undefined = undefined;
    if (assignedVal !== undefined) {
      if (assignedVal && assignedVal.trim() !== "") {
        const assignedUser = await this.prisma.user.findFirst({
          where: {
            id: assignedVal.trim(),
            deletedAt: null,
            memberships: {
              some: {
                companyId,
                status: "ACTIVE",
              },
            },
          },
        });
        if (!assignedUser) {
          throw new BadRequestException("Assigned user does not exist or does not belong to your company");
        }
        assignedToId = assignedUser.id;
      } else {
        assignedToId = null;
      }
    }

    return this.prisma.lead.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(companyNameVal !== undefined && { companyName: companyNameVal ?? null }),
        ...(data.email !== undefined && { email: data.email ?? null }),
        ...(data.phone !== undefined && { phone: data.phone ?? null }),
        ...(data.status !== undefined && { status: normalizeBackendStatus(data.status) }),
        ...(data.source !== undefined && { source: data.source ?? null }),
        ...(data.sourceOther !== undefined && { sourceOther: data.sourceOther ?? null }),
        ...(data.serviceCategory !== undefined && { serviceCategory: data.serviceCategory ?? null }),
        ...(data.priority !== undefined && { priority: data.priority ?? "medium" }),
        ...(assignedToId !== undefined && { assignedToId }),
        ...(data.contactId !== undefined && { contactId: data.contactId ?? null }),
        ...(data.notes !== undefined && { notes: data.notes ?? null }),
        ...(data.tags !== undefined && { tags: data.tags ?? Prisma.DbNull }),
      },
      include: {
        assignedTo: { select: { id: true, name: true, email: true } },
        contact: { select: { id: true, firstName: true, lastName: true, accountName: true } },
      },
    });
  }

  async remove(id: string, companyId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, companyId, deletedAt: null },
    });
    if (!lead) {
      throw new NotFoundException("Lead not found");
    }

    return this.prisma.lead.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  async convert(id: string, dto: ConvertLeadBody, companyId: string, actorId: string) {
    const lead = await this.prisma.lead.findFirst({
      where: { id, companyId, deletedAt: null },
    });
    if (!lead) {
      throw new NotFoundException("Lead not found");
    }

    const contact = await this.prisma.customer.create({
      data: {
        companyId: companyId as string,
        accountName: dto.contactName ?? lead.companyName ?? lead.name,
        email: dto.contactEmail ?? lead.email,
        phone: dto.contactPhone ?? lead.phone,
        deletedAt: null,
      },
    });

    const converted = await this.prisma.lead.update({
      where: { id },
      data: { 
        status: LeadStatus.CLOSED_WON,
        contactId: contact.id,
      },
    });

    return { lead: converted, contact };
  }
}