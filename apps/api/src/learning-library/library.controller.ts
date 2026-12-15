import { Body, Controller, Delete, Get, Headers, Param, Patch, Post, Put, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";
import { randomUUID } from "node:crypto";
import { isAdmin, isGlobalAdmin } from "../access-scope";
import { canEditResource, canHardDeleteResource, canManageSharedResource, canReadResource, canReviewResource, choosesBrandScope, publishesDirectly, readableBrandScopes, readableResourceFilter, writableBrandScopes } from "./visibility";
import { canManageCollection, canReadCollection, collectionAcceptsResource, collectionReadableCounts } from "./collections";
import { canTransition, isAuthorEditable, reviewDecisionError, submitTargetStatus, publishedUpdateAt } from "./resource-status";
import { resourceCategories, resourceForms, brandScopeLabels } from "./types";
import { sensitiveHints, uploadLimits, validateDraft, validateUploadIntent } from "./upload-policy";
import { filterResources, sortByPublishedDesc } from "./search";
import { LocalLibraryStorage, verifyLocalToken } from "./storage";
import { createLibraryStorage } from "./create-storage";
import { currentUser } from "../auth/request-access";
import { store } from "../platform/workbench-state";
import { audit } from "../platform/request-actions";

const libraryStorage = createLibraryStorage();

const libraryActorOf = (member:any) => ({id:member.id,role:member.role,teamId:member.teamId??null});

const LIBRARY_NOT_FOUND = {error:'NOT_FOUND'} as const;

const librarySummary = (resource:any,revision:any,favorited:boolean)=>({
  id:resource.id,brandScope:resource.brandScope,status:resource.status,category:resource.category,form:resource.form,
  title:resource.title,summary:resource.summary,tags:resource.tags??[],
  publishedAt:resource.publishedAt?resource.publishedAt.toISOString():null,
  updatedAt:resource.updatedAt.toISOString(),authorId:resource.authorId,
  // Only the published revision can announce an update; draft edits are private.
  lastPublishedUpdateAt:publishedUpdateAt(revision),
  statisticDate:resource.statisticDate??null,reviewNote:resource.reviewNote??null,
  hasCover:!!revision?.coverKey,favorited,revisionVersion:revision?.version??null,
});

const libraryCollectionSummary = (collection:any,itemCount:number,coverUrl:string|null)=>({
  id:collection.id,brandScope:collection.brandScope,title:collection.title,description:collection.description,
  itemCount,coverUrl,sort:collection.sort,updatedAt:collection.updatedAt.toISOString(),createdAt:collection.createdAt.toISOString(),
});

const libraryScopeLabel = (actor:any, scope:keyof typeof brandScopeLabels) =>
  isGlobalAdmin(actor) ? brandScopeLabels[scope] : scope==='SHARED' ? '共享资料' : '本品牌资料';

const collectionResourceIds = (value:unknown):string[] => Array.isArray(value)
  ? [...new Set(value.map((item)=>String(item).trim()).filter((item)=>item.length>0))].slice(0,60)
  : [];

@Controller('api')
export class LibraryController {
  @Get('learning-library/options') libraryOptions(@Headers('x-demo-user') id?:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const writable=writableBrandScopes(me,store.teams);
    return {categories:resourceCategories,forms:resourceForms,
      scopes:readableBrandScopes(me,store.teams).map((code)=>({code,label:libraryScopeLabel(actor,code)})),
      // writableScope 是单值时代的兼容字段：只有一个可投范围时给出它，多选时交给 writableScopes。
      writableScope:writable.length===1?writable[0]:null,
      writableScopes:writable.map((code)=>({code,label:libraryScopeLabel(actor,code)})),
      choosesBrandScope:choosesBrandScope(me),
      publishesDirectly:publishesDirectly(me),
      limits:uploadLimits,canReview:isAdmin(actor),canManageCollections:isAdmin(actor)};
  }

  @Get('learning-library/collections') async libraryCollectionList(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const rows=await store.libraryCollections({brandScope:{in:readableBrandScopes(me,store.teams)}},{orderBy:[{sort:'asc'},{updatedAt:'desc'}],take:100});
    const entries=await store.libraryCollectionItemsForCollections(rows.map((collection)=>collection.id));
    const resourceIds=[...new Set(entries.map((entry)=>entry.resourceId))];
    const resources=resourceIds.length?await store.libraryResources({id:{in:resourceIds}}):[];
    const counts=collectionReadableCounts(rows.map((collection)=>collection.id),entries,resources,(resource)=>canReadResource(me,store.teams,resource));
    const items=await Promise.all(rows.map(async(collection)=>{
      return libraryCollectionSummary(collection,counts.get(collection.id)??0,collection.coverKey?await libraryStorage.createReadUrl(collection.coverKey):null);
    }));
    return {items};
  }

  @Get('learning-library/resources') async libraryResourceList(@Headers('x-demo-user') id:string|undefined,@Query() query:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const requestedCategories=new Set(Array.isArray(query?.category)?query.category:query?.category?[query.category]:[]);
    const categories=resourceCategories.filter(item=>requestedCategories.has(item.code)).map(item=>item.code);
    if(categories.length!==requestedCategories.size)return {items:[],total:0};
    const visible=readableResourceFilter(me,store.teams);
    const [rows,favorites]=await Promise.all([
      store.libraryResources({...visible,...(categories.length?{category:{in:categories}}:{})},{orderBy:{updatedAt:'desc'},take:300}),
      store.libraryFavorites(actor.id)]);
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const favoriteIds=new Set(favorites.map((item)=>item.resourceId));
    const collectionId=String(query?.collectionId??'').trim();
    let collectionOrder=new Map<string,number>();
    if(collectionId){
      const collection=await store.libraryCollection(collectionId);
      if(!collection||!canReadCollection(me,store.teams,collection.brandScope))return {items:[],total:0};
      collectionOrder=new Map((await store.libraryCollectionItems(collectionId)).map((item)=>[item.resourceId,item.position]));
    }
    const shaped=rows.filter((row)=>!collectionId||collectionOrder.has(row.id)).map((row)=>librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,favoriteIds.has(row.id)));
    const filtered=filterResources(shaped as any,{query:query?.q,form:query?.form||null,brandScope:query?.scope||null});
    const items=collectionId?[...filtered].sort((left:any,right:any)=>(collectionOrder.get(left.id)??0)-(collectionOrder.get(right.id)??0)):sortByPublishedDesc(filtered as any);
    return {items,total:items.length};
  }

  @Post('admin/learning-library/collections') async libraryCreateCollection(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor),scope=String(body.brandScope??'') as any;
    if(!canManageCollection(me,scope))return LIBRARY_NOT_FOUND;
    const title=String(body.title??'').trim().slice(0,80),description=String(body.description??'').trim().slice(0,300);
    if(!title)return {error:'COLLECTION_TITLE_REQUIRED'};
    const resourceIds=collectionResourceIds(body.resourceIds);
    const resources=await Promise.all(resourceIds.map((resourceId)=>store.libraryResource(resourceId)));
    if(resources.some((resource)=>!resource||resource.status==='ARCHIVED'||!resource.publishedRevisionId||!collectionAcceptsResource(scope,resource.brandScope)))return {error:'INVALID_COLLECTION_RESOURCE'};
    const coverResourceId=String(body.coverResourceId??'').trim();
    let coverKey:string|null=null;
    if(coverResourceId){
      const cover=resources.find((resource)=>resource?.id===coverResourceId);
      const revision=cover?.publishedRevisionId?await store.libraryRevision(cover.publishedRevisionId):null;
      if(!cover||!revision?.coverKey)return {error:'INVALID_COLLECTION_COVER'};
      coverKey=revision.coverKey;
    }
    const collection=await store.createLibraryCollection({id:randomUUID(),brandScope:scope,title,description,coverKey,createdBy:actor.id,sort:Number.isFinite(Number(body.sort))?Number(body.sort):0,resourceIds});
    await audit(id,'LIBRARY_COLLECTION_CREATE','LEARNING_COLLECTION',collection.id,{brandScope:scope,resourceCount:resourceIds.length});
    return libraryCollectionSummary(collection,resourceIds.length,coverKey?await libraryStorage.createReadUrl(coverKey):null);
  }

  @Patch('admin/learning-library/collections/:id') async libraryUpdateCollection(@Headers('x-demo-user') id:string|undefined,@Param('id') collectionId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor),collection=await store.libraryCollection(collectionId);
    if(!collection||!canManageCollection(me,collection.brandScope))return LIBRARY_NOT_FOUND;
    const title=body.title===undefined?undefined:String(body.title).trim().slice(0,80),description=body.description===undefined?undefined:String(body.description).trim().slice(0,300);
    if(title!==undefined&&!title)return {error:'COLLECTION_TITLE_REQUIRED'};
    const resourceIds=body.resourceIds===undefined?undefined:collectionResourceIds(body.resourceIds);
    const activeIds=resourceIds??(await store.libraryCollectionItems(collectionId)).map((item)=>item.resourceId);
    const resources=await Promise.all(activeIds.map((resourceId)=>store.libraryResource(resourceId)));
    if(resources.some((resource)=>!resource||resource.status==='ARCHIVED'||!resource.publishedRevisionId||!collectionAcceptsResource(collection.brandScope,resource.brandScope)))return {error:'INVALID_COLLECTION_RESOURCE'};
    let coverKey:undefined|string|null=undefined;
    if(body.coverResourceId!==undefined){
      const coverResourceId=String(body.coverResourceId??'').trim();
      if(!coverResourceId)coverKey=null;
      else {
        const cover=resources.find((resource)=>resource?.id===coverResourceId);
        const revision=cover?.publishedRevisionId?await store.libraryRevision(cover.publishedRevisionId):null;
        if(!cover||!revision?.coverKey)return {error:'INVALID_COLLECTION_COVER'};
        coverKey=revision.coverKey;
      }
    }
    const updated=await store.updateLibraryCollection(collectionId,{title,description,coverKey,resourceIds,sort:body.sort===undefined?undefined:Number(body.sort)});
    const count=activeIds.length;
    await audit(id,'LIBRARY_COLLECTION_UPDATE','LEARNING_COLLECTION',collectionId,{resourceCount:count});
    return libraryCollectionSummary(updated,count,updated.coverKey?await libraryStorage.createReadUrl(updated.coverKey):null);
  }

  @Delete('admin/learning-library/collections/:id') async libraryDeleteCollection(@Headers('x-demo-user') id:string|undefined,@Param('id') collectionId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor),collection=await store.libraryCollection(collectionId);
    if(!collection||!canManageCollection(me,collection.brandScope))return LIBRARY_NOT_FOUND;
    await store.deleteLibraryCollection(collectionId);
    await audit(id,'LIBRARY_COLLECTION_DELETE','LEARNING_COLLECTION',collectionId,{title:collection.title});
    return {success:true};
  }

  @Get('learning-library/my-submissions') async libraryMySubmissions(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id);
    const rows=await store.libraryResources({authorId:actor.id},{orderBy:{updatedAt:'desc'},take:200});
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const favoriteIds=new Set((await store.libraryFavorites(actor.id)).map((item)=>item.resourceId));
    return {items:sortByPublishedDesc(rows.map((row)=>librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,favoriteIds.has(row.id))) as any)};
  }

  @Get('learning-library/resources/:id') async libraryResourceDetail(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canReadResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const revisions=await store.libraryRevisions(resourceId);
    const published=revisions.find((revision)=>revision.id===resource.publishedRevisionId)??null;
    const working=revisions.find((revision)=>isAuthorEditable(revision.status)||revision.status==='PENDING_REVIEW')??null;
    const viewerIsAuthor=resource.authorId===actor.id,viewerCanReview=canReviewResource(me,store.teams,resource);
    // 作者与审核者看到正在编辑/待审的版本，其他读者只看到已发布版本。
    const viewing=(viewerIsAuthor||viewerCanReview)&&working?working:published;
    const readUrl=(key:string|null|undefined)=>key?libraryStorage.createReadUrl(key):Promise.resolve(null);
    const favoriteIds=new Set((await store.libraryFavorites(actor.id)).map((item)=>item.resourceId));
    return {...librarySummary(resource,published??viewing,favoriteIds.has(resource.id)),
      bodyUrl:await readUrl(viewing?.bodyKey),coverUrl:await readUrl(viewing?.coverKey),
      media:await Promise.all((viewing?.mediaKeys??[]).map(async(key,index)=>({index,url:await readUrl(key),mimeType:viewing?.mediaMimeTypes?.[index]??null}))),
      // 作者本人或总超管可改：稿件处于可编辑状态，或已发布稿件可以开新版本改。
      isAuthor:viewerIsAuthor,
      canEdit:canEditResource(me,store.teams,resource)&&(isAuthorEditable(working?.status??resource.status)||(resource.status==='PUBLISHED'&&!!published)),
      canHardDelete:canHardDeleteResource(me),
      canReview:viewerCanReview&&resource.status==='PENDING_REVIEW',
      canArchive:(viewerIsAuthor||viewerCanReview)&&resource.status!=='ARCHIVED',
      // 跨范围共享仅总超管处理，品牌账号不会看到其他品牌存在的线索。
      canProposeShared:canManageSharedResource(me),
      canPromoteShared:canManageSharedResource(me),
      sensitiveHints:sensitiveHints([viewing?.title,viewing?.summary,...(viewing?.tags??[])].join(' '))};
  }

  @Post('learning-library/resources') async libraryCreateResource(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const writable=writableBrandScopes(me,store.teams);
    if(!writable.length)return {error:'NO_BRAND_SCOPE'};
    const category=String(body.category??''),form=String(body.form??'');
    if(!resourceCategories.some((item)=>item.code===category))return {error:'INVALID_CATEGORY'};
    if(!resourceForms.some((item)=>item.code===form))return {error:'INVALID_FORM'};
    // 只有总超管能自行指定发布范围；其余账号即使传了 brandScope 也一律覆盖成自己品牌。
    const requested=String(body.brandScope??'');
    const scope=choosesBrandScope(me)&&requested?requested:writable[0];
    if(!writable.some((code)=>code===scope))return {error:'INVALID_BRAND_SCOPE'};
    const resourceId=randomUUID(),revisionId=randomUUID();
    const resource=await store.createLibraryResource({id:resourceId,authorId:actor.id,teamId:actor.teamId??null,brandScope:scope,category,form,status:'DRAFT',title:String(body.title??'').trim().slice(0,200),summary:String(body.summary??'').trim().slice(0,500),tags:Array.isArray(body.tags)?body.tags.map(String).slice(0,20):[],statisticDate:body.statisticDate?String(body.statisticDate):null});
    await store.createLibraryRevision({id:revisionId,resourceId,version:1,status:'DRAFT',title:resource.title,summary:resource.summary,tags:resource.tags});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_RESOURCE_CREATE',toStatus:'DRAFT'});
    await audit(id,'LIBRARY_RESOURCE_CREATE','LEARNING_RESOURCE',resourceId,{brandScope:scope});
    return {...resource,revisionId};
  }

  @Patch('learning-library/resources/:id') async libraryUpdateResource(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    // 无权一律 NOT_FOUND，不区分「不存在」与「无权」。总超管可代管他人稿件。
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const revisions=await store.libraryRevisions(resourceId);
    const working=revisions.find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const tags=Array.isArray(body.tags)?body.tags.map(String).slice(0,20):working.tags;
    const title=body.title===undefined?working.title:String(body.title).trim().slice(0,200);
    const summary=body.summary===undefined?working.summary:String(body.summary).trim().slice(0,500);
    // 显式清空统计日期时写入 null；String(null) 会得到字符串 "null" 并被存进库。
    const statisticDate=body.statisticDate===undefined?working.statisticDate:(body.statisticDate?String(body.statisticDate):null);
    await store.updateLibraryRevision(working.id,{title,summary,tags,statisticDate});
    const updated=await store.updateLibraryResource(resourceId,{title,summary,tags,statisticDate});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_RESOURCE_UPDATE'});
    return updated;
  }

  @Post('learning-library/resources/:id/revisions') async libraryNewRevision(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    if(resource.status==='ARCHIVED')return {error:'RESOURCE_ARCHIVED'};
    const revisions=await store.libraryRevisions(resourceId);
    // 已经在改的版本直接返回，避免重复点击产生一堆空草稿。
    const working=revisions.find((revision)=>isAuthorEditable(revision.status));
    if(working)return working;
    if(resource.status!=='PUBLISHED')return {error:'RESOURCE_NOT_EDITABLE'};
    const source=revisions.find((revision)=>revision.id===resource.publishedRevisionId);
    if(!source)return {error:'RESOURCE_NOT_EDITABLE'};
    const revisionId=randomUUID(),version=await store.nextLibraryRevisionVersion(resourceId);
    const revision=await store.createLibraryRevision({id:revisionId,resourceId,version,status:'DRAFT',
      title:source.title,summary:source.summary,tags:source.tags,bodyKey:source.bodyKey,coverKey:source.coverKey,
      mediaKeys:source.mediaKeys,mediaMimeTypes:source.mediaMimeTypes,statisticDate:source.statisticDate});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_REVISION_CREATE',fromStatus:'PUBLISHED',toStatus:'DRAFT',note:`版本 ${version}`});
    await audit(id,'LIBRARY_REVISION_CREATE','LEARNING_RESOURCE',resourceId,{version});
    return revision;
  }

  @Post('learning-library/resources/:id/uploads') async libraryUploadTicket(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||resource.authorId!==actor.id)return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const kind=String(body.kind??''),mimeType=String(body.mimeType??'');
    const intent={form:resource.form,kind,mimeType,sizeBytes:Number(body.sizeBytes??0),durationMs:body.durationMs??null,
      existingImages:working.mediaKeys.filter((key)=>!key.endsWith('.mp4')).length,
      existingVideos:working.mediaKeys.filter((key)=>key.endsWith('.mp4')).length};
    const error=validateUploadIntent(intent as any);
    if(error)return {error};
    const ticket=await libraryStorage.createUploadTicket({brandScope:resource.brandScope,resourceId,revisionId:working.id,kind:kind as any,mimeType,sizeBytes:intent.sizeBytes});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_UPLOAD_TICKET',note:kind});
    return ticket;
  }

  @Post('learning-library/resources/:id/uploads/complete') async libraryUploadComplete(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||resource.authorId!==actor.id)return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const objectKey=String(body.objectKey??''),kind=String(body.kind??'');
    const info=await libraryStorage.verifyObject(objectKey);
    // 对象不存在、体积与类型不符都算上传未完成，不能凭前端回执就认定成功。
    if(!info.exists)return {error:'OBJECT_NOT_FOUND'};
    // 按类型各自的上限复核。只用一个总上限会让图片和正文都被放到视频的量级。
    const sizeLimit=kind==='VIDEO'?uploadLimits.maxVideoBytes:kind==='BODY'?uploadLimits.maxTextChars*4:uploadLimits.maxImageBytes;
    if(info.sizeBytes>sizeLimit)return {error:kind==='VIDEO'?'VIDEO_TOO_LARGE':kind==='BODY'?'BODY_TOO_LARGE':'IMAGE_TOO_LARGE'};
    if(kind==='COVER')await store.updateLibraryRevision(working.id,{coverKey:objectKey});
    else if(kind==='BODY')await store.updateLibraryRevision(working.id,{bodyKey:objectKey});
    else if(kind==='IMAGE'||kind==='VIDEO'){
      const mediaKeys=[...working.mediaKeys,objectKey],mediaMimeTypes=[...working.mediaMimeTypes,info.mimeType??'application/octet-stream'];
      await store.updateLibraryRevision(working.id,{mediaKeys,mediaMimeTypes});
    } else return {error:'INVALID_UPLOAD_KIND'};
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_UPLOAD_COMPLETE',note:kind});
    return {success:true,objectKey,sizeBytes:info.sizeBytes,mimeType:info.mimeType};
  }

  @Post('learning-library/resources/:id/submit') async librarySubmit(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canEditResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    const working=(await store.libraryRevisions(resourceId)).find((revision)=>isAuthorEditable(revision.status));
    if(!working)return {error:'RESOURCE_NOT_EDITABLE'};
    const error=validateDraft({category:resource.category,form:resource.form,title:working.title,summary:working.summary,tags:working.tags??[],
      body:working.bodyKey??'',imageCount:working.mediaKeys.filter((key)=>!key.endsWith('.mp4')).length,
      videoCount:working.mediaKeys.filter((key)=>key.endsWith('.mp4')).length,statisticDate:working.statisticDate});
    if(error)return {error};
    // 总超管是终审人，自己审自己没有意义，其投稿直接发布；其余角色一律进入待审队列。
    const target=submitTargetStatus(publishesDirectly(me));
    if(target==='PUBLISHED'){
      await store.updateLibraryRevision(working.id,{status:'PUBLISHED',submittedAt:new Date(),reviewerId:actor.id,reviewNote:null,reviewedAt:new Date()});
      const published=await store.updateLibraryResource(resourceId,{status:'PUBLISHED',publishedRevisionId:working.id,reviewerId:actor.id,reviewNote:null,publishedAt:resource.publishedAt??new Date()});
      await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_PUBLISH',fromStatus:working.status,toStatus:'PUBLISHED',note:'总超管直接发布'});
      await audit(id,'LIBRARY_PUBLISH','LEARNING_RESOURCE',resourceId,{direct:true});
      return published;
    }
    if(!canTransition(working.status, 'PENDING_REVIEW'))return {error:'INVALID_STATUS_TRANSITION'};
    await store.updateLibraryRevision(working.id,{status:'PENDING_REVIEW',submittedAt:new Date(),reviewerId:null,reviewNote:null,reviewedAt:null});
    const updated=await store.updateLibraryResource(resourceId,{status:'PENDING_REVIEW',reviewNote:null});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:working.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_SUBMIT',fromStatus:working.status,toStatus:'PENDING_REVIEW'});
    await audit(id,'LIBRARY_SUBMIT','LEARNING_RESOURCE',resourceId);
    return updated;
  }

  @Post('learning-library/resources/:id/favorite') async libraryFavorite(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    // 收藏也必须先过可见性，否则收藏接口会变成探测稿件是否存在的旁路。
    if(!resource||!canReadResource(libraryActorOf(actor),store.teams,resource))return LIBRARY_NOT_FOUND;
    await store.setLibraryFavorite(resourceId,actor.id,true);
    return {favorited:true};
  }

  @Delete('learning-library/resources/:id/favorite') async libraryUnfavorite(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string) {
    const actor=currentUser(id);
    const resource=await store.libraryResource(resourceId);
    if(!resource||!canReadResource(libraryActorOf(actor),store.teams,resource))return LIBRARY_NOT_FOUND;
    await store.setLibraryFavorite(resourceId,actor.id,false);
    return {favorited:false};
  }

  @Post('learning-library/resources/:id/archive') async libraryArchive(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    const allowed=resource.authorId===actor.id||canReviewResource(me,store.teams,resource);
    if(!allowed)return LIBRARY_NOT_FOUND;
    if(!canTransition(resource.status,'ARCHIVED'))return {error:'INVALID_STATUS_TRANSITION'};
    const updated=await store.updateLibraryResource(resourceId,{status:'ARCHIVED',archivedAt:new Date()});
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_ARCHIVE',fromStatus:resource.status,toStatus:'ARCHIVED',note:String(body.reason??'').slice(0,200)||null});
    await audit(id,'LIBRARY_ARCHIVE','LEARNING_RESOURCE',resourceId);
    return updated;
  }

  @Delete('admin/learning-library/resources/:id') async libraryHardDelete(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    if(!canHardDeleteResource(me))return LIBRARY_NOT_FOUND;
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    const expectedTitle=resource.title.trim()||'未命名资料';
    if(body?.confirm!==true||String(body?.confirmTitle??'').trim()!==expectedTitle)return {error:'DELETE_CONFIRM_REQUIRED'};
    const revisions=await store.libraryRevisions(resourceId);
    const keys=revisions.flatMap((revision)=>[revision.bodyKey,revision.coverKey,...revision.mediaKeys]).filter((key):key is string=>!!key);
    // 存储对象清理尽力而为：对象缺失不应阻断数据库记录的删除。
    for(const key of keys)await libraryStorage.deleteObject(key).catch(()=>undefined);
    await store.deleteLibraryResource(resourceId);
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_HARD_DELETE',fromStatus:resource.status,note:`删除稿件「${resource.title}」及 ${revisions.length} 个版本、${keys.length} 个存储对象`});
    await audit(id,'LIBRARY_HARD_DELETE','LEARNING_RESOURCE',resourceId,{title:resource.title,revisions:revisions.length,objects:keys.length});
    return {success:true,deletedRevisions:revisions.length,deletedObjects:keys.length};
  }

  @Get('admin/learning-library/review-queue') async libraryReviewQueue(@Headers('x-demo-user') id:string|undefined) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    if(!isAdmin(actor))return {error:'FORBIDDEN'};
    const rows=await store.libraryResources(readableResourceFilter(me,store.teams) as any,{orderBy:{updatedAt:'desc'},take:300});
    const revisions=await store.libraryRevisionsByIds(rows.map((row)=>row.publishedRevisionId).filter((value):value is string=>!!value));
    const revisionById=new Map(revisions.map((revision)=>[revision.id,revision]));
    const queues:{PENDING_REVIEW:any[];CHANGES_REQUESTED:any[];PUBLISHED:any[];ARCHIVED:any[]}={PENDING_REVIEW:[],CHANGES_REQUESTED:[],PUBLISHED:[],ARCHIVED:[]};
    for(const row of rows){
      const bucket=queues[row.status as keyof typeof queues];
      if(!bucket)continue;
      // 只能由本人审核的稿件才进入队列，避免看到无权处理的条目。
      if(row.status==='PENDING_REVIEW'&&!canReviewResource(me,store.teams,row))continue;
      bucket.push({...librarySummary(row,revisionById.get(row.publishedRevisionId??'')??null,false),authorId:row.authorId,teamId:row.teamId});
    }
    return queues;
  }

  @Patch('admin/learning-library/resources/:id/review') async libraryReview(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    if(!canReviewResource(me,store.teams,resource))return LIBRARY_NOT_FOUND;
    if(resource.status!=='PENDING_REVIEW')return {error:'INVALID_STATUS_TRANSITION'};
    const approved=body.approved===true,reason=String(body.feedback??'').trim();
    const decisionError=reviewDecisionError(approved,reason);
    if(decisionError)return {error:decisionError};
    const revisions=await store.libraryRevisions(resourceId);
    const pending=revisions.find((revision)=>revision.status==='PENDING_REVIEW');
    if(!pending)return {error:'INVALID_STATUS_TRANSITION'};
    // 转为两品牌通用只能由总超管终审，品牌超管不能自行把本品牌稿件放开给另一个品牌。
    const requestedScope=body.brandScope?String(body.brandScope):null;
    if(requestedScope&&requestedScope!==resource.brandScope){
      if(requestedScope!=='SHARED')return {error:'INVALID_BRAND_SCOPE'};
      if(!canManageSharedResource(me))return {error:'SHARED_REQUIRES_GLOBAL_ADMIN'};
    }
    const brandScope=requestedScope&&requestedScope!==resource.brandScope?requestedScope:resource.brandScope;
    if(approved){
      await store.updateLibraryRevision(pending.id,{status:'PUBLISHED',reviewerId:actor.id,reviewNote:reason||null,reviewedAt:new Date()});
      const updated=await store.updateLibraryResource(resourceId,{status:'PUBLISHED',brandScope:brandScope as any,publishedRevisionId:pending.id,reviewerId:actor.id,reviewNote:reason||null,publishedAt:resource.publishedAt??new Date()});
      await store.libraryAudit({id:randomUUID(),resourceId,revisionId:pending.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_PUBLISH',fromStatus:'PENDING_REVIEW',toStatus:'PUBLISHED',note:reason||null});
      await audit(id,'LIBRARY_PUBLISH','LEARNING_RESOURCE',resourceId,{brandScope});
      return updated;
    }
    await store.updateLibraryRevision(pending.id,{status:'CHANGES_REQUESTED',reviewerId:actor.id,reviewNote:reason,reviewedAt:new Date()});
    const updated=await store.updateLibraryResource(resourceId,{status:'CHANGES_REQUESTED',reviewerId:actor.id,reviewNote:reason});
    await store.libraryAudit({id:randomUUID(),resourceId,revisionId:pending.id,actorId:actor.id,actorName:actor.name,action:'LIBRARY_REQUEST_CHANGES',fromStatus:'PENDING_REVIEW',toStatus:'CHANGES_REQUESTED',note:reason});
    await audit(id,'LIBRARY_REQUEST_CHANGES','LEARNING_RESOURCE',resourceId);
    return updated;
  }

  @Post('admin/learning-library/resources/:id/propose-shared') async libraryProposeShared(@Headers('x-demo-user') id:string|undefined,@Param('id') resourceId:string,@Body() body:any) {
    const actor=currentUser(id),me=libraryActorOf(actor);
    const resource=await store.libraryResource(resourceId);
    if(!resource)return LIBRARY_NOT_FOUND;
    // 共享范围只允许总超管操作，避免品牌管理员越出自己的资料范围。
    if(!canManageSharedResource(me))return LIBRARY_NOT_FOUND;
    await store.libraryAudit({id:randomUUID(),resourceId,actorId:actor.id,actorName:actor.name,action:'LIBRARY_SHARED_PROPOSED',note:String(body.reason??'').slice(0,200)||null});
    await audit(id,'LIBRARY_SHARED_PROPOSED','LEARNING_RESOURCE',resourceId);
    return {proposed:true};
  }

  @Put('learning-library/local-objects') async libraryLocalUpload(@Query('key') key:string,@Query('expires') expires:string,@Query('token') token:string,@Req() req:any,@Res() res:Response) {
    if(!(libraryStorage instanceof LocalLibraryStorage))return res.status(404).json({error:'NOT_FOUND'});
    if(!key||!verifyLocalToken(key,Number(expires),token))return res.status(403).json({error:'INVALID_UPLOAD_TICKET'});
    const chunks:Buffer[]=[];
    for await (const chunk of req)chunks.push(Buffer.from(chunk));
    libraryStorage.writeObject(key,Buffer.concat(chunks));
    return res.json({success:true,sizeBytes:Buffer.concat(chunks).length});
  }

  @Get('learning-library/local-objects') async libraryLocalRead(@Query('key') key:string,@Query('expires') expires:string,@Query('token') token:string,@Res() res:Response) {
    if(!(libraryStorage instanceof LocalLibraryStorage))return res.status(404).json({error:'NOT_FOUND'});
    if(!key||!verifyLocalToken(key,Number(expires),token))return res.status(403).json({error:'INVALID_READ_TICKET'});
    const info=await libraryStorage.verifyObject(key);
    if(!info.exists)return res.status(404).json({error:'NOT_FOUND'});
    return res.type(info.mimeType??'application/octet-stream').send(libraryStorage.readObject(key));
  }
}
