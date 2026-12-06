import json
from datetime import timedelta
from unittest.mock import patch

from service import traffic_diagnostics as traffic


def test_manual_ban_counts_unique_requests_and_does_not_block_until_confirmed(client, monkeypatch):
    monkeypatch.setenv('STATS_READ_TOKEN', 'reader')
    monkeypatch.setenv('TELEMETRY_BAN_TOKEN', 'moderator')
    monkeypatch.delenv('TELEMETRY_DIAGNOSTIC_SECRET', raising=False)
    public = {'REMOTE_ADDR': '8.8.8.8'}
    other = {'REMOTE_ADDR': '1.1.1.1'}
    headers = {'Authorization': 'Bearer reader'}
    admin = {'Authorization': 'Bearer moderator'}
    proof = client.get('/api/visits?diagnostics=1', environ_overrides=public).json['visit_token']
    for n in range(3):
        reply = client.post('/api/visits/increment', environ_overrides=public,
                            json={'anonymous_id': f'visitor-{n}', 'visit_token': proof, 'webdriver': True})
        assert reply.status_code == 200
    samples = traffic.report()['rows']
    assert proof not in traffic._PATH.read_text()
    assert '8.8.8.8' not in traffic._PATH.read_text()
    now = traffic._now()
    records = client.get('/api/admin/stats', headers=headers).json['data']['records']
    group = next(item for item in records if 'trafficModeration' in item)
    row = dict(zip(group['columns'], group['rows'][0]))
    assert row['可疑行为次数'] == 3
    assert '浏览器自报 WebDriver（3 次）' in row['可疑原因']
    assert '同一页面凭据对应多个匿名 ID（2 次）' in row['可疑原因']
    assert group['trafficModeration'] == {'available': False, 'rows': [None]}

    bans = {}

    def redis_command(args):
        if args[0] == 'MGET':
            return [bans.get(key) for key in args[1:]]
        if args[0] != 'EVAL':
            return None
        script = args[1]
        if script == traffic._READ:
            return [[json.dumps(row) for row in reversed(samples)]] + [[]] * (traffic._DAYS - 1)
        if script == traffic._BAN:
            assert args[-1] == '1800'
            return bans.setdefault(args[3], args[4])
        assert script == traffic._WRITE
        return -999 if any(key in bans for key in args[4:3 + int(args[2])]) else 1

    monkeypatch.setattr(traffic.cache_store, 'is_enabled', lambda: True)
    monkeypatch.setattr(traffic.cache_store, '_command', redis_command)
    actions = traffic.admin_sections()['records'][-2]['trafficModeration']
    handle = actions['rows'][0]['target']
    assert actions['rows'][0]['blockedUntil'] is None and not bans
    ban_url = '/api/admin/traffic-ban'
    assert client.post(ban_url, headers=headers, json={'target': handle}).status_code == 401
    assert client.post(ban_url, headers=admin, json={'target': '8.8.8.8'}).status_code == 400
    result = client.post(ban_url, headers=admin, json={'target': handle})
    assert result.status_code == 200 and result.headers['Cache-Control'] == 'no-store'
    assert client.post(ban_url, headers=admin, json={'target': handle}).json == result.json

    with patch.object(traffic, '_now', return_value=now + timedelta(days=1)):
        denied = client.post('/api/visits/increment', environ_overrides=public)
        assert denied.status_code == 429 and denied.headers['Retry-After'] == '999'
        assert client.post('/api/visits/increment', environ_overrides=other).status_code == 200
    assert client.get('/api/visits', environ_overrides=public).status_code == 200
    assert client.get('/api/health', environ_overrides=public).status_code == 200
