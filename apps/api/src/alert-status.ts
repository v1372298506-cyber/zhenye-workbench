export type AlertLight = 'GREEN'|'YELLOW'|'RED'|'GRAY';

export function alertLight(input:{followUpStatuses:string[];alertLevels:string[];dataComplete:boolean}):AlertLight {
  if(input.followUpStatuses.includes('RED')||input.alertLevels.includes('RED'))return 'RED';
  if(input.followUpStatuses.includes('YELLOW')||input.alertLevels.includes('YELLOW'))return 'YELLOW';
  if(!input.dataComplete)return 'GRAY';
  return 'GREEN';
}
