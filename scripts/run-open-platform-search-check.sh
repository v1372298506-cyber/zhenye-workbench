#!/usr/bin/env bash
set -euo pipefail
cd /opt/zhenyan-workbench
mkdir -p /tmp/workbench-search-check-20261014
tar -xzf /tmp/workbench-search-check-20261014.tgz -C /tmp/workbench-search-check-20261014
sudo docker cp /tmp/workbench-search-check-20261014 zhenyan-workbench-crm-gateway-1:/tmp/
sudo docker compose exec -T api node <<'NODE' | sudo docker compose exec -T crm-gateway python /tmp/workbench-search-check-20261014/scripts/check-open-platform-search.py /tmp/workbench-search-check-20261014 "${1:-}" "${2:-}"
const {PrismaClient}=require('@prisma/client');
const db=new PrismaClient();
(async()=>{
  const first=await db.member.findFirst({where:{active:true,role:'OPERATOR',crmEmployeeId:{not:null},teamId:{not:null}},select:{teamId:true}});
  if(!first)throw new Error('NO_SCOPE');
  const team=await db.team.findUnique({where:{id:first.teamId},select:{brand:true}});
  const members=await db.member.findMany({where:{active:true,role:'OPERATOR',teamId:first.teamId,crmEmployeeId:{not:null}},select:{crmEmployeeId:true},take:12});
  console.log(JSON.stringify({brand:team.brand,employee_ids:members.map(member=>member.crmEmployeeId)}));
})().catch(()=>{console.error('READ_SCOPE_FAILED');process.exitCode=1;}).finally(()=>db.$disconnect());
NODE
