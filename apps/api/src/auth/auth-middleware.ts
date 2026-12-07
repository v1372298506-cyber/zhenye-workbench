import { NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { departmentContext, managedDepartmentTeams } from "../department-access";
import { normalizeUsername } from "../username";
import { accountUser } from "./request-access";
import { store } from "../platform/workbench-state";
import { canSignIn, sessionSecret } from "./session";

export class AuthMiddleware implements NestMiddleware {
  private jwks?: ReturnType<typeof createRemoteJWKSet>;
  private async getJwks(issuer:string) {
    if (this.jwks) return this.jwks;
    const discovery = await fetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (!discovery.ok) throw new Error('OIDC_DISCOVERY_FAILED');
    const metadata = await discovery.json() as { jwks_uri?:string };
    if (!metadata.jwks_uri) throw new Error('OIDC_JWKS_MISSING');
    this.jwks = createRemoteJWKSet(new URL(metadata.jwks_uri));
    return this.jwks;
  }
  private accept(req:Request,res:Response,next:NextFunction,member:ReturnType<typeof accountUser>){
    req.headers['x-demo-user']=member.id;
    const selected=req.headers['x-workbench-department-team'];
    if(selected===undefined)return next();
    const team=typeof selected==='string'&&managedDepartmentTeams(member,store.departments,store.teams).find(item=>item.id===selected);
    if(!team)return res.status(403).json({error:'DEPARTMENT_TEAM_FORBIDDEN'});
    return departmentContext.run({actorId:member.id,teamId:team.id},next);
  }
  async use(req: Request, res: Response, next: NextFunction) {
    const mode = process.env.AUTH_MODE ?? 'local';
    if (req.path.endsWith('/health') || req.path.endsWith('/auth/login') || req.path.endsWith('/internal/effectiveness-snapshot')) return next();
    if (mode === 'local') {
      const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
      if (!token) return res.status(401).json({ error:'UNAUTHENTICATED' });
      try {
        const { payload } = await jwtVerify(token, sessionSecret(), { algorithms:['HS256'] });
        const member = store.members.find((item) => item.id === payload.sub && canSignIn(item));
        if (!member || Number(payload.version) !== (member.tokenVersion??0)) return res.status(401).json({ error:'SESSION_REVOKED' });
        return this.accept(req,res,next,member);
      } catch { return res.status(401).json({ error:'INVALID_TOKEN' }); }
    }
    if (mode !== 'oidc') return res.status(503).json({ error:'AUTH_NOT_CONFIGURED' });
    const issuer = process.env.CASDOOR_ISSUER; const audience = process.env.CASDOOR_AUDIENCE;
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
    if (!issuer || !audience || !token) return res.status(401).json({ error:'UNAUTHENTICATED' });
    try {
      const { payload } = await jwtVerify(token, await this.getJwks(issuer), { issuer, audience });
      const username = normalizeUsername(payload.preferred_username ?? payload.name);
      const member = store.members.find((item) => canSignIn(item) && (item.authSubject === payload.sub || (!item.authSubject && normalizeUsername(item.username) === username)));
      if (!member) return res.status(403).json({ error:'ACCOUNT_NOT_BOUND' });
      if (!member.authSubject) { member.authSubject = payload.sub ?? null; await store.save(); }
      return this.accept(req,res,next,member);
    } catch {
      return res.status(401).json({ error:'INVALID_TOKEN' });
    }
  }
}
