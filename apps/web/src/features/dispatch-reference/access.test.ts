import { describe, expect, it } from 'vitest';
import { canViewDispatchReference, canViewFeature } from '../../app/access';
import type { User } from '../../types';

describe('dispatch reference navigation guard',()=>{
  const teams=[{id:'z',brand:'ZHENYAN'},{id:'y',brand:'YEMEI'}];
  const member=(values:Partial<User>={})=>({active:true,role:'OPERATOR',teamId:'z',permissions:[],...values} as User);
  it('requires an explicit permission and exact brand for members',()=>{
    expect(canViewDispatchReference(undefined,teams)).toBe(false);
    expect(canViewDispatchReference(member(),teams)).toBe(false);
    expect(canViewFeature(member(),'DISPATCH_REFERENCE')).toBe(false);
    expect(canViewDispatchReference(member({permissions:['DISPATCH_REFERENCE']}),teams)).toBe(true);
    for(const teamId of ['y','missing',null])expect(canViewDispatchReference(member({teamId,permissions:['DISPATCH_REFERENCE']}),teams)).toBe(false);
  });
  it('scopes administrator access and excludes disabled accounts',()=>{
    expect(canViewDispatchReference(member({role:'SUPER_ADMIN'}),teams)).toBe(true);
    expect(canViewDispatchReference(member({role:'ZHENYAN_ADMIN'}),teams)).toBe(true);
    expect(canViewDispatchReference(member({role:'YEMEI_ADMIN'}),teams)).toBe(false);
    expect(canViewDispatchReference(member({role:'SUPER_ADMIN',active:false}),teams)).toBe(false);
  });
});
