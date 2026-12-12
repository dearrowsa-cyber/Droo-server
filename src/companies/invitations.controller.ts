import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import {
  IsArray,
  IsEmail,
  IsEnum,
  IsObject,
  IsOptional,
  IsString,
} from "class-validator";
import { RoleSlug } from "@prisma/client";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { AllowNoMembership } from "../auth/decorators/allow-no-membership.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";
import { CompanyInvitationsService } from "./invitations.service.js";

class CreateInvitationBody {
  @IsEmail()
  email!: string;

  @IsEnum(RoleSlug)
  role!: RoleSlug;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  portalAccess?: string[];

  @IsOptional()
  @IsObject()
  portalSubRoles?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  employeeId?: string;
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller("companies/:companyId/invitations")
export class CompanyInvitationsController {
  constructor(private readonly invitations: CompanyInvitationsService) {}

  @Get()
  @RequirePermission("company.manage")
  @ResponseMessage("Invitations listed")
  async list(
    @Param("companyId") companyId: string,
    @CurrentUser() user: any,
    @Query("status") status?: string,
  ) {
    return this.invitations.list(companyId, user.companyId, status);
  }

  @Post()
  @RequirePermission("company.manage")
  @ResponseMessage("Invitation created")
  async create(
    @Param("companyId") companyId: string,
    @CurrentUser() user: any,
    @Body() body: CreateInvitationBody,
  ) {
    return this.invitations.create(companyId, {
      id: user.userId || user.id,
      companyId: user.companyId,
      name: user.name,
    }, body);
  }

  @Post("expire-stale")
  @RequirePermission("company.manage")
  @ResponseMessage("Expired invitations cleaned up")
  async expireStale(@Param("companyId") companyId: string, @CurrentUser() user: any) {
    return this.invitations.expireStaleInvitations(companyId, user.companyId);
  }

  @Get(":token")
  @RequirePermission("company.manage")
  @ResponseMessage("Invitation retrieved")
  async getOne(
    @Param("companyId") companyId: string,
    @Param("token") token: string,
    @CurrentUser() user: any,
  ) {
    return this.invitations.getDetails(companyId, user.companyId, token);
  }

  @Post(":token/resend")
  @RequirePermission("company.manage")
  @ResponseMessage("Invitation resent")
  async resend(
    @Param("companyId") companyId: string,
    @Param("token") token: string,
    @CurrentUser() user: any,
  ) {
    return this.invitations.resend(
      companyId,
      { id: user.userId || user.id, companyId: user.companyId, name: user.name },
      token,
    );
  }

  @Post(":token/reject")
  @RequirePermission("company.manage")
  @ResponseMessage("Invitation rejected")
  async reject(
    @Param("companyId") companyId: string,
    @Param("token") token: string,
    @CurrentUser() user: any,
  ) {
    return this.invitations.reject(companyId, user.companyId, token, user.userId || user.id);
  }

  // Authenticated invitee acceptance. The invitee has no membership yet, so
  // @AllowNoMembership() bypasses the tenant-permission stage while
  // JwtAuthGuard still authenticates them; identity is taken from the token
  // principal, never the body, and the invitation must belong to :companyId.
  @Post(":token/accept")
  @AllowNoMembership()
  @ResponseMessage("Invitation accepted")
  async accept(
    @Param("companyId") companyId: string,
    @Param("token") token: string,
    @CurrentUser() user: any,
  ) {
    return this.invitations.acceptAuthenticated(companyId, {
      id: user.userId || user.id,
      email: user.email,
    }, token);
  }

  @Delete(":token")
  @RequirePermission("company.manage")
  @ResponseMessage("Invitation revoked")
  async revoke(
    @Param("companyId") companyId: string,
    @Param("token") token: string,
    @CurrentUser() user: any,
  ) {
    return this.invitations.revoke(companyId, user.companyId, token, user.userId || user.id);
  }

  @Delete()
  @RequirePermission("company.manage")
  @ResponseMessage("Invitations deleted")
  async deleteAll(@Param("companyId") companyId: string, @CurrentUser() user: any) {
    return this.invitations.deleteAll(companyId, user.companyId, user.userId || user.id);
  }
}
