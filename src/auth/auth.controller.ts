import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
  Request,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
} from "@nestjs/common";
import { ApiTags, ApiOperation } from "@nestjs/swagger";
import { IsEmail, IsString, MinLength, IsOptional } from "class-validator";
import { AuthService } from "./auth.service.js";
import { JwtAuthGuard } from "./guards/jwt-auth.guard.js";
import { EntitlementService } from "../entitlements/entitlement.service.js";
import { RateLimit } from "../common/guards/rate-limit.guard.js";
import { ResponseMessage } from "../common/decorators/response-message.decorator.js";

export class RegisterDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  nameAr?: string;

  @IsOptional()
  @IsString()
  companyName?: string;

  @IsOptional()
  @IsString()
  commercialRegister?: string;
}

export class LoginDto {
  @IsEmail()
  email!: string;

  @IsString()
  password!: string;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}

export class LogoutDto {
  @IsString()
  refreshToken!: string;
}

export class AcceptInvitationDto {
  @IsString()
  token!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  nameAr?: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  nameAr?: string;

  @IsOptional()
  @IsString()
  avatar?: string;

  @IsOptional()
  @IsString()
  locale?: string;
}

export class ForgotPasswordDto {
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  token!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

export class ChangePasswordDto {
  @IsString()
  currentPassword!: string;

  @IsString()
  @MinLength(6)
  newPassword!: string;
}

export class RejectInvitationDto {
  @IsString()
  token!: string;

  @IsEmail()
  email!: string;
}

export class LogoutCurrentSessionDto {
  @IsString()
  refreshToken!: string;
}

export class RevokeAllSessionsDto {
  @IsOptional()
  @IsString()
  currentSessionId?: string;

  @IsOptional()
  @IsString()
  currentRefreshToken?: string;
}
@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly authService: AuthService,
    private readonly entitlements: EntitlementService,
  ) {}

  @Get("my-entitlements")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async myEntitlements(@Request() req: any) {
    const companyId = req.user?.companyId;
    if (!companyId) return { plan: null, subscriptionStatus: null, modules: {}, quotas: {} };
    return this.entitlements.getMyEntitlements(companyId);
  }

  @Post("register")
  @RateLimit({ max: 5, windowSeconds: 300 }) // 5 registrations per 5 minutes
  async register(@Body() dto: RegisterDto) {
    return this.authService.register(dto);
  }

  @Post("login")
  @ApiOperation({ summary: "Login and obtain a JWT access token (use for Swagger Authorize)" })
  @RateLimit({ max: 10, windowSeconds: 300 }) // 10 login attempts per 5 minutes
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto) {
    return this.authService.login(dto);
  }

  @Post("refresh")
  @RateLimit({ max: 30, windowSeconds: 60 }) // 30 refreshes per minute
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Post("logout")
  @HttpCode(HttpStatus.OK)
  async logout(@Body() dto: LogoutDto) {
    await this.authService.logout(dto.refreshToken);
    return { message: "Logged out" };
  }

  @Get("invitation/:token")
  @HttpCode(HttpStatus.OK)
  async getInvitation(@Param("token") token: string) {
    return this.authService.getInvitation(token);
  }

  @Post("invitation/accept")
  @RateLimit({ max: 5, windowSeconds: 300 }) // 5 invitation acceptances per 5 minutes
  @HttpCode(HttpStatus.OK)
  async acceptInvitation(@Body() dto: AcceptInvitationDto) {
    return this.authService.acceptInvitation(dto);
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getMe(@Request() req: any) {
    return req.user;
  }

  @Patch("profile")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async updateProfile(@Request() req: any, @Body() dto: UpdateProfileDto) {
    return this.authService.updateProfile(req.user.userId || req.user.id, dto);
  }

  @Post("forgot-password")
  @ApiOperation({ summary: "Request a password reset token" })
  @RateLimit({ max: 5, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.authService.forgotPassword(dto.email);
  }

  @Post("reset-password")
  @ApiOperation({ summary: "Reset password using a valid reset token" })
  @RateLimit({ max: 5, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.newPassword);
  }

  @Post("change-password")
  @ApiOperation({ summary: "Change password for the authenticated user" })
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(@Request() req: any, @Body() dto: ChangePasswordDto) {
    return this.authService.changePassword(
      req.user.userId || req.user.id,
      dto.currentPassword,
      dto.newPassword,
    );
  }

  @Post("invitation/reject")
  @RateLimit({ max: 5, windowSeconds: 300 })
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Invitation rejected")
  async rejectInvitation(@Body() dto: RejectInvitationDto) {
    return this.authService.rejectInvitation(dto.token, dto.email);
  }

  @Get("validate")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Access token is valid")
  async validateToken(@Request() req: any) {
    return this.authService.validateAccessToken(req.user);
  }

  // Session management: sessions are the caller's RefreshToken rows.
  // JwtAuthGuard only (no tenant PermissionsGuard) so platform admins without
  // a company membership can manage their own sessions as well. Token values
  // are never returned; sessions are addressed by their row id.

  @Get("sessions/impersonation")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Impersonation sessions listed")
  async listImpersonationSessions(@Request() req: any) {
    return this.authService.listOwnImpersonationSessions(req.user.userId || req.user.id);
  }

  @Get("sessions")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Sessions listed")
  async listSessions(@Request() req: any) {
    return this.authService.listSessions(req.user.userId || req.user.id);
  }

  @Get("sessions/:id")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Session retrieved")
  async getSession(@Request() req: any, @Param("id") id: string) {
    return this.authService.getSession(req.user.userId || req.user.id, id);
  }

  @Delete("sessions/:id")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Session revoked")
  async revokeSession(@Request() req: any, @Param("id") id: string) {
    return this.authService.revokeSession(req.user.userId || req.user.id, id);
  }

  @Post("sessions/revoke-all")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Other sessions revoked")
  async revokeAllSessions(@Request() req: any, @Body() dto?: RevokeAllSessionsDto) {
    return this.authService.revokeAllSessions(req.user.userId || req.user.id, dto ?? {});
  }

  @Post("sessions/logout-current")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @ResponseMessage("Logged out of current session")
  async logoutCurrentSession(@Request() req: any, @Body() dto: LogoutCurrentSessionDto) {
    return this.authService.logoutCurrentSession(req.user.userId || req.user.id, dto.refreshToken);
  }
}
