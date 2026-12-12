import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Put,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  MinLength,
} from "class-validator";
import { MembershipStatus, RoleSlug } from "@prisma/client";
import { CompaniesService } from "./companies.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { AllowNoMembership } from "../auth/decorators/allow-no-membership.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";

export class CreateCompanyBody {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;

  @IsOptional()
  @IsString()
  primaryActivity?: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  defaultCurrency?: string;

  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}

export class UpdateCompanyBody {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  primaryActivity?: string;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  defaultCurrency?: string;

  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}

export class UpdateCompanyStatusBody {
  @IsString()
  @IsIn(["ACTIVE", "SUSPENDED"])
  status!: string;
}

export class UpdateCompanySettingsBody {
  @IsObject()
  settings!: Record<string, unknown>;
}

export class AddMemberBody {
  @IsString()
  @MinLength(1)
  userId!: string;

  @IsIn([
    "SUPER_ADMIN",
    "ADMIN",
    "MANAGER",
    "GLOBAL_HR_MANAGER",
    "EMPLOYEE",
    "VIEWER",
  ])
  role!: RoleSlug;

  @IsOptional()
  @IsString()
  branchId?: string;

  @IsOptional()
  portalAccess?: unknown;

  @IsOptional()
  portalSubRoles?: unknown;
}

export class UpdateMembershipRoleBody {
  @IsString()
  @IsIn([
    "SUPER_ADMIN",
    "ADMIN",
    "MANAGER",
    "GLOBAL_HR_MANAGER",
    "EMPLOYEE",
    "VIEWER",
  ])
  role!: RoleSlug;
}

export class UpdateMembershipStatusBody {
  @IsString()
  @IsIn(["ACTIVE", "SUSPENDED", "REMOVED"])
  status!: MembershipStatus;
}

export class TransferOwnershipBody {
  @IsString()
  @MinLength(1)
  newOwnerUserId!: string;
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller("companies")
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Post()
  @AllowNoMembership()
  @ResponseMessage("Company created")
  async create(@Body() body: CreateCompanyBody, @CurrentUser() user: any) {
    return this.companiesService.create(body, user.userId || user.id);
  }

  @Get()
  @RequirePermission("company.view")
  async findAll(@CurrentUser() user: any) {
    return this.companiesService.findAll(user.companyId);
  }

  @Get(":id")
  @RequirePermission("company.view")
  async findOne(@Param("id") id: string, @CurrentUser() user: any) {
    return this.companiesService.findOne(id, user.companyId, user.userId || user.id);
  }

  @Put(":id")
  @RequirePermission("company.manage")
  async update(
    @Param("id") id: string,
    @Body() body: UpdateCompanyBody,
    @CurrentUser() user: any,
  ) {
    return this.companiesService.update(id, body, user.companyId, user.userId || user.id);
  }

  @Delete(":id")
  @RequirePermission("company.manage")
  async remove(@Param("id") id: string, @CurrentUser() user: any) {
    await this.companiesService.remove(id, user.companyId, user.userId || user.id);
    return { removed: true };
  }

  @Patch(":id/status")
  @RequirePermission("company.manage")
  @ResponseMessage("Company status updated")
  async updateStatus(
    @Param("id") id: string,
    @Body() body: UpdateCompanyStatusBody,
    @CurrentUser() user: any,
  ) {
    return this.companiesService.updateStatus(
      id,
      body.status,
      user.companyId,
      user.userId || user.id,
    );
  }

  @Post(":id/archive")
  @RequirePermission("company.manage")
  @ResponseMessage("Company archived")
  async archive(@Param("id") id: string, @CurrentUser() user: any) {
    return this.companiesService.archive(id, user.companyId, user.userId || user.id);
  }

  @Get(":id/settings")
  @RequirePermission("company.view")
  @ResponseMessage("Company settings retrieved")
  async getSettings(@Param("id") id: string, @CurrentUser() user: any) {
    return this.companiesService.getSettings(id, user.companyId, user.userId || user.id);
  }

  @Put(":id/settings")
  @RequirePermission("company.manage")
  @ResponseMessage("Company settings updated")
  async updateSettings(
    @Param("id") id: string,
    @Body() body: UpdateCompanySettingsBody,
    @CurrentUser() user: any,
  ) {
    return this.companiesService.updateSettings(
      id,
      body.settings,
      user.companyId,
      user.userId || user.id,
    );
  }

  @Get(":id/memberships")
  @RequirePermission("company.manage")
  async getMemberships(@Param("id") companyId: string, @CurrentUser() user: any) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot view memberships of another company");
    }
    return this.companiesService.getMemberships(companyId, user.userId || user.id);
  }

  @Post(":id/memberships")
  @RequirePermission("company.manage")
  @ResponseMessage("Member added")
  async addMembership(
    @Param("id") companyId: string,
    @Body() body: AddMemberBody,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.addMembership(
      companyId,
      user.companyId,
      user.userId || user.id,
      body,
    );
  }

  @Get(":id/memberships/:userId")
  @RequirePermission("company.manage")
  @ResponseMessage("Member retrieved")
  async getMembership(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot view memberships of another company");
    }
    return this.companiesService.getMembership(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
    );
  }

  @Patch(":id/memberships/:userId/role")
  @RequirePermission("company.manage")
  @ResponseMessage("Membership role updated")
  async updateMembershipRole(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @Body() body: UpdateMembershipRoleBody,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.updateMembershipRole(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
      body.role,
    );
  }

  @Patch(":id/memberships/:userId/status")
  @RequirePermission("company.manage")
  @ResponseMessage("Membership status updated")
  async updateMembershipStatus(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @Body() body: UpdateMembershipStatusBody,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.updateMembershipStatus(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
      body.status,
    );
  }

  @Post(":id/memberships/:userId/activate")
  @RequirePermission("company.manage")
  @ResponseMessage("Membership activated")
  async activateMembership(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.updateMembershipStatus(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
      MembershipStatus.ACTIVE,
    );
  }

  @Post(":id/memberships/:userId/suspend")
  @RequirePermission("company.manage")
  @ResponseMessage("Membership suspended")
  async suspendMembership(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.updateMembershipStatus(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
      MembershipStatus.SUSPENDED,
    );
  }

  @Delete(":id/memberships/:userId")
  @RequirePermission("company.manage")
  @ResponseMessage("Member removed")
  async removeMembership(
    @Param("id") companyId: string,
    @Param("userId") userId: string,
    @CurrentUser() user: any,
  ) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot manage memberships of another company");
    }
    return this.companiesService.removeMembership(
      companyId,
      user.companyId,
      user.userId || user.id,
      userId,
    );
  }

  @Post(":id/transfer-ownership")
  @RequirePermission("company.manage")
  @ResponseMessage("Company ownership transferred")
  async transferOwnership(
    @Param("id") companyId: string,
    @Body() body: TransferOwnershipBody,
    @CurrentUser() user: any,
  ) {
    return this.companiesService.transferOwnership(
      companyId,
      user.companyId,
      user.userId || user.id,
      body.newOwnerUserId,
    );
  }
}
