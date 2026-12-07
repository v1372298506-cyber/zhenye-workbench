import { SignJWT } from "jose";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { type StoredMember } from "../store";

export const canSignIn = (member:Pick<StoredMember,'active'|'employmentStatus'>) =>
  member.active&&member.employmentStatus!=='LEFT';

const passwordDigest = (password:string, salt:string) => scryptSync(password, salt, 64).toString('hex');

export const setPassword = (member:any, password:string, mustChange=false) => { const salt=randomBytes(16).toString('hex'); member.passwordSalt=salt; member.passwordHash=passwordDigest(password,salt); member.mustChangePassword=mustChange; member.tokenVersion=(member.tokenVersion??0)+1; };

export const validPassword = (member:any, password:string) => { if (!member.passwordHash || !member.passwordSalt) return false; const actual=Buffer.from(passwordDigest(password,member.passwordSalt),'hex'); const expected=Buffer.from(member.passwordHash,'hex'); return actual.length===expected.length && timingSafeEqual(actual,expected); };

export const sessionSecret = () => new TextEncoder().encode(process.env.SESSION_SECRET ?? 'replace-this-session-secret');

export const issueToken = (member:any) => new SignJWT({ username:member.username, role:member.role, version:member.tokenVersion??0 }).setProtectedHeader({alg:'HS256'}).setSubject(member.id).setIssuedAt().setExpirationTime('12h').sign(sessionSecret());
