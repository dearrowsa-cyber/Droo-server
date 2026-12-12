import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
  Query,
} from "@nestjs/common";
import { IsString, IsOptional, IsNumber, IsArray, IsDateString, IsEnum, Min } from "class-validator";
import { CustomersService } from "./customers.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { EntitlementGuard } from "../entitlements/entitlement.guard.js";
import { RequireModule } from "../entitlements/require-module.decorator.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";

export class CreateCustomerBody {
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  fatherName?: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  accountName?: string;

  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  secondaryPhone?: string;

  @IsOptional()
  @IsString()
  whatsappPhone?: string;

  @IsOptional()
  @IsString()
  landlinePhone?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsString()
  commercialRegister?: string;

  @IsOptional()
  @IsString()
  unifiedNumber?: string;

  @IsOptional()
  @IsString()
  taxNumber?: string;

  @IsOptional()
  @IsDateString()
  crExpiryDate?: string | null;

  @IsOptional()
  @IsDateString()
  commercialRegisterExpiry?: string | null;

  @IsOptional()
  @IsString()
  mainActivity?: string;

  @IsOptional()
  @IsString()
  companySize?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  region?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  branchesCount?: number;

  @IsOptional()
  @IsString()
  govSector?: string;

  @IsOptional()
  @IsString()
  administration?: string;

  @IsOptional()
  @IsString()
  department?: string;

  @IsOptional()
  @IsString()
  tenderNumber?: string;

  @IsOptional()
  @IsString()
  contractNumber?: string;

  @IsOptional()
  @IsString()
  licenseNumber?: string;

  @IsOptional()
  @IsString()
  nonProfitType?: string;

  @IsOptional()
  @IsString()
  financialInstitutionType?: string;

  @IsOptional()
  @IsString()
  mediaPlatformType?: string;

  @IsOptional()
  @IsString()
  audienceSize?: string;

  @IsOptional()
  @IsString()
  contentNiche?: string;

  @IsOptional()
  @IsString()
  collaborationAreas?: string;

  @IsOptional()
  @IsString()
  managerName?: string;

  @IsOptional()
  @IsString()
  nationalId?: string;

  @IsOptional()
  @IsString()
  nationality?: string;

  @IsOptional()
  @IsString()
  jobTitle?: string;

  @IsOptional()
  @IsString()
  establishmentType?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  classification?: string;

  @IsOptional()
  @IsString()
  satisfaction?: string;

  @IsOptional()
  @IsString()
  satisfactionNotes?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  interests?: string[];

  @IsOptional()
  @IsString()
  billingAddress?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  assignedTo?: string;

  @IsOptional()
  @IsString()
  leadId?: string | undefined;

  @IsOptional()
  relationships?: any;

  @IsOptional()
  relationshipStatuses?: any;

  @IsOptional()
  associatedContacts?: any;

  @IsOptional()
  socialAccounts?: any;

  @IsOptional()
  addresses?: any;

  @IsOptional()
  financialInfo?: any;

  @IsOptional()
  crmSalesInfo?: any;

  @IsOptional()
  ownerId?: string | null;

  @IsOptional()
  tags?: any;
}

export class UpdateCustomerBody {
  @IsOptional()
  @IsString()
  type?: string;

  @IsOptional()
  @IsString()
  entityType?: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;

  @IsOptional()
  @IsString()
  fatherName?: string;

  @IsOptional()
  @IsString()
  fullName?: string;

  @IsOptional()
  @IsString()
  accountName?: string;

  @IsOptional()
  @IsString()
  legalName?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  secondaryPhone?: string;

  @IsOptional()
  @IsString()
  whatsappPhone?: string;

  @IsOptional()
  @IsString()
  landlinePhone?: string;

  @IsOptional()
  @IsString()
  website?: string;

  @IsOptional()
  @IsString()
  commercialRegister?: string;

  @IsOptional()
  @IsString()
  unifiedNumber?: string;

  @IsOptional()
  @IsString()
  taxNumber?: string;

  @IsOptional()
  @IsDateString()
  crExpiryDate?: string | null;

  @IsOptional()
  @IsDateString()
  commercialRegisterExpiry?: string | null;

  @IsOptional()
  @IsString()
  mainActivity?: string;

  @IsOptional()
  @IsString()
  companySize?: string;

  @IsOptional()
  @IsString()
  city?: string;

  @IsOptional()
  @IsString()
  region?: string;

  @IsOptional()
  @IsString()
  country?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  branchesCount?: number;

  @IsOptional()
  @IsString()
  govSector?: string;

  @IsOptional()
  @IsString()
  administration?: string;

  @IsOptional()
  @IsString()
  department?: string;

  @IsOptional()
  @IsString()
  tenderNumber?: string;

  @IsOptional()
  @IsString()
  contractNumber?: string;

  @IsOptional()
  @IsString()
  licenseNumber?: string;

  @IsOptional()
  @IsString()
  nonProfitType?: string;

  @IsOptional()
  @IsString()
  financialInstitutionType?: string;

  @IsOptional()
  @IsString()
  mediaPlatformType?: string;

  @IsOptional()
  @IsString()
  audienceSize?: string;

  @IsOptional()
  @IsString()
  contentNiche?: string;

  @IsOptional()
  @IsString()
  collaborationAreas?: string;

  @IsOptional()
  @IsString()
  managerName?: string;

  @IsOptional()
  @IsString()
  nationalId?: string;

  @IsOptional()
  @IsString()
  nationality?: string;

  @IsOptional()
  @IsString()
  jobTitle?: string;

  @IsOptional()
  @IsString()
  establishmentType?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  classification?: string;

  @IsOptional()
  @IsString()
  satisfaction?: string;

  @IsOptional()
  @IsString()
  satisfactionNotes?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  interests?: string[];

  @IsOptional()
  @IsString()
  billingAddress?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  assignedTo?: string;

  @IsOptional()
  @IsString()
  leadId?: string | undefined;

  @IsOptional()
  relationships?: any;

  @IsOptional()
  relationshipStatuses?: any;

  @IsOptional()
  associatedContacts?: any;

  @IsOptional()
  socialAccounts?: any;

  @IsOptional()
  addresses?: any;

  @IsOptional()
  financialInfo?: any;

  @IsOptional()
  crmSalesInfo?: any;

  @IsOptional()
  ownerId?: string | null;

  @IsOptional()
  tags?: any;
}

@UseGuards(JwtAuthGuard, EntitlementGuard, PermissionsGuard)
@RequireModule("crm")
@Controller("crm/customers")
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Post()
  @RequirePermission("crm.manage_contacts")
  @ResponseMessage("Customer created")
  async create(@Body() body: CreateCustomerBody, @CurrentUser() user: any) {
    return this.customersService.create(
      { ...body, companyId: user.companyId },
      user.companyId,
    );
  }

  @Get()
  @RequirePermission("crm.view")
  @ResponseMessage("Customers listed")
  async findAll(@CurrentUser() user: any) {
    return this.customersService.findAll(user.companyId);
  }

  @Get(":id")
  @RequirePermission("crm.view")
  @ResponseMessage("Customer retrieved")
  async findOne(@Param("id") id: string, @CurrentUser() user: any) {
    return this.customersService.findOne(id, user.companyId);
  }

  @Put(":id")
  @RequirePermission("crm.manage_contacts")
  @ResponseMessage("Customer updated")
  async update(@Param("id") id: string, @Body() body: UpdateCustomerBody, @CurrentUser() user: any) {
    return this.customersService.update(id, body, user.companyId);
  }

  @Delete(":id")
  @RequirePermission("crm.delete")
  @ResponseMessage("Customer deleted")
  async remove(@Param("id") id: string, @CurrentUser() user: any) {
    await this.customersService.remove(id, user.companyId);
    return { removed: true };
  }
}