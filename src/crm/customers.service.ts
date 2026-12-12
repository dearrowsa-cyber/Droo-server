import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { CustomerType, Prisma } from "@prisma/client";
import { PrismaService } from "../common/prisma.service.js";

export class CreateCustomerDto {
  companyId!: string;
  type?: string;
  entityType?: string;
  firstName?: string;
  lastName?: string;
  fatherName?: string;
  fullName?: string;
  accountName?: string;
  legalName?: string;
  email?: string;
  phone?: string;
  secondaryPhone?: string;
  whatsappPhone?: string;
  landlinePhone?: string;
  website?: string;
  commercialRegister?: string;
  unifiedNumber?: string;
  taxNumber?: string;
  crExpiryDate?: string | Date | null;
  commercialRegisterExpiry?: string | Date | null;
  mainActivity?: string;
  companySize?: string;
  city?: string;
  region?: string;
  country?: string;
  branchesCount?: number;
  govSector?: string;
  administration?: string;
  department?: string;
  tenderNumber?: string;
  contractNumber?: string;
  licenseNumber?: string;
  nonProfitType?: string;
  financialInstitutionType?: string;
  mediaPlatformType?: string;
  audienceSize?: string;
  contentNiche?: string;
  collaborationAreas?: string;
  managerName?: string;
  nationalId?: string;
  nationality?: string;
  jobTitle?: string;
  establishmentType?: string;
  status?: string;
  classification?: string;
  satisfaction?: string;
  satisfactionNotes?: string;
  source?: string;
  notes?: string;
  interests?: string[];
  billingAddress?: string;
  assignedToId?: string;
  assignedTo?: string;
  leadId?: string;
  relationships?: any;
  relationshipStatuses?: any;
  associatedContacts?: any;
  socialAccounts?: any;
  addresses?: any;
  financialInfo?: any;
  crmSalesInfo?: any;
}

export type UpdateCustomerDto = Partial<CreateCustomerDto>;

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: CreateCustomerDto, requestingUserCompanyId: string) {
    if (data.companyId !== requestingUserCompanyId) {
      throw new ForbiddenException("Cannot create a customer in a company you are not a member of");
    }

    const company = await this.prisma.company.findUnique({
      where: { id: data.companyId, deletedAt: null },
    });
    if (!company) {
      throw new NotFoundException("Company not found");
    }

    let customerType: CustomerType = CustomerType.INDIVIDUAL;
    const rawType = data.type || data.entityType;
    if (rawType) {
      const upper = rawType.toUpperCase();
      if (upper === "COMPANY" || upper === "ESTABLISHMENT" || upper === "GOVERNMENT") {
        customerType = upper as CustomerType;
      }
    }

    let firstName = data.firstName?.trim() || null;
    let lastName = data.lastName?.trim() || null;
    if (!firstName && data.fullName) {
      const parts = data.fullName.trim().split(" ");
      firstName = parts[0] || null;
      lastName = parts.slice(1).join(" ") || null;
    }

    let assignedToId: string | null = null;
    const rawAssigned = data.assignedToId || data.assignedTo;
    if (rawAssigned && rawAssigned.trim() !== "") {
      const user = await this.prisma.user.findFirst({
        where: {
          id: rawAssigned.trim(),
          memberships: { some: { companyId: data.companyId, status: "ACTIVE" } },
        },
      });
      if (user) {
        assignedToId = user.id;
      }
    }

    let crExpiryDate: Date | null = null;
    if (data.crExpiryDate) {
      const d = new Date(data.crExpiryDate);
      if (!isNaN(d.getTime())) crExpiryDate = d;
    }

    let commercialRegisterExpiry: Date | null = null;
    if (data.commercialRegisterExpiry) {
      const d = new Date(data.commercialRegisterExpiry);
      if (!isNaN(d.getTime())) commercialRegisterExpiry = d;
    }

    return this.prisma.customer.create({
      data: {
        companyId: data.companyId,
        type: customerType,
        firstName,
        lastName,
        fatherName: data.fatherName?.trim() || null,
        accountName: data.accountName?.trim() || null,
        legalName: data.legalName?.trim() || null,
        email: data.email?.trim() || null,
        phone: data.phone?.trim() || null,
        secondaryPhone: data.secondaryPhone?.trim() || null,
        whatsappPhone: data.whatsappPhone?.trim() || null,
        landlinePhone: data.landlinePhone?.trim() || null,
        website: data.website?.trim() || null,
        commercialRegister: data.commercialRegister?.trim() || null,
        unifiedNumber: data.unifiedNumber?.trim() || null,
        taxNumber: data.taxNumber?.trim() || null,
        crExpiryDate,
        commercialRegisterExpiry,
        mainActivity: data.mainActivity?.trim() || null,
        companySize: data.companySize?.trim() || null,
        city: data.city?.trim() || null,
        region: data.region?.trim() || null,
        country: data.country?.trim() || null,
        branchesCount: data.branchesCount ?? null,
        govSector: data.govSector?.trim() || null,
        administration: data.administration?.trim() || null,
        department: data.department?.trim() || null,
        tenderNumber: data.tenderNumber?.trim() || null,
        contractNumber: data.contractNumber?.trim() || null,
        licenseNumber: data.licenseNumber?.trim() || null,
        nonProfitType: data.nonProfitType?.trim() || null,
        financialInstitutionType: data.financialInstitutionType?.trim() || null,
        mediaPlatformType: data.mediaPlatformType?.trim() || null,
        audienceSize: data.audienceSize?.trim() || null,
        contentNiche: data.contentNiche?.trim() || null,
        collaborationAreas: data.collaborationAreas?.trim() || null,
        managerName: data.managerName?.trim() || null,
        nationalId: data.nationalId?.trim() || null,
        nationality: data.nationality?.trim() || null,
        jobTitle: data.jobTitle?.trim() || null,
        establishmentType: data.establishmentType?.trim() || null,
        status: data.status?.trim() || "active",
        classification: data.classification?.trim() || null,
        satisfaction: data.satisfaction?.trim() || null,
        satisfactionNotes: data.satisfactionNotes?.trim() || null,
        source: data.source?.trim() || null,
        notes: data.notes?.trim() || null,
        interests: data.interests ?? Prisma.DbNull,
        billingAddress: data.billingAddress?.trim() || null,
        assignedToId,
        leadId: data.leadId ?? null,
        relationships: data.relationships ?? null,
        relationshipStatuses: data.relationshipStatuses ?? null,
        associatedContacts: data.associatedContacts ?? null,
        socialAccounts: data.socialAccounts ?? null,
        addresses: data.addresses ?? null,
        financialInfo: data.financialInfo ?? null,
        crmSalesInfo: data.crmSalesInfo ?? null,
      },
      include: {
        company: true,
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async findAll(companyId: string) {
    return this.prisma.customer.findMany({
      where: { companyId, deletedAt: null },
      include: {
        company: true,
        assignedTo: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async findOne(id: string, companyId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, companyId },
      include: {
        company: true,
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });
    if (!customer || customer.deletedAt) {
      throw new NotFoundException("Customer not found");
    }
    return customer;
  }

  async update(id: string, data: UpdateCustomerDto, companyId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, companyId },
    });
    if (!customer || customer.deletedAt) {
      throw new NotFoundException("Customer not found");
    }

    let customerType: CustomerType | undefined = undefined;
    const rawType = data.type || data.entityType;
    if (rawType !== undefined) {
      const upper = rawType.toUpperCase();
      if (upper === "COMPANY" || upper === "ESTABLISHMENT" || upper === "GOVERNMENT") {
        customerType = upper as CustomerType;
      } else {
        customerType = CustomerType.INDIVIDUAL;
      }
    }

    let firstName = data.firstName !== undefined ? data.firstName?.trim() || null : undefined;
    let lastName = data.lastName !== undefined ? data.lastName?.trim() || null : undefined;
    if (firstName === undefined && lastName === undefined && data.fullName !== undefined) {
      const parts = data.fullName.trim().split(" ");
      firstName = parts[0] || null;
      lastName = parts.slice(1).join(" ") || null;
    }

    let assignedToId: string | null | undefined = undefined;
    const rawAssigned = data.assignedToId !== undefined ? data.assignedToId : data.assignedTo;
    if (rawAssigned !== undefined) {
      if (rawAssigned && rawAssigned.trim() !== "") {
        const user = await this.prisma.user.findFirst({
          where: {
            id: rawAssigned.trim(),
            memberships: { some: { companyId, status: "ACTIVE" } },
          },
        });
        assignedToId = user ? user.id : null;
      } else {
        assignedToId = null;
      }
    }

    let crExpiryDate: Date | null | undefined = undefined;
    if (data.crExpiryDate !== undefined) {
      if (data.crExpiryDate === null) {
        crExpiryDate = null;
      } else {
        const d = new Date(data.crExpiryDate);
        crExpiryDate = isNaN(d.getTime()) ? null : d;
      }
    }

    let commercialRegisterExpiry: Date | null | undefined = undefined;
    if (data.commercialRegisterExpiry !== undefined) {
      if (data.commercialRegisterExpiry === null) {
        commercialRegisterExpiry = null;
      } else {
        const d = new Date(data.commercialRegisterExpiry);
        commercialRegisterExpiry = isNaN(d.getTime()) ? null : d;
      }
    }

    const updateData: any = {
      ...(customerType !== undefined && { type: customerType }),
      ...(firstName !== undefined && { firstName }),
      ...(lastName !== undefined && { lastName }),
      ...(data.fatherName !== undefined && { fatherName: data.fatherName?.trim() || null }),
      ...(data.accountName !== undefined && { accountName: data.accountName?.trim() || null }),
      ...(data.legalName !== undefined && { legalName: data.legalName?.trim() || null }),
      ...(data.email !== undefined && { email: data.email?.trim() || null }),
      ...(data.phone !== undefined && { phone: data.phone?.trim() || null }),
      ...(data.secondaryPhone !== undefined && { secondaryPhone: data.secondaryPhone?.trim() || null }),
      ...(data.whatsappPhone !== undefined && { whatsappPhone: data.whatsappPhone?.trim() || null }),
      ...(data.landlinePhone !== undefined && { landlinePhone: data.landlinePhone?.trim() || null }),
      ...(data.website !== undefined && { website: data.website?.trim() || null }),
      ...(data.commercialRegister !== undefined && { commercialRegister: data.commercialRegister?.trim() || null }),
      ...(data.unifiedNumber !== undefined && { unifiedNumber: data.unifiedNumber?.trim() || null }),
      ...(data.taxNumber !== undefined && { taxNumber: data.taxNumber?.trim() || null }),
      ...(crExpiryDate !== undefined && { crExpiryDate }),
      ...(commercialRegisterExpiry !== undefined && { commercialRegisterExpiry }),
      ...(data.mainActivity !== undefined && { mainActivity: data.mainActivity?.trim() || null }),
      ...(data.companySize !== undefined && { companySize: data.companySize?.trim() || null }),
      ...(data.city !== undefined && { city: data.city?.trim() || null }),
      ...(data.region !== undefined && { region: data.region?.trim() || null }),
      ...(data.country !== undefined && { country: data.country?.trim() || null }),
      ...(data.branchesCount !== undefined && { branchesCount: data.branchesCount ?? null }),
      ...(data.govSector !== undefined && { govSector: data.govSector?.trim() || null }),
      ...(data.administration !== undefined && { administration: data.administration?.trim() || null }),
      ...(data.department !== undefined && { department: data.department?.trim() || null }),
      ...(data.tenderNumber !== undefined && { tenderNumber: data.tenderNumber?.trim() || null }),
      ...(data.contractNumber !== undefined && { contractNumber: data.contractNumber?.trim() || null }),
      ...(data.licenseNumber !== undefined && { licenseNumber: data.licenseNumber?.trim() || null }),
      ...(data.nonProfitType !== undefined && { nonProfitType: data.nonProfitType?.trim() || null }),
      ...(data.financialInstitutionType !== undefined && { financialInstitutionType: data.financialInstitutionType?.trim() || null }),
      ...(data.mediaPlatformType !== undefined && { mediaPlatformType: data.mediaPlatformType?.trim() || null }),
      ...(data.audienceSize !== undefined && { audienceSize: data.audienceSize?.trim() || null }),
      ...(data.contentNiche !== undefined && { contentNiche: data.contentNiche?.trim() || null }),
      ...(data.collaborationAreas !== undefined && { collaborationAreas: data.collaborationAreas?.trim() || null }),
      ...(data.managerName !== undefined && { managerName: data.managerName?.trim() || null }),
      ...(data.nationalId !== undefined && { nationalId: data.nationalId?.trim() || null }),
      ...(data.nationality !== undefined && { nationality: data.nationality?.trim() || null }),
      ...(data.jobTitle !== undefined && { jobTitle: data.jobTitle?.trim() || null }),
      ...(data.establishmentType !== undefined && { establishmentType: data.establishmentType?.trim() || null }),
      ...(data.status !== undefined && { status: data.status?.trim() || "active" }),
      ...(data.classification !== undefined && { classification: data.classification?.trim() || null }),
      ...(data.satisfaction !== undefined && { satisfaction: data.satisfaction?.trim() || null }),
      ...(data.satisfactionNotes !== undefined && { satisfactionNotes: data.satisfactionNotes?.trim() || null }),
      ...(data.source !== undefined && { source: data.source?.trim() || null }),
      ...(data.notes !== undefined && { notes: data.notes?.trim() || null }),
      ...(data.interests !== undefined && { interests: data.interests ?? Prisma.DbNull }),
      ...(data.billingAddress !== undefined && { billingAddress: data.billingAddress?.trim() || null }),
      ...(assignedToId !== undefined && { assignedToId }),
      ...(data.leadId !== undefined && { leadId: data.leadId ?? null }),
      ...(data.relationships !== undefined && { relationships: data.relationships ?? null }),
      ...(data.relationshipStatuses !== undefined && { relationshipStatuses: data.relationshipStatuses ?? null }),
      ...(data.associatedContacts !== undefined && { associatedContacts: data.associatedContacts ?? null }),
      ...(data.socialAccounts !== undefined && { socialAccounts: data.socialAccounts ?? null }),
      ...(data.addresses !== undefined && { addresses: data.addresses ?? null }),
      ...(data.financialInfo !== undefined && { financialInfo: data.financialInfo ?? null }),
      ...(data.crmSalesInfo !== undefined && { crmSalesInfo: data.crmSalesInfo ?? null }),
    };

    return this.prisma.customer.update({
      where: { id },
      data: updateData,
      include: {
        company: true,
        assignedTo: { select: { id: true, name: true, email: true } },
      },
    });
  }

  async remove(id: string, companyId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id, companyId },
    });
    if (!customer || customer.deletedAt) {
      throw new NotFoundException("Customer not found");
    }

    return this.prisma.customer.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }
}