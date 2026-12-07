import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Res, UploadedFile, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { diskStorage } from "multer";
import { CrmGatewayClient } from "../crm-gateway";
import { canAccessTeamScope, currentUser, isBrandScopedAdmin } from "../auth/request-access";
import { store } from "./workbench-state";
import { audit } from "./request-actions";

const evidenceDirectory = () => resolve(process.env.EVIDENCE_DIR ?? resolve(dirname(resolve(process.env.DATA_FILE ?? '../../data/workbench.json')), 'evidence'));

@Controller('api')
export class PlatformController {
  constructor(private readonly crm: CrmGatewayClient) {}

  private runtimeFile(path:string){try{return JSON.parse(readFileSync(path,'utf8'));}catch{return null;}}

  @Get('health') health() { return { status: 'ok', time: new Date().toISOString() }; }

  @Post('evidence-files')
  @UseInterceptors(FileInterceptor('file',{storage:diskStorage({destination:(_req,_file,done)=>{const dir=evidenceDirectory();mkdirSync(dir,{recursive:true});done(null,dir);},filename:(_req,file,done)=>done(null,`${randomUUID()}${extname(file.originalname).toLowerCase()}`)}),limits:{fileSize:12*1024*1024},fileFilter:(_req,file,done)=>done(null,/^(image\/(jpeg|png|webp)|audio\/(mpeg|mp4|wav|x-m4a)|application\/pdf)$/.test(file.mimetype))}))
  async uploadEvidence(@Headers('x-demo-user') id:string|undefined,@UploadedFile() file:any){const actor=currentUser(id);if(!file)return {error:'INVALID_EVIDENCE_FILE'};const item=await store.createEvidenceFile({id:randomUUID(),ownerId:actor.id,teamId:actor.teamId,originalName:String(file.originalname).slice(0,180),storedName:file.filename,mimeType:file.mimetype,sizeBytes:file.size});await audit(id,'EVIDENCE_UPLOAD','EVIDENCE_FILE',item.id,{mimeType:item.mimeType,sizeBytes:item.sizeBytes});return {id:item.id,name:item.originalName,mimeType:item.mimeType,sizeBytes:item.sizeBytes,url:`/evidence-files/${item.id}`};}

  @Get('evidence-files/:fileId') async evidenceFile(@Headers('x-demo-user') id:string|undefined,@Param('fileId') fileId:string,@Res() res:Response){const actor=currentUser(id),item=await store.evidenceFile(fileId);if(!item||actor.role==='OPERATOR'&&item.ownerId!==actor.id||actor.role==='MANAGER'&&item.teamId!==actor.teamId||isBrandScopedAdmin(actor)&&!canAccessTeamScope(actor,item.teamId))return res.status(404).json({error:'NOT_FOUND'});return res.type(item.mimeType).download(resolve(evidenceDirectory(),item.storedName),item.originalName);}

  @Get('apps') listApps(@Headers('x-demo-user') id?: string) {
    const user = currentUser(id);
    return store.apps.filter((app) => app.enabled && (app.roles.includes(user.role) || isBrandScopedAdmin(user) && app.roles.includes('SUPER_ADMIN')) && (!app.teamIds.length || (!!user.teamId && (app.teamIds as string[]).includes(user.teamId)))).sort((a,b) => a.sort-b.sort);
  }

  @Get('admin/apps') adminApps(@Headers('x-demo-user') id?: string) {
    return currentUser(id).role === 'SUPER_ADMIN' ? [...store.apps].sort((a,b) => a.sort-b.sort) : { error: 'FORBIDDEN' };
  }

  @Get('admin/operations') async operations(@Headers('x-demo-user') id?:string) {
    if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};
    const [database,crm,auditLogs]=await Promise.all([store.databaseHealth(),this.crm.health(),store.recentAudit(100)]);
    return {checkedAt:new Date().toISOString(),services:{api:{status:'HEALTHY'},database,crm},backup:this.runtimeFile(process.env.BACKUP_STATUS_FILE??'/app/backups/latest.json'),monitor:this.runtimeFile(process.env.MONITOR_STATUS_FILE??'/app/backups/monitor-latest.json'),auditLogs};
  }

  @Post('admin/apps') async createApp(@Headers('x-demo-user') id: string | undefined, @Body() body: any) {
    if (currentUser(id).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const app = { id: `app-${Date.now()}`, name: body.name, description: body.description ?? '', icon: body.icon ?? 'AppstoreOutlined', url: body.url, openMode: body.openMode === 'NEW_TAB' ? 'NEW_TAB' as const : 'EMBED' as const, roles: body.roles?.length ? body.roles : ['OPERATOR','MANAGER','SUPER_ADMIN'], teamIds: body.teamIds ?? [], sort: Number(body.sort ?? store.apps.length + 1), enabled: body.enabled !== false };
    store.apps.push(app); await store.save(); await audit(id,'APP_CREATE','APP',app.id,{name:app.name}); return app;
  }

  @Patch('admin/apps/:id') async updateApp(@Headers('x-demo-user') userId: string | undefined, @Param('id') appId: string, @Body() body: any) {
    if (currentUser(userId).role !== 'SUPER_ADMIN') return { error: 'FORBIDDEN' };
    const app = store.apps.find((item) => item.id === appId); if (!app) return { error: 'NOT_FOUND' };
    Object.assign(app, { ...body, id: app.id, sort: body.sort === undefined ? app.sort : Number(body.sort) }); await store.save(); await audit(userId,'APP_UPDATE','APP',app.id,{name:app.name,enabled:app.enabled}); return app;
  }

  @Delete('admin/apps/:id') async deleteApp(@Headers('x-demo-user') id:string|undefined,@Param('id') appId:string) {if(currentUser(id).role!=='SUPER_ADMIN')return {error:'FORBIDDEN'};const index=store.apps.findIndex((app)=>app.id===appId);if(index<0)return {error:'NOT_FOUND'};const [app]=store.apps.splice(index,1);await store.save();await audit(id,'APP_DELETE','APP',appId,{name:app.name});return {success:true};}
}
