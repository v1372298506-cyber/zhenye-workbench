FROM python:3.12-slim
WORKDIR /app
COPY services/crm-gateway/requirements.txt .
RUN pip install --no-cache-dir --index-url https://mirrors.aliyun.com/pypi/simple/ -r requirements.txt
COPY services/crm-gateway/read_transport.py ./
COPY services/crm-gateway/app.py services/crm-gateway/open_platform.py services/crm-gateway/source_pacing.py services/crm-gateway/direct_query.py services/crm-gateway/search_query.py services/crm-gateway/search_source.py services/crm-gateway/customer_quality_query.py services/crm-gateway/metric_aggregation.py services/crm-gateway/legacy_mirror.py services/crm-gateway/dispatch_rate.py services/crm-gateway/statistics_query.py services/crm-gateway/analytics_query.py services/crm-gateway/analytics_addons.py services/crm-gateway/monthly_pipeline.py services/crm-gateway/scope_pipeline.py services/crm-gateway/query_scheduler.py services/crm-gateway/query_lifecycle.py services/crm-gateway/query_observation.py services/crm-gateway/sync_open_platform.py ./
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
