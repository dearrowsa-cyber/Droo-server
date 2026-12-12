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
import { IsString, IsOptional, IsArray } from "class-validator";
import { LeadsService } from "./leads.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { EntitlementGuard } from "../entitlements/entitlement.guard.js";
import { RequireModule } from "../entitlements/require-module.decorator.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";

export class CreateLeadBody {
  @IsOptional()
  @IsString()
  companyId?: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  company?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  sourceOther?: string;

  @IsOptional()
  @IsString()
  serviceCategory?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  assignedTo?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  tags?: string[];

  @IsOptional()
  ownerId?: string | null;
}

export class UpdateLeadBody {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  company?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  source?: string;

  @IsOptional()
  @IsString()
  sourceOther?: string;

  @IsOptional()
  @IsString()
  serviceCategory?: string;

  @IsOptional()
  @IsString()
  priority?: string;

  @IsOptional()
  @IsString()
  assignedToId?: string;

  @IsOptional()
  @IsString()
  assignedTo?: string;

  @IsOptional()
  @IsString()
  contactId?: string;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsArray()
  tags?: string[];

  @IsOptional()
  ownerId?: string | null;
}

export class ConvertLeadBody {
  @IsString()
  contactId!: string;

  @IsOptional()
  @IsString()
  contactName?: string;

  @IsOptional()
  @IsString()
  contactEmail?: string;

  @IsOptional()
  @IsString()
  contactPhone?: string;
}

@UseGuards(JwtAuthGuard, EntitlementGuard, PermissionsGuard)
@RequireModule("crm")
@Controller("crm/leads")
export class LeadsController {
  constructor(private readonly leadsService: LeadsService) {}

  @Post()
  @RequirePermission("crm.manage_leads")
  @ResponseMessage("Lead created")
  async create(@Body() body: CreateLeadBody, @CurrentUser() user: any) {
    return this.leadsService.create(
      { ...body, companyId: user.companyId },
      user.companyId,
    );
  }

  @Get()
  @RequirePermission("crm.view")
  @ResponseMessage("Leads listed")
  async findAll(@CurrentUser() user: any) {
    return this.leadsService.findAll(user.companyId);
  }

  @Get(":id")
  @RequirePermission("crm.view")
  @ResponseMessage("Lead retrieved")
  async findOne(@Param("id") id: string, @CurrentUser() user: any) {
    return this.leadsService.findOne(id, user.companyId);
  }

  @Put(":id")
  @RequirePermission("crm.manage_leads")
  @ResponseMessage("Lead updated")
  async update(@Param("id") id: string, @Body() body: UpdateLeadBody, @CurrentUser() user: any) {
    return this.leadsService.update(id, body, user.companyId);
  }

  @Post(":id/convert")
  @RequirePermission("crm.manage_leads")
  @ResponseMessage("Lead converted")
  async convert(@Param("id") id: string, @Body() body: ConvertLeadBody, @CurrentUser() user: any) {
    return this.leadsService.convert(id, body, user.companyId, user.id);
  }

  @Delete(":id")
  @RequirePermission("crm.delete")
  @ResponseMessage("Lead deleted")
  async remove(@Param("id") id: string, @CurrentUser() user: any) {
    await this.leadsService.remove(id, user.companyId);
    return { removed: true };
  }
}