import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  UseGuards,
  ForbiddenException,
} from "@nestjs/common";
import { IsString, IsOptional, MaxLength, MinLength } from "class-validator";
import { BranchesService } from "./branches.service.js";
import { JwtAuthGuard } from "../auth/guards/jwt-auth.guard.js";
import { PermissionsGuard } from "../auth/guards/permissions.guard.js";
import { RequirePermission } from "../auth/decorators/require-permission.decorator.js";
import { CurrentUser } from "../auth/decorators/current-user.decorator.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";

export class CreateBranchBody {
  @IsString()
  companyId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name!: string;
}

export class UpdateBranchBody {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  name?: string;
}

export class AssignBranchMemberBody {
  @IsString()
  @MinLength(1)
  userId!: string;
}

@UseGuards(JwtAuthGuard, PermissionsGuard)
@Controller("branches")
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Post()
  @RequirePermission("company.manage")
  async create(@Body() body: CreateBranchBody, @CurrentUser() user: any) {
    const branch = await this.branchesService.create(body, user.companyId, user.userId || user.id);
    return { data: branch, message: "Branch created" };
  }

  @Get("company/:companyId")
  @RequirePermission("company.view")
  async findAll(@Param("companyId") companyId: string, @CurrentUser() user: any) {
    if (companyId !== user.companyId) {
      throw new ForbiddenException("Cannot view branches of another company");
    }
    const branches = await this.branchesService.findAll(companyId);
    return { data: branches, message: "Branches listed" };
  }

  @Get(":id")
  @RequirePermission("company.view")
  async findOne(@Param("id") id: string, @CurrentUser() user: any) {
    const branch = await this.branchesService.findOne(id, user.companyId);
    return { data: branch, message: "Branch retrieved" };
  }

  @Put(":id")
  @RequirePermission("company.manage")
  async update(
    @Param("id") id: string,
    @Body() body: UpdateBranchBody,
    @CurrentUser() user: any,
  ) {
    const branch = await this.branchesService.update(id, body, user.companyId, user.userId || user.id);
    return { data: branch, message: "Branch updated" };
  }

  @Delete(":id")
  @RequirePermission("company.manage")
  async remove(@Param("id") id: string, @CurrentUser() user: any) {
    await this.branchesService.remove(id, user.companyId, user.userId || user.id);
    return { message: "Branch deleted" };
  }

  @Post(":id/archive")
  @RequirePermission("company.manage")
  @ResponseMessage("Branch archived")
  async archive(@Param("id") id: string, @CurrentUser() user: any) {
    return this.branchesService.archive(id, user.companyId, user.userId || user.id);
  }

  @Post(":id/reactivate")
  @RequirePermission("company.manage")
  @ResponseMessage("Branch reactivated")
  async reactivate(@Param("id") id: string, @CurrentUser() user: any) {
    return this.branchesService.reactivate(id, user.companyId, user.userId || user.id);
  }

  @Get(":id/members")
  @RequirePermission("company.manage")
  @ResponseMessage("Branch members listed")
  async listMembers(@Param("id") id: string, @CurrentUser() user: any) {
    return this.branchesService.listMembers(id, user.companyId);
  }

  @Post(":id/members")
  @RequirePermission("company.manage")
  @ResponseMessage("Member assigned to branch")
  async assignMember(
    @Param("id") id: string,
    @Body() body: AssignBranchMemberBody,
    @CurrentUser() user: any,
  ) {
    return this.branchesService.assignMember(
      id,
      body.userId,
      user.companyId,
      user.userId || user.id,
    );
  }

  @Delete(":id/members/:userId")
  @RequirePermission("company.manage")
  @ResponseMessage("Member unassigned from branch")
  async unassignMember(
    @Param("id") id: string,
    @Param("userId") userId: string,
    @CurrentUser() user: any,
  ) {
    return this.branchesService.unassignMember(
      id,
      userId,
      user.companyId,
      user.userId || user.id,
    );
  }
}
