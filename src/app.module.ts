import { Module } from "@nestjs/common";
import { EnvModule } from "./config/env.module.js";
import { HealthModule } from "./health/health.module.js";
import { PermissionsModule } from "./permissions/permissions.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { CompaniesModule } from "./companies/companies.module.js";
import { BranchesModule } from "./branches/branches.module.js";
import { HrModule } from "./hr/hr.module.js";
import { CrmModule } from "./crm/crm.module.js";
import { FinanceModule } from "./finance/finance.module.js";
import { TasksModule } from "./tasks/tasks.module.js";
import { ProjectsModule } from "./projects/projects.module.js";
import { UsersModule } from "./users/users.module.js";
import { AuditModule } from "./audit/audit.module.js";
import { SettingsModule } from "./settings/settings.module.js";
import { EntitlementsModule } from "./entitlements/entitlements.module.js";
import { ReconciliationModule } from "./reconciliation/reconciliation.module.js";
import { PlatformModule } from "./platform/platform.module.js";
import { NotificationsModule } from "./notifications/notifications.module.js";
import { ChatModule } from "./chat/chat.module.js";
import { MeetingsModule } from "./meetings/meetings.module.js";
import { RealEstateModule } from "./real-estate/real-estate.module.js";
import { FacilitiesModule } from "./facilities/facilities.module.js";
import { AgencyModule } from "./agency/agency.module.js";
import { AutomationModule } from "./automation/automation.module.js";
import { CustomModulesModule } from "./custom-modules/custom-modules.module.js";
import { SearchModule } from "./search/search.module.js";
import { ReportsModule } from "./reports/reports.module.js";
import { StorageModule } from "./storage/storage.module.js";

@Module({
  imports: [
    EnvModule,
    HealthModule,
    PermissionsModule,
    AuthModule,
    CompaniesModule,
    BranchesModule,
    HrModule,
    CrmModule,
    FinanceModule,
    TasksModule,
    ProjectsModule,
    UsersModule,
    AuditModule,
    SettingsModule,
    EntitlementsModule,
    ReconciliationModule,
    PlatformModule,
    NotificationsModule,
    ChatModule,
    MeetingsModule,
    RealEstateModule,
    FacilitiesModule,
    AgencyModule,
    AutomationModule,
    CustomModulesModule,
    SearchModule,
    ReportsModule,
    StorageModule,
  ],
})
export class AppModule {}
