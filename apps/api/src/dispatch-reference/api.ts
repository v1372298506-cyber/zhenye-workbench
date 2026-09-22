import { Controller, Get, Headers } from '@nestjs/common';
import { WorkbenchStore } from '../store';
import { loadReferenceModel } from './model';

@Controller('api/dispatch-reference')
export class DispatchReferenceController {
  constructor(private readonly store: WorkbenchStore) {}

  @Get('model')
  referenceModel(@Headers('x-demo-user') id?: string) {
    const actor = this.store.members.find(member => member.id === id && member.active);
    if (!actor) return { error: 'UNAUTHENTICATED' };
    if (actor.role === 'SUPER_ADMIN' || actor.role === 'ZHENYAN_ADMIN') return loadReferenceModel();
    if (!['MANAGER', 'OPERATOR'].includes(actor.role) ||
      !this.store.teams.some(team => team.id === actor.teamId && team.brand === 'ZHENYAN')) return { error: 'NOT_FOUND' };
    if (!actor.permissions?.includes('DISPATCH_REFERENCE')) return { error: 'FORBIDDEN' };
    return loadReferenceModel();
  }
}
