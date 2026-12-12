import { BadRequestException, NotFoundException, Injectable, Optional } from "@nestjs/common";
import { PrismaService } from "../common/prisma.service.js";
import { AuditService } from "../audit/audit.service.js";
import { Prisma } from "@prisma/client";
import { z } from "zod";

/** WP-10: Company profile schema */
const companyProfileSchema = z.object({
  name: z.string().min(2, "Company name is required"),
  logoUrl: z.string().url("Invalid URL").optional(),
  address: z.string().min(2, "Address is required"),
  commercialRegister: z.string().optional(),
  taxNumber: z.string().optional(),
  email: z.string().email("Invalid email").optional().or(z.literal("")),
  phone: z.string().optional(),
  website: z.string().url("Invalid URL").optional(),
});

/** WP-10: Currency schema */
const currencySchema = z.object({
  code: z.string().length(3, "Currency code must be 3 characters"),
  symbol: z.string(),
  name: z.string(),
  isDefault: z.boolean().default(false),
});

/** WP-10: Tax setting schema */
const taxSettingsSchema = z.object({
  id: z.string(),
  name: z.string().min(1, "Tax name is required"),
  rate: z.number().min(0).max(100),
  isDefault: z.boolean().default(false),
  isActive: z.boolean().default(true),
});

/** WP-10: Payment method schema */
const paymentMethodSchema = z.object({
  id: z.string(),
  name: z.string(),
  details: z.string().optional(),
  isActive: z.boolean().default(true),
});

/** WP-10: Notification preferences schema */
const notificationPreferencesSchema = z.object({
  emailEnabled: z.boolean().default(true),
  inAppEnabled: z.boolean().default(true),
  allowedTypes: z.array(z.string()).default(["task_created", "task_updated", "task_assigned"]),
});

/** WP-10: Localization schema */
const localizationSchema = z.object({
  locale: z.enum(["en", "ar"]).default("en"),
  timezone: z.string().default("Riyadh"),
  dateFormat: z.enum(["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]).default("DD/MM/YYYY"),
  timeFormat: z.enum(["12h", "24h"]).default("12h"),
});

/** WP-10: Full company settings schema */
const companySettingsSchema = z.object({
  companyProfile: companyProfileSchema,
  currencies: z.array(currencySchema).min(1, "At least one currency is required"),
  taxes: z.array(taxSettingsSchema).default([]),
  paymentMethods: z.array(paymentMethodSchema).default([]),
  notificationPreferences: notificationPreferencesSchema,
  localization: localizationSchema,
});

/** WP-10: Infer types from schemas */
export type CompanyProfile = z.infer<typeof companyProfileSchema>;
export type Currency = z.infer<typeof currencySchema>;
export type TaxSettings = z.infer<typeof taxSettingsSchema>;
export type PaymentMethod = z.infer<typeof paymentMethodSchema>;
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type Localization = z.infer<typeof localizationSchema>;
export type CompanySettings = z.infer<typeof companySettingsSchema>;

/** WP-10: Create/update company settings DTO (exported for controller use — Gate B1) */
export interface CreateCompanySettingsDto {
  companyProfile?: Partial<CompanyProfile>;
  currencies?: Partial<Currency>[];
  taxes?: Partial<TaxSettings>[];
  paymentMethods?: Partial<PaymentMethod>[];
  notificationPreferences?: Partial<NotificationPreferences>;
  localization?: Partial<Localization>;
}

/** WP-10: Response DTO for company settings (exported for controller use — Gate B1) */
export interface CompanySettingsResponse {
  companyProfile: CompanyProfile;
  currencies: Currency[];
  taxes: TaxSettings[];
  paymentMethods: PaymentMethod[];
  notificationPreferences: NotificationPreferences;
  localization: Localization;
}

/** WP-10: Settings service */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Get company settings, merging with defaults */
  async getCompanySettings(companyId: string): Promise<CompanySettingsResponse> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { settings: true },
    });

    let rawSettings: Record<string, unknown> = {};
    if (company?.settings) {
      rawSettings = company.settings as Record<string, unknown>;
    }

    // Merge with defaults and validate
    const parsed = companySettingsSchema.safeParse(rawSettings);

    if (!parsed.success) {
      // Return default settings if validation fails
      const defaults = this.getDefaultCompanySettings();
      return defaults;
    }

    return parsed.data as CompanySettingsResponse;
  }

  /** Get default company settings */
  private getDefaultCompanySettings(): CompanySettingsResponse {
    return {
      companyProfile: {
        name: "",
        logoUrl: undefined,
        address: "",
        commercialRegister: undefined,
        taxNumber: undefined,
        email: "",
        phone: undefined,
        website: undefined,
      },
      currencies: [
        {
          code: "SAR",
          symbol: "﷼",
          name: "Saudi Riyal",
          isDefault: true,
        },
      ],
      taxes: [],
      paymentMethods: [],
      notificationPreferences: {
        emailEnabled: true,
        inAppEnabled: true,
        allowedTypes: ["task_created", "task_updated", "task_assigned"],
      },
      localization: {
        locale: "en",
        timezone: "Riyadh",
        dateFormat: "DD/MM/YYYY",
        timeFormat: "12h",
      },
    };
  }

  /** Update company settings (admin only) */
  async updateCompanySettings(
    companyId: string,
    dto: CreateCompanySettingsDto
  ): Promise<CompanySettingsResponse> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
    });

    if (!company) {
      throw new NotFoundException("Company not found");
    }

    // Get existing settings
    let currentSettings: Record<string, unknown> = {};
    if (company.settings) {
      currentSettings = company.settings as Record<string, unknown>;
    }

    // Merge existing with updates
    const mergedSettings = {
      ...currentSettings,
      ...dto,
    };

    // Validate merged settings
    const parsed = companySettingsSchema.safeParse(mergedSettings);

    if (!parsed.success) {
      // Gate B1: zod v4 exposes validation problems via `.issues` (not `.errors`)
      throw new BadRequestException(
        "Invalid settings data: " + parsed.error.issues.map((issue) => issue.message).join(", ")
      );
    }

    // Persist to Prisma
    await this.prisma.company.update({
      where: { id: companyId },
      data: { settings: parsed.data as Prisma.InputJsonValue },
    });

    return parsed.data as CompanySettingsResponse;
  }
}