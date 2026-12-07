import { MiddlewareConsumer, Module, RequestMethod } from "@nestjs/common";
import { WorkbenchStore } from "./store";
import { store } from "./platform/workbench-state";
import { AuthMiddleware } from "./auth/auth-middleware";
import { PlatformController } from "./platform/platform.controller";
import { AccountController } from "./auth/account.controller";
import { OrganizationController } from "./organization/organization.controller";
import { GoalsController } from "./goals/goals.controller";
import { DailyReportsController } from "./daily-reports/daily-reports.controller";
import { LearningController } from "./learning/learning.controller";
import { LibraryController } from "./learning-library/library.controller";
import { DataCenterController } from "./data-center/data-center.controller";
import { HomeController } from "./home/home.controller";
import { EffectivenessController } from "./management/effectiveness.controller";
import { ManagerController } from "./management/manager.controller";
import { DispatchWarningsController } from "./dispatch-warnings/dispatch-warnings.controller";
import { TasksController } from "./tasks/tasks.controller";
import { CrmGatewayClient } from "./crm-gateway";
import { PointsController } from "./points/api";
import { PointsShopController } from "./points-shop/api";

@Module({
  controllers: [
    PlatformController,
    AccountController,
    OrganizationController,
    GoalsController,
    DailyReportsController,
    LearningController,
    LibraryController,
    DataCenterController,
    HomeController,
    EffectivenessController,
    ManagerController,
    DispatchWarningsController,
    TasksController,
    PointsController,
    PointsShopController,
  ],
  providers: [CrmGatewayClient, { provide: WorkbenchStore, useValue: store }],
})
export class AppModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(AuthMiddleware).forRoutes({ path:'api/{*path}', method: RequestMethod.ALL });
  }
}
