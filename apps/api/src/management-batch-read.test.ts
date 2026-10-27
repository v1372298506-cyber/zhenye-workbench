import {describe,expect,it,vi} from 'vitest';
import {WorkbenchStore} from './store';
describe('authorized team collection reads',()=>{
  it('reads both collections by the supplied set without per-team round trips or broad empty scope',async()=>{
    const store=new WorkbenchStore();
    const followUps=vi.fn().mockResolvedValue([{id:'b1',teamId:'b'},{id:'a1',teamId:'a'},{id:'a2',teamId:'a'}]);
    const states=vi.fn().mockResolvedValue([{teamId:'a'}]);
    (store as any).prisma={managementFollowUp:{findMany:followUps},managementAlertState:{findMany:states}};
    expect((await store.managementFollowUpsForTeams(['a','b'])).map(row=>row.id)).toEqual(['a1','a2','b1']);
    await store.managementAlertStatesForTeams(['a','b']);
    expect(followUps).toHaveBeenCalledTimes(1);expect(states).toHaveBeenCalledTimes(1);
    expect(followUps.mock.calls[0][0].where).toEqual({teamId:{in:['a','b']}});expect(states.mock.calls[0][0].where).toEqual({teamId:{in:['a','b']}});
    expect(await store.managementFollowUpsForTeams([])).toEqual([]);expect(await store.managementAlertStatesForTeams([])).toEqual([]);
    expect(followUps).toHaveBeenCalledTimes(1);expect(states).toHaveBeenCalledTimes(1);
  });
  it('loads collection memberships in one bounded authorized set and never broadens an empty set',async()=>{
    const store=new WorkbenchStore();
    const findMany=vi.fn().mockResolvedValue([{collectionId:'a',resourceId:'r',position:0}]);
    (store as any).prisma={learningCollectionItem:{findMany}};
    expect(await store.libraryCollectionItemsForCollections(['a','b','a'])).toHaveLength(1);
    expect(findMany).toHaveBeenCalledWith({where:{collectionId:{in:['a','b']}},orderBy:{position:'asc'}});
    expect(await store.libraryCollectionItemsForCollections([])).toEqual([]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });
});
