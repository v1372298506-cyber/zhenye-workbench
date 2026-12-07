import { Body, Controller, Get, Headers, Post } from "@nestjs/common";
import { departmentContext, leadsDepartment } from "../department-access";
import { normalizeUsername } from "../username";
import { store } from "../platform/workbench-state";
import { canSignIn, issueToken, setPassword, validPassword } from "./session";
import { publicMember } from "./public-member";
import { accountUser, currentUser } from "./request-access";
import { audit } from "../platform/request-actions";

@Controller('api')
export class AccountController {
  private readonly loginAttempts = new Map<string,{count:number; lockedUntil:number}>();

  @Post('auth/login') async login(@Body() body:any,@Headers('x-workbench-device') deviceHeader?:string) {
    const username=normalizeUsername(body.username); const password=String(body.password??''); const deviceId=String(deviceHeader??'unknown-device').slice(0,120);const attemptKey=`${username}:${deviceId}`,attempt=this.loginAttempts.get(attemptKey);
    if (attempt && attempt.lockedUntil>Date.now()) return { error:'ACCOUNT_TEMPORARILY_LOCKED' };
    const member=store.members.find((item)=>normalizeUsername(item.username)===username);
    if (!member || !canSignIn(member) || !validPassword(member,password)) { const count=(attempt?.count??0)+1; this.loginAttempts.set(attemptKey,{count:count>=5?0:count,lockedUntil:count>=5?Date.now()+15*60_000:0}); return { error:'INVALID_CREDENTIALS' }; }
    this.loginAttempts.delete(attemptKey); return { token:await issueToken(member), user:publicMember(member) };
  }

  @Post('auth/change-password') async changePassword(@Headers('x-demo-user') id:string|undefined,@Body() body:any) {
    const member=accountUser(id); const current=String(body.currentPassword??''); const next=String(body.newPassword??'');
    if (!validPassword(member,current)) return { error:'CURRENT_PASSWORD_INCORRECT' };
    if (next.length<8) return { error:'PASSWORD_TOO_SHORT' };
    setPassword(member,next,false); await store.save(); await audit(id,'PASSWORD_CHANGE','MEMBER',member.id); return { token:await issueToken(member), user:publicMember(member) };
  }

  @Get('me') me(@Headers('x-demo-user') id?: string) {
    const user=currentUser(id),account=accountUser(id);
    return {...publicMember(user),departmentLead:store.departments?.some(department=>leadsDepartment(account,department,store.teams))??false,
      departmentAdmin:!!user.departmentAccess,departmentBrand:user.departmentAccess?.brand,
      ownManagerTeamId:account.role==='MANAGER'?account.teamId:null,
      departmentTeamId:departmentContext.getStore()?.teamId??null};
  }
}
