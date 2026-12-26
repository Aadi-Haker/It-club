import json
from pathlib import Path

import yaml


PROJECT_ROOT=Path(__file__).resolve().parents[2]
MONITORING=PROJECT_ROOT/'backend'/'monitoring'


def load_yaml(path):
    with path.open(encoding='utf-8') as config_file:
        return yaml.safe_load(config_file)


def test_collector_and_prometheus_configs_are_valid_and_connected():
    collector=load_yaml(PROJECT_ROOT/'backend'/'otel-collector.yaml')
    prometheus=load_yaml(MONITORING/'prometheus.yml')
    alert_rules=load_yaml(MONITORING/'alert_rules.yml')
    receivers=collector['service']['pipelines']

    assert collector['receivers']['otlp']['protocols'].keys()=={'grpc','http'}
    assert {'traces','metrics','logs'}==set(receivers)
    assert 'prometheus' in receivers['metrics']['exporters']
    assert prometheus['scrape_configs'][0]['static_configs'][0]['targets']==['otel-collector:8889']
    assert prometheus['rule_files']==['/etc/prometheus/alert_rules.yml']
    alerts={rule['alert'] for group in alert_rules['groups'] for rule in group['rules']}
    assert {'ItClubHighHttp5xxRatio','ItClubPublicCacheNoHits','ItClubDatabasePoolPressure',
            'ItClubBackupQueueDepth','ItClubBackupQueueAge','ItClubPostgresBackupStale',
            'ItClubMediaBackupStale','ItClubBackupTaskFailures'}<=alerts
    assert 'ItClubHighHttpP95' not in alerts


def test_grafana_provisioning_and_dashboard_json_are_valid():
    datasource=load_yaml(MONITORING/'grafana'/'provisioning'/'datasources'/'prometheus.yml')
    dashboards=load_yaml(MONITORING/'grafana'/'provisioning'/'dashboards'/'dashboards.yml')
    with (MONITORING/'grafana'/'dashboards'/'itclub-operations.json').open(encoding='utf-8') as dashboard_file:
        dashboard=json.load(dashboard_file)

    assert datasource['datasources'][0]['uid']=='prometheus'
    assert dashboards['providers'][0]['options']['path']=='/var/lib/grafana/dashboards'
    assert dashboard['uid']=='itclub-operations'
    assert {panel['title'] for panel in dashboard['panels']} >= {
        'HTTP p95 latency','HTTP p99 latency','HTTP error ratio','Public cache hit ratio','Database pool utilization',
        'Backup queue health','Verified backup freshness','Backup task outcomes',
    }