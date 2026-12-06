"""Bounded traffic evidence. Addresses and browser identifiers are never stored raw."""

from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import logging
import os
from pathlib import Path
import re
import threading
from urllib.parse import urlsplit
import uuid

from itsdangerous import BadData, SignatureExpired, URLSafeTimedSerializer

from service import geoip
from service.price_change import cache_store

logger = logging.getLogger(__name__)
_PATH = Path('/tmp/gah_traffic_diagnostics.json')
_LOCK = threading.Lock()
_LIMIT = 2000
_DAYS = 7
_TTL = _DAYS * 86400
_BAN_SECONDS = 30 * 60
_BAN_THRESHOLD = 2
_BAN_SALT = cache_store._KEY_PREFIX + 'traffic-manual-ban-v1'
_ID = re.compile(r'^[A-Za-z0-9._:-]{8,128}$')
_BOTS = re.compile(r'googlebot|bingbot|gptbot|oai-searchbot|chatgpt-user|claudebot|claude-user|perplexitybot|bytespider|yandexbot|baiduspider|ahrefsbot|semrushbot|headlesschrome|python-requests|curl/', re.I)
_PROOFS = {'verified': '验证通过', 'missing': '缺少验证（可能为旧版）', 'invalid': '验证无效或网络变化',
           'expired': '验证过期（可能页面久开）', 'unconfigured': '未配置验证密钥'}
_WRITE = """
for index = 2, #KEYS do
    local ttl = redis.call('TTL', KEYS[index])
    if ttl >= 0 then return -math.max(ttl, 1) end
end
redis.call('LPUSH', KEYS[1], ARGV[1])
redis.call('LTRIM', KEYS[1], 0, tonumber(ARGV[2]) - 1)
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1
"""
_READ = "local out = {}; for i, key in ipairs(KEYS) do out[i] = redis.call('LRANGE', key, 0, -1) end; return out"
_BAN = """
if redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2], 'NX') then return ARGV[1] end
return redis.call('GET', KEYS[1])
"""


def _now():
    return datetime.now(timezone.utc)


def _secret():
    return os.getenv('TELEMETRY_DIAGNOSTIC_SECRET') or os.getenv('STATS_READ_TOKEN', '')


def ban_token():
    token = os.getenv('TELEMETRY_BAN_TOKEN', '')
    return token if token != os.getenv('STATS_READ_TOKEN', '') else ''


def _days(now, count=_DAYS):
    return [(now.date() - timedelta(days=offset)).isoformat() for offset in range(count)]


def _digest(day, kind, value):
    return hmac.new(_secret().encode(), f'{day}:{kind}:{value}'.encode(), hashlib.sha256).hexdigest()[:20]


def _network(request, day):
    address = geoip._client_address(request.headers, request.remote_addr)
    return _digest(day, 'network', str(address))


def issue_token(request):
    if not _secret():
        return None
    day = _now().date().isoformat()
    try:
        network = _network(request, day)
    except (TypeError, ValueError):
        return None
    return URLSafeTimedSerializer(_secret(), salt='traffic-diagnostics-v1').dumps({
        'day': day, 'network': network, 'page': uuid.uuid4().hex,
    })


def _proof(request, data):
    if not _secret():
        return 'unconfigured', ''
    token = data.get('visit_token')
    if not token:
        return 'missing', ''
    if not isinstance(token, str) or len(token) > 1024:
        return 'invalid', ''
    try:
        payload = URLSafeTimedSerializer(_secret(), salt='traffic-diagnostics-v1').loads(token, max_age=1800)
        if (not isinstance(payload, dict) or not re.fullmatch(r'[0-9a-f]{32}', str(payload.get('page', '')))
                or not hmac.compare_digest(payload['network'], _network(request, payload['day']))):
            return 'invalid', ''
        return 'verified', payload['page']
    except SignatureExpired:
        return 'expired', ''
    except (BadData, KeyError, TypeError, ValueError):
        return 'invalid', ''


def _browser(user_agent):
    bot = _BOTS.search(user_agent)
    if bot:
        return bot.group().lower(), True
    for text, name in (('Edg/', 'Edge'), ('Firefox/', 'Firefox'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari')):
        if text in user_agent:
            return name, False
    return '其他或缺失', False


def _source(request):
    try:
        host = (urlsplit(request.headers.get('Referer', '')[:2048]).hostname or '').lower()
        if not host:
            return '直接或未知'
        if host == request.host.split(':')[0].lower():
            return '站内'
        if any(host == suffix or host.endswith('.' + suffix) for suffix in ('google.com', 'bing.com', 'baidu.com', 'duckduckgo.com')):
            return '搜索引擎'
        return '外站'
    except ValueError:
        return '直接或未知'


def _key(day):
    return cache_store._KEY_PREFIX + 'traffic_diagnostics:' + day


def _ban_key(day, network):
    return cache_store._KEY_PREFIX + 'traffic_ban:' + day + ':' + network


def manual_ban(handle):
    token = ban_token()
    if not (token and _secret() and cache_store.is_enabled()):
        raise RuntimeError('Ban storage unavailable')
    if not isinstance(handle, str) or len(handle) > 512:
        raise ValueError('Invalid ban target')
    try:
        day, network = URLSafeTimedSerializer(token, salt=_BAN_SALT).loads(handle, max_age=1800)
        now = _now()
        if day not in _days(now) or not re.fullmatch(r'[0-9a-f]{20}', network):
            raise ValueError('Expired or invalid ban target')
    except (BadData, TypeError, ValueError) as exc:
        raise ValueError('Expired or invalid ban target') from exc
    expires = int(now.timestamp()) + _BAN_SECONDS
    result = cache_store._command(['EVAL', _BAN, '1', _ban_key(day, network), str(expires), str(_BAN_SECONDS)])
    if not isinstance(result, str) or not result.isascii() or not result.isdecimal():
        raise RuntimeError('Ban write unavailable')
    return int(result)


def record_visit(request, data, tab):
    """Return a positive retry delay only when a previously confirmed manual ban matches."""
    if not _secret():
        return 0
    try:
        now = _now()
        day = now.date().isoformat()
        anonymous_id = data.get('anonymous_id')
        visitor = _digest(day, 'visitor', anonymous_id) if isinstance(anonymous_id, str) and _ID.fullmatch(anonymous_id) else ''
        proof, page = _proof(request, data)
        address = geoip._client_address(request.headers, request.remote_addr)
        network = _digest(day, 'network', str(address))
        browser, bot = _browser(request.headers.get('User-Agent', '')[:1024])
        row = {'time': now.isoformat(timespec='seconds'),
               'network': network, 'public': address.is_global, 'visitor': visitor, 'page_id': page,
               'country': geoip.country_from_headers(request.headers, request.remote_addr) or '未知',
               'browser': browser, 'bot': bot, 'webdriver': data.get('webdriver') is True,
               'proof': proof, 'tab': tab or '未知', 'source': _source(request)}
        raw = json.dumps(row, ensure_ascii=False)
        if cache_store.is_enabled():
            keys = [_key(day)]
            if address.is_global and ban_token():
                # Match historical daily hashes through the report window and across midnight.
                keys.extend(_ban_key(date, _digest(date, 'network', str(address))) for date in _days(now, _DAYS + 1))
            result = cache_store._command(['EVAL', _WRITE, str(len(keys)), *keys, raw, str(_LIMIT), str(_TTL)])
            if isinstance(result, int) and result < 0:
                return -result
            if result != 1:
                raise RuntimeError('Diagnostic write unavailable')
        else:
            with _LOCK:
                rows = json.loads(_PATH.read_text()) if _PATH.exists() else []
                keep = {(now.date() - timedelta(days=offset)).isoformat() for offset in range(_DAYS)}
                rows = [entry for entry in rows if entry['time'][:10] in keep]
                today = [entry for entry in rows if entry['time'].startswith(day)][-(_LIMIT - 1):]
                rows = [entry for entry in rows if not entry['time'].startswith(day)] + today + [row]
                _PATH.parent.mkdir(parents=True, exist_ok=True)
                temporary = _PATH.with_suffix('.next')
                with open(temporary, 'w', encoding='utf-8', opener=lambda p, flags: os.open(p, flags, 0o600)) as stream:
                    os.fchmod(stream.fileno(), 0o600)
                    json.dump(rows, stream, ensure_ascii=False)
                os.replace(temporary, _PATH)
    except Exception:
        logger.warning('event=traffic_diagnostics_write_failed')
    return 0


def report():
    if not _secret():
        return {'status': 'unconfigured', 'rows': [], 'note': '访问诊断未配置。设置 STATS_READ_TOKEN 或 TELEMETRY_DIAGNOSTIC_SECRET 后开始采集。'}
    try:
        now = _now()
        days = _days(now)
        if cache_store.is_enabled():
            buckets = cache_store._command(['EVAL', _READ, str(_DAYS), *[_key(day) for day in days]])
            if not isinstance(buckets, list) or len(buckets) != _DAYS or any(not isinstance(bucket, list) for bucket in buckets):
                raise RuntimeError('Diagnostic read unavailable')
            rows = [json.loads(raw) for bucket in buckets for raw in reversed(bucket)]
        else:
            with _LOCK:
                rows = json.loads(_PATH.read_text()) if _PATH.exists() else []
        rows = [row for row in rows if row['time'][:10] in days]
        return {'status': 'ok', 'rows': rows,
                'note': '访问诊断自部署起采集，保留近 7 个 UTC 自然日，每日最多最近 2000 条事件；下列统计均基于该样本。'}
    except Exception:
        return {'status': 'unavailable', 'rows': [], 'note': '访问诊断读取失败，请检查 Redis 或本地文件，不能据此认定没有异常。'}


def _suspicious_visits(visits):
    windows = defaultdict(set)
    first_page_visitors = {}
    reasons = Counter()
    count = 0
    for row in visits:
        signals = []
        visitor = row['visitor']
        if visitor:
            window = windows[int(datetime.fromisoformat(row['time']).timestamp()) // 600]
            if visitor not in window and len(window) >= 9:
                signals.append('10 分钟段内至少 10 个匿名 ID（计第 10 个及后续新 ID，可能共用出口）')
            window.add(visitor)
            if row['page_id'] and first_page_visitors.setdefault(row['page_id'], visitor) != visitor:
                signals.append('同一页面凭据对应多个匿名 ID')
        if row['bot']:
            signals.append('UA 自报爬虫或自动化客户端')
        if row['webdriver']:
            signals.append('浏览器自报 WebDriver')
        if row['proof'] == 'invalid':
            signals.append('页面验证无效或网络变化')
        if signals:
            count += 1
            reasons.update(signals)
    return count, '；'.join(f'{reason}（{hits} 次）' for reason, hits in reasons.items()) or '未命中可疑规则'


def _ban_actions(candidates):
    token = ban_token()
    enabled = bool(token and cache_store.is_enabled())
    targets = [target for target in candidates if target]
    if not enabled or not targets:
        return {'available': enabled, 'rows': [None] * len(candidates)}
    results = cache_store._command(['MGET', *(_ban_key(*target) for target in targets)])
    if (not isinstance(results, list) or len(results) != len(targets)
            or any(value is not None and (not isinstance(value, str) or not value.isascii() or not value.isdecimal()) for value in results)):
        return {'available': False, 'rows': [None] * len(candidates)}
    signer = URLSafeTimedSerializer(token, salt=_BAN_SALT)
    action_by_target = {target: {'target': signer.dumps(target), 'blockedUntil': int(expiry) if expiry else None}
                        for target, expiry in zip(targets, results)}
    return {'available': True, 'rows': [action_by_target.get(target) for target in candidates]}


def admin_sections():
    data = report()
    rows = data['rows']
    groups = defaultdict(list)
    for row in rows:
        groups[(row['time'][:10], row['network'])].append(row)
    summaries = []
    suspect_visits = 0
    for (day, network), visits in groups.items():
        ids = {row['visitor'] for row in visits if row['visitor']}
        count, reasons = _suspicious_visits(visits)
        suspect_visits += len(visits) if count else 0
        summary = [day, network, ', '.join(sorted({row['country'] for row in visits})),
                   len(visits), len(ids), sum(row['proof'] == 'verified' for row in visits),
                   count, ', '.join(sorted({row['browser'] for row in visits})), reasons]
        public = any(row.get('public', row['country'] != '未知') for row in visits)
        summaries.append((summary, (day, network) if count >= _BAN_THRESHOLD and public else None))
    summaries.sort(key=lambda entry: (entry[0][0], entry[0][3]), reverse=True)
    shown = summaries[:100]
    moderation = (_ban_actions([target for _, target in shown]) if data['status'] == 'ok'
                  else {'available': False, 'rows': []})
    proofs = Counter(_PROOFS[row['proof']] for row in rows)
    countries = defaultdict(Counter)
    for row in rows:
        bucket = countries[(row['time'][:10], row['country'])]
        bucket['visit'] += 1
        bucket[row['proof']] += 1
        bucket['automation'] += row['bot'] or row['webdriver']
    country_rows = [[day, country, counts['visit'], counts['verified'], counts['missing'], counts['invalid'],
                     counts['automation']]
                    for (day, country), counts in countries.items()]
    country_rows.sort(key=lambda row: (row[0], row[2]), reverse=True)
    recent = sorted(reversed(rows), key=lambda row: row['time'], reverse=True)[:100]
    return {
        'metrics': [{'label': '诊断样本访问 · 近7日', 'value': len(rows)},
                    {'label': '可疑来源关联访问 · 样本', 'value': suspect_visits}],
        'breakdowns': [{'label': '页面验证 · 近7日访问样本', 'rows': [{'name': name, 'value': count} for name, count in proofs.items()]}],
        'records': [
            {'label': '访问诊断 · 按日与国家',
             'columns': ['UTC日期', '国家', '访问请求', '验证通过', '缺少验证', '验证无效', '自报自动化'],
             'rows': country_rows},
            {'label': '访问诊断 · 每日匿名来源（最多100组）',
             'columns': ['UTC日期', '每日网络代号', '国家', '访问请求', '匿名ID数', '验证通过', '可疑行为次数', '浏览器类型', '可疑原因'],
             'rows': [row for row, _ in shown], 'trafficModeration': moderation},
            {'label': '访问诊断 · 最近100条事件',
             'columns': ['UTC时间', '事件', '国家', '每日网络代号', '每日访客代号', '栏目', '页面验证', '浏览器类型', '来源类型'],
             'rows': [[row['time'], '访问', row['country'], row['network'], row['visitor'], row['tab'],
                       _PROOFS[row['proof']], row['browser'], row['source']] for row in recent]},
        ],
        'notes': [data['note'], '可疑依据用于排查，不等于恶意或真人判定；缺少验证也可能是旧版网页。验证通过仅表明取得过页面凭据。',
                  '每日网络代号由带密钥的 HMAC 生成，跨天变化；不保存完整 IP、完整 UA、来源网址、查询参数或用户输入。',
                  '单条访问命中多项规则只计一次，可疑原因分别显示命中次数。至少两次的公网来源支持手动暂停访问计数 30 分钟。',
                  '诊断样本无法回填上线前历史，也不能通过相减得到真人数。'],
    }
