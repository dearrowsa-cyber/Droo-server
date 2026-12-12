import { randomBytes } from "node:crypto";
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { InvitableRole, InviteStatus, Prisma, RoleSlug } from "@prisma/client";
import { PrismaService } from "../common/prisma.service.js";

const INVITABLE_ROLES = new Set<RoleSlug>([
  RoleSlug.MANAGER,
  RoleSlug.GLOBAL_HR_MANAGER,
  RoleSlug.EMPLOYEE,
  RoleSlug.VIEWER,
]);

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function toInvitableRole(role: RoleSlug): InvitableRole {
  if (
    role === RoleSlug.MANAGER ||
    role === RoleSlug.GLOBAL_HR_MANAGER ||
    role === RoleSlug.EMPLOYEE ||
    role === RoleSlug.VIEWER
  ) return role as unknown as InvitableRole;
  throw new BadRequestException("Invalid role");
}

export interface CreateInvitationDto {
  email: string;
  role: RoleSlug;
  portalAccess?: unknown;
  portalSubRoles?: unknown;
  employeeId?: string;
}

/** Email delivery seam for invitations. The token is passed only to the
 * provider (needed to build the invite link); it is never logged here. */
export interface InvitationEmailInput {
  to: string;
  companyName: string;
  invitedByName: string;
  role: string;
  token: string;
  expiresAt: Date;
}

export interface InvitationEmailResult {
  delivered: boolean;
  mode: "not_configured" | "provider";
}

export interface InvitationEmailProvider {
  sendInvitationEmail(input: InvitationEmailInput): Promise<InvitationEmailResult>;
}

/** Default provider used until SMTP/transactional mail is configured.
 * It never claims delivery: `delivered` stays false and callers surface
 * that state instead of pretending an email was sent. */
export class UnconfiguredInvitationEmailProvider implements InvitationEmailProvider {
  async sendInvitationEmail(_input: InvitationEmailInput): Promise<InvitationEmailResult> {
    return { delivered: false, mode: "not_configured" };
  }
}

function normalizePortalAccess(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
    throw new BadRequestException("portalAccess must be an array of strings");
  }
  return [...value] as string[];
}

function normalizePortalSubRoles(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new BadRequestException("portalSubRoles must be an object");
  }
  return value as Record<string, unknown>;
}

@Injectable()
export class CompanyInvitationsService {
  /** Delivery provider seam; replace with a configured mail provider via
   * dependency wiring when SMTP/transactional email is provisioned. */
  emailProvider: InvitationEmailProvider = new UnconfiguredInvitationEmailProvider();

  constructor(private readonly prisma: PrismaService) {}

  private async getCompany(companyId: string) {
    const company = await this.prisma.company.findUnique({ where: { id: companyId } });
    if (!company || company.deletedAt) throw new NotFoundException("Company not found");
    return company;
  }

  private assertSameCompany(companyId: string, actorCompanyId: string) {
    if (companyId !== actorCompanyId) throw new ForbiddenException("Cannot access another company");
  }

  private async recordAudit(
    companyId: string,
    actorUserId: string | undefined,
    action: string,
    resourceId: string,
    after?: Record<string, unknown>,
  ) {
    await this.prisma.auditLog?.create({
      data: {
        companyId,
        actorUserId,
        action,
        resourceType: "Invitation",
        resourceId,
        ...(after ? { after: after as any } : {}),
      },
    });
  }

  /** Transition stale PENDING invitations of a company to EXPIRED. */
  async expireStale(companyId: string): Promise<number> {
    const result = await this.prisma.invitation.updateMany({
      where: { companyId, status: InviteStatus.PENDING, expiresAt: { lte: new Date() } },
      data: { status: InviteStatus.EXPIRED },
    });
    return result.count;
  }

  async expireStaleInvitations(companyId: string, actorCompanyId: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    await this.getCompany(companyId);
    const expired = await this.expireStale(companyId);
    return { expired };
  }

  private async expireIfStale(invite: any): Promise<any> {
    if (invite.status === InviteStatus.PENDING && invite.expiresAt < new Date()) {
      await this.prisma.invitation.update({
        where: { id: invite.id },
        data: { status: InviteStatus.EXPIRED },
      });
      return { ...invite, status: InviteStatus.EXPIRED };
    }
    return invite;
  }

  async listPending(companyId: string, actorCompanyId: string) {
    return this.list(companyId, actorCompanyId);
  }

  /** List invitations. Without a status filter this preserves the original
   * contract (pending, unexpired only, newest first); with a status it lists
   * that status for company administration. */
  async list(companyId: string, actorCompanyId: string, status?: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    await this.getCompany(companyId);
    await this.expireStale(companyId);

    if (status !== undefined && status !== "") {
      const normalized = status.toUpperCase();
      if (!Object.values(InviteStatus).includes(normalized as InviteStatus)) {
        throw new BadRequestException(`Invalid status: ${status}`);
      }
      const invites = await this.prisma.invitation.findMany({
        where: { companyId, status: normalized as InviteStatus },
        orderBy: { createdAt: "desc" },
      });
      return invites.map((i) => this.mapInvite(i));
    }

    const now = new Date();
    const invites = await this.prisma.invitation.findMany({
      where: { companyId, status: InviteStatus.PENDING, expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
    });
    return invites.map((i) => this.mapInvite(i));
  }

  private async findScopedInvitation(companyId: string, token: string) {
    const invite = await this.prisma.invitation.findUnique({ where: { id: token } });
    if (!invite || invite.companyId !== companyId) {
      throw new NotFoundException("Invitation not found");
    }
    return invite;
  }

  async getDetails(companyId: string, actorCompanyId: string, token: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    const found = await this.findScopedInvitation(companyId, token);
    const invite = await this.expireIfStale(found);
    return this.mapInvite(invite);
  }

  async create(
    companyId: string,
    actor: { id: string; companyId: string; name?: string },
    dto: CreateInvitationDto,
  ) {
    this.assertSameCompany(companyId, actor.companyId);
    const company = await this.getCompany(companyId);

    const email = String(dto.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) throw new BadRequestException("Invalid email");
    if (!INVITABLE_ROLES.has(dto.role)) throw new BadRequestException("Invalid role");
    const portalAccess = normalizePortalAccess(dto.portalAccess);
    const portalSubRoles = normalizePortalSubRoles(dto.portalSubRoles);

    const invite = await this.prisma.$transaction(async (tx) => {
      await tx.invitation.updateMany({
        where: { companyId, status: InviteStatus.PENDING, expiresAt: { lte: new Date() } },
        data: { status: InviteStatus.EXPIRED },
      });

      const existingUser = await tx.user.findFirst({
        where: { email, deletedAt: null },
        include: { memberships: { where: { companyId, status: "ACTIVE" } } },
      });
      if (existingUser?.memberships?.length) {
        throw new BadRequestException("USER_EXISTS");
      }
      if (existingUser) {
        // One account belongs to one company (CompanyMembership.userId is
        // unique): an already-member account can never accept this invite.
        const anyMembership = await tx.companyMembership.findUnique({
          where: { userId: existingUser.id },
        });
        if (anyMembership) throw new BadRequestException("USER_EXISTS");
      }

      const existingInvite = await tx.invitation.findFirst({
        where: { companyId, email, status: InviteStatus.PENDING, expiresAt: { gt: new Date() } },
      });
      if (existingInvite) throw new BadRequestException("INVITE_EXISTS");

      const token = randomBytes(24).toString("hex");
      const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
      const created = await tx.invitation.create({
        data: {
          id: token,
          companyId,
          email,
          role: toInvitableRole(dto.role),
          status: InviteStatus.PENDING,
          companyName: company.name,
          invitedByUserId: actor.id,
          invitedByName: actor.name || actor.id,
          portalAccess: portalAccess as any,
          portalSubRoles: portalSubRoles as any,
          expiresAt,
        },
      });

      await tx.auditLog?.create({
        data: {
          companyId,
          actorUserId: actor.id,
          action: "INVITATION_CREATED",
          resourceType: "Invitation",
          resourceId: created.id,
          after: { companyId, role: created.role, status: "PENDING" },
        },
      });

      return created;
    });

    const emailDelivery = await this.emailProvider.sendInvitationEmail({
      to: email,
      companyName: company.name,
      invitedByName: actor.name || actor.id,
      role: String(invite.role),
      token: invite.id,
      expiresAt: invite.expiresAt,
    });

    return {
      invite: this.mapInvite(invite),
      inviteUrl: null as string | null,
      emailMode: emailDelivery.mode,
      emailDelivery,
    };
  }

  /** Resend a pending invitation: same token, fresh 7-day expiry. Expired
   * invitations can be resent this way (they are revived to PENDING);
   * accepted/revoked ones cannot. */
  async resend(
    companyId: string,
    actor: { id: string; companyId: string; name?: string },
    token: string,
  ) {
    this.assertSameCompany(companyId, actor.companyId);
    const invite = await this.findScopedInvitation(companyId, token);
    if (invite.status === InviteStatus.ACCEPTED || invite.status === InviteStatus.REVOKED) {
      throw new BadRequestException("Invitation cannot be resent");
    }

    const expiresAt = new Date(Date.now() + INVITATION_TTL_MS);
    const updated = await this.prisma.invitation.update({
      where: { id: token },
      data: { status: InviteStatus.PENDING, expiresAt },
    });
    await this.recordAudit(companyId, actor.id, "INVITATION_RESENT", token, {
      companyId,
      role: updated.role,
      status: "PENDING",
    });

    const emailDelivery = await this.emailProvider.sendInvitationEmail({
      to: updated.email,
      companyName: updated.companyName,
      invitedByName: updated.invitedByName,
      role: String(updated.role),
      token: updated.id,
      expiresAt: updated.expiresAt,
    });

    return {
      invite: this.mapInvite(updated),
      inviteUrl: null as string | null,
      emailMode: emailDelivery.mode,
      emailDelivery,
    };
  }

  async revoke(companyId: string, actorCompanyId: string, token: string, actorUserId?: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    const invite = await this.findScopedInvitation(companyId, token);
    if (invite.status !== InviteStatus.PENDING) return { removed: true };
    const current = await this.expireIfStale(invite);
    if (current.status !== InviteStatus.PENDING) return { removed: true };
    await this.prisma.invitation.update({ where: { id: token }, data: { status: InviteStatus.REVOKED } });
    await this.recordAudit(companyId, actorUserId, "INVITATION_REVOKED", token, {
      companyId,
      role: invite.role,
      status: "REVOKED",
    });
    return { removed: true };
  }

  /** Company-admin rejection of a pending invitation. InviteStatus has no
   * REJECTED value, so this is stored as REVOKED with a distinct audit action. */
  async reject(companyId: string, actorCompanyId: string, token: string, actorUserId?: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    const invite = await this.findScopedInvitation(companyId, token);
    if (invite.status === InviteStatus.ACCEPTED) {
      throw new BadRequestException("Invitation has already been accepted");
    }
    if (invite.status !== InviteStatus.PENDING) return { rejected: true };
    const current = await this.expireIfStale(invite);
    if (current.status !== InviteStatus.PENDING) return { rejected: true };
    await this.prisma.invitation.update({ where: { id: token }, data: { status: InviteStatus.REVOKED } });
    await this.recordAudit(companyId, actorUserId, "INVITATION_REJECTED", token, {
      companyId,
      role: invite.role,
      status: "REVOKED",
    });
    return { rejected: true };
  }

  /** Accept an invitation as the already-authenticated invitee. Identity comes
   * from the access token (never from the body), the invitation must belong to
   * the path company, and the account must not already have a membership.
   * Establishes user identity + company membership + assigned role + portal
   * grants + audit event atomically. (The Invitation model carries no branch,
   * so no branch membership can be established here.) */
  async acceptAuthenticated(
    companyId: string,
    actor: { id: string; email: string },
    token: string,
  ) {
    const preview = await this.prisma.invitation.findUnique({ where: { id: token } });
    if (!preview || preview.companyId !== companyId) {
      throw new NotFoundException("Invitation not found");
    }
    if (preview.status === InviteStatus.PENDING && preview.expiresAt < new Date()) {
      await this.prisma.invitation.updateMany({
        where: { id: token, status: InviteStatus.PENDING },
        data: { status: InviteStatus.EXPIRED },
      });
      throw new BadRequestException("Invitation has expired");
    }

    try {
      const membership = await this.prisma.$transaction(async (tx) => {
        const invitation = await tx.invitation.findFirst({
          where: { id: token, companyId },
        });
        if (!invitation) throw new NotFoundException("Invitation not found");
        if (invitation.status !== InviteStatus.PENDING) {
          throw new BadRequestException("Invitation already used or revoked");
        }
        if (invitation.expiresAt < new Date()) {
          throw new BadRequestException("Invitation has expired");
        }

        const user = await tx.user.findUnique({
          where: { id: actor.id },
          select: { id: true, email: true, deletedAt: true },
        });
        if (!user || user.deletedAt) {
          throw new UnauthorizedException("Invalid user account");
        }
        if (user.email.toLowerCase() !== invitation.email.toLowerCase()) {
          throw new BadRequestException("Invitation email does not match authenticated user");
        }

        const existingMembership = await tx.companyMembership.findUnique({
          where: { userId: user.id },
        });
        if (existingMembership) {
          throw new ForbiddenException("Account already belongs to a company");
        }

        const created = await tx.companyMembership.create({
          data: {
            userId: user.id,
            companyId: invitation.companyId,
            role: invitation.role,
            invitedByUserId: invitation.invitedByUserId,
            portalAccess: (invitation.portalAccess ?? undefined) as any,
            portalSubRoles: (invitation.portalSubRoles ?? undefined) as any,
            joinedAt: new Date(),
            status: "ACTIVE",
          },
        });

        await tx.invitation.update({
          where: { id: token },
          data: { status: InviteStatus.ACCEPTED, acceptedByUserId: user.id },
        });

        await tx.auditLog?.create({
          data: {
            companyId: invitation.companyId,
            actorUserId: user.id,
            action: "INVITATION_ACCEPTED",
            resourceType: "Invitation",
            resourceId: invitation.id,
            after: {
              companyId: invitation.companyId,
              role: invitation.role,
              userId: user.id,
              membershipStatus: "ACTIVE",
            },
          },
        });

        return created;
      });

      return {
        accepted: true,
        companyId: membership.companyId,
        role: membership.role,
        status: membership.status,
        userId: membership.userId,
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new ForbiddenException("Account already belongs to a company");
      }
      throw error;
    }
  }

  async deleteAll(companyId: string, actorCompanyId: string, actorUserId?: string) {
    this.assertSameCompany(companyId, actorCompanyId);
    const result = await this.prisma.invitation.deleteMany({
      where: { companyId, status: InviteStatus.PENDING },
    });
    await this.recordAudit(companyId, actorUserId, "INVITATIONS_DELETED_ALL", companyId, {
      companyId,
      deletedCount: result.count,
    });
    return { count: result.count };
  }

  mapInvite(i: any) {
    return {
      id: i.id,
      token: i.id,
      email: String(i.email || "").toLowerCase(),
      role: i.role,
      companyId: i.companyId,
      companyName: i.companyName,
      invitedBy: i.invitedByUserId,
      invitedByName: i.invitedByName,
      status: String(i.status).toLowerCase(),
      createdAt: i.createdAt?.toISOString?.() ?? new Date().toISOString(),
      expiresAt: i.expiresAt?.toISOString?.() ?? new Date().toISOString(),
      acceptedAt: i.acceptedAt ? i.acceptedAt.toISOString() : null,
      acceptedBy: i.acceptedByUserId ?? null,
      employeeId: undefined,
      portalAccess: i.portalAccess ?? [],
      portalSubRoles: i.portalSubRoles ?? {},
    };
  }
}
