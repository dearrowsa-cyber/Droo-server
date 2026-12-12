import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from "class-validator";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { AllowNoMembership } from "../auth/decorators/allow-no-membership.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { UsersService } from "./users.service.js";

class UpdateRoleBody {
  @IsString()
  @IsIn([
    "SUPER_ADMIN",
    "ADMIN",
    "MANAGER",
    "GLOBAL_HR_MANAGER",
    "EMPLOYEE",
    "VIEWER",
  ])
  role!: string;
}

class UpdateStatusBody {
  @IsString()
  @IsIn(["ACTIVE", "SUSPENDED", "REMOVED"])
  status!: string;
}

class UpdatePortalAccessBody {
  @IsOptional()
  portalAccess?: string[] | null;

  @IsOptional()
  portalSubRoles?: Record<string, unknown> | null;
}

class UpdateCustomPermissionsBody {
  @IsArray()
  @IsString({ each: true })
  customPermissions!: string[];
}

class UpdateOwnProfileBody {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  nameAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  avatar?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  locale?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  country?: string;
}

class ChangeOwnPasswordBody {
  @IsString()
  currentPassword!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

@Controller("users")
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  // Self-service routes are declared before ":id" so "me" is never parsed as a user id.
  // @AllowNoMembership lets platform admins (no tenant membership) use them too;
  // authentication still comes from JwtAuthGuard and every operation is self-scoped.

  @Get("me/profile")
  @AllowNoMembership()
  @ResponseMessage("User profile retrieved")
  async getOwnProfile(@CurrentUser() user: any) {
    return this.usersService.getOwnProfile(user.userId || user.id);
  }

  @Patch("me/profile")
  @AllowNoMembership()
  @ResponseMessage("User profile updated")
  async updateOwnProfile(@CurrentUser() user: any, @Body() body: UpdateOwnProfileBody) {
    return this.usersService.updateOwnProfile(user.userId || user.id, body);
  }

  @Get("me/memberships")
  @AllowNoMembership()
  @ResponseMessage("User memberships listed")
  async listOwnMemberships(@CurrentUser() user: any) {
    return this.usersService.listOwnMemberships(user.userId || user.id);
  }

  @Post("me/change-password")
  @AllowNoMembership()
  @ResponseMessage("Password changed")
  async changeOwnPassword(@CurrentUser() user: any, @Body() body: ChangeOwnPasswordBody) {
    return this.usersService.changeOwnPassword(
      user.userId || user.id,
      body.currentPassword,
      body.newPassword,
    );
  }

  @Delete("me")
  @AllowNoMembership()
  @ResponseMessage("Account deactivated")
  async deactivateOwnAccount(@CurrentUser() user: any) {
    return this.usersService.deactivateOwnAccount(user.userId || user.id);
  }

  @Get()
  @RequirePermission("company.view")
  @ResponseMessage("Company users listed")
  async list(@CurrentUser() user: any, @Query("status") status?: string) {
    return this.usersService.listCompanyUsers(user.companyId, status);
  }

  @Get(":id")
  @RequirePermission("company.view")
  @ResponseMessage("User retrieved")
  async getOne(@CurrentUser() user: any, @Param("id") id: string) {
    return this.usersService.getCompanyUser(user.companyId, id);
  }

  @Get(":id/memberships")
  @RequirePermission("company.view")
  @ResponseMessage("User memberships listed")
  async listMemberships(@CurrentUser() user: any, @Param("id") id: string) {
    return this.usersService.listCompanyMemberships(user.companyId, id);
  }

  @Patch(":id/role")
  @RequirePermission("company.manage")
  @ResponseMessage("User role updated")
  async updateRole(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: UpdateRoleBody,
  ) {
    return this.usersService.updateRole(user.companyId, user.id, id, body.role);
  }

  @Patch(":id/status")
  @RequirePermission("company.manage")
  @ResponseMessage("User status updated")
  async updateStatus(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: UpdateStatusBody,
  ) {
    return this.usersService.updateStatus(user.companyId, user.id, id, body.status);
  }

  @Patch(":id/activate")
  @RequirePermission("company.manage")
  @ResponseMessage("User activated")
  async activate(@CurrentUser() user: any, @Param("id") id: string) {
    return this.usersService.activate(user.companyId, user.id, id);
  }

  @Patch(":id/deactivate")
  @RequirePermission("company.manage")
  @ResponseMessage("User deactivated")
  async deactivate(@CurrentUser() user: any, @Param("id") id: string) {
    return this.usersService.deactivate(user.companyId, user.id, id);
  }

  @Patch(":id/portal-access")
  @RequirePermission("company.manage")
  @ResponseMessage("User portal access updated")
  async updatePortalAccess(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: UpdatePortalAccessBody,
  ) {
    return this.usersService.updatePortalAccess(
      user.companyId,
      user.id,
      id,
      body.portalAccess ?? null,
      body.portalSubRoles ?? null,
    );
  }

  @Patch(":id/custom-permissions")
  @RequirePermission("company.manage")
  @ResponseMessage("User custom permissions updated")
  async updateCustomPermissions(
    @CurrentUser() user: any,
    @Param("id") id: string,
    @Body() body: UpdateCustomPermissionsBody,
  ) {
    return this.usersService.updateCustomPermissions(
      user.companyId,
      user.id,
      id,
      body.customPermissions,
    );
  }

  @Delete("by-email/:email")
  @RequirePermission("company.manage")
  @ResponseMessage("User removed by email")
  async removeByEmail(
    @CurrentUser() user: any,
    @Param("email") email: string,
  ) {
    return this.usersService.removeByEmail(user.companyId, user.id, email);
  }

  @Delete(":id")
  @RequirePermission("company.manage")
  @ResponseMessage("User removed")
  async remove(@CurrentUser() user: any, @Param("id") id: string) {
    return this.usersService.remove(user.companyId, user.id, id);
  }
}