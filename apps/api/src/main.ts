import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { crmRoutePriority, withCrmPriority } from "./crm-priority";
import { requestTimingMiddleware } from "./request-timing";
import { QueryExceptionFilter } from "./query-exception-filter";
import { store } from "./platform/workbench-state";
import { setPassword } from "./auth/session";
import { AppModule } from "./app.module";
import { ManagerController } from "./management/manager.controller";
import { DispatchWarningsController } from "./dispatch-warnings/dispatch-warnings.controller";

async function bootstrap() {
  const migration = await store.initialize();
  const admin = store.members.find((member) => member.role === 'SUPER_ADMIN');
  const initialPassword = process.env.ADMIN_INITIAL_PASSWORD;
  if (admin && !admin.passwordHash && initialPassword) {
    setPassword(admin, initialPassword, false);
    await store.save();
  }
  console.log('Workbench storage ready', migration);
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.enableCors();
  app.use((req:Request,_res:Response,next:NextFunction)=>withCrmPriority(crmRoutePriority(req.path),next));
  app.use(requestTimingMiddleware);
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new QueryExceptionFilter());
  await app.listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  const manager = app.get(ManagerController);
  const warnings = app.get(DispatchWarningsController);
  const inspect=async(retryRecent=false)=>{
    await manager.runAutomaticInspection().catch(error=>console.error('Automatic management inspection failed',error));
    await warnings.refreshDispatchWarnings(retryRecent).catch(()=>console.error('Daily dispatch warning check could not complete'));
  };
  void inspect(true);
  setInterval(()=>void inspect(),30*60_000).unref();
}

if(require.main===module)void bootstrap().catch(async (error) => {
  console.error('Workbench startup failed', error);
  await store.disconnect().catch(() => undefined);
  process.exit(1);
});
