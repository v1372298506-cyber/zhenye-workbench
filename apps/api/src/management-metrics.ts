export const tenureStage = (daysInRole:number) => daysInRole<=7?'1—7天':daysInRole<=30?'8—30天':daysInRole<=90?'31—90天':'90天以上';
export const rankingSampleLevel = (detected:number) => detected>=20?'SUFFICIENT':detected>=5?'LIMITED':'LOW';
export const managerEffectiveStart = (requestedStart:string,assignedAt:string|null|undefined,joinedAt:string|null|undefined) => {
  const assignmentDate=(assignedAt??joinedAt??requestedStart).slice(0,10);
  return assignmentDate>requestedStart?assignmentDate:requestedStart;
};
