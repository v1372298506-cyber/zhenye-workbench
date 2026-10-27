import {ArgumentsHost,Catch,ExceptionFilter} from '@nestjs/common';
import {QueryStopped} from './query-lifecycle';
@Catch(QueryStopped)
export class QueryExceptionFilter implements ExceptionFilter {
  catch(_exception:QueryStopped,host:ArgumentsHost){
    const response=host.switchToHttp().getResponse();
    if(response.destroyed||response.writableEnded)return;
    response.status(503).json({error:'QUERY_BUDGET_EXCEEDED',message:'查询已取消或超出总等待时间，请刷新当前模块重试。'});
  }
}
