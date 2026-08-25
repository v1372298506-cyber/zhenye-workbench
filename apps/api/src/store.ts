import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Role } from './data';
import { apps as seedApps, dailyGoals as seedDailyGoals, goals as seedGoals, members as seedMembers, metrics as seedMetrics, tasks as seedTasks, teams as seedTeams } from './data';

export type StoredApp = (typeof seedApps)[number];
export type StoredTask = (typeof seedTasks)[number];
export type StoredTeam = (typeof seedTeams)[number];
export type StoredMember = { id:string; name:string; username:string; authSubject:string|null; crmEmployeeId:string|null; role:Role; teamId:string|null; active:boolean; passwordHash:string|null; passwordSalt:string|null; mustChangePassword:boolean; tokenVersion:number };
export type StoredMetric = (typeof seedMetrics)[number];
export type StoredGoal = (typeof seedGoals)[number];
export type StoredDailyGoal = (typeof seedDailyGoals)[number];
type StoreData = { apps: StoredApp[]; tasks: StoredTask[]; teams: StoredTeam[]; members: StoredMember[]; metrics: StoredMetric[]; goals: StoredGoal[]; dailyGoals: StoredDailyGoal[] };

const cloneSeed = (): StoreData => ({
  apps: JSON.parse(JSON.stringify(seedApps)),
  tasks: JSON.parse(JSON.stringify(seedTasks)),
  teams: JSON.parse(JSON.stringify(seedTeams)),
  members: JSON.parse(JSON.stringify(seedMembers)),
  metrics: JSON.parse(JSON.stringify(seedMetrics)),
  goals: JSON.parse(JSON.stringify(seedGoals)),
  dailyGoals: JSON.parse(JSON.stringify(seedDailyGoals)),
});

export class WorkbenchStore {
  private readonly file = process.env.DATA_FILE ?? resolve(process.cwd(), '../../data/workbench.json');
  private data: StoreData;

  constructor() {
    this.data = this.load();
  }

  get apps() { return this.data.apps; }
  get tasks() { return this.data.tasks; }
  get teams() { return this.data.teams; }
  get members() { return this.data.members; }
  get metrics() { return this.data.metrics; }
  get goals() { return this.data.goals; }
  get dailyGoals() { return this.data.dailyGoals; }

  save() {
    mkdirSync(dirname(this.file), { recursive: true });
    const temp = `${this.file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.data, null, 2), 'utf8');
    renameSync(temp, this.file);
  }

  private load(): StoreData {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<StoreData>;
      const seed = cloneSeed();
      const members = (parsed.members?.length ? parsed.members : seed.members).map((member) => {
        const fallback = seed.members.find((item) => item.id === member.id);
        return { ...member, username: member.username ?? fallback?.username ?? member.id, authSubject: member.authSubject ?? null, crmEmployeeId: member.crmEmployeeId ?? fallback?.crmEmployeeId ?? null, passwordHash: member.passwordHash ?? null, passwordSalt: member.passwordSalt ?? null, mustChangePassword: member.mustChangePassword ?? true, tokenVersion: member.tokenVersion ?? 0 };
      });
      return { apps: parsed.apps?.length ? parsed.apps : seed.apps, tasks: parsed.tasks ?? seed.tasks, teams: parsed.teams?.length ? parsed.teams : seed.teams, members, metrics: parsed.metrics?.length ? parsed.metrics : seed.metrics, goals: parsed.goals ?? seed.goals, dailyGoals: parsed.dailyGoals ?? seed.dailyGoals };
    } catch {
      return cloneSeed();
    }
  }
}
