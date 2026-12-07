import { AccountController } from '../auth/account.controller';
import { CrmGatewayClient } from '../crm-gateway';
import { DailyReportsController } from '../daily-reports/daily-reports.controller';
import { DataCenterController } from '../data-center/data-center.controller';
import { DispatchWarningsController } from '../dispatch-warnings/dispatch-warnings.controller';
import { GoalsController } from '../goals/goals.controller';
import { HomeController } from '../home/home.controller';
import { LibraryController } from '../learning-library/library.controller';
import { EffectivenessController } from '../management/effectiveness.controller';
import { ManagerController } from '../management/manager.controller';
import { OrganizationController } from '../organization/organization.controller';

function boundMethods<Controller extends object>(controller: Controller): Pick<Controller, keyof Controller> {
  const prototype = Object.getPrototypeOf(controller);
  return Object.fromEntries(
    Object.getOwnPropertyNames(prototype)
      .filter(name => name !== 'constructor' && typeof prototype[name] === 'function')
      .map(name => [name, prototype[name].bind(controller)]),
  ) as Pick<Controller, keyof Controller>;
}

export function createTestControllers(overrides: Partial<CrmGatewayClient> = {}) {
  const crm = Object.assign(new CrmGatewayClient(), overrides);
  return {
    crm,
    ...boundMethods(new AccountController()),
    ...boundMethods(new DailyReportsController(crm)),
    ...boundMethods(new DataCenterController(crm)),
    ...boundMethods(new DispatchWarningsController(crm)),
    ...boundMethods(new GoalsController()),
    ...boundMethods(new HomeController(crm)),
    ...boundMethods(new LibraryController()),
    ...boundMethods(new EffectivenessController(crm)),
    ...boundMethods(new ManagerController(crm)),
    ...boundMethods(new OrganizationController(crm)),
  };
}
