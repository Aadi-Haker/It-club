import atexit
import asyncio
import csv
import io
import json
import os
import subprocess
import sys
import tempfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4
import pytest
from fastapi import HTTPException
from starlette.requests import Request
from sqlalchemy import event as sqlalchemy_event, select, text
from sqlalchemy.exc import SQLAlchemyError
os.environ['APP_ENV']='test'
os.environ['APP_SECRET']='test-secret-key-that-is-long-enough-123456789'
os.environ['ADMIN_USERNAME']='admin'
os.environ['ADMIN_PASSWORD']='test-password-that-is-long-enough'
os.environ['CORS_ORIGINS']='http://127.0.0.1:8080,http://localhost:8080,http://127.0.0.1:3000,http://localhost:3000'
os.environ['REDIS_URL']=''
os.environ['PII_FIELD_ENCRYPTION_ENABLED']='false'
os.environ['PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT']='false'
os.environ['PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT']='false'
os.environ['KMS_TRANSIT_URL']=''
os.environ['KMS_TOKEN']=''
os.environ['KMS_TOKEN_RENEWAL_ENABLED']='false'
os.environ['KMS_TOKEN_RENEWAL_INTERVAL_SECONDS']='21600'
os.environ['ADMIN_GATE_ENABLED']='false'
os.environ['OTEL_EXPORTER_OTLP_ENDPOINT']=''
os.environ['OTEL_SERVICE_NAME']='itclub-test-api'
PROJECT_ROOT=Path(__file__).resolve().parents[2]
test_database_directory = tempfile.TemporaryDirectory(prefix='itclub-tests-')
test_database_path = Path(test_database_directory.name) / 'test_itclub.db'
os.environ['DATABASE_URL']=f"sqlite:///{test_database_path.as_posix()}"
os.environ['COOKIE_SECURE']='false'
from fastapi.testclient import TestClient as FastAPITestClient
from app.main import AdminSession, ApiRequestSizeLimitMiddleware, Audit, BackupRun, Base, MAX_MEDIA_REQUEST_BYTES, RbacAccount, Record, SessionLocal, app, engine, login_rate_limit, MediaRequestSizeLimitMiddleware, RateLimiter

class TestClient(FastAPITestClient):
    def __init__(self,*args,**kwargs):
        headers=dict(kwargs.pop('headers',{}) or {})
        if not any(key.lower()=='origin' for key in headers): headers['Origin']='http://127.0.0.1:8080'
        super().__init__(*args,headers=headers,**kwargs)

@pytest.fixture(autouse=True)
def isolate_api_rate_limit_state(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())

def cleanup_test_database():
    engine.dispose()
    test_database_directory.cleanup()

atexit.register(cleanup_test_database)
Base.metadata.create_all(engine)
client=TestClient(app)
def test_api_root_serves_the_canonical_homepage():
    response=client.get('/')

    assert response.status_code==200
    assert response.headers['content-type'].startswith('text/html')
    assert response.content==(PROJECT_ROOT/'index.html').read_bytes()

def test_projects_page_and_api_resources_are_retired():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        assert admin.get('/projects.html').status_code==404
        assert admin.get('/api/public/projects').status_code==404
        assert admin.get('/api/admin/records/project').status_code==404
        assert admin.get('/api/admin/export/project').status_code==404
        assert admin.post('/api/admin/records/project',json={'title':'Retired project','data':{}},headers=headers).status_code==403
        sitemap=admin.get('/sitemap.xml')
        assert sitemap.status_code==200 and b'/projects.html' not in sitemap.content

        content=admin.get('/api/public/site-content')
        assert content.status_code==200
        assert all(item['label'].casefold()!='projects' for item in content.json()['navigation'])
        assert 'projects' not in content.json()['pages']

def test_homepage_loads_safe_browser_terminal_simulation():
    response=client.get('/')

    assert response.status_code==200
    assert b'class="dev-badge mono terminal-trigger" type="button">' in response.content
    assert b'id="ghostTerminal"' in response.content
    assert b'src="ghost-terminal.js' not in response.content
    assert b'ghost-terminal.js?v=browser-simulation-v1' in (PROJECT_ROOT/'script.js').read_bytes()

    terminal_script=client.get('/ghost-terminal.js')
    assert terminal_script.status_code==200
    assert b'AudioContext' in terminal_script.content
    assert b'speechSynthesis' in terminal_script.content
    assert b'fetch(' not in terminal_script.content
    assert b'XMLHttpRequest' not in terminal_script.content
    assert b'eval(' not in terminal_script.content
    assert b'WebSocket' not in terminal_script.content

def test_public_site_routes_preserve_api_docs_and_hide_private_paths():
    events=client.get('/events.html')
    assert events.status_code==200 and b'<title>Events' in events.content
    privacy=client.get('/privacy.html')
    assert privacy.status_code==200 and b'[[CONTROLLER_NAME_AND_SCHOOL]]' in privacy.content
    reset=client.get('/password-reset.html')
    assert reset.status_code==200
    assert reset.headers['referrer-policy']=='no-referrer'
    assert reset.headers['cache-control']=='no-store'
    assert b'<meta name="referrer" content="no-referrer"' in reset.content

    logo=client.get('/assets/logo.png')
    assert logo.status_code==200 and logo.headers['content-type']=='image/png'
    assert client.get('/footer.js').status_code==200
    assert client.get('/footer.css').status_code==200
    assert client.get('/assets/not-found.css').status_code==404

    fallback=client.get('/clubs/future',headers={'Accept':'text/html'})
    assert fallback.status_code==404 and b'Page not found' in fallback.content
    assert fallback.content!=(PROJECT_ROOT/'index.html').read_bytes()

    admin=client.get('/admin/')
    assert admin.status_code==200 and b'Admin Console' in admin.content

    assert client.get('/api/health').json()['status']=='ok'
    assert client.get('/docs').status_code==200
    assert client.get('/api/unknown').status_code==404
    assert client.get('/backend/app/main.py').status_code==404

def test_admin_control_center_is_one_shell_with_public_content_module():
    admin=client.get('/admin/')
    assert admin.status_code==200
    assert b'Super Admin Control Center' in admin.content and b'Admin Console' in admin.content
    assert b'id="nav"' in admin.content and b'id="content"' in admin.content
    assert b'src="app.js?v=control-center-v3"' in admin.content
    assert b'href="dashboard-enhancements.css?v=dashboard-v1"' in admin.content
    assert b'Exit / Lock Dashboard' in admin.content
    assert b'src="users.js?v=control-center-v1"' in admin.content
    assert b'src="activity.js?v=control-center-v1"' in admin.content
    assert b'src="sessions.js?v=session-inventory-v1"' in admin.content
    assert b'src="recycle.js?v=control-center-v1"' in admin.content
    assert b'admin.js?v=' not in admin.content and b'access.html' not in admin.content
    assert client.get('/site-content.js').status_code==200

def test_health():
    r=client.get('/api/health'); assert r.status_code==200 and r.json()['status']=='ok'
    assert client.get('/api/health/live').json()=={'status':'ok','service':'it-club-api'}
    assert client.get('/api/health/ready').json()['status']=='ok'

def test_release_smoke_validator_accepts_only_safe_public_projections():
    from scripts.release_smoke import validate_payload
    validate_payload('/api/health/live',{'status':'ok','service':'it-club-api'})
    validate_payload('/api/public/events',[{'id':'public-id','title':'Event','status':'published'}])
    validate_payload('/api/public/site-settings',{'facebook_url':'https://facebook.com/itclub'})
    with pytest.raises(RuntimeError):
        validate_payload('/api/public/events',[{'id':'public-id','email':'private@example.com'}])
    with pytest.raises(RuntimeError):
        validate_payload('/api/public/site-settings',{'private_key':'value'})

def test_ghost_terminal_websocket_streams_bounded_fictional_demo_events(monkeypatch):
    from app import ghost_terminal_session
    monkeypatch.setattr(ghost_terminal_session,'EVENT_DELAY_SECONDS',0)
    expected_count=len(ghost_terminal_session.DEMO_EVENTS)

    with client.websocket_connect(
        '/api/local/ghost-terminal/session',
        headers={'origin':'http://127.0.0.1:8080'},
    ) as websocket:
        websocket.send_json({'command':'print this arbitrary input'})
        events=[websocket.receive_json() for _ in range(expected_count)]

    assert events[0]=={'type':'status','text':'SERVER DEMO CONNECTED · SIMULATION ONLY'}
    assert events[-1]=={'type':'complete','text':'DEMO STREAM COMPLETE · NO PROCESS WAS STARTED'}
    assert sum(event['type']=='line' for event in events)==8
    assert all(len(event.get('text',''))<=180 for event in events)
    assert all('command' not in event for event in events)
    assert ghost_terminal_session._active_sessions==0

def test_ghost_terminal_websocket_rejects_unapproved_origin():
    from fastapi.websockets import WebSocketDisconnect

    with pytest.raises(WebSocketDisconnect) as error:
        with client.websocket_connect(
            '/api/local/ghost-terminal/session',
            headers={'origin':'https://attacker.example'},
        ):
            pass

    assert error.value.code==1008

def test_ghost_terminal_websocket_allows_ephemeral_loopback_origin_only_in_development():
    from app.ghost_terminal_session import _allowed_origin

    assert _allowed_origin('http://127.0.0.1:18765',[],True) is True
    assert _allowed_origin('http://localhost:18765',[],True) is True
    assert _allowed_origin('http://attacker.example:18765',[],True) is False
    assert _allowed_origin('http://127.0.0.1:18765',[],False) is False

def test_ghost_terminal_websocket_releases_session_when_client_disconnects(monkeypatch):
    from app import ghost_terminal_session
    monkeypatch.setattr(ghost_terminal_session,'EVENT_DELAY_SECONDS',0.05)

    with client.websocket_connect(
        '/api/local/ghost-terminal/session',
        headers={'origin':'http://127.0.0.1:8080'},
    ) as websocket:
        assert websocket.receive_json()['type']=='status'

    assert ghost_terminal_session._active_sessions==0

def test_ghost_terminal_websocket_rejects_sessions_when_at_capacity(monkeypatch):
    from app import ghost_terminal_session
    from fastapi.websockets import WebSocketDisconnect
    monkeypatch.setattr(ghost_terminal_session,'MAX_ACTIVE_SESSIONS',0)

    with pytest.raises(WebSocketDisconnect) as error:
        with client.websocket_connect(
            '/api/local/ghost-terminal/session',
            headers={'origin':'http://127.0.0.1:8080'},
        ):
            pass

    assert error.value.code==1013

def test_health_reports_database_unavailability_without_leaking_details():
    from app.main import health
    class UnavailableSession:
        def execute(self,statement): raise SQLAlchemyError('private database connection detail')
    with pytest.raises(HTTPException) as error:
        health(UnavailableSession())
    assert error.value.status_code==503
    assert error.value.detail=='Service temporarily unavailable'

def test_health_reports_redis_unavailability_without_leaking_details(monkeypatch):
    from app.main import health
    from redis.exceptions import RedisError
    class ReadySession:
        def execute(self,statement): return None
    class UnavailableRedis:
        def ping(self): raise RedisError('private Redis connection detail')
    monkeypatch.setattr('app.main.redis_client',UnavailableRedis())
    with pytest.raises(HTTPException) as error:
        health(ReadySession())
    assert error.value.status_code==503
    assert error.value.detail=='Service temporarily unavailable'
def test_membership_submission():
    r=client.post('/api/public/memberships',json={'name':'Test Member','email':'test@example.com','consent':True,'data':{'phone':'+977 9812345678','interest':'Web Development','motivation':'I want to learn and build with the club.','class':'Bachelor','section':'A','stream':'Science'}})
    assert r.status_code==200 and r.json()['id'] and r.json()['status']=='new'

def test_public_forms_require_explicit_privacy_consent():
    event_id=create_registration_event()
    payloads=[
        ('/api/public/memberships',{'name':'Consent Student','email':'consent-membership@example.com','consent':True,'data':{'phone':'+977 9812345678','interest':'Web Development','motivation':'I want to learn and build with the club.','class':'Bachelor','section':'A','stream':'Science'}}),
        ('/api/public/registrations',registration_payload(event_id,'consent-registration@example.com')),
        ('/api/public/contacts',{'name':'Consent Visitor','email':'consent-contact@example.com','consent':True,'data':{'subject':'Question','message':'Please contact me about the club.'}}),
    ]
    for path,payload in payloads:
        missing=client.post(path,json={key:value for key,value in payload.items() if key!='consent'})
        assert missing.status_code==422
        declined=client.post(path,json={**payload,'consent':False})
        assert declined.status_code==422

def test_typed_request_schemas_reject_unknown_fields():
    response=client.post('/api/auth/login',json={
        'username':'admin','password':'test-password-that-is-long-enough','unexpected':'value',
    })

    assert response.status_code==422

def test_public_submission_data_rejects_fields_outside_its_route_contract():
    response=client.post('/api/public/contacts',json={
        'name':'Contact Student','email':'contact-unknown-field@example.com','consent':True,
        'data':{'subject':'Question','message':'Please contact me.','unexpected':'value'},
    })

    assert response.status_code==422

def test_cookie_authenticated_mutations_have_global_csrf_guard(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'csrf',lambda request,cookie_name='itclub_csrf':None)
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        denied=admin.post('/api/admin/records/event',json={'title':'No CSRF','data':{}})
        public=admin.post('/api/public/contacts',json={
            'name':'Public Contact','email':'public-contact-with-cookie@example.com','consent':True,
            'data':{'subject':'Question','message':'Please contact me.'},
        })

    assert denied.status_code==403
    assert public.status_code==200

def test_session_cookie_security_attributes(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'COOKIE_SECURE',True)
    with TestClient(app,base_url='https://club.example') as secure_client:
        response=login_with(secure_client,'admin','test-password-that-is-long-enough')

    assert response.status_code==200
    cookies=response.headers.get_list('set-cookie')
    session_cookie=next(cookie for cookie in cookies if cookie.startswith('itclub_admin='))
    csrf_cookie=next(cookie for cookie in cookies if cookie.startswith('itclub_csrf='))
    assert 'HttpOnly' in session_cookie and 'Secure' in session_cookie and 'SameSite=strict' in session_cookie
    assert 'Secure' in csrf_cookie and 'SameSite=strict' in csrf_cookie and 'HttpOnly' not in csrf_cookie

@pytest.mark.parametrize('missing_field',['phone','interest','motivation'])
def test_membership_rejects_missing_join_fields(missing_field):
    data={'phone':'+977 9812345678','class':'Bachelor','section':'A','stream':'Science',
          'interest':'Web Development','motivation':'I want to learn and build with the club.'}
    data.pop(missing_field)

    response=client.post('/api/public/memberships',json={
        'name':'Validation Student','email':f'missing-{missing_field}@example.com','consent':True,'data':data,
    })

    assert response.status_code==422

@pytest.mark.parametrize('data',[
    {'subject':'   ','message':'Please contact me.'},
    {'subject':'Question','message':'   '},
])
def test_contact_rejects_blank_subject_or_message(data):
    response=client.post('/api/public/contacts',json={
        'name':'Contact Student','email':'contact-validation@example.com','consent':True,'data':data,
    })

    assert response.status_code==422

def test_public_submission_honeypot_rejects_without_persisting():
    response=client.post('/api/public/memberships',json={
        'name':'Bot Submission','email':'bot@example.com','consent':True,'website':'https://spam.example',
        'data':{'phone':'+977 9812345678','class':'Bachelor','section':'A','stream':'Science',
                'interest':'Web Development','motivation':'I want to learn and build with the club.'},
    })
    contact_response=client.post('/api/public/contacts',json={
        'name':'Bot Contact','email':'bot-contact@example.com','consent':True,'website':'https://spam.example',
        'data':{'subject':'Unwanted message','message':'This message should be rejected.'},
    })

    assert response.status_code==400
    assert contact_response.status_code==400
    with SessionLocal() as session:
        assert session.scalar(select(Record).where(Record.email=='bot@example.com')) is None
        assert session.scalar(select(Record).where(Record.email=='bot-contact@example.com')) is None

def test_unknown_html_page_returns_the_custom_404_instead_of_the_homepage():
    response=client.get('/not-a-real-page',headers={'Accept':'text/html'})

    assert response.status_code==404
    assert 'Page not found' in response.text
    assert response.text!=(PROJECT_ROOT/'index.html').read_text(encoding='utf-8')
    assert 'Content-Security-Policy' in response.headers

def test_csp_report_only_rollout_and_safe_report_collection(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'CSP_MODE','report-only')
    report_only=client.get('/results.html')
    assert 'content-security-policy' not in report_only.headers
    assert "report-uri /api/security/csp-report" in report_only.headers['content-security-policy-report-only']

    report=client.post('/api/security/csp-report',json={'csp-report':{
        'effective-directive':'script-src','disposition':'report',
        'blocked-uri':'https://untrusted.example/path?secret=not-for-logs',
    }})
    assert report.status_code==204
    assert report.headers['cache-control']=='no-store'

    monkeypatch.setattr(security,'CSP_MODE','enforce')
    enforced=client.get('/results.html')
    assert 'content-security-policy' in enforced.headers
    assert 'content-security-policy-report-only' not in enforced.headers

def test_https_redirect_and_short_hsts_rollout(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'APP_ENV','production')
    monkeypatch.setattr(security,'cors_origins',['https://club.example'])
    monkeypatch.setattr(security,'HSTS_MAX_AGE_SECONDS',300)

    with TestClient(app,base_url='http://attacker.example',follow_redirects=False) as http_client:
        redirected=http_client.get('/results.html?check=1')
        health=http_client.get('/api/health/live')
    with TestClient(app,base_url='https://club.example') as https_client:
        secure=https_client.get('/results.html')

    assert redirected.status_code==308
    assert redirected.headers['location']=='https://club.example/results.html?check=1'
    assert health.status_code==200
    assert 'strict-transport-security' not in health.headers
    assert secure.headers['strict-transport-security']=='max-age=300'

def create_selection_record(name, email, class_name, section, status):
    response=client.post('/api/public/memberships',json={
        'name':name,'email':email,'consent':True,
        'data':{'phone':'+977 9812345678','interest':'Web Development','motivation':'I want to learn and build with the club.','class':class_name,'section':section,'stream':'Science'},
    })
    assert response.status_code==200
    with SessionLocal() as session:
        record=session.scalar(select(Record).where(Record.public_id==response.json()['id']))
        record.status=status
        session.commit()
    return response.json()['id']

def check_selection(reference):
    return client.post('/api/public/selection-check',json={'reference':reference})

def test_selection_lookup_by_name_is_removed():
    create_selection_record('Jordan Example','name-check-jordan@example.com','Class 12','A','selected')

    response=client.post('/api/public/selection-check-by-name',json={'name':'Jordan Example'})

    assert response.status_code==405

def test_name_lookup_does_not_disclose_duplicate_applicant_results():
    create_selection_record('Jordan Example','name-check-jordan-one@example.com','Class 12','A','selected')
    create_selection_record('  jordan example  ','name-check-jordan-two@example.com','Class 12','B','selected')

    response=client.post('/api/public/selection-check-by-name',json={'name':'JORDAN EXAMPLE'})

    assert response.status_code==405

def test_results_page_requires_reference_and_shows_private_contact_help():
    response=client.get('/results.html')

    assert response.status_code==200
    assert b'name="reference"' in response.content
    assert b'name="name"' not in response.content
    assert b'If you lost it' in response.content
    assert b'contact the IT Club team' in response.content
    policy=response.headers['content-security-policy']
    assert "connect-src 'self'" in policy
    assert "'unsafe-eval'" not in policy
    assert 'selection-check-by-name' not in policy
    client_script=(PROJECT_ROOT/'script.js').read_text(encoding='utf-8')
    assert '/api/public/selection-check-by-name' not in client_script
    assert "apiPost('/api/public/selection-check',{reference})" in client_script

def test_default_and_legacy_results_content_use_private_references():
    import copy
    from types import SimpleNamespace
    from app.main import SITE_CONTENT_DEFAULTS, site_content_values

    expected=SITE_CONTENT_DEFAULTS['pages']['results']
    assert 'private reference' in expected['hero_summary']
    assert 'reference ID' in expected['check_copy']

    legacy=copy.deepcopy(SITE_CONTENT_DEFAULTS)
    legacy['pages']['results']['hero_summary']='Search your full name to see your official IT Club selection result.'
    legacy['pages']['results']['check_copy']='Enter the full name you used on your membership application.'
    normalized=site_content_values(SimpleNamespace(site_content=legacy))

    assert normalized['pages']['results']['hero_summary']==expected['hero_summary']
    assert normalized['pages']['results']['check_copy']==expected['check_copy']
    assert any(link['href']=='privacy.html' for link in normalized['footer']['links'])

def test_selection_checker_matches_trimmed_case_insensitive_membership_data():
    reference=create_selection_record('  aLeX Student  ','selection-selected@example.com',' Grade 11 ',' A ','approved')

    response=check_selection(reference)

    assert response.status_code==200
    assert response.json()=={
        'result':'selected',
        'message':'You are selected for the IT Club. Congratulations!',
    }
    assert response.headers['cache-control']=='private, no-store'

@pytest.mark.parametrize(('status','expected_result','expected_message'), [
    ('rejected','not_selected','You are not selected for the IT Club at this time.'),
    ('new','pending','Your selection result has not been published yet. Please check back later.'),
])
def test_selection_checker_reports_existing_application_status(status,expected_result,expected_message):
    email=f'selection-{status}@example.com'
    reference=create_selection_record('Jordan Student',email,'Class 12','B',status)

    response=check_selection(reference)

    assert response.status_code==200
    assert response.json()=={'result':expected_result,'message':expected_message}

@pytest.mark.parametrize(('status','expected_result'), [
    ('selected','selected'),
    ('not_selected','not_selected'),
])
def test_selection_checker_accepts_canonical_membership_statuses(status,expected_result):
    reference=create_selection_record('Canonical Student',f'canonical-{status}@example.com','Class 12','B',status)

    response=check_selection(reference)

    assert response.status_code==200
    assert response.json()['result']==expected_result

def test_admin_record_statuses_follow_per_kind_lifecycles():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    lifecycles={
        'membership':(['new','reviewing','selected','not_selected'],'published'),
        'registration':(['new','approved','rejected'],'reviewing'),
        'contact':(['new','read','replied'],'approved'),
        'event':(['draft','published','completed','cancelled'],'rejected'),
        'team':(['draft','published','archived'],'approved'),
        'content':(['draft','published','archived'],'replied'),
    }

    for kind,(statuses,invalid_status) in lifecycles.items():
        with SessionLocal() as session:
            record=Record(kind=kind,status=statuses[0],name=f'{kind} lifecycle',payload={})
            session.add(record)
            session.commit()
            record_id=record.id

        for status in statuses[1:]:
            response=client.patch(f'/api/admin/records/{record_id}',json={'status':status},headers=headers)
            assert response.status_code==200, f'{kind} should accept {status}: {response.text}'
            assert response.json()['status']==status

        invalid=client.patch(f'/api/admin/records/{record_id}',json={'status':invalid_status},headers=headers)
        assert invalid.status_code==422, f'{kind} should reject {invalid_status}'
        with SessionLocal() as session:
            assert session.get(Record,record_id).status==statuses[-1]

def test_selection_checker_handles_missing_records_and_blank_fields():
    missing=check_selection('A'*32)
    assert missing.status_code==200
    assert missing.json()=={
        'result':'not_found',
        'message':'No matching application was found. Check your reference or contact the IT Club team.',
    }

    blank=client.post('/api/public/selection-check',json={'reference':' '})
    assert blank.status_code==422

def test_membership_reference_has_128_bits_and_selection_check_does_not_accept_personal_identifiers():
    reference=create_selection_record('Private Student','selection-private@example.com','Class 12','B','selected')

    assert len(reference)==32
    assert all(character in '0123456789ABCDEF' for character in reference)
    personal_data=client.post('/api/public/selection-check',json={
        'name':'Private Student','class':'Class 12','section':'B',
    })
    assert personal_data.status_code==422

def test_selection_checker_is_rate_limited(monkeypatch):
    from app.main import selection_check_rate_limit
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    request=Request({'type':'http','headers':[],'client':('192.0.2.77',12345)})
    enforce=selection_check_rate_limit.dependency

    for _ in range(120):
        enforce(request)
    with pytest.raises(HTTPException) as error:
        enforce(request)
    assert error.value.status_code==429


def test_membership_rejects_invalid_stream():
    r=client.post('/api/public/memberships',json={'name':'Test Member','email':'invalid-stream@example.com','consent':True,'data':{'class':'Bachelor','section':'A','stream':'Commerce'}})
    assert r.status_code==422

def test_registration_requires_academic_details():
    r=client.post('/api/public/registrations',json={'name':'Test Member','email':'missing-fields@example.com','consent':True,'data':{'event':'Test Event'}})
    assert r.status_code==422

def create_registration_event(status='published',registration_open=True):
    payload={} if registration_open is None else {'registration_open':registration_open}
    with SessionLocal() as session:
        event=Record(kind='event',status=status,name='Registration Test Event',payload=payload)
        session.add(event)
        session.commit()
        session.refresh(event)
        return event.public_id

def registration_payload(event_id,email='event-student@example.com'):
    return {'name':'Event Student','email':email,'consent':True,'data':{
        'event_id':event_id,'class':'Class 12','section':'A','stream':'Science',
    }}

def test_registration_guard_is_atomic_per_normalized_email_and_event():
    from app.main import RegistrationEmailGuard
    from sqlalchemy.exc import IntegrityError

    first_event=create_registration_event()
    second_event=create_registration_event()
    with SessionLocal() as session:
        session.add(RegistrationEmailGuard(email_normalized='student@example.com',event_public_id=first_event))
        session.commit()
    with SessionLocal() as session:
        session.add(RegistrationEmailGuard(email_normalized='student@example.com',event_public_id=second_event))
        session.commit()
    with SessionLocal() as session:
        session.add(RegistrationEmailGuard(email_normalized='student@example.com',event_public_id=first_event))
        with pytest.raises(IntegrityError):
            session.commit()

def test_registration_guard_conflict_returns_duplicate_response():
    from app.main import RegistrationEmailGuard

    event_id=create_registration_event()
    with SessionLocal() as session:
        session.add(RegistrationEmailGuard(email_normalized='event-student@example.com',event_public_id=event_id))
        session.commit()

    response=client.post('/api/public/registrations',json=registration_payload(event_id))

    assert response.status_code==409

def test_registration_delete_releases_guard_for_a_new_submission():
    from app.main import RegistrationEmailGuard

    event_id=create_registration_event()
    registered=client.post('/api/public/registrations',json=registration_payload(event_id,'delete-guard@example.com'))
    assert registered.status_code==200
    with SessionLocal() as session:
        record_id=session.scalar(select(Record.id).where(Record.public_id==registered.json()['id']))

    with TestClient(app) as admin_client:
        login=admin_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
        assert login.status_code==200
        headers={'X-CSRF-Token':admin_client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
        deleted=admin_client.delete(f'/api/admin/records/{record_id}',headers=headers)
        assert deleted.status_code==200

    with SessionLocal() as session:
        assert session.get(RegistrationEmailGuard,{'email_normalized':'delete-guard@example.com','event_public_id':event_id}) is None
    assert client.post('/api/public/registrations',json=registration_payload(event_id,'delete-guard@example.com')).status_code==200

@pytest.mark.parametrize(('event_status','registration_open'), [
    ('draft',True),
    ('completed',True),
    ('published',False),
    ('published',None),
])
def test_registration_rejects_unpublished_or_closed_events(event_status,registration_open):
    event_id=create_registration_event(event_status,registration_open)

    response=client.post('/api/public/registrations',json=registration_payload(event_id))

    assert response.status_code==409

def test_registration_requires_a_known_public_event_id():
    response=client.post('/api/public/registrations',json=registration_payload('F'*32))

    assert response.status_code==404

def test_registration_uses_public_event_id_and_rejects_repeat_email():
    event_id=create_registration_event()
    first=client.post('/api/public/registrations',json=registration_payload(event_id,'Student@Example.com'))
    repeated=client.post('/api/public/registrations',json=registration_payload(event_id,'student@example.com'))

    assert first.status_code==200
    assert repeated.status_code==409
    with SessionLocal() as session:
        record=session.scalar(select(Record).where(Record.public_id==first.json()['id']))
        assert record.payload['event_id']==event_id
        assert 'event' not in record.payload

def test_membership_rejects_case_normalized_duplicate_email():
    application={'name':'Duplicate Test','consent':True,'data':{'phone':'+977 9812345678','interest':'Web Development','motivation':'I want to learn and build with the club.','class':'Class 12','section':'A','stream':'Science'}}
    first=client.post('/api/public/memberships',json={**application,'email':'Student@Example.com'})
    repeated=client.post('/api/public/memberships',json={**application,'email':'student@example.com'})

    assert first.status_code==200
    assert repeated.status_code==409

def test_concurrent_membership_submissions_create_only_one_application():
    application={'name':'Concurrent Test','email':'concurrent@example.com','consent':True,'data':{'phone':'+977 9812345678','interest':'Web Development','motivation':'I want to learn and build with the club.','class':'Class 12','section':'A','stream':'Science'}}

    def submit():
        with TestClient(app) as public_client:
            return public_client.post('/api/public/memberships',json=application).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        statuses=list(pool.map(lambda _:submit(),range(2)))

    assert sorted(statuses)==[200,409]

def test_footer_settings_are_super_admin_only_and_public_projection_is_sanitized():
    with TestClient(app) as anonymous_client:
        assert anonymous_client.get('/api/super-admin/site-settings').status_code==401
        assert anonymous_client.put('/api/super-admin/site-settings',json={'facebook_url':'https://facebook.com/itclub'}).status_code==401

    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    csrf_token=client.cookies.get('itclub_csrf')
    assert client.get('/api/super-admin/site-settings').json()=={
        'facebook_url':'','instagram_url':'','discord_url':'','newsletter_url':'',
    }
    assert client.put('/api/super-admin/site-settings',json={'facebook_url':'https://facebook.com/itclub'}).status_code==403
    assert client.put('/api/super-admin/site-settings',json={'facebook_url':'https://facebook.com/itclub'},headers={'X-CSRF-Token':csrf_token,'Origin':''}).status_code==403

    headers={'X-CSRF-Token':csrf_token,'Origin':'http://127.0.0.1:8080'}
    configured={
        'facebook_url':'https://www.facebook.com/itclubccrc',
        'instagram_url':'https://www.instagram.com/itclubccrc',
        'discord_url':'https://discord.gg/itclubccrc',
        'newsletter_url':'https://newsletter.example.com/subscribe',
    }
    update=client.put('/api/super-admin/site-settings',json=configured,headers=headers)
    assert update.status_code==200
    assert update.json()==configured
    public=client.get('/api/public/site-settings')
    assert public.status_code==200
    assert public.headers['cache-control']=='no-store'
    assert public.json()==configured
    assert set(public.json())=={'facebook_url','instagram_url','discord_url','newsletter_url'}

    clear=client.put('/api/super-admin/site-settings',json={'discord_url':''},headers=headers)
    assert clear.status_code==200
    assert 'discord_url' not in client.get('/api/public/site-settings').json()
    client.put('/api/super-admin/site-settings',json={key:'' for key in configured},headers=headers)

def test_footer_settings_reject_unsafe_or_unofficial_destinations():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    invalid_destinations=[
        {'facebook_url':'http://facebook.com/itclub'},
        {'facebook_url':'https://facebook.com.attacker.example/itclub'},
        {'instagram_url':'javascript:alert(1)'},
        {'discord_url':'https://user:password@discord.gg/itclub'},
        {'newsletter_url':'https://127.0.0.1/subscribe'},
        {'newsletter_url':'https://localhost/subscribe'},
    ]
    for payload in invalid_destinations:
        response=client.put('/api/super-admin/site-settings',json=payload,headers=headers)
        assert response.status_code==422, payload

def test_regular_admin_cannot_read_or_update_footer_settings():
    from app.main import RbacAccount, password_hash

    username='footer-settings-admin'
    password='footer-settings-password-12345'
    with SessionLocal() as session:
        session.add(RbacAccount(username=username,role='admin',password_salt='',password_digest=password_hash(password),
                                active=True,permissions=[],created_by='test'))
        session.commit()
    with TestClient(app) as admin_client:
        login=admin_client.post('/api/auth/login',json={'username':username,'password':password})
        assert login.status_code==200
        assert admin_client.get('/api/super-admin/site-settings').status_code==403
        headers={'X-CSRF-Token':admin_client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
        response=admin_client.put('/api/super-admin/site-settings',json={'facebook_url':'https://facebook.com/itclub'},headers=headers)
        assert response.status_code==403

def test_admin_routes_require_authentication():
    with TestClient(app) as anonymous_client:
        assert anonymous_client.get('/api/admin/overview').status_code==401
        assert anonymous_client.get('/api/admin/records/membership').status_code==401

def test_admin_and_auth_responses_are_never_cached(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as isolated_client:
        unauthenticated=isolated_client.get('/api/admin/overview')
        assert unauthenticated.status_code==401
        assert unauthenticated.headers['cache-control']=='private, no-store'

        invalid_login=isolated_client.post('/api/auth/login',json={'username':'admin','password':'invalid-password'})
        assert invalid_login.status_code==401
        assert invalid_login.headers['cache-control']=='private, no-store'

        login=isolated_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
        assert login.status_code==200
        assert login.headers['cache-control']=='private, no-store'

        overview=isolated_client.get('/api/admin/overview')
        assert overview.status_code==200
        assert overview.headers['cache-control']=='private, no-store'

        for path in ('/api/super-admin/accounts','/api/super-admin/audit','/api/member/workspace','/api/member/drafts'):
            protected_response=isolated_client.get(path)
            assert protected_response.status_code==200
            assert protected_response.headers['cache-control']=='private, no-store'

def test_cors_preflight_allows_only_declared_settings_write_method():
    response=client.options('/api/super-admin/site-settings',headers={
        'Origin':'http://127.0.0.1:8080',
        'Access-Control-Request-Method':'PUT',
        'Access-Control-Request-Headers':'content-type,x-csrf-token',
    })

    assert response.status_code==200
    assert 'PUT' in response.headers['access-control-allow-methods']

def test_login_and_public_submission_reject_untrusted_origins():
    invalid_login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'},headers={'Origin':'https://attacker.example'})
    assert invalid_login.status_code==403
    public_submission=client.post('/api/public/contacts',json={'name':'Visitor','email':'visitor@example.com','consent':True,'data':{'message':'test'}},headers={'Origin':'https://attacker.example'})
    assert public_submission.status_code==403

def test_login_accepts_same_origin_ephemeral_loopback_port_only_in_development(monkeypatch):
    from app import main
    origin='http://127.0.0.1:18010'
    monkeypatch.setattr(main,'APP_ENV','development')
    monkeypatch.setattr(main,'cors_origins',['http://127.0.0.1:8080'])

    with TestClient(app,base_url=origin,headers={'Origin':origin}) as local_client:
        local_login=local_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
        other_loopback_host=local_client.post(
            '/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'},
            headers={'Origin':'http://localhost:18010'},
        )

        assert local_login.status_code==200
        assert other_loopback_host.status_code==403

        monkeypatch.setattr(main,'APP_ENV','production')
        monkeypatch.setattr(main,'cors_origins',['https://club.example'])
        with TestClient(app,base_url='https://club.example',headers={'Origin':origin}) as production_client:
            production_login=production_client.post(
                '/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'},
            )

        assert production_login.status_code==403

def test_admin_login_and_csrf_protected_logout():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200 and login.json()['authenticated'] is True
    assert client.get('/api/admin/overview').status_code==200
    assert client.post('/api/auth/logout').status_code==403
    csrf_token=client.cookies.get('itclub_csrf')
    assert csrf_token
    logout=client.post('/api/auth/logout',headers={'X-CSRF-Token':csrf_token,'Origin':'http://127.0.0.1:8080'})
    assert logout.status_code==200
    assert client.get('/api/auth/me').status_code==401

def test_cookie_session_rotation_allows_only_bounded_concurrent_retry_then_revokes_replay(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'SESSION_ROTATION_ENABLED',True)
    monkeypatch.setattr(security,'SESSION_ROTATION_GRACE_SECONDS',10)
    with TestClient(app) as current, TestClient(app) as concurrent:
        assert login_with(current,'admin','test-password-that-is-long-enough').status_code==200
        old_token=current.cookies.get('itclub_admin')
        csrf_token=current.cookies.get('itclub_csrf')
        rotated=current.post('/api/auth/refresh',headers=csrf_headers(current))
        new_token=current.cookies.get('itclub_admin')
        assert rotated.status_code==200 and rotated.json()['rotated'] is True
        assert new_token and new_token!=old_token

        concurrent.cookies.set('itclub_admin',old_token)
        concurrent.cookies.set('itclub_csrf',csrf_token)
        retry=concurrent.post('/api/auth/refresh',headers=csrf_headers(concurrent))
        assert retry.status_code==200 and retry.json()['rotated'] is False

        with SessionLocal() as session:
            row=session.scalar(select(AdminSession).where(AdminSession.token_hash==security.hashlib.sha256(new_token.encode()).hexdigest()))
            assert row is not None and row.generation==1 and row.family_id
            row.rotated_at=datetime.now(timezone.utc)-timedelta(seconds=30)
            session.commit()

        replay=concurrent.get('/api/auth/me')
        assert replay.status_code==401
        assert current.get('/api/auth/me').status_code==401
        with SessionLocal() as session:
            row=session.scalar(select(AdminSession).where(AdminSession.token_hash==security.hashlib.sha256(new_token.encode()).hexdigest()))
            assert row is not None and row.revoked is True

def test_password_reset_is_generic_single_use_invalidates_old_links_and_revokes_sessions(monkeypatch):
    from app import main as security
    from app.models import PasswordResetToken
    monkeypatch.setattr(security,'PASSWORD_RESET_ENABLED',True)
    monkeypatch.setattr(security,'PASSWORD_RESET_EMAIL_LIMIT',5)
    delivered=[]
    monkeypatch.setattr(security,'deliver_password_reset_email',lambda recipient,token:delivered.append((recipient,token)))
    username=f'reset-{uuid4().hex}@example.org'
    old_password='Old-reset-password-123!'
    new_password='New-reset-password-456!'

    with TestClient(app) as admin, TestClient(app) as account_client, TestClient(app) as public:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(admin,username,'member',old_password)
        assert created.status_code==201
        account_id=created.json()['id']
        assert login_with(account_client,username,old_password).status_code==200

        unknown=public.post('/api/public/password-reset/request',json={'email':f'unknown-{uuid4().hex}@example.org'})
        first=public.post('/api/public/password-reset/request',json={'email':username})
        assert unknown.status_code==first.status_code==200
        assert unknown.json()==first.json()
        assert first.headers['cache-control']=='private, no-store'
        assert len(delivered)==1 and delivered[0][0]==username
        old_link_token=delivered[0][1]

        second=public.post('/api/public/password-reset/request',json={'email':username})
        assert second.status_code==200 and len(delivered)==2
        new_link_token=delivered[1][1]
        with SessionLocal() as session:
            rows=session.scalars(select(PasswordResetToken).where(PasswordResetToken.account_id==account_id)).all()
            assert len(rows)==2
            old_row=next(row for row in rows if row.token_hash==security.hashlib.sha256(old_link_token.encode()).hexdigest())
            assert old_row.invalidated_at is not None and old_row.token_hash!=old_link_token

        invalidated=public.post('/api/public/password-reset/redeem',json={'token':old_link_token,'password':new_password})
        assert invalidated.status_code==400
        redeemed=public.post('/api/public/password-reset/redeem',json={'token':new_link_token,'password':new_password})
        assert redeemed.status_code==200
        assert account_client.get('/api/auth/me').status_code==401
        reused=public.post('/api/public/password-reset/redeem',json={'token':new_link_token,'password':new_password})
        assert reused.status_code==400
        assert login_with(account_client,username,old_password).status_code==401
        assert login_with(account_client,username,new_password).status_code==200

def test_password_reset_rejects_expired_links(monkeypatch):
    from app import main as security
    from app.models import PasswordResetToken, RbacAccount
    token=uuid4().hex*2
    with SessionLocal() as session:
        account=RbacAccount(username=f'expired-{uuid4().hex}@example.org',role='admin',password_salt='',
                            password_digest=security.password_hash('Expired-link-password-123!'),active=True,
                            permissions=[],created_by='test')
        session.add(account)
        session.flush()
        session.add(PasswordResetToken(account_id=account.id,token_hash=security.hashlib.sha256(token.encode()).hexdigest(),
                                       issued_at=datetime.now(timezone.utc)-timedelta(hours=1),
                                       expires_at=datetime.now(timezone.utc)-timedelta(seconds=1)))
        session.commit()
    response=client.post('/api/public/password-reset/redeem',json={'token':token,'password':'Replacement-password-123!'})
    assert response.status_code==400

def test_admin_managed_password_change_invalidates_pending_reset_link(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'PASSWORD_RESET_ENABLED',True)
    delivered=[]
    monkeypatch.setattr(security,'deliver_password_reset_email',lambda recipient,token:delivered.append(token))
    username=f'admin-reset-{uuid4().hex}@example.org'
    with TestClient(app) as admin, TestClient(app) as public:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(admin,username,'member','Initial-account-password-123!')
        assert created.status_code==201
        account_id=created.json()['id']
        issued=public.post('/api/public/password-reset/request',json={'email':username})
        assert issued.status_code==200 and len(delivered)==1
        changed=admin.post(f'/api/super-admin/accounts/{account_id}/reset-password',
                           json={'password':'Admin-managed-password-456!'},headers=csrf_headers(admin))
        assert changed.status_code==200
        rejected=public.post('/api/public/password-reset/redeem',
                             json={'token':delivered[0],'password':'Link-password-789!'} )
        assert rejected.status_code==400


def test_admin_mutations_require_an_allowed_origin_even_with_csrf_token(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as isolated_client:
        login=isolated_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
        assert login.status_code==200
        csrf_token=isolated_client.cookies.get('itclub_csrf')
        payload={'title':'Origin check','data':{}}

        forged_origin=isolated_client.post(
            '/api/admin/records/event',json=payload,
            headers={'X-CSRF-Token':csrf_token,'Origin':'https://attacker.example'},
        )
        missing_origin=isolated_client.post(
            '/api/admin/records/event',json=payload,headers={'X-CSRF-Token':csrf_token,'Origin':''},
        )
        allowed_origin=isolated_client.post(
            '/api/admin/records/event',json=payload,
            headers={'X-CSRF-Token':csrf_token,'Origin':'http://127.0.0.1:8080'},
        )

        assert forged_origin.status_code==403
        assert missing_origin.status_code==403
        assert allowed_origin.status_code==200


def test_admin_login_prunes_expired_and_revoked_session_rows(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    expired_token_hash='e'*64
    revoked_token_hash='f'*64
    active_token_hash='a'*64
    now=datetime.now(timezone.utc)
    with SessionLocal() as session:
        session.add_all([
            AdminSession(token_hash=expired_token_hash,expires_at=now-timedelta(seconds=1),revoked=False),
            AdminSession(token_hash=revoked_token_hash,expires_at=now+timedelta(hours=1),revoked=True),
            AdminSession(token_hash=active_token_hash,expires_at=now+timedelta(hours=1),revoked=False),
        ])
        session.commit()

    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200

    with SessionLocal() as session:
        assert session.query(AdminSession).filter_by(token_hash=expired_token_hash).first() is None
        assert session.query(AdminSession).filter_by(token_hash=revoked_token_hash).first() is None
        assert session.query(AdminSession).filter_by(token_hash=active_token_hash).first() is not None


def test_public_events_only_expose_published_safe_fields():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    csrf_token=client.cookies.get('itclub_csrf')
    headers={'X-CSRF-Token':csrf_token,'Origin':'http://127.0.0.1:8080'}
    published=client.post('/api/admin/records/event',json={'title':'Public event','data':{'date':'2027-01-18','description':'Open event','location':'Main Auditorium','registration_open':True,'email':'private@example.com'}},headers=headers)
    draft=client.post('/api/admin/records/event',json={'title':'Draft event','data':{'description':'Not public'}},headers=headers)
    assert published.status_code==200 and draft.status_code==200
    updated=client.patch(f"/api/admin/records/{draft.json()['id']}",json={'status':'draft'},headers=headers)
    assert updated.status_code==200
    response=client.get('/api/public/events')
    assert response.status_code==200
    events=response.json()
    event=next(item for item in events if item['id']==published.json()['reference'])
    assert event=={'id':published.json()['reference'],'title':'Public event','description':'Open event','date':'2027-01-18','location':'Main Auditorium','status':'published','registration_open':True,'image':'','order':0}
    assert draft.json()['reference'] not in {item['id'] for item in events}
    assert client.get('/api/public/events?limit=0').status_code==422
    assert client.post('/api/auth/logout',headers=headers).status_code==200

def test_public_content_does_not_expose_unapproved_payload_fields():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    content=client.post('/api/admin/records/content',json={'title':'Homepage copy','data':{'slug':'home','title':'Welcome','summary':'Public announcement','email':'private@example.com'}},headers=headers)
    assert content.status_code==200
    published=client.patch(f"/api/admin/records/{content.json()['id']}",json={'status':'published'},headers=headers)
    assert published.status_code==200
    response=client.get('/api/public/content/home')
    assert response.status_code==200
    assert response.json()=={'title':'Welcome','summary':'Public announcement'}

def test_published_team_projection_excludes_drafts_and_private_fields():
    with TestClient(app) as admin, TestClient(app) as anonymous:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        draft_team=admin.post('/api/admin/records/team',json={
            'title':'Draft member','status':'draft','data':{'role':'Developer','bio':'Private until published','email':'private@example.org'},
        },headers=headers)
        team=admin.post('/api/admin/records/team',json={
            'title':'Published member','status':'published','data':{'role':'President','bio':'Public bio','group':'BOD','order':2,'email':'private@example.org'},
        },headers=headers)
        assert draft_team.status_code==200 and team.status_code==200

        members=anonymous.get('/api/public/team')
        assert members.status_code==200
        public_member=next(item for item in members.json() if item['id']==team.json()['reference'])
        assert public_member=={
            'id':team.json()['reference'],'title':'Published member','image':'','order':2,
            'role':'President','bio':'Public bio','group':'BOD',
        }
        assert draft_team.json()['reference'] not in {item['id'] for item in members.json()}
        assert all('email' not in item and 'private_key' not in item for item in members.json())

def test_admin_content_writes_validate_public_fields_and_allow_title_updates():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        invalid_image=admin.post('/api/admin/records/event',json={
            'title':'Unsafe image','status':'draft','data':{'image':'javascript:alert(1)'},
        },headers=headers)
        invalid_order=admin.post('/api/admin/records/event',json={
            'title':'Invalid order','status':'draft','data':{'order':'first'},
        },headers=headers)
        unsupported_field=admin.post('/api/admin/records/event',json={
            'title':'Unsupported field','status':'draft','data':{'private_key':'value'},
        },headers=headers)
        assert invalid_image.status_code==422
        assert invalid_order.status_code==422
        assert unsupported_field.status_code==422

        created=admin.post('/api/admin/records/content',json={
            'title':'Original homepage title','status':'draft','data':{'slug':'preview-only-draft','title':'Draft title','summary':'Draft summary'},
        },headers=headers)
        assert created.status_code==200
        assert admin.get('/api/public/content/preview-only-draft').status_code==404
        updated=admin.patch(f"/api/admin/records/{created.json()['id']}",json={
            'name':'Updated homepage title','data':{'slug':'preview-only-draft','title':'Published title','summary':'Updated summary'},'status':'published',
        },headers=headers)
        assert updated.status_code==200
        assert updated.json()['name']=='Updated homepage title'
        assert admin.get('/api/public/content/preview-only-draft').json()=={'title':'Published title','summary':'Updated summary'}

def test_admin_preview_route_is_super_admin_only_and_public_routes_remain_unframeable():
    with TestClient(app) as anonymous:
        assert anonymous.get('/admin/preview/index.html').status_code==401

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        preview=admin.get('/admin/preview/events.html')
        assert preview.status_code==200
        assert b'<base href="/">' in preview.content
        assert preview.headers['x-frame-options']=='SAMEORIGIN'
        assert "frame-ancestors 'self'" in preview.headers['content-security-policy']
        preview_image_policy=preview.headers['content-security-policy'].split('img-src ',1)[1].split(';',1)[0]
        assert 'blob:' in preview_image_policy and 'https:' not in preview_image_policy
        assert admin.get('/admin/preview/results.html').status_code==404

        public=admin.get('/events.html')
        assert public.status_code==200
        assert public.headers['x-frame-options']=='DENY'
        assert "frame-ancestors 'none'" in public.headers['content-security-policy']

def test_uploaded_media_is_public_only_after_a_published_event_references_it(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    image=(PROJECT_ROOT/'assets/logo.png').read_bytes()
    with TestClient(app) as admin, TestClient(app) as anonymous:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        upload=admin.post('/api/admin/media',files={'file':('club.png',image,'image/png')},headers=headers)
        assert upload.status_code==200
        image_path=f"/api/public/media/{upload.json()['filename']}"
        event=admin.post('/api/admin/records/event',json={
            'title':'Private image draft','status':'draft','data':{'image':image_path,'description':'Not public yet'},
        },headers=headers)
        assert event.status_code==200
        assert anonymous.get(image_path).status_code==404
        assert event.json()['reference'] not in {item['id'] for item in anonymous.get('/api/public/events').json()}

        published=admin.patch(f"/api/admin/records/{event.json()['id']}",json={'status':'published'},headers=headers)
        assert published.status_code==200
        public_image=anonymous.get(image_path)
        assert public_image.status_code==200
        assert public_image.headers['content-type']=='image/webp'
        assert public_image.content[:4]==b'RIFF'
        assert public_image.content[8:12]==b'WEBP'

def test_public_read_cache_hits_and_record_updates_invalidate_it(monkeypatch):
    from app import main as api

    class MemoryRedis:
        def __init__(self): self.values={}
        def get(self,key): return self.values.get(key)
        def set(self,key,value,ex): self.values[key]=value; return True
        def delete(self,*keys):
            for key in keys: self.values.pop(key,None)

    cache=MemoryRedis()
    monkeypatch.setattr(api,'redis_client',cache)
    with SessionLocal() as session:
        event=Record(kind='event',status='published',name='Cached event',payload={'description':'Original event'})
        content=Record(kind='content',status='published',name='Cached content',payload={'slug':'cache-test-content','title':'Original content'})
        session.add_all([event,content]); session.commit()
        event_id,event_reference,content_id=event.id,event.public_id,content.id

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        assert any(row['title']=='Cached event' for row in admin.get('/api/public/events').json())
        assert admin.get('/api/public/content/cache-test-content').json()=={'title':'Original content'}

        with SessionLocal() as session:
            session.get(Record,event_id).name='Changed outside the API'
            session.get(Record,content_id).payload={'slug':'cache-test-content','title':'Changed outside the API'}
            session.commit()

        cached_events=admin.get('/api/public/events').json()
        cached_content=admin.get('/api/public/content/cache-test-content').json()
        assert next(row for row in cached_events if row['id']==event_reference)['title']=='Cached event'
        assert cached_content=={'title':'Original content'}

        hidden=admin.patch(f'/api/admin/records/{event_id}',json={'status':'draft'},headers=headers)
        renamed=admin.patch(f'/api/admin/records/{content_id}',json={
            'status':'published','data':{'slug':'cache-test-content-updated','title':'Fresh content'},
        },headers=headers)
        assert hidden.status_code==200 and renamed.status_code==200
        assert event_reference not in {row['id'] for row in admin.get('/api/public/events').json()}
        assert admin.get('/api/public/content/cache-test-content').status_code==404
        assert admin.get('/api/public/content/cache-test-content-updated').json()=={'title':'Fresh content'}
        assert all(key.startswith(api.PUBLIC_CACHE_PREFIX+':') for key in cache.values)

def test_public_site_settings_cache_is_invalidated_after_update(monkeypatch):
    from app import main as api

    class MemoryRedis:
        def __init__(self): self.values={}
        def get(self,key): return self.values.get(key)
        def set(self,key,value,ex): self.values[key]=value; return True
        def delete(self,*keys):
            for key in keys: self.values.pop(key,None)

    monkeypatch.setattr(api,'redis_client',MemoryRedis())
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        first='https://facebook.com/itclub-cache-first'
        second='https://facebook.com/itclub-cache-second'
        assert admin.put('/api/super-admin/site-settings',json={'facebook_url':first},headers=headers).status_code==200
        assert admin.get('/api/public/site-settings').json()=={'facebook_url':first}
        update=admin.put('/api/super-admin/site-settings',json={'facebook_url':second},headers=headers)
        assert update.status_code==200
        assert admin.get('/api/public/site-settings').json()=={'facebook_url':second}

def test_public_read_cache_failure_falls_back_to_database(monkeypatch):
    from app import main as api

    class BrokenRedis:
        def get(self,key): raise api.RedisError('cache unavailable')
        def set(self,key,value,ex): raise api.RedisError('cache unavailable')

    monkeypatch.setattr(api,'redis_client',BrokenRedis())
    with SessionLocal() as session:
        event=Record(kind='event',status='published',name='Redis outage event',payload={})
        session.add(event); session.commit(); reference=event.public_id

    response=client.get('/api/public/events')
    assert response.status_code==200
    assert reference in {row['id'] for row in response.json()}

def test_admin_record_list_returns_filtered_stable_pages_and_bounds():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        base=datetime(2026,1,1,tzinfo=timezone.utc)
        records=[
            Record(kind='event',status='published',name=f'pagination-needle-{index}',payload={},created_at=base+timedelta(days=index))
            for index in range(3)
        ]
        records.extend([
            Record(kind='event',status='draft',name='pagination-needle-draft',payload={},created_at=base+timedelta(days=5)),
            Record(kind='event',status='published',name='unrelated-event',payload={},created_at=base+timedelta(days=6)),
        ])
        with SessionLocal() as session:
            session.add_all(records); session.commit()
            expected=[record.id for record in sorted(records[:3],key=lambda record:(record.created_at,record.id),reverse=True)]

        first=admin.get('/api/admin/records/event?page=1&page_size=2&search=pagination-needle&status=published')
        second=admin.get('/api/admin/records/event?page=2&page_size=2&search=pagination-needle&status=published')
        assert first.status_code==200 and second.status_code==200
        assert set(first.json())=={'items','total','page','page_size'}
        assert first.json()['total']==3 and first.json()['page']==1 and first.json()['page_size']==2
        assert [row['id'] for row in first.json()['items']+second.json()['items']]==expected
        assert second.json()['items'][0]['name']=='pagination-needle-0'
        assert admin.get('/api/admin/records/event?search=pagination%25').json()['total']==0
        assert admin.get('/api/admin/records/event?page=0').status_code==422
        assert admin.get('/api/admin/records/event?page_size=101').status_code==422
        assert admin.get('/api/admin/records/event?page=100001').status_code==422
        assert admin.get('/api/admin/records/event?status=not-a-status').status_code==422

def test_admin_overview_counts_use_one_grouped_query():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        statements=[]
        def capture_count_query(connection,cursor,statement,parameters,context,executemany):
            normalized=statement.lower()
            if 'count(' in normalized: statements.append(normalized)
        sqlalchemy_event.listen(engine,'before_cursor_execute',capture_count_query)
        try:
            response=admin.get('/api/admin/overview')
        finally:
            sqlalchemy_event.remove(engine,'before_cursor_execute',capture_count_query)
        assert response.status_code==200
        assert set(response.json()['counts'])=={'membership','registration','contact','event','team','content'}
        record_count_queries=[statement for statement in statements if 'from records' in statement]
        assert len(record_count_queries)==1 and 'group by' in record_count_queries[0], statements

def test_super_admin_overview_includes_dashboard_metrics_and_activity(monkeypatch,tmp_path):
    media_root=tmp_path/'media'
    media_root.mkdir()
    media_file=media_root/('a'*32+'.webp')
    media_file.write_bytes(b'dashboard-media')
    monkeypatch.setattr('app.main.media_root',lambda:str(media_root))
    today=datetime.now(timezone.utc).date()
    with SessionLocal() as session:
        account_name=f'dashboard-{uuid4().hex}@example.org'
        session.add(RbacAccount(username=account_name,role='member',password_salt='',password_digest='not-used',
                                active=True,permissions=[],created_by='test'))
        session.add_all([
            Record(kind='member',status='active',name='Dashboard member',email=f'{uuid4().hex}@example.org',payload={}),
            Record(kind='membership',status='new',name='Pending membership',email=f'{uuid4().hex}@example.org',payload={}),
            Record(kind='registration',status='new',name='Pending registration',email=f'{uuid4().hex}@example.org',payload={}),
            Record(kind='contact',status='new',name='Pending contact',email=f'{uuid4().hex}@example.org',payload={}),
            Record(kind='event',status='published',name='Upcoming event',email='',payload={'date':(today+timedelta(days=3)).isoformat()}),
        ])
        session.commit()

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        response=admin.get('/api/admin/overview')

    assert response.status_code==200
    data=response.json()
    assert data['metrics']['total_users']>=2
    assert data['metrics']['total_members']>=1
    assert data['metrics']['upcoming_events']>=1
    assert data['metrics']['pending_submissions']>=3
    assert data['metrics']['media_storage_bytes']==len(b'dashboard-media')
    assert len(data['traffic'])==7
    assert any(item['action']=='login' for item in data['activity'])

def test_admin_lock_records_both_lock_and_logout_events():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        response=admin.post('/api/auth/logout?reason=lock',headers=csrf_headers(admin))
        assert response.status_code==200

    with SessionLocal() as session:
        actions=session.scalars(select(Audit.action).where(Audit.resource=='session',Audit.action.in_({'lock','logout'}))
                                .order_by(Audit.id.desc()).limit(2)).all()
    assert actions==['logout','lock']

def test_admin_csv_export_remains_complete_beyond_page_size():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        prefix='complete-export-record-'
        total=505
        with SessionLocal() as session:
            session.add_all([
                Record(kind='contact',status='new',name=f'{prefix}{index}',email=f'complete-export-{index}@example.com',payload={})
                for index in range(total)
            ])
            session.commit()
        response=admin.get('/api/admin/export/contact')
        assert response.status_code==200
        rows=list(csv.reader(io.StringIO(response.text)))
        exported={row[3] for row in rows[1:] if row[3].startswith(prefix)}
        assert len(exported)==total

def load_backup_task_module(monkeypatch,schedule_enabled='false',retention_enabled='false'):
    import importlib
    monkeypatch.setenv('CELERY_BROKER_URL','redis://127.0.0.1:6379/15')
    monkeypatch.setenv('APP_ENV','test')
    monkeypatch.setenv('BACKUP_SCHEDULE_ENABLED',schedule_enabled)
    monkeypatch.setenv('RETENTION_SCHEDULE_ENABLED',retention_enabled)
    celery_module=importlib.reload(importlib.import_module('app.celery_app'))
    task_module=importlib.reload(importlib.import_module('app.backup_tasks'))
    return celery_module,task_module

def test_scheduled_backups_use_a_deterministic_idempotency_key(monkeypatch):
    celery_module,task_module=load_backup_task_module(monkeypatch)
    enqueued=[]
    monkeypatch.setattr(task_module.backup_postgres,'apply_async',lambda *,kwargs,task_id: enqueued.append((kwargs,task_id)))

    first=task_module._enqueue_backup('postgres')
    second=task_module._enqueue_backup('postgres')

    assert first['task_id']==second['task_id']
    assert enqueued[0][1]==enqueued[1][1]==first['task_id']
    assert enqueued[0][0]==enqueued[1][0]
    key=f"postgres:{task_module._utcnow().strftime('%Y-%m-%d')}"
    with SessionLocal() as session:
        rows=session.query(BackupRun).filter_by(idempotency_key=key).all()
        assert len(rows)==1 and rows[0].status=='queued'
        session.delete(rows[0]);session.commit()
    assert celery_module.celery_app.conf.task_ignore_result is True

def test_backup_schedule_is_opt_in_and_contains_only_utc_jobs(monkeypatch):
    monkeypatch.setenv('BACKUP_AGE_RECIPIENT','age1'+'a'*58)
    monkeypatch.setenv('BACKUP_OUTPUT_DIR','/private/backup-test-path')
    celery_module,_=load_backup_task_module(monkeypatch,'true')

    assert set(celery_module.celery_app.conf.beat_schedule)=={
        'daily-postgres-backup','daily-media-backup','daily-backup-retention','requeue-stale-backups','collect-backup-health',
    }
    assert celery_module.celery_app.conf.timezone=='UTC'

def test_retention_schedule_is_independent_of_backup_schedule(monkeypatch):
    monkeypatch.setenv('PERSONAL_DATA_RETENTION_DAYS','365')
    celery_module,_=load_backup_task_module(monkeypatch,'false','true')

    assert set(celery_module.celery_app.conf.beat_schedule)=={
        'daily-page-view-retention','daily-idempotency-retention','daily-public-submission-retention',
    }
    assert celery_module.celery_app.conf.timezone=='UTC'

def test_stale_queued_backup_is_redispatched_after_a_broker_outage(monkeypatch):
    from datetime import datetime,timedelta,timezone
    _,task_module=load_backup_task_module(monkeypatch)
    idempotency_key='postgres:2099-12-27'
    kind,task_id,_=task_module._task_identity(idempotency_key)
    now=datetime.now(timezone.utc)
    with SessionLocal() as session:
        session.add(BackupRun(task_id=task_id,idempotency_key=idempotency_key,kind=kind,status='queued',created_at=now-timedelta(minutes=5),updated_at=now-timedelta(minutes=5)))
        session.commit()
    dispatched=[]
    monkeypatch.setattr(task_module.backup_postgres,'apply_async',lambda *,kwargs,task_id:dispatched.append((kwargs,task_id)))

    result=task_module.requeue_queued_backups.apply(task_id='requeue-test').get()

    assert result=={'status':'succeeded','requeued':1}
    assert dispatched==[({'idempotency_key':idempotency_key},task_id)]
    with SessionLocal() as session:
        run=session.query(BackupRun).filter_by(idempotency_key=idempotency_key).one()
        assert run.status=='queued' and task_module._as_utc(run.updated_at)>now-timedelta(minutes=1)
        session.delete(run);session.commit()

def test_backup_task_redelivery_reuses_the_verified_artifact(monkeypatch,tmp_path):
    import hashlib
    from pathlib import Path
    from datetime import datetime,timezone
    celery_module,task_module=load_backup_task_module(monkeypatch)
    output_root=tmp_path/'private-backups'
    monkeypatch.setenv('BACKUP_OUTPUT_DIR',str(output_root))
    monkeypatch.setenv('BACKUP_AGE_RECIPIENT','age1'+'a'*58)
    idempotency_key='postgres:2099-12-25'
    _,task_id,digest=task_module._task_identity(idempotency_key)
    outputs=[]

    def fake_backup(database_url,output_directory,*,age_recipient):
        path=Path(output_directory)/f"itclub-postgres-20261225T200000Z-{'a'*16}.dump.age"
        path.write_bytes(b'verified-encrypted-test-archive')
        outputs.append(path)
        content=path.read_bytes()
        return {'path':str(path),'size_bytes':len(content),'sha256':hashlib.sha256(content).hexdigest()}

    monkeypatch.setattr(task_module,'create_postgres_backup',fake_backup)
    first=task_module.backup_postgres.apply(kwargs={'idempotency_key':idempotency_key},task_id=task_id).get()
    second=task_module.backup_postgres.apply(kwargs={'idempotency_key':idempotency_key},task_id=task_id).get()

    assert first['status']==second['status']=='succeeded'
    assert first['artifact_name']==second['artifact_name']
    assert len(outputs)==1
    assert (output_root/'postgres'/digest/first['artifact_name']).is_file()
    with SessionLocal() as session:
        run=session.query(BackupRun).filter_by(idempotency_key=idempotency_key).one()
        assert run.status=='succeeded' and run.sha256==first['sha256']
        session.delete(run);session.commit()

def test_backup_task_recovers_after_archive_publish_before_database_commit(monkeypatch,tmp_path):
    from datetime import datetime,timezone
    celery_module,task_module=load_backup_task_module(monkeypatch)
    output_root=tmp_path/'private-backups'
    monkeypatch.setenv('BACKUP_OUTPUT_DIR',str(output_root))
    idempotency_key='media:2099-12-25'
    kind,task_id,digest=task_module._task_identity(idempotency_key)
    task_dir=output_root/kind/digest
    task_dir.mkdir(parents=True)
    artifact=task_dir/f"itclub-media-20261225T200000Z-{'b'*16}.tar.gz.age"
    artifact.write_bytes(b'verified-encrypted-media-test-archive')
    now=datetime.now(timezone.utc)
    with SessionLocal() as session:
        session.add(BackupRun(task_id=task_id,idempotency_key=idempotency_key,kind=kind,status='running',created_at=now,updated_at=now))
        session.commit()
    monkeypatch.setattr(task_module,'create_media_backup',lambda *args,**kwargs: pytest.fail('A complete archive should be reused.'))

    result=task_module.backup_media.apply(kwargs={'idempotency_key':idempotency_key},task_id=task_id).get()

    assert result['status']=='succeeded'
    assert result['artifact_name']==artifact.name
    with SessionLocal() as session:
        run=session.query(BackupRun).filter_by(idempotency_key=idempotency_key).one()
        assert run.status=='succeeded' and run.sha256==result['sha256']
        session.delete(run);session.commit()

def test_backup_retention_removes_only_expired_task_artifacts(monkeypatch,tmp_path):
    import hashlib
    from datetime import datetime,timedelta,timezone
    celery_module,task_module=load_backup_task_module(monkeypatch)
    output_root=tmp_path/'private-backups'
    monkeypatch.setenv('BACKUP_OUTPUT_DIR',str(output_root))
    monkeypatch.setenv('BACKUP_RETENTION_DAYS','30')
    idempotency_key='media:2026-01-01'
    kind,task_id,digest=task_module._task_identity(idempotency_key)
    task_dir=output_root/kind/digest
    task_dir.mkdir(parents=True)
    artifact=task_dir/f"itclub-media-20260101T030000Z-{'c'*16}.tar.gz.age"
    artifact.write_bytes(b'encrypted')
    now=datetime.now(timezone.utc)
    old=now-timedelta(days=31)
    with SessionLocal() as session:
        session.add(BackupRun(task_id=task_id,idempotency_key=idempotency_key,kind=kind,status='succeeded',artifact_path=artifact.relative_to(output_root).as_posix(),sha256=hashlib.sha256(b'encrypted').hexdigest(),size_bytes=len(b'encrypted'),created_at=old,updated_at=old))
        session.commit()

    result=task_module.prune_expired_backups.apply(task_id='retention-cleanup-test').get()

    assert result=={'status':'succeeded','expired_runs':1}
    assert not task_dir.exists()
    with SessionLocal() as session:
        run=session.query(BackupRun).filter_by(idempotency_key=idempotency_key).one()
        assert run.status=='expired' and run.artifact_path is None
        session.delete(run);session.commit()

def test_request_observability_uses_route_templates_and_generated_request_ids(monkeypatch):
    from app import main as api
    observed=[]
    monkeypatch.setattr(api,'record_http_request',lambda method,route,status,duration:observed.append((method,route,status,duration)))
    response=client.get('/api/public/content/secret-slug?search=private.person%40example.com')

    request_id=response.headers.get('X-Request-ID','')
    assert response.status_code==404
    assert len(request_id)==32 and all(character in '0123456789abcdef' for character in request_id)
    assert observed[-1][0:3]==('GET','/api/public/content/{slug}',404)
    assert observed[-1][3]>=0
    assert response.headers['X-Content-Type-Options']=='nosniff'

def test_privacy_safe_telemetry_removes_sensitive_span_attributes_and_formats_json():
    import json
    import logging
    from app.telemetry import JsonLogFormatter,sanitize_span_attributes
    attributes=sanitize_span_attributes({
        'http.route':'/api/public/content/{slug}',
        'http.url':'https://example.test/api/public/content/secret?email=private@example.com',
        'http.request.header.cookie':'session=private',
        'db.connection_string':'postgresql://user:password@db/private',
        'db.statement':'SELECT * FROM records WHERE email = :email',
        'db.system':'redis',
        'db.query.text':'GET private:email:key',
        'redis.command':'GET itclub:private:email',
    })
    assert attributes=={
        'http.route':'/api/public/content/{slug}',
        'db.system':'redis',
    }
    record=logging.LogRecord('itclub',logging.INFO,__file__,1,'http_request',(),None)
    record.route='/api/public/content/{slug}'
    record.status_code=404
    rendered=JsonLogFormatter().format(record)
    payload=json.loads(rendered)
    assert payload['event']=='http_request'
    assert payload['route']=='/api/public/content/{slug}'
    assert 'private@example.com' not in rendered and 'session=private' not in rendered

def test_privacy_safe_span_exporter_redacts_attributes_before_export():
    from app.telemetry import PrivacySafeSpanExporter
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter
    memory_exporter=InMemorySpanExporter()
    provider=TracerProvider(resource=Resource.create({'service.name':'itclub-test','deployment.token':'private-resource-token'}))
    provider.add_span_processor(SimpleSpanProcessor(PrivacySafeSpanExporter(memory_exporter)))
    tracer=provider.get_tracer('itclub-test')
    with tracer.start_as_current_span('public-read',attributes={
        'http.route':'/api/public/content/{slug}',
        'url.path':'/api/public/content/private-value',
        'http.request.header.authorization':'Bearer private-token',
        'user.email':'private.person@example.com',
        'db.system.name':'redis',
        'db.statement':'GET private:email:key',
    }):
        pass
    exported=memory_exporter.get_finished_spans()
    provider.shutdown()

    assert len(exported)==1
    assert exported[0].attributes=={'http.route':'/api/public/content/{slug}','db.system.name':'redis'}
    assert exported[0].resource.attributes.get('deployment.token') is None

def test_celery_log_formatter_omits_raw_messages_and_tracebacks():
    import logging
    from app.telemetry import SafeCeleryLogFormatter
    record=logging.LogRecord('celery.app.trace',logging.ERROR,__file__,1,'database password=private-value',(),None)
    record.exc_info=(RuntimeError,RuntimeError('connection failed for private@example.com'),None)
    record.task_id='12345678-1234-5678-1234-567812345678'
    record.task_name='app.backup_tasks.backup_postgres'
    rendered=SafeCeleryLogFormatter().format(record)

    assert 'celery_worker_event' in rendered
    assert record.task_id in rendered and record.task_name in rendered
    assert 'RuntimeError' in rendered
    assert 'private-value' not in rendered and 'private@example.com' not in rendered

def test_api_request_timeout_returns_a_bounded_sanitized_504(monkeypatch):
    from app import main as api
    async def slow_endpoint():
        await asyncio.sleep(0.05)
        return {'ok':True}
    route_path='/api/test-request-timeout'
    api.app.add_api_route(route_path,slow_endpoint,methods=['GET'])
    routes=api.app.router.routes
    timeout_route=next(route for route in routes if getattr(route,'path',None)==route_path)
    fallback_index=next((index for index,route in enumerate(routes) if getattr(route,'path',None)=='/{site_path:path}'),len(routes))
    route_index=routes.index(timeout_route)
    if route_index>fallback_index: routes.insert(fallback_index,routes.pop(route_index))
    monkeypatch.setattr(api,'API_REQUEST_TIMEOUT_SECONDS',0.001)
    try:
        response=client.get(route_path)
    finally:
        route=next((route for route in api.app.router.routes if getattr(route,'path',None)==route_path),None)
        if route is not None: api.app.router.routes.remove(route)

    assert response.status_code==504
    assert response.json()=={'detail':'Request timed out. Please retry.'}
    assert response.headers.get('X-Request-ID')
    assert response.headers['X-Content-Type-Options']=='nosniff'

def test_admin_csv_export_neutralizes_spreadsheet_formulas():
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    submission=client.post('/api/public/contacts',json={'name':'=2+2','email':'csv-test@example.com','consent':True,'data':{'subject':'Export test','message':'Testing CSV export safety.'}})
    assert submission.status_code==200
    response=client.get('/api/admin/export/contact')
    assert response.status_code==200
    rows=list(csv.reader(io.StringIO(response.text)))
    exported=next(row for row in rows[1:] if row[4]=='csv-test@example.com')
    assert exported[3]=="'=2+2"

def test_login_rate_limit_returns_retry_after():
    request=Request({'type':'http','headers':[],'client':('192.0.2.1',12345)})
    enforce=login_rate_limit.dependency
    for _ in range(8):
        assert enforce(request) is None
    with pytest.raises(HTTPException) as error:
        enforce(request)
    assert error.value.status_code==429
    assert int(error.value.headers['Retry-After'])>0

def test_proxy_headers_rewrite_rate_limit_client_only_for_trusted_proxy(monkeypatch):
    from uvicorn.config import Config
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

    trusted_proxy='10.20.0.5'
    monkeypatch.setenv('FORWARDED_ALLOW_IPS',trusted_proxy)
    assert Config('app.main:app').forwarded_allow_ips==trusted_proxy
    observed=[]

    async def record_client(scope,receive,send): observed.append(scope['client'][0])
    async def resolve_client(peer):
        scope={'type':'http','headers':[(b'x-forwarded-for',b'198.51.100.42')],'client':(peer,1234)}
        await ProxyHeadersMiddleware(record_client,trusted_hosts=trusted_proxy)(scope,None,None)

    asyncio.run(resolve_client(trusted_proxy))
    asyncio.run(resolve_client('203.0.113.8'))
    assert observed==['198.51.100.42','203.0.113.8']

def test_redis_rate_limit_is_shared_between_limiter_instances():
    class SharedRedis:
        def __init__(self): self.counts={}
        def eval(self,script,key_count,key,window_ms,limit,member):
            assert key_count==1 and 'ZREMRANGEBYSCORE' in script
            count=self.counts.get(key,0)
            if count>=int(limit): return 30
            self.counts[key]=count+1
            return 0
    shared_redis=SharedRedis()
    first_worker=RateLimiter(shared_redis)
    second_worker=RateLimiter(shared_redis)
    identity=('192.0.2.45','admin-login')
    assert first_worker.retry_after(identity,1,900) is None
    assert second_worker.retry_after(identity,1,900)==30

def test_failed_login_throttle_uses_keyed_normalized_username(monkeypatch):
    import hashlib
    import hmac
    from app.main import SECRET,record_failed_login

    keys=[]
    class CapturingRateLimiter:
        def note_login_failure(self,identity): return None
        def retry_after(self,key,limit,window_seconds):
            keys.append(key)
            return None

    monkeypatch.setattr('app.main.rate_limiter',CapturingRateLimiter())
    record_failed_login('Student.ID@example.com')
    record_failed_login(' student.id@example.com ')

    expected=hmac.new(SECRET.encode('utf-8'),b'student.id@example.com',hashlib.sha256).hexdigest()
    assert keys==[(expected,'admin-login-failure'),(expected,'admin-login-failure')]

def test_redis_rate_limit_failure_fails_closed(monkeypatch):
    from redis.exceptions import RedisError
    from app.main import rate_limiter
    class UnavailableRedis:
        def eval(self,*args): raise RedisError('private Redis connection detail')
    monkeypatch.setattr(rate_limiter,'redis_backend',UnavailableRedis())
    request=Request({'type':'http','headers':[],'client':('192.0.2.55',12345)})
    with pytest.raises(HTTPException) as error:
        login_rate_limit.dependency(request)
    assert error.value.status_code==503
    assert error.value.detail=='Rate limiting is temporarily unavailable.'

def test_media_upload_rejects_mime_spoofed_content(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    response=client.post('/api/admin/media',files={'file':('payload.png',b'<html>not an image</html>','image/png')},headers=headers)
    assert response.status_code==415
    assert list(tmp_path.iterdir())==[]

@pytest.mark.parametrize(('scanner_error','expected_status'),[('malware',415),('unavailable',503)])
def test_media_upload_fails_closed_when_scanner_rejects_or_is_unavailable(tmp_path,monkeypatch,scanner_error,expected_status):
    from app import main as security
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    monkeypatch.setattr(security,'UPLOAD_SCANNING_ENABLED',True)
    class RejectingScanner:
        def scan(self,data,max_bytes):
            if scanner_error=='malware': raise security.MalwareDetected('test verdict')
            raise security.ScannerUnavailable('test outage')
    monkeypatch.setattr(security,'CLAMAV_SCANNER',RejectingScanner())
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        response=admin.post('/api/admin/media',files={'file':('payload.png',tiny_png(),'image/png')},headers=csrf_headers(admin))
    assert response.status_code==expected_status
    assert list(tmp_path.iterdir())==[]

def test_media_upload_rejects_truncated_image_even_when_extension_mime_and_magic_match(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    response=client.post('/api/admin/media',files={'file':('payload.png',b'\x89PNG\r\n\x1a\nnot-a-complete-png','image/png')},headers=headers)
    assert response.status_code==415
    assert list(tmp_path.iterdir())==[]

def tiny_png():
    def chunk(name,payload):
        return len(payload).to_bytes(4,'big')+name+payload+(zlib.crc32(name+payload)&0xffffffff).to_bytes(4,'big')
    header=(1).to_bytes(4,'big')+(1).to_bytes(4,'big')+bytes((8,2,0,0,0))
    return b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',header)+chunk(b'IDAT',zlib.compress(b'\x00\xff\x00\x00'))+chunk(b'IEND',b'')

def test_media_upload_accepts_only_matching_valid_image_extensions_and_keeps_upload_private(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    valid=tiny_png()
    mismatch=client.post('/api/admin/media',files={'file':('payload.jpg',valid,'image/png')},headers=headers)
    assert mismatch.status_code==415
    assert list(tmp_path.iterdir())==[]

    uploaded=client.post('/api/admin/media',files={'file':('payload.png',valid,'image/png')},headers=headers)
    assert uploaded.status_code==200
    filename=uploaded.json()['filename']
    assert filename.endswith('.webp') and len(filename)==37
    assert (tmp_path/filename).read_bytes()!=valid
    download=client.get(f'/api/admin/media/{filename}')
    assert download.status_code==200
    assert download.headers['content-type']=='image/webp'
    assert 'attachment' in download.headers['content-disposition']
    assert download.headers['x-content-type-options']=='nosniff'

def test_media_upload_reencodes_images_without_exif_metadata(tmp_path,monkeypatch):
    from PIL import Image

    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    image=Image.new('RGB',(16,10),(24,120,190))
    exif=Image.Exif();exif[271]='Synthetic camera metadata';exif[274]=6
    source=io.BytesIO();image.save(source,format='JPEG',exif=exif)
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}

    uploaded=client.post('/api/admin/media',files={'file':('photo.jpg',source.getvalue(),'image/jpeg')},headers=headers)

    assert uploaded.status_code==200
    filename=uploaded.json()['filename']
    assert filename.endswith('.webp')
    with Image.open(tmp_path/filename) as normalized:
        assert normalized.format=='WEBP'
        assert not normalized.getexif()

def test_public_static_responses_cache_versioned_files_and_compress_only_public_assets():
    versioned=client.get('/styles.css?v=performance-v1',headers={'Accept-Encoding':'gzip'})
    homepage=client.get('/',headers={'Accept-Encoding':'gzip'})
    api=client.get('/api/health/live',headers={'Accept-Encoding':'gzip'})

    assert versioned.status_code==200
    assert versioned.headers['cache-control']=='public, max-age=31536000, immutable'
    assert versioned.headers['content-encoding']=='gzip'
    assert 'accept-encoding' in versioned.headers['vary'].lower()
    assert homepage.headers['cache-control']=='public, max-age=0, must-revalidate'
    assert api.status_code==200
    assert 'content-encoding' not in api.headers


def test_security_headers_include_csp_without_inline_script_exceptions():
    response=client.get('/')

    assert response.status_code==200
    policy=response.headers['content-security-policy']
    assert "default-src 'self'" in policy
    assert "object-src 'none'" in policy
    assert "frame-ancestors 'none'" in policy
    assert "'unsafe-inline'" not in policy
    assert "'unsafe-eval'" not in policy
    assert "blob:" in policy.split('style-src-elem ',1)[1].split(';',1)[0]

def test_inline_csp_hashes_normalize_windows_line_endings():
    from app.security_headers import legacy_content_security_policy
    unix_html=b'<script>document.documentElement.dataset.ready = "yes";\n</script>'
    windows_html=unix_html.replace(b'\n',b'\r\n')

    assert legacy_content_security_policy(unix_html)==legacy_content_security_policy(windows_html)

def test_static_allowlist_rejects_hidden_files_and_source_maps():
    from app.main import public_site_file
    assert public_site_file('assets/.DS_Store') is None
    assert public_site_file('assets/bundle.js.map') is None
    assert public_site_file('backend/app/main.py') is None

def test_removed_terminal_page_is_not_publicly_served():
    from app.main import public_site_file
    assert public_site_file('terminal.html') is None
    assert client.get('/terminal.html').status_code==404

def test_validation_errors_do_not_echo_rejected_credentials():
    sentinel='SensitivePasswordValue-Do-Not-Echo-'+('X'*260)
    response=client.post('/api/auth/login',json={'username':'admin','password':sentinel})
    assert response.status_code==422
    assert sentinel not in response.text
    assert response.json()=={'detail':'Request validation failed.'}

def test_submission_validation_does_not_echo_user_controlled_field_names():
    sentinel='private-field-name-do-not-reflect'
    response=client.post('/api/public/contacts',json={
        'name':'Contact Person','email':'contact@example.com','consent':True,'data':{sentinel:'X'*5001},
    })
    assert response.status_code==422
    assert sentinel not in response.text

def test_sandbox_runner_has_a_separate_evaluation_policy_and_is_frame_restricted():
    response=client.get('/code-runner.html')
    assert response.status_code==200
    policy=response.headers['content-security-policy']
    assert "'unsafe-eval'" in policy
    assert "'unsafe-inline'" not in policy
    assert "frame-ancestors 'self'" in policy
    assert response.headers['x-frame-options']=='SAMEORIGIN'
    assert b'<script src="/code-runner.js" defer></script>' in response.content

def test_clang_wasm_assets_are_served_from_the_deployed_vendor_root(tmp_path,monkeypatch):
    from app.main import public_site_file
    vendor_root=tmp_path/'assets'/'vendor'/'yowasp-clang'/'21.1.4-3'/'gen'
    vendor_root.mkdir(parents=True)
    bundle=vendor_root/'bundle.js'
    bundle.write_text('export function runClang() {}',encoding='utf-8')
    asset_names=('llvm.core.wasm','llvm.core2.wasm','llvm.core3.wasm','llvm.core4.wasm','llvm-resources.tar')
    for asset_name in asset_names:
        (vendor_root/asset_name).write_bytes(b'\x00asm\x01\x00\x00\x00' if asset_name.endswith('.wasm') else b'clang resources')
    monkeypatch.setattr('app.main.SITE_ROOT',tmp_path)

    bundle_response=client.get('/assets/vendor/yowasp-clang/21.1.4-3/gen/bundle.js')
    assert public_site_file('assets/vendor/yowasp-clang/21.1.4-3/gen/bundle.js')==bundle
    assert bundle_response.status_code==200 and b'runClang' in bundle_response.content
    assert bundle_response.headers.get('cross-origin-resource-policy')=='same-origin'
    for asset_name in (*asset_names,'bundle.js'):
        response=client.get(f'/assets/vendor/yowasp-clang/21.1.4-3/gen/{asset_name}')
        assert response.status_code==200, asset_name
        if asset_name.endswith('.wasm'):
            assert response.content.startswith(b'\x00asm')
            assert response.headers['content-type'].split(';',1)[0]=='application/wasm'

    manifest=json.loads((PROJECT_ROOT/'backend'/'assets'/'package.json').read_text(encoding='utf-8'))
    lock=json.loads((PROJECT_ROOT/'backend'/'assets'/'package-lock.json').read_text(encoding='utf-8'))
    dockerfile=(PROJECT_ROOT/'backend'/'Dockerfile').read_text(encoding='utf-8')
    assert manifest['dependencies'].get('@yowasp/clang')=='21.1.4-3'
    assert lock['packages']['node_modules/@yowasp/clang']['version']=='21.1.4-3'
    assert 'COPY --from=code-lab-assets --chown=app:app /vendor/node_modules/@yowasp/clang /app/site/assets/vendor/yowasp-clang/21.1.4-3' in dockerfile

def test_legacy_code_lab_isolation_headers_and_terminal_assets_are_scoped():
    programs=client.get('/programs.html')
    runner=client.get('/code-runner.html')
    homepage=client.get('/')

    assert programs.headers.get('cross-origin-opener-policy')=='same-origin'
    assert runner.headers.get('cross-origin-opener-policy') is None
    for response in (programs,runner):
        assert response.headers.get('cross-origin-embedder-policy')=='require-corp'
    assert 'data:' in programs.headers['content-security-policy'].split('font-src ',1)[1].split(';',1)[0]
    assert 'data:' not in runner.headers['content-security-policy'].split('font-src ',1)[1].split(';',1)[0]
    assert 'cross-origin-opener-policy' not in homepage.headers
    assert 'cross-origin-embedder-policy' not in homepage.headers

    for path,content_type,marker in (
        ('/code-lab-worker.js','javascript',b'runPython'),
        ('/assets/vendor/xterm/xterm.mjs','javascript',b'Terminal'),
        ('/assets/vendor/xterm/xterm.css','text/css',b'.xterm'),
        ('/assets/vendor/monaco/vs/loader.js','javascript',b'require'),
        ('/assets/vendor/pyodide/pyodide.js','javascript',b'loadPyodide'),
        ('/assets/vendor/sqljs/sql-wasm.js','javascript',b'initSqlJs'),
        ('/assets/vendor/typescript/5.9.3/typescript.js','javascript',b'transpileModule'),
        ('/assets/vendor/webr/0.6.1/dist/webr.js','javascript',b'Console'),
        ('/assets/vendor/ruby/wasm-wasi/2.11.1/dist/esm/vm.js','javascript',b'RubyVM'),
        ('/assets/vendor/browser-wasi-shim/0.4.2/dist/index.js','javascript',b'WASI'),
        ('/assets/vendor/php-cli-wasm/0.2.0/PhpCliWeb.mjs','javascript',b'provideInput'),
        ('/assets/vendor/php-cli-wasm/0.2.0/php8.4-cli-web.mjs','javascript',b'wasm'),
        ('/assets/vendor/java-wasm/0.1.0/worker-java.js','javascript',b'initialized'),
        ('/assets/vendor/ruby/wasm-wasi/2.11.1/package.json','application/json',b'MIT'),
        ('/assets/vendor/browser-wasi-shim/0.4.2/package.json','application/json',b'MIT OR Apache-2.0'),
        ('/assets/vendor/licenses/typescript-5.9.3.txt','text/plain',b'Apache License'),
        ('/assets/vendor/licenses/php-cli-wasm-0.2.0-apache.txt','text/plain',b'Apache License'),
        ('/assets/vendor/licenses/php-cli-wasm-0.2.0-gpl.txt','text/plain',b'GNU GENERAL PUBLIC LICENSE'),
        ('/assets/vendor/licenses/php-cli-wasm-0.2.0-notice.txt','text/plain',b'Copyright 2024 Sean Morris'),
        ('/assets/vendor/licenses/webr-0.6.1.txt','text/plain',b'GNU GPL Version 3'),
        ('/assets/vendor/licenses/ruby-3.4-wasm-wasi.txt','text/plain',b'MIT License'),
        ('/assets/vendor/licenses.txt','text/plain',b'IT Club Code Lab browser runtime notices'),
    ):
        response=client.get(path)
        assert response.status_code==200, path
        assert content_type in response.headers['content-type']
        assert marker in response.content
    wasm=client.get('/assets/vendor/pyodide/pyodide.asm.wasm')
    assert wasm.status_code==200 and wasm.content.startswith(b'\x00asm')
    sqlite_wasm=client.get('/assets/vendor/sqljs/sql-wasm.wasm')
    assert sqlite_wasm.status_code==200 and sqlite_wasm.content.startswith(b'\x00asm')
    for path in (
        '/assets/vendor/webr/0.6.1/dist/R.wasm',
        '/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/dist/ruby+stdlib.wasm',
        '/assets/vendor/java-wasm/0.1.0/teavm/compiler.wasm',
    ):
        response=client.get(path)
        assert response.status_code==200 and response.content.startswith(b'\x00asm')
    assert client.get('/assets/vendor/java-wasm/0.1.0/teavm/compile-classlib-teavm.bin').status_code==200
    assert client.get('/assets/vendor/monaco/vs/loader.js.map').status_code==404
    assert client.get('/assets/vendor/typescript/5.9.3/typescript.js.map').status_code==404
    assert client.get('/code-runner.js').headers.get('cross-origin-resource-policy')=='cross-origin'
    assert client.get('/assets/vendor/pyodide/pyodide.js').headers.get('cross-origin-resource-policy')=='cross-origin'
    assert client.get('/assets/vendor/sqljs/sql-wasm.wasm').headers.get('cross-origin-resource-policy')=='cross-origin'
    assert client.get('/assets/vendor/typescript/5.9.3/typescript.js').headers.get('cross-origin-resource-policy')=='same-origin'
    worker_response=client.get('/code-lab-worker.js')
    worker_policy=worker_response.headers['content-security-policy']
    assert worker_response.headers.get('cross-origin-resource-policy')=='same-origin'
    assert worker_response.headers.get('cross-origin-embedder-policy')=='require-corp'
    assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in worker_policy
    assert 'http://testserver/assets/vendor/pyodide/' in worker_policy
    assert 'http://testserver/assets/vendor/sqljs/' in worker_policy
    assert 'http://testserver/assets/vendor/java-wasm/0.1.0/' in worker_policy
    for runtime_prefix in (
        '/assets/vendor/webr/0.6.1/',
        '/assets/vendor/ruby/3.4-wasm-wasi/2.11.1/',
        '/assets/vendor/php-cli-wasm/0.2.0/',
    ):
        assert f'http://testserver{runtime_prefix}' in worker_policy
    assert '/api/' not in worker_policy

    webr_worker=client.get('/assets/vendor/webr/0.6.1/dist/webr-worker.js')
    assert webr_worker.status_code==200
    assert webr_worker.headers.get('cross-origin-resource-policy')=='same-origin'
    assert webr_worker.headers.get('cross-origin-embedder-policy')=='require-corp'
    assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in webr_worker.headers['content-security-policy']
    assert 'http://testserver/assets/vendor/webr/0.6.1/' in webr_worker.headers['content-security-policy']
    assert client.get('/assets/vendor/webr/0.6.1/dist/webr-worker.js.map').status_code==404
    assert client.get('/assets/vendor/php-cli-wasm/0.2.0/php8.4-cli-web.mjs.map').status_code==404
    java_worker=client.get('/assets/vendor/java-wasm/0.1.0/worker-java.js')
    assert java_worker.status_code==200
    assert java_worker.headers.get('cross-origin-resource-policy')=='same-origin'
    assert java_worker.headers.get('cross-origin-embedder-policy')=='require-corp'
    assert "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'" in java_worker.headers['content-security-policy']
    assert 'http://testserver/assets/vendor/java-wasm/0.1.0/' in java_worker.headers['content-security-policy']
    assert client.get('/assets/vendor/java-wasm/0.1.0/teavm/compiler.wasm').headers.get('cross-origin-resource-policy')=='same-origin'

    programs_policy=programs.headers['content-security-policy']
    assert "style-src-attr 'unsafe-inline'" in programs_policy
    assert 'http://testserver/assets/vendor/pyodide/' in programs_policy
    assert 'http://testserver/api/local/code-lab/terminal' in programs_policy
    assert 'http://testserver/assets/vendor/php-cli-wasm/0.2.0/' not in programs_policy
    assert 'http://testserver/assets/vendor/webr/0.6.1/' not in programs_policy
    assert 'http://testserver/assets/vendor/java-wasm/0.1.0/' in programs_policy
    style_element_policy=programs_policy.split('style-src-elem ',1)[1].split(';',1)[0]
    assert 'blob:' in style_element_policy and "'unsafe-inline'" in style_element_policy
    assert "style-src-attr 'unsafe-inline'" not in runner.headers['content-security-policy']

def test_versioned_code_lab_vendor_aliases_are_pinned_to_local_assets():
    monaco=client.get('/monaco/0.58.0/vs/loader.js')
    assert monaco.status_code==200
    assert b'AMDLoader' in monaco.content

    typescript=client.get('/typescript/5.9.3/typescript.js')
    assert typescript.status_code==200
    assert b'transpileModule' in typescript.content
    assert typescript.headers.get('access-control-allow-origin')=='*'
    assert typescript.headers.get('cross-origin-resource-policy')=='cross-origin'

    assert client.get('/monaco/0.58.1/vs/loader.js').status_code==404
    assert client.get('/monaco/0.58.0/vs/loader.js.map').status_code==404

def test_global_api_rate_limit_applies_to_general_api_routes(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    monkeypatch.setattr('app.main.API_RATE_LIMIT',1)
    with TestClient(app) as limited_client:
        assert limited_client.get('/api/health').status_code==200
        response=limited_client.get('/api/health')
    assert response.status_code==429
    assert response.headers['retry-after']

def test_failed_login_attempts_are_throttled_per_hashed_username_across_client_ips():
    username='distributed-guess-target'
    responses=[]
    for attempt in range(3):
        with TestClient(app,client=(f'198.51.100.{attempt+1}',12345)) as remote_client:
            response=remote_client.post('/api/auth/login',json={'username':username,'password':'wrong-password'})
        responses.append(response)
    assert [response.status_code for response in responses[:3]]==[401,401,401]
    with TestClient(app,client=('198.51.100.99',12345)) as remote_client:
        blocked=remote_client.post('/api/auth/login',json={'username':username,'password':'wrong-password'})
    assert blocked.status_code==429
    assert blocked.headers['retry-after']

def test_login_backoff_is_exponential_bounded_and_expires(monkeypatch):
    now=[100.0]
    monkeypatch.setattr('app.main.time.monotonic',lambda:now[0])
    limiter=RateLimiter()
    identity='keyed-account-id'
    assert limiter.login_backoff_retry_after(identity) is None
    assert limiter.note_login_failure(identity) is None
    assert limiter.note_login_failure(identity) is None
    assert limiter.note_login_failure(identity)==2
    assert limiter.login_backoff_retry_after(identity)==2
    now[0]+=2.1
    assert limiter.note_login_failure(identity)==4
    for expected in (8,16,32,60):
        now[0]+=61
        assert limiter.note_login_failure(identity)==expected
    now[0]+=901
    assert limiter.login_backoff_retry_after(identity) is None

def test_login_errors_are_generic_for_unknown_and_wrong_password_accounts():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        assert create_account(admin,'generic-error-account','member','Generic-account-password-123!').status_code==201
    with TestClient(app) as anonymous:
        unknown=login_with(anonymous,'missing-generic-account','Wrong-password-123!')
    with TestClient(app) as existing:
        wrong=login_with(existing,'generic-error-account','Wrong-password-123!')
    assert unknown.status_code==wrong.status_code==401
    assert unknown.json()==wrong.json()=={'detail':'Invalid username or password'}

def test_session_inventory_revokes_one_or_other_sessions_immediately():
    with TestClient(app) as current, TestClient(app) as other:
        assert login_with(current,'admin','test-password-that-is-long-enough').status_code==200
        assert login_with(other,'admin','test-password-that-is-long-enough').status_code==200
        rows=current.get('/api/auth/sessions').json()
        assert len(rows)>=2
        assert sum(row['current'] for row in rows)==1
        assert all('ip' not in row and 'location' not in row for row in rows)
        revoked=current.post('/api/auth/sessions/others/revoke',headers=csrf_headers(current))
        assert revoked.status_code==200 and revoked.json()['revoked']>=1
        assert other.get('/api/auth/me').status_code==401
        assert current.get('/api/auth/me').status_code==200
        assert login_with(other,'admin','test-password-that-is-long-enough').status_code==200
        other_session=next(row for row in current.get('/api/auth/sessions').json() if not row['current'])
        revoked_one=current.post(f"/api/auth/sessions/{other_session['id']}/revoke",headers=csrf_headers(current))
        assert revoked_one.status_code==200 and revoked_one.json()['revoked'] is True
        assert other.get('/api/auth/me').status_code==401

def test_admin_gate_denies_direct_requests_and_accepts_only_the_proxy_token(monkeypatch):
    monkeypatch.setattr('app.main.ADMIN_GATE_ENABLED',True)
    monkeypatch.setattr('app.main.ADMIN_GATE_TOKEN','test-admin-gate-token-with-more-than-32-characters')
    with TestClient(app) as direct:
        assert direct.get('/index.html').status_code==200
        assert direct.get('/admin/').status_code==403
        assert direct.get('/api/auth/me').status_code==403
    with TestClient(app,headers={'X-ITClub-Admin-Gate':'test-admin-gate-token-with-more-than-32-characters'}) as proxied:
        assert proxied.get('/admin/').status_code==200
        assert proxied.get('/api/auth/me').status_code==401

def test_private_export_tokens_are_scoped_session_bound_and_expire(monkeypatch):
    from app.main import PRIVATE_DOWNLOAD_URL_TTL_SECONDS
    with TestClient(app) as anonymous:
        assert anonymous.post('/api/admin/export/contact/signed-link').status_code==401
    with TestClient(app) as first, TestClient(app) as second:
        assert login_with(first,'admin','test-password-that-is-long-enough').status_code==200
        assert login_with(second,'admin','test-password-that-is-long-enough').status_code==200
        link=first.post('/api/admin/export/contact/signed-link',headers=csrf_headers(first))
        assert link.status_code==200 and link.json()['expires_in']==PRIVATE_DOWNLOAD_URL_TTL_SECONDS
        token=link.json()['url'].rsplit('/',1)[-1]
        assert first.get(link.json()['url']).status_code==200
        assert second.get(f'/api/admin/export/download/{token}').status_code==404
        assert first.get(f'/api/admin/media/download/{token}').status_code==404
        split=token.rfind('.')+1
        altered=token[:split]+('A' if token[split]!='A' else 'B')+token[split+1:]
        assert first.get(f'/api/admin/export/download/{altered}').status_code==404
        monkeypatch.setattr('app.main.PRIVATE_DOWNLOAD_URL_TTL_SECONDS',-1)
        assert first.get(f'/api/admin/export/download/{token}').status_code==410

def test_field_encryption_keeps_plaintext_out_of_database_and_fails_closed(monkeypatch):
    import base64
    import hashlib
    import hmac
    from app.main import SessionLocal

    class FakeKms:
        def encrypt(self,plaintext,associated_data):
            data=(associated_data+'\0'+plaintext).encode()
            return 'vault:v1:'+base64.urlsafe_b64encode(data).decode()
        def decrypt(self,ciphertext,associated_data):
            value=base64.urlsafe_b64decode(ciphertext.split(':',2)[2]).decode()
            aad,plaintext=value.split('\0',1)
            if aad!=associated_data: raise RuntimeError('associated data mismatch')
            return plaintext
        def hmac(self,value):
            digest=hmac_module.new(b'test-lookup-key',value.encode(),hashlib.sha256).hexdigest()
            return 'vault:v1:'+digest

    hmac_module=hmac
    monkeypatch.setattr('app.main.PII_FIELD_ENCRYPTION_ENABLED',True)
    monkeypatch.setattr('app.main.PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT',True)
    monkeypatch.setattr('app.main.PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT',True)
    monkeypatch.setattr('app.main.kms_client',FakeKms())
    record=Record(kind='contact',name='Private Student',email='private-student@example.test',
                  payload={'message':'private message'},status='new')
    with SessionLocal() as session:
        session.add(record); session.commit(); record_id=record.id
        assert record.name=='Private Student' and record.payload=={'message':'private message'}
        raw=session.execute(select(Record.name,Record.email,Record.payload,Record.personal_data_ciphertext).where(Record.id==record_id)).one()
        assert raw.name=='' and raw.email=='' and raw.payload=={}
        assert raw.personal_data_ciphertext['format']==1
    with SessionLocal() as session:
        loaded=session.get(Record,record_id)
        assert loaded.name=='Private Student'
        assert loaded.email=='private-student@example.test'
        assert loaded.payload=={'message':'private message'}
    monkeypatch.setattr('app.main.kms_client',None)
    with SessionLocal() as session, pytest.raises(HTTPException) as unavailable:
        session.get(Record,record_id)
    assert unavailable.value.status_code==503

def test_audit_chain_verifies_and_redacts_sensitive_detail():
    from app.audit_chain import redact_audit_detail
    from app.main import Audit, AuditChainHead
    assert 'NeverShareThis' not in redact_audit_detail('{"password":"NeverShareThis","email":"student@example.test"}')
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        result=admin.get('/api/super-admin/audit/integrity')
        assert result.status_code==200
        assert result.json()['valid'] is True
        with SessionLocal() as session:
            head=session.get(AuditChainHead,1)
            original_hash=head.entry_hash
            head.entry_hash='f'*64
            session.commit()
        corrupted=admin.get('/api/super-admin/audit/integrity')
        assert corrupted.status_code==200
        assert corrupted.json()['valid'] is False
        with SessionLocal() as session:
            failed_check=session.scalar(select(Audit).where(Audit.action=='verify',Audit.result=='failure').order_by(Audit.id.desc()))
            session.delete(failed_check)
            session.get(AuditChainHead,1).entry_hash=original_hash
            session.commit()

def test_new_admin_account_uses_argon2id_password_hash(monkeypatch):
    from app.main import RbacAccount
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,'argon-account','admin','Argon-account-password-123!')
        assert created.status_code==201
        with SessionLocal() as session:
            account=session.scalar(select(RbacAccount).where(RbacAccount.username=='argon-account'))
            assert account.password_digest.startswith('$argon2id$')

def test_successful_legacy_pbkdf2_account_login_migrates_hash_to_argon2id():
    from app.main import RbacAccount,legacy_password_hash
    password='Legacy-account-password-123!'
    salt=b'legacy-salt-1234'
    with SessionLocal() as session:
        session.add(RbacAccount(username='legacy-migrate',role='admin',password_salt=salt.hex(),
                                password_digest=legacy_password_hash(password,salt),active=True,
                                permissions=['records:read'],created_by='admin'))
        session.commit()

    response=client.post('/api/auth/login',json={'username':'legacy-migrate','password':password})
    assert response.status_code==200
    with SessionLocal() as session:
        account=session.scalar(select(RbacAccount).where(RbacAccount.username=='legacy-migrate'))
        assert account.password_digest.startswith('$argon2id$')
        assert account.password_salt==''

def test_media_upload_rejects_files_over_limit_without_storing(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    headers={'X-CSRF-Token':client.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}
    oversized=b'\x89PNG\r\n\x1a\n'+b'x'*(5*1024*1024)
    response=client.post('/api/admin/media',files={'file':('oversized.png',oversized,'image/png')},headers=headers)
    assert response.status_code==413
    assert list(tmp_path.iterdir())==[]

def test_media_request_limit_rejects_chunked_body_before_receiving_rest():
    chunks=[b'x'*MAX_MEDIA_REQUEST_BYTES,b'y',b'unconsumed']
    receive_index=0
    sent=[]

    async def receive():
        nonlocal receive_index
        chunk=chunks[receive_index]
        receive_index+=1
        return {'type':'http.request','body':chunk,'more_body':receive_index<len(chunks)}

    async def send(message): sent.append(message)

    async def drain_request(scope,receive,send):
        while (message:=await receive()).get('more_body'):
            pass

    scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'POST',
           'scheme':'http','path':'/api/admin/media','raw_path':b'/api/admin/media',
           'query_string':b'','headers':[],'client':('127.0.0.1',12345),'server':('127.0.0.1',8000)}
    asyncio.run(MediaRequestSizeLimitMiddleware(drain_request)(scope,receive,send))

    assert receive_index==2
    assert next(message['status'] for message in sent if message['type']=='http.response.start')==413
    assert b'Maximum upload size is 5 MB' in b''.join(
        message.get('body',b'') for message in sent if message['type']=='http.response.body'
    )

def test_media_request_limit_rejects_oversized_content_length_without_reading():
    sent=[]

    async def receive(): raise AssertionError('The oversized request body must not be read')
    async def send(message): sent.append(message)

    scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'POST',
           'scheme':'http','path':'/api/admin/media','raw_path':b'/api/admin/media',
           'query_string':b'','headers':[(b'content-length',str(MAX_MEDIA_REQUEST_BYTES+1).encode())],
           'client':('127.0.0.1',12345),'server':('127.0.0.1',8000)}
    async def unused_app(scope,receive,send): raise AssertionError('The application must not receive oversized requests')
    asyncio.run(MediaRequestSizeLimitMiddleware(unused_app)(scope,receive,send))

    assert next(message['status'] for message in sent if message['type']=='http.response.start')==413

@pytest.mark.parametrize(('content_length_headers','expected_status'), [
    ([(b'content-length',b'not-a-number')],400),
    ([(b'content-length',b'0'),(b'content-length',b'100')],400),
    ([(b'content-length',b'9'*5000)],413),
])
def test_media_request_limit_validates_content_length_before_parsing(content_length_headers,expected_status):
    sent=[]

    async def receive(): raise AssertionError('Malformed request bodies must not be read')
    async def send(message): sent.append(message)
    async def unused_app(scope,receive,send): raise AssertionError('Malformed requests must not reach the application')

    scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'POST',
           'scheme':'http','path':'/api/admin/media','raw_path':b'/api/admin/media',
           'query_string':b'','headers':content_length_headers,
           'client':('127.0.0.1',12345),'server':('127.0.0.1',8000)}
    asyncio.run(MediaRequestSizeLimitMiddleware(unused_app)(scope,receive,send))

    assert next(message['status'] for message in sent if message['type']=='http.response.start')==expected_status

def test_public_form_request_limit_rejects_oversized_content_length_before_parsing():
    sent=[]

    async def receive(): raise AssertionError('The oversized request body must not be read')
    async def send(message): sent.append(message)

    scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'POST',
           'scheme':'http','path':'/api/public/contacts','raw_path':b'/api/public/contacts',
           'query_string':b'','headers':[(b'content-length',str(16*1024+1).encode())],
           'client':('127.0.0.1',12345),'server':('127.0.0.1',8000)}
    async def unused_app(scope,receive,send): raise AssertionError('The application must not receive oversized requests')
    asyncio.run(ApiRequestSizeLimitMiddleware(unused_app)(scope,receive,send))

    assert next(message['status'] for message in sent if message['type']=='http.response.start')==413

def test_public_form_request_limit_applies_to_api_requests():
    response=client.post('/api/public/contacts',content=b'x'*(16*1024+1),headers={'Content-Type':'application/json'})
    assert response.status_code==413
    assert response.json()['detail']=='Request body exceeds the allowed size'

def test_public_form_request_limit_rejects_chunked_body_before_receiving_rest():
    chunks=[b'x'*(16*1024),b'y',b'unconsumed']
    receive_index=0
    sent=[]

    async def receive():
        nonlocal receive_index
        chunk=chunks[receive_index]
        receive_index+=1
        return {'type':'http.request','body':chunk,'more_body':receive_index<len(chunks)}

    async def send(message): sent.append(message)

    async def drain_request(scope,receive,send):
        while (message:=await receive()).get('more_body'):
            pass

    scope={'type':'http','asgi':{'version':'3.0'},'http_version':'1.1','method':'POST',
           'scheme':'http','path':'/api/public/contacts','raw_path':b'/api/public/contacts',
           'query_string':b'','headers':[],'client':('127.0.0.1',12345),'server':('127.0.0.1',8000)}
    asyncio.run(ApiRequestSizeLimitMiddleware(drain_request)(scope,receive,send))

    assert receive_index==2
    assert next(message['status'] for message in sent if message['type']=='http.response.start')==413

def test_media_download_requires_admin_and_is_private_attachment(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    filename='a'*32+'.png'
    image=b'\x89PNG\r\n\x1a\n'+b'valid test image bytes'
    (tmp_path/filename).write_bytes(image)

    with TestClient(app) as anonymous_client:
        assert anonymous_client.get(f'/api/admin/media/{filename}').status_code==401

    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    response=client.get(f'/api/admin/media/{filename}')
    assert response.status_code==200
    assert response.content==image
    assert response.headers['content-type']=='image/png'
    assert response.headers['content-disposition']==f'attachment; filename="{filename}"'
    assert response.headers['cache-control']=='private, no-store'
    assert response.headers['x-content-type-options']=='nosniff'

def test_media_download_rejects_untrusted_names(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    (tmp_path/'other-file.png').write_bytes(b'not an uploaded media object')
    (tmp_path/('a'*32+'.svg')).write_bytes(b'not an allowed media type')
    login=client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
    assert login.status_code==200
    for filename in ('../secret.png','other-file.png','a'*32+'.svg'):
        assert client.get(f'/api/admin/media/{filename}').status_code==404

@pytest.mark.parametrize(('setting','value','expected_message'),[
    ('UPLOAD_SCANNING_ENABLED','false','UPLOAD_SCANNING_ENABLED=true'),
    ('COOKIE_SECURE','false','COOKIE_SECURE=true'),
    ('APP_SECRET','a'*64,'64+ diverse hexadecimal characters'),
    ('DATABASE_URL','sqlite:///./production.db','PostgreSQL'),
    ('DATABASE_URL','postgresql+psycopg://REPLACE_USER:password@db.example.org:5432/itclub','placeholder DATABASE_URL'),
    ('ADMIN_USERNAME','admin','ADMIN_USERNAME'),
    ('ADMIN_TOTP_SECRET','invalid-totp-secret','ADMIN_TOTP_SECRET'),
    ('CORS_ORIGINS','http://club.example.org','HTTPS'),
    ('CORS_ORIGINS','https://192.168.1.10','private or reserved IP'),
    ('CORS_ORIGINS','https://club.example.org/admin','HTTPS origins'),
    ('REDIS_URL','','REDIS_URL'),
    ('REDIS_URL','redis://itclub:password@redis.itclub-production.net:6379/0','authenticated TLS REDIS_URL'),
    ('FORWARDED_ALLOW_IPS','*','explicit trusted proxy IPs or CIDRs'),
    ('FORWARDED_ALLOW_IPS','not-an-ip','only valid proxy IPs or CIDRs'),
    ('FORWARDED_ALLOW_IPS','0.0.0.0/0','cannot trust every address'),
    ('ADMIN_GATE_ENABLED','false','ADMIN_GATE_ENABLED=true'),
    ('ADMIN_GATE_TOKEN','','ADMIN_GATE_TOKEN'),
    ('RETENTION_SCHEDULE_ENABLED','false','RETENTION_SCHEDULE_ENABLED=true'),
    ('PERSONAL_DATA_RETENTION_DAYS','0','approved positive PERSONAL_DATA_RETENTION_DAYS'),
    ('BACKUP_SCHEDULE_ENABLED','false','BACKUP_SCHEDULE_ENABLED=true'),
    ('BACKUP_AGE_RECIPIENT','age1'+'a'*58,'age 1.4 post-quantum BACKUP_AGE_RECIPIENT'),
    ('PRIVACY_NOTICE_VERSION','draft-test-v1','approved privacy notice'),
])
def test_production_startup_rejects_development_configuration(setting,value,expected_message):
    with tempfile.TemporaryDirectory(prefix='itclub-approved-notice-') as site_root:
        (Path(site_root)/'privacy.html').write_text('<p>Approved test notice.</p>',encoding='utf-8')
        environment=os.environ.copy()
        environment.update({
            'APP_ENV':'production',
            'APP_SECRET':'0123456789abcdef'*4,
            'ADMIN_USERNAME':'club-operator',
            'ADMIN_PASSWORD':'a-unique-production-password',
            'ADMIN_TOTP_SECRET':'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
            'ADMIN_GATE_ENABLED':'true',
            'ADMIN_GATE_TOKEN':'a-test-admin-gate-token-with-more-than-32-characters',
            'DATABASE_URL':'postgresql+psycopg://itclub:password@db.itclub-production.net:5432/itclub',
            'REDIS_URL':'rediss://itclub:password@redis.itclub-production.net:6379/0',
            'COOKIE_SECURE':'true',
            'UPLOAD_SCANNING_ENABLED':'true',
            'CORS_ORIGINS':'https://club.itclub-production.net',
            'FORWARDED_ALLOW_IPS':'10.20.0.5,10.20.0.0/24',
            'RETENTION_SCHEDULE_ENABLED':'true',
            'PERSONAL_DATA_RETENTION_DAYS':'365',
            'BACKUP_SCHEDULE_ENABLED':'true',
            'BACKUP_AGE_RECIPIENT':'age1pq1'+'a'*1952,
            'PRIVACY_NOTICE_VERSION':'approved-test-v1',
            'SITE_ROOT':site_root,
        })
        environment[setting]=value
        result=subprocess.run(
            [sys.executable,'-c','import app.main'],
            cwd=Path(__file__).resolve().parents[1],
            env=environment,
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    assert result.returncode!=0
    assert expected_message in result.stderr

def test_production_startup_disables_schema_docs_with_valid_configuration():
    import certifi
    with tempfile.TemporaryDirectory(prefix='itclub-approved-notice-') as site_root:
        (Path(site_root)/'privacy.html').write_text('<p>Approved test notice.</p>',encoding='utf-8')
        environment=os.environ.copy()
        environment.update({
            'APP_ENV':'production',
            'APP_SECRET':'0123456789abcdef'*4,
            'ADMIN_USERNAME':'club-operator',
            'ADMIN_PASSWORD':'a-unique-production-password',
            'ADMIN_TOTP_SECRET':'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ',
            'ADMIN_GATE_ENABLED':'true',
            'ADMIN_GATE_TOKEN':'a-test-admin-gate-token-with-more-than-32-characters',
            'DATABASE_URL':'postgresql+psycopg://itclub:password@db.itclub-production.net:5432/itclub',
            'REDIS_URL':'rediss://itclub:password@redis.itclub-production.net:6379/0',
            'COOKIE_SECURE':'true',
            'UPLOAD_SCANNING_ENABLED':'true',
            'CORS_ORIGINS':'https://club.itclub-production.net',
            'FORWARDED_ALLOW_IPS':'10.20.0.5,10.20.0.0/24',
            'RETENTION_SCHEDULE_ENABLED':'true',
            'PERSONAL_DATA_RETENTION_DAYS':'365',
            'BACKUP_SCHEDULE_ENABLED':'true',
            'BACKUP_AGE_RECIPIENT':'age1pq1'+'a'*1952,
            'PRIVACY_NOTICE_VERSION':'approved-test-v1',
            'PII_FIELD_ENCRYPTION_ENABLED':'true',
            'PII_FIELD_ENCRYPTION_REQUIRE_CIPHERTEXT':'true',
            'PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT':'true',
            'KMS_TRANSIT_URL':'https://openbao.itclub-production.net',
            'KMS_TOKEN':'test-openbao-transit-token',
            'KMS_CA_FILE':certifi.where(),
            'KMS_TOKEN_RENEWAL_ENABLED':'true',
            'SITE_ROOT':site_root,
        })
        result=subprocess.run(
            [sys.executable,'-c','from app.main import app; assert app.docs_url is None and app.redoc_url is None and app.openapi_url is None'],
            cwd=Path(__file__).resolve().parents[1],
            env=environment,
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
    assert result.returncode==0, result.stderr

def login_with(client_instance,username,password):
    return client_instance.post('/api/auth/login',json={'username':username,'password':password})

def csrf_headers(client_instance):
    return {'X-CSRF-Token':client_instance.cookies.get('itclub_csrf'),'Origin':'http://127.0.0.1:8080'}

def create_account(client_instance,username,role,password='Member-or-admin-passphrase-12!'):
    return client_instance.post('/api/super-admin/accounts',json={
        'username':username,'password':password,'role':role,
    },headers=csrf_headers(client_instance))

def test_super_admin_controls_accounts_permissions_audit_and_admin_view(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,'ops-admin','admin','Admin-account-passphrase-12!')
        assert created.status_code==201
        admin=created.json()
        assert admin['role']=='admin' and admin['active'] is True
        assert admin['mfa_enabled'] is True and len(admin['mfa_setup']['secret'])>=32
        assert 'events:create' in admin['permissions']
        assert 'team:manage' not in admin['permissions']
        assert 'submissions:moderate' in admin['permissions']

        with TestClient(app) as admin_client:
            assert login_with(admin_client,'ops-admin','Admin-account-passphrase-12!').status_code==200
            profile=admin_client.get('/api/auth/me').json()
            assert profile['role']=='admin' and profile['is_super_admin'] is False
            event=admin_client.post('/api/admin/records/event',json={'title':'Admin event','data':{}},headers=csrf_headers(admin_client))
            assert event.status_code==200
            assert admin_client.get('/api/admin/records/team').status_code==403
            assert admin_client.post('/api/admin/records/team',json={'title':'Forbidden team edit','data':{}},headers=csrf_headers(admin_client)).status_code==403
            assert admin_client.get('/api/super-admin/accounts').status_code==403
            assert admin_client.get('/api/super-admin/audit').status_code==403
            assert admin_client.get('/api/admin/audit').status_code==403
            assert admin_client.delete(f"/api/admin/records/{event.json()['id']}",headers=csrf_headers(admin_client)).status_code==403
            assert admin_client.patch(f"/api/admin/records/{event.json()['id']}",json={'status':'completed'},headers=csrf_headers(admin_client)).status_code==200
            content=admin_client.post('/api/admin/records/content',json={'title':'Admin draft','data':{'slug':'admin-draft'}},headers=csrf_headers(admin_client))
            assert content.status_code==200 and content.json()['status']=='draft'
            assert admin_client.patch(f"/api/admin/records/{content.json()['id']}",json={'status':'published'},headers=csrf_headers(admin_client)).status_code==403
            custom=super_client.patch(f"/api/super-admin/accounts/{admin['id']}",json={
                'permissions':admin['permissions']+['content:publish','events:delete'],
            },headers=csrf_headers(super_client))
            assert custom.status_code==200
            assert admin_client.patch(f"/api/admin/records/{content.json()['id']}",json={'status':'published'},headers=csrf_headers(admin_client)).status_code==200
            assert admin_client.delete(f"/api/admin/records/{event.json()['id']}",headers=csrf_headers(admin_client)).status_code==200

        audit=super_client.get('/api/super-admin/audit')
        assert audit.status_code==200
        assert any(row['action']=='create' and row['resource']=='account' for row in audit.json())

        view_as=super_client.post(f"/api/super-admin/impersonate/{admin['id']}",headers=csrf_headers(super_client))
        assert view_as.status_code==200
        assert view_as.json()['is_super_admin'] is True
        assert view_as.json()['acting_as']['username']=='ops-admin'
        assert super_client.get('/api/admin/records/team').status_code==200
        stopped=super_client.delete('/api/super-admin/impersonate',headers=csrf_headers(super_client))
        assert stopped.status_code==200
        assert super_client.get('/api/auth/me').json()['acting_as'] is None

def test_admin_mfa_reset_rotates_seed_and_revokes_sessions(monkeypatch):
    from app import main as security
    monkeypatch.setattr(security,'rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,'mfa-reset-admin','admin','Mfa-reset-admin-passphrase-12!')
        assert created.status_code==201
        account_id=created.json()['id']
        original_seed=created.json()['mfa_setup']['secret']
        with TestClient(app) as admin_client:
            assert login_with(admin_client,'mfa-reset-admin','Mfa-reset-admin-passphrase-12!').status_code==200
            admin_token=admin_client.cookies.get('itclub_admin')
            reset=super_client.post(f'/api/super-admin/accounts/{account_id}/reset-mfa',headers=csrf_headers(super_client))
            assert reset.status_code==200
            assert reset.json()['mfa_setup']['secret']!=original_seed
            assert admin_client.get('/api/auth/me').status_code==401
        assert all(original_seed not in str(row) for row in super_client.get('/api/super-admin/audit').json())
        with SessionLocal() as session:
            account=session.get(security.RbacAccount,account_id)
            assert account is not None and security.account_totp_secret(account)!=original_seed
            stored_session=session.scalar(select(AdminSession).where(AdminSession.token_hash==security.hashlib.sha256(admin_token.encode()).hexdigest()))
            assert stored_session is not None and stored_session.revoked is True

def test_account_deletion_revokes_and_detaches_existing_sessions(monkeypatch):
    from app import main as security
    from app.main import MemberDraft
    monkeypatch.setattr(security,'rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,'delete-account-admin','admin','Delete-account-admin-passphrase-12!')
        assert created.status_code==201
        account_id=created.json()['id']
        with SessionLocal() as session:
            draft=MemberDraft(owner_id=account_id,title='Preserved account draft',payload={'summary':'Keep me'})
            session.add(draft)
            session.commit()
            draft_id=draft.id
        with TestClient(app) as account_client:
            assert login_with(account_client,'delete-account-admin','Delete-account-admin-passphrase-12!').status_code==200
            token=account_client.cookies.get('itclub_admin')
            removed=super_client.delete(f'/api/super-admin/accounts/{account_id}',headers=csrf_headers(super_client))
            assert removed.status_code==200
            assert account_client.get('/api/auth/me').status_code==401
        with SessionLocal() as session:
            digest=security.hashlib.sha256(token.encode()).hexdigest()
            stored_session=session.scalar(select(AdminSession).where(AdminSession.token_hash==digest))
            assert stored_session is not None and stored_session.revoked is True and stored_session.account_id is None
            deleted_account=session.get(security.RbacAccount,account_id)
            preserved_draft=session.get(MemberDraft,draft_id)
            assert deleted_account is not None and deleted_account.deleted_at is not None and deleted_account.active is False
            assert preserved_draft is not None and preserved_draft.deleted_at is not None
            assert preserved_draft.payload=={'summary':'Keep me'}
        with TestClient(app) as deleted_account_client:
            assert login_with(deleted_account_client,'delete-account-admin','Delete-account-admin-passphrase-12!').status_code==401
        recycled=super_client.get('/api/super-admin/recycle-bin')
        assert recycled.status_code==200
        account_item=next(item for item in recycled.json() if item['type']=='account' and item['reference']==str(account_id))
        draft_item=next(item for item in recycled.json() if item['type']=='draft' and item['reference']==str(draft_id))
        restored=super_client.post(f"/api/super-admin/recycle-bin/{account_item['id']}/restore",headers=csrf_headers(super_client))
        assert restored.status_code==200
        with SessionLocal() as session:
            assert session.get(security.RbacAccount,account_id).deleted_at is None
            assert session.get(MemberDraft,draft_id).deleted_at is None
        remaining_items=super_client.get('/api/super-admin/recycle-bin').json()
        assert all(item['reference'] not in {str(account_id),str(draft_id)} for item in remaining_items)
        assert draft_item['type']=='draft'
        with TestClient(app) as restored_account_client:
            assert login_with(restored_account_client,'delete-account-admin','Delete-account-admin-passphrase-12!').status_code==200

def test_blocking_account_revokes_sessions_and_bulk_account_search(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,'bulk-member-one','member','Bulk-member-one-passphrase-12!')
        assert created.status_code==201
        account_id=created.json()['id']
        with TestClient(app) as member_client:
            assert login_with(member_client,'bulk-member-one','Bulk-member-one-passphrase-12!').status_code==200
            blocked=super_client.patch(f'/api/super-admin/accounts/{account_id}',json={'active':False},headers=csrf_headers(super_client))
            assert blocked.status_code==200 and blocked.json()['active'] is False
            assert member_client.get('/api/auth/me').status_code==401
            assert login_with(member_client,'bulk-member-one','Bulk-member-one-passphrase-12!').status_code==401
        filtered=super_client.get('/api/super-admin/accounts',params={'search':'bulk-member','role':'member','active':'false'})
        assert filtered.status_code==200 and [row['id'] for row in filtered.json()]==[account_id]
        bulk=super_client.post('/api/super-admin/accounts/bulk',json={'account_ids':[account_id],'action':'unblock'},headers=csrf_headers(super_client))
        assert bulk.status_code==200 and bulk.json()['updated']==1
        assert super_client.get('/api/super-admin/accounts',params={'search':'bulk-member','active':'true'}).json()[0]['active'] is True

def test_soft_deleted_record_is_hidden_and_restorable(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=super_client.post('/api/admin/records/event',json={'title':'Recoverable event','data':{}},headers=csrf_headers(super_client))
        assert created.status_code==200
        record=created.json()
        removed=super_client.delete(f"/api/admin/records/{record['id']}",headers=csrf_headers(super_client))
        assert removed.status_code==200 and removed.json()['recoverable'] is True
        records=super_client.get('/api/admin/records/event').json()
        assert all(item['id']!=record['id'] for item in records['items'])
        assert all(item['id']!=record['reference'] for item in super_client.get('/api/public/events').json())
        item=next(item for item in super_client.get('/api/super-admin/recycle-bin').json() if item['type']=='record' and item['reference']==str(record['id']))
        restored=super_client.post(f"/api/super-admin/recycle-bin/{item['id']}/restore",headers=csrf_headers(super_client))
        assert restored.status_code==200
        assert any(row['id']==record['id'] for row in super_client.get('/api/admin/records/event').json()['items'])

def test_recycle_bin_empty_requires_super_admin_and_typed_confirmation(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=super_client.post('/api/admin/records/event',json={'title':'Purge candidate','data':{}},headers=csrf_headers(super_client))
        assert created.status_code==200
        record_id=created.json()['id']
        assert super_client.delete(f'/api/admin/records/{record_id}',headers=csrf_headers(super_client)).status_code==200
        with TestClient(app) as admin_client:
            account=create_account(super_client,'restricted-admin','admin','Restricted-admin-passphrase-12!')
            assert account.status_code==201
            assert login_with(admin_client,'restricted-admin','Restricted-admin-passphrase-12!').status_code==200
            assert admin_client.get('/api/super-admin/recycle-bin').status_code==403
            assert admin_client.post('/api/super-admin/recycle-bin/empty',json={'confirmation':'EMPTY RECYCLE BIN'},headers=csrf_headers(admin_client)).status_code==403
        denied=super_client.post('/api/super-admin/recycle-bin/empty',json={'confirmation':'wrong'},headers=csrf_headers(super_client))
        assert denied.status_code==422
        with SessionLocal() as session:
            assert session.get(Record,record_id) is not None
        emptied=super_client.post('/api/super-admin/recycle-bin/empty',json={'confirmation':'EMPTY RECYCLE BIN'},headers=csrf_headers(super_client))
        assert emptied.status_code==200 and emptied.json()['emptied']>=1
        with SessionLocal() as session:
            assert session.get(Record,record_id) is None
            from app.main import Audit
            assert session.scalar(select(Audit).where(Audit.action=='clear',Audit.resource=='recycle_bin')) is not None

def test_failed_logins_and_public_page_views_are_logged_without_secrets(monkeypatch):
    from app.main import Audit
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with SessionLocal() as session:
        previous_id=session.scalar(select(Audit.id).order_by(Audit.id.desc()).limit(1)) or 0
    with TestClient(app) as anonymous_client:
        assert anonymous_client.get('/team.html').status_code==200
        response=login_with(anonymous_client,'audit-private@example.test','Incorrect-audit-password-1!')
        assert response.status_code==401
    with SessionLocal() as session:
        rows=session.scalars(select(Audit).where(Audit.id>previous_id)).all()
        page_view=next(row for row in rows if row.action=='page_view' and row.page=='/team.html')
        failed_login=next(row for row in rows if row.action=='failed_login')
        assert page_view.actor=='anonymous' and page_view.role=='anonymous'
        assert failed_login.actor=='anonymous' and failed_login.role=='anonymous' and failed_login.page=='/admin'
        serialized=str([(row.actor,row.action,row.resource_id,row.detail) for row in rows])
        assert 'audit-private@example.test' not in serialized
        assert 'Incorrect-audit-password-1!' not in serialized

def test_public_page_view_audit_does_not_block_the_async_event_loop(monkeypatch):
    import time
    from starlette.responses import Response
    from app.main import attach_page_view_audit

    def slow_page_view_audit(request): time.sleep(0.2)

    monkeypatch.setattr('app.main.record_page_view_audit',slow_page_view_audit)
    response=Response('test response',media_type='text/html')
    attach_page_view_audit(response,None)

    async def verify_responsiveness():
        started=time.perf_counter()
        background_task=asyncio.create_task(response.background())
        await asyncio.sleep(0.01)
        elapsed=time.perf_counter()-started
        await background_task
        return elapsed

    elapsed=asyncio.run(verify_responsiveness())

    assert elapsed<0.15

def test_page_view_retention_preserves_security_audit_events():
    from app.models import Audit
    from app.retention import purge_expired_page_views

    now=datetime.now(timezone.utc)
    with SessionLocal() as session:
        session.add_all([
            Audit(actor='anonymous',action='page_view',resource='page',resource_id='',detail='',role='anonymous',page='/tests/old-page-view',created_at=now-timedelta(days=100)),
            Audit(actor='anonymous',action='page_view',resource='page',resource_id='',detail='',role='anonymous',page='/tests/recent-page-view',created_at=now-timedelta(days=10)),
            Audit(actor='anonymous',action='failed_login',resource='auth',resource_id='retention-security-event',detail='',role='anonymous',page='/admin',created_at=now-timedelta(days=100)),
        ])
        session.commit()

        assert purge_expired_page_views(session,90,now)==1
        assert session.scalar(select(Audit.id).where(Audit.page=='/tests/old-page-view')) is None
        assert session.scalar(select(Audit.id).where(Audit.page=='/tests/recent-page-view')) is not None
        assert session.scalar(select(Audit.id).where(Audit.resource_id=='retention-security-event')) is not None

def test_personal_data_retention_removes_expired_submission_snapshots_and_guards():
    from app.models import ContentVersion, MembershipEmailGuard, MessageReply, RecycleBinItem, RegistrationEmailGuard
    from app.retention import purge_expired_public_submissions

    now=datetime.now(timezone.utc)
    event_id='E'*32
    expired_membership=Record(public_id='A'*32,kind='membership',name='Synthetic Expired Applicant',email='expired@example.test',payload={'phone':'synthetic','_privacy_consent':{'notice_version':'test','accepted_at':now.isoformat()}},created_at=now-timedelta(days=100),updated_at=now-timedelta(days=100))
    expired_registration=Record(public_id='B'*32,kind='registration',name='Synthetic Registration',email='registration@example.test',payload={'event_id':event_id},created_at=now-timedelta(days=100),updated_at=now-timedelta(days=100))
    expired_contact=Record(public_id='C'*32,kind='contact',name='Synthetic Contact',email='contact@example.test',payload={'subject':'Test','message':'Synthetic message'},created_at=now-timedelta(days=100),updated_at=now-timedelta(days=100))
    recent_membership=Record(public_id='D'*32,kind='membership',name='Synthetic Recent Applicant',email='keep@example.test',payload={},created_at=now-timedelta(days=5),updated_at=now-timedelta(days=5))
    event=Record(public_id=event_id,kind='event',name='Synthetic Event',status='published',payload={})

    with SessionLocal() as session:
        session.add_all([expired_membership,expired_registration,expired_contact,recent_membership,event])
        session.flush()
        session.add_all([
            MessageReply(record_id=expired_contact.id,author='synthetic-admin',body='Reply covered by contact retention.'),
            MembershipEmailGuard(email_normalized='expired@example.test'),
            MembershipEmailGuard(email_normalized='keep@example.test'),
            RegistrationEmailGuard(email_normalized='registration@example.test',event_public_id=event_id),
            RecycleBinItem(item_type='record',item_id=str(expired_membership.id),label=expired_membership.name,snapshot={'kind':'membership'},deleted_by='synthetic-admin'),
            ContentVersion(item_type='record',item_id=expired_membership.public_id,version=1,snapshot={'name':expired_membership.name,'data':{'phone':'synthetic'}},edited_by='synthetic-admin'),
        ])
        session.commit()

        result=purge_expired_public_submissions(session,90,now)

        assert result=={'records_deleted':3,'recycle_items_deleted':1,'content_versions_deleted':1}
        assert session.get(Record,expired_membership.id) is None
        assert session.get(Record,expired_registration.id) is None
        assert session.get(Record,expired_contact.id) is None
        assert session.scalar(select(MessageReply.id).where(MessageReply.record_id==expired_contact.id)) is None
        assert session.get(Record,recent_membership.id) is not None
        assert session.scalar(select(MembershipEmailGuard).where(MembershipEmailGuard.email_normalized=='expired@example.test')) is None
        assert session.scalar(select(MembershipEmailGuard).where(MembershipEmailGuard.email_normalized=='keep@example.test')) is not None
        assert session.scalar(select(RegistrationEmailGuard).where(RegistrationEmailGuard.email_normalized=='registration@example.test')) is None
        assert session.scalar(select(RecycleBinItem).where(RecycleBinItem.item_type=='record',RecycleBinItem.item_id==str(expired_membership.id))) is None
        assert session.scalar(select(ContentVersion).where(ContentVersion.item_type=='record',ContentVersion.item_id==expired_membership.public_id)) is None

def test_media_delete_restore_moves_asset_to_private_recycle_storage(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    image=(PROJECT_ROOT/'assets/logo.png').read_bytes()
    with TestClient(app) as super_client, TestClient(app) as anonymous_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        uploaded=super_client.post('/api/admin/media',files={'file':('club.png',image,'image/png')},headers=csrf_headers(super_client))
        assert uploaded.status_code==200
        filename=uploaded.json()['filename'];media_url=f'/api/public/media/{filename}'
        event=super_client.post('/api/admin/records/event',json={'title':'Image fixture','data':{'description':'Published','image':media_url}},headers=csrf_headers(super_client))
        assert event.status_code==200
        assert anonymous_client.get(media_url).status_code==200
        removed=super_client.delete(f'/api/admin/media/{filename}',headers=csrf_headers(super_client))
        assert removed.status_code==200 and removed.json()['recoverable'] is True
        assert not (tmp_path/filename).exists() and (tmp_path/'.recycle'/filename).is_file()
        assert anonymous_client.get(media_url).status_code==404
        item=next(item for item in super_client.get('/api/super-admin/recycle-bin').json() if item['type']=='media' and item['reference']==filename)
        restored=super_client.post(f"/api/super-admin/recycle-bin/{item['id']}/restore",headers=csrf_headers(super_client))
        assert restored.status_code==200 and (tmp_path/filename).is_file()
        assert anonymous_client.get(media_url).status_code==200

def test_audit_clear_only_removes_page_views_and_preserves_security_events(monkeypatch):
    from app.main import Audit
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with SessionLocal() as session:
        for index in range(3):
            session.add(Audit(actor='anonymous',action='page_view',resource='page',resource_id='',detail='',role='anonymous',page=f'/tests/audit-clear-{index}'))
        session.add(Audit(actor='anonymous',action='failed_login',resource='auth',resource_id='retained-security-event',detail='',role='anonymous',page='/admin'))
        session.commit()
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        rows=super_client.get('/api/super-admin/audit',params={'action':'page_view'})
        matching=[row for row in rows.json() if row['page'].startswith('/tests/audit-clear-')]
        assert len(matching)==3
        selected=[row['id'] for row in matching[:2]]
        security_id=next(row['id'] for row in super_client.get('/api/super-admin/audit',params={'action':'failed_login'}).json() if row['reference']=='retained-security-event')
        cleared=super_client.post('/api/super-admin/audit/clear',json={'ids':selected},headers=csrf_headers(super_client))
        assert cleared.status_code==200 and cleared.json()['cleared']==2
        selected_security=super_client.post('/api/super-admin/audit/clear',json={'ids':[security_id]},headers=csrf_headers(super_client))
        assert selected_security.status_code==200 and selected_security.json()['cleared']==0
        exported=super_client.get('/api/super-admin/audit/export')
        assert exported.status_code==200 and exported.headers['content-type'].startswith('text/csv')
        all_cleared=super_client.post('/api/super-admin/audit/clear',json={},headers=csrf_headers(super_client))
        assert all_cleared.status_code==200 and all_cleared.json()['cleared']>=1
        rows=super_client.get('/api/super-admin/audit',params={'action':'failed_login'}).json()
        assert any(row['reference']=='retained-security-event' for row in rows)
        page_views=super_client.get('/api/super-admin/audit',params={'action':'page_view'}).json()
        assert not any(row['page'].startswith('/tests/audit-clear-') for row in page_views)
        cleared_events=super_client.get('/api/super-admin/audit',params={'action':'clear'}).json()
        assert len(cleared_events)>=2

def test_site_content_is_validated_published_and_versioned(monkeypatch):
    import copy
    from app.main import ContentVersion, SITE_CONTENT_DEFAULTS
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        initial=super_client.get('/api/public/site-content')
        assert initial.status_code==200 and initial.json()['pages']['team']['members'][0]['name']=='Deepshan Bhatta'
        content=copy.deepcopy(SITE_CONTENT_DEFAULTS)
        content['pages']['home']['hero_title']='<script>not executable</script> — editable text'
        content['announcements']=[{'title':'Club update','message':'A public update.','href':'events.html','visible':True}]
        published=super_client.put('/api/super-admin/site-content',json={'content':content},headers=csrf_headers(super_client))
        assert published.status_code==200 and published.json()['version']==1
        assert super_client.get('/api/public/site-content').json()['pages']['home']['hero_title']==content['pages']['home']['hero_title']
        assert super_client.get('/api/public/site-content').json()['announcements'][0]['title']=='Club update'
        bad_content=copy.deepcopy(content);bad_content['navigation'][0]['href']='javascript:alert(1)'
        assert super_client.put('/api/super-admin/site-content',json={'content':bad_content},headers=csrf_headers(super_client)).status_code==422
        assert super_client.get('/api/public/site-content').json()['pages']['home']['hero_title']==content['pages']['home']['hero_title']
        newer=copy.deepcopy(content);newer['pages']['home']['hero_title']='Updated hero title'
        second=super_client.put('/api/super-admin/site-content',json={'content':newer},headers=csrf_headers(super_client))
        assert second.status_code==200 and second.json()['version']==2
        versions=super_client.get('/api/super-admin/content/site-settings/1/versions')
        assert versions.status_code==200 and [version['version'] for version in versions.json()]==[2,1]
        restored=super_client.post('/api/super-admin/content/site-settings/1/versions/1/restore',headers=csrf_headers(super_client))
        assert restored.status_code==200
        assert super_client.get('/api/public/site-content').json()['pages']['home']['hero_title']==content['pages']['home']['hero_title']
        with SessionLocal() as session:
            assert session.scalar(select(ContentVersion.version).where(ContentVersion.item_type=='site-settings',ContentVersion.item_id=='1').order_by(ContentVersion.version.desc()).limit(1))==3

def test_site_content_removals_are_soft_deleted_and_restorable(monkeypatch):
    import copy
    from app.main import SITE_CONTENT_DEFAULTS
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        original=copy.deepcopy(SITE_CONTENT_DEFAULTS)
        original['announcements']=[
            {'title':'First announcement','message':'First copy','href':'events.html','visible':True},
            {'title':'Second announcement','message':'Second copy','href':'gallery.html','visible':True},
        ]
        assert super_client.put('/api/super-admin/site-content',json={'content':original},headers=csrf_headers(super_client)).status_code==200
        edited=copy.deepcopy(original)
        edited['announcements'].pop(0)
        edited['pages']['home']['hero_title']=''
        assert super_client.put('/api/super-admin/site-content',json={'content':edited},headers=csrf_headers(super_client)).status_code==200
        items=super_client.get('/api/super-admin/recycle-bin').json()
        announcement=next(item for item in items if item['type']=='site-content' and item['label']=='First announcement')
        hero=next(item for item in items if item['type']=='site-content-field' and item['label']=='hero_title')
        restored_item=super_client.post(f"/api/super-admin/recycle-bin/{announcement['id']}/restore",headers=csrf_headers(super_client))
        assert restored_item.status_code==200
        restored_field=super_client.post(f"/api/super-admin/recycle-bin/{hero['id']}/restore",headers=csrf_headers(super_client))
        assert restored_field.status_code==200
        public=super_client.get('/api/public/site-content').json()
        assert [item['title'] for item in public['announcements']]==['First announcement','Second announcement']
        assert public['pages']['home']['hero_title']==SITE_CONTENT_DEFAULTS['pages']['home']['hero_title']

def test_record_content_versions_are_restorable_and_super_admin_only(monkeypatch):
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=super_client.post('/api/admin/records/event',json={'title':'Version one','data':{'summary':'First'}},headers=csrf_headers(super_client))
        assert created.status_code==200
        record=created.json()
        updated=super_client.patch(f"/api/admin/records/{record['id']}",json={'name':'Version two','data':{'summary':'Second'}},headers=csrf_headers(super_client))
        assert updated.status_code==200
        versions=super_client.get(f"/api/super-admin/content/record/{record['reference']}/versions")
        assert versions.status_code==200 and [version['version'] for version in versions.json()]==[2,1]
        with TestClient(app) as admin_client:
            account=create_account(super_client,'version-restricted-admin','admin','Version-restricted-admin-passphrase-12!')
            assert account.status_code==201
            assert login_with(admin_client,'version-restricted-admin','Version-restricted-admin-passphrase-12!').status_code==200
            assert admin_client.get(f"/api/super-admin/content/record/{record['reference']}/versions").status_code==403
        restored=super_client.post(f"/api/super-admin/content/record/{record['reference']}/versions/1/restore",headers=csrf_headers(super_client))
        assert restored.status_code==200
        row=next(row for row in super_client.get('/api/admin/records/event').json()['items'] if row['id']==record['id'])
        assert row['name']=='Version one' and row['data']=={'summary':'First'}

def test_member_access_is_bounded_and_member_drafts_are_owner_scoped(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        member=create_account(super_client,'student-member','member','Member-account-passphrase-12!')
        assert member.status_code==201
        assert member.json()['permissions']==['workspace:read']
        invalid_dependency=super_client.patch(f"/api/super-admin/accounts/{member.json()['id']}",json={
            'permissions':['workspace:read','drafts:create'],
        },headers=csrf_headers(super_client))
        assert invalid_dependency.status_code==422
        upgraded=super_client.patch(f"/api/super-admin/accounts/{member.json()['id']}",json={
            'permissions':['workspace:read','drafts:read','drafts:create','drafts:update'],
        },headers=csrf_headers(super_client))
        assert upgraded.status_code==200
        other=create_account(super_client,'another-member','member','Another-member-passphrase-12!')
        assert other.status_code==201
        other_grants=super_client.patch(f"/api/super-admin/accounts/{other.json()['id']}",json={
            'permissions':['workspace:read','drafts:read','drafts:create','drafts:update'],
        },headers=csrf_headers(super_client))
        assert other_grants.status_code==200

        with TestClient(app) as member_client:
            assert login_with(member_client,'student-member','Member-account-passphrase-12!').status_code==200
            assert member_client.get('/api/admin/overview').status_code==403
            assert member_client.get('/api/admin/records/membership').status_code==403
            assert member_client.get('/api/super-admin/accounts').status_code==403
            assert member_client.get('/api/member/workspace').status_code==200
            draft=member_client.post('/api/member/drafts',json={'title':'My draft','data':{'summary':'Private draft'}},headers=csrf_headers(member_client))
            assert draft.status_code==201
            assert member_client.get('/api/member/drafts').json()[0]['id']==draft.json()['id']

        with TestClient(app) as other_client:
            assert login_with(other_client,'another-member','Another-member-passphrase-12!').status_code==200
            denied=other_client.patch(f"/api/member/drafts/{draft.json()['id']}",json={'title':'Changed','data':{}},headers=csrf_headers(other_client))
            assert denied.status_code==404

def test_member_cannot_receive_permissions_outside_member_allowlist(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        member=create_account(super_client,'bounded-member','member','Bounded-member-passphrase-12!')
        assert member.status_code==201
        invalid=super_client.patch(f"/api/super-admin/accounts/{member.json()['id']}",json={
            'permissions':['team:manage','users:manage','events:delete'],
        },headers=csrf_headers(super_client))
        assert invalid.status_code==422
        assert super_client.get('/api/super-admin/audit').status_code==200

def test_password_reset_revokes_account_sessions_and_audits_without_secrets(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        account=create_account(super_client,'resettable-admin','admin','Old-account-passphrase-12!')
        assert account.status_code==201
        with TestClient(app) as account_client:
            assert login_with(account_client,'resettable-admin','Old-account-passphrase-12!').status_code==200
            reset=super_client.post(f"/api/super-admin/accounts/{account.json()['id']}/reset-password",json={
                'password':'New-account-passphrase-123!',
            },headers=csrf_headers(super_client))
            assert reset.status_code==200
            assert account_client.get('/api/auth/me').status_code==401
            assert login_with(account_client,'resettable-admin','Old-account-passphrase-12!').status_code==401
            assert login_with(account_client,'resettable-admin','New-account-passphrase-123!').status_code==200
            suspended=super_client.patch(f"/api/super-admin/accounts/{account.json()['id']}",json={'active':False},headers=csrf_headers(super_client))
            assert suspended.status_code==200
            assert account_client.get('/api/auth/me').status_code==401
        audit=super_client.get('/api/super-admin/audit').json()
        password_events=[row for row in audit if row['action']=='reset_password']
        assert password_events and 'New-account-passphrase-123!' not in str(password_events)

def test_audit_entries_do_not_retain_email_like_account_names(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    username='privacy.audit@example.com'
    replacement='renamed.audit@example.com'
    with TestClient(app) as super_client:
        assert login_with(super_client,'admin','test-password-that-is-long-enough').status_code==200
        created=create_account(super_client,username,'member','Privacy-audit-account-passphrase-1!')
        assert created.status_code==201
        account_id=created.json()['id']

        with TestClient(app) as account_client:
            assert login_with(account_client,username,'Privacy-audit-account-passphrase-1!').status_code==200
            logout=account_client.post('/api/auth/logout',headers=csrf_headers(account_client))
            assert logout.status_code==200

        updated=super_client.patch(f'/api/super-admin/accounts/{account_id}',json={'username':replacement},headers=csrf_headers(super_client))
        assert updated.status_code==200
        removed=super_client.delete(f'/api/super-admin/accounts/{account_id}',headers=csrf_headers(super_client))
        assert removed.status_code==200

        audit_rows=super_client.get('/api/super-admin/audit').json()
        account_events=[row for row in audit_rows if row['actor']==f'account:{account_id}']
        assert any(row['action']=='login' for row in account_events)
        assert any(row['action']=='logout' for row in account_events)
        assert username not in str(audit_rows)
        assert replacement not in str(audit_rows)
        assert all(row['actor']!='admin' for row in audit_rows)

def test_invalid_unicode_username_is_rejected_without_internal_error(monkeypatch):
    from app.main import RateLimiter
    monkeypatch.setattr('app.main.rate_limiter',RateLimiter())
    with TestClient(app) as isolated_client:
        response=login_with(isolated_client,'管理者','incorrect-password-123!')
    assert response.status_code==401
    assert response.json()=={'detail':'Invalid username or password'}

def test_rbac_migration_preserves_existing_admin_sessions():
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, text
    with tempfile.TemporaryDirectory(prefix='rbac-migration-',dir=PROJECT_ROOT/'backend') as temporary_directory:
        database_path=Path(temporary_directory)/'legacy.sqlite'
        migration_engine=create_engine(f"sqlite:///{database_path.as_posix()}")
        try:
            with migration_engine.begin() as connection:
                connection.execute(text('CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)'))
                connection.execute(text("INSERT INTO alembic_version (version_num) VALUES ('0001_initial')"))
                connection.execute(text('CREATE TABLE admin_sessions (id INTEGER PRIMARY KEY, token_hash VARCHAR(64) NOT NULL UNIQUE, expires_at DATETIME NOT NULL, revoked BOOLEAN NOT NULL)'))
                connection.execute(text("INSERT INTO admin_sessions (id,token_hash,expires_at,revoked) VALUES (1,:token,'2027-01-01 00:00:00',0)"),{'token':'a'*64})
            previous_url=os.environ.get('DATABASE_URL')
            os.environ['DATABASE_URL']=f"sqlite:///{database_path.as_posix()}"
            try:
                config=Config(str(PROJECT_ROOT/'backend'/'alembic.ini'))
                command.upgrade(config,'head')
            finally:
                if previous_url is None: os.environ.pop('DATABASE_URL',None)
                else: os.environ['DATABASE_URL']=previous_url
            inspector=inspect(migration_engine)
            assert {'rbac_accounts','member_drafts'}<=set(inspector.get_table_names())
            assert 'account_id' in {column['name'] for column in inspector.get_columns('admin_sessions')}
            assert 'mfa_nonce' in {column['name'] for column in inspector.get_columns('rbac_accounts')}
            with migration_engine.connect() as connection:
                session=connection.execute(text('SELECT token_hash,account_id FROM admin_sessions WHERE id=1')).one()
            assert session.token_hash=='a'*64 and session.account_id is None
        finally:
            migration_engine.dispose()

def test_record_status_migration_preserves_legacy_rows_and_duplicate_applications():
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, text

    with tempfile.TemporaryDirectory(prefix='record-status-migration-',dir=PROJECT_ROOT/'backend') as temporary_directory:
        database_path=Path(temporary_directory)/'legacy.sqlite'
        migration_engine=create_engine(f"sqlite:///{database_path.as_posix()}")
        previous_url=os.environ.get('DATABASE_URL')
        config=Config(str(PROJECT_ROOT/'backend'/'alembic.ini'))
        try:
            os.environ['DATABASE_URL']=f"sqlite:///{database_path.as_posix()}"
            command.upgrade(config,'0003_argon2id_password_hashes')
            legacy_rows=[
                ('A'*32,'membership','approved','duplicate@example.com'),
                ('B'*32,'membership','rejected','duplicate@example.com'),
                ('C'*32,'registration','reviewing','registration@example.com'),
                ('D'*32,'contact','approved','contact@example.com'),
                ('E'*32,'event','approved',''),
                ('F'*32,'project','approved',''),
            ]
            with migration_engine.begin() as connection:
                for public_id,kind,status,email in legacy_rows:
                    connection.execute(text('''
                        INSERT INTO records (public_id,kind,status,name,email,payload,created_at,updated_at)
                        VALUES (:public_id,:kind,:status,:name,:email,'{}','2026-01-01 00:00:00','2026-01-01 00:00:00')
                    '''),{'public_id':public_id,'kind':kind,'status':status,'name':kind,'email':email})

            command.upgrade(config,'head')

            with migration_engine.connect() as connection:
                migrated=connection.execute(text('SELECT public_id,kind,status,email FROM records ORDER BY public_id')).all()
                guards=connection.execute(text('SELECT email_normalized FROM membership_email_guards')).scalars().all()
            assert len(migrated)==len(legacy_rows)
            assert {row.public_id:row.status for row in migrated}=={
                'A'*32:'selected',
                'B'*32:'not_selected',
                'C'*32:'new',
                'D'*32:'read',
                'E'*32:'published',
                'F'*32:'published',
            }
            assert sum(row.email=='duplicate@example.com' for row in migrated)==2
            assert guards==['duplicate@example.com']
        finally:
            if previous_url is None: os.environ.pop('DATABASE_URL',None)
            else: os.environ['DATABASE_URL']=previous_url
            migration_engine.dispose()

def test_record_status_migration_runs_on_a_fresh_schema():
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, text

    with tempfile.TemporaryDirectory(prefix='fresh-status-migration-',dir=PROJECT_ROOT/'backend') as temporary_directory:
        database_path=Path(temporary_directory)/'fresh.sqlite'
        migration_engine=create_engine(f"sqlite:///{database_path.as_posix()}")
        previous_url=os.environ.get('DATABASE_URL')
        config=Config(str(PROJECT_ROOT/'backend'/'alembic.ini'))
        try:
            os.environ['DATABASE_URL']=f"sqlite:///{database_path.as_posix()}"
            command.upgrade(config,'head')
            inspector=inspect(migration_engine)
            assert {'records','membership_email_guards','site_settings','backup_runs','gallery_albums','gallery_photos','message_replies'}<=set(inspector.get_table_names())
            assert 'mfa_nonce' in {column['name'] for column in inspector.get_columns('rbac_accounts')}
            assert 'content_versions' in inspector.get_table_names()
            assert 'site_content' in {column['name'] for column in inspector.get_columns('site_settings')}
            with migration_engine.connect() as connection:
                assert connection.execute(text('SELECT version_num FROM alembic_version')).scalar_one()=='0017_member_management'
        finally:
            if previous_url is None: os.environ.pop('DATABASE_URL',None)
            else: os.environ['DATABASE_URL']=previous_url
            migration_engine.dispose()

def test_email_guard_and_settings_migrations_apply_to_existing_schema():
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine, inspect, text

    with tempfile.TemporaryDirectory(prefix='legacy-settings-migration-',dir=PROJECT_ROOT/'backend') as temporary_directory:
        database_path=Path(temporary_directory)/'existing.sqlite'
        migration_engine=create_engine(f"sqlite:///{database_path.as_posix()}")
        previous_url=os.environ.get('DATABASE_URL')
        config=Config(str(PROJECT_ROOT/'backend'/'alembic.ini'))
        try:
            with migration_engine.begin() as connection:
                connection.execute(text('CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)'))
                connection.execute(text("INSERT INTO alembic_version (version_num) VALUES ('0004_record_status_lifecycles')"))
                connection.execute(text('CREATE TABLE records (id INTEGER PRIMARY KEY, kind VARCHAR(32), email VARCHAR(254))'))
                connection.execute(text("INSERT INTO records (kind,email) VALUES ('membership',' Legacy@Example.com '),('membership','legacy@example.com')"))
            os.environ['DATABASE_URL']=f"sqlite:///{database_path.as_posix()}"

            command.upgrade(config,'head')

            with migration_engine.connect() as connection:
                assert connection.execute(text('SELECT email_normalized FROM membership_email_guards')).scalars().all()==['legacy@example.com']
                assert connection.execute(text('SELECT version_num FROM alembic_version')).scalar_one()=='0017_member_management'
            migrated_tables=set(inspect(migration_engine).get_table_names())
            assert {'membership_email_guards','site_settings','backup_runs','registration_email_guards','content_versions','gallery_albums','gallery_photos','message_replies'}<=migrated_tables
            assert 'site_content' in {column['name'] for column in inspect(migration_engine).get_columns('site_settings')}
            assert 'rbac_accounts' not in migrated_tables
        finally:
            if previous_url is None: os.environ.pop('DATABASE_URL',None)
            else: os.environ['DATABASE_URL']=previous_url
            migration_engine.dispose()

def test_totp_rfc_vector_and_replay_protection():
    from app.main import totp_code_for_counter, valid_totp_secret, verify_totp_code
    secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'
    assert valid_totp_secret(secret)
    code=totp_code_for_counter(secret,1)
    assert code=='287082'
    assert verify_totp_code(secret,code,'rfc-vector-user',now=59)
    assert not verify_totp_code(secret,code,'rfc-vector-user',now=59)

def test_production_super_admin_login_requires_totp(monkeypatch):
    import time
    from app import main as security
    monkeypatch.setattr(security,'APP_ENV','production')
    monkeypatch.setattr(security,'ADMIN_TOTP_SECRET','GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
    monkeypatch.setattr(security,'cors_origins',['https://club.itclub-production.net'])
    monkeypatch.setattr(security,'rate_limiter',security.RateLimiter())
    with TestClient(app,base_url='https://club.itclub-production.net',headers={'Origin':'https://club.itclub-production.net'}) as isolated_client:
        missing_code=isolated_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough'})
        assert missing_code.status_code==401, missing_code.text
        counter=int(time.time()//30)
        code=security.totp_code_for_counter(security.ADMIN_TOTP_SECRET,counter)
        login=isolated_client.post('/api/auth/login',json={'username':'admin','password':'test-password-that-is-long-enough','totp_code':code})
        assert login.status_code==200
        assert isolated_client.get('/api/auth/me').status_code==200

def test_production_admin_login_requires_account_totp(monkeypatch):
    import time
    from app import main as security
    monkeypatch.setattr(security,'APP_ENV','production')
    monkeypatch.setattr(security,'cors_origins',['https://club.itclub-production.net'])
    monkeypatch.setattr(security,'rate_limiter',security.RateLimiter())
    with SessionLocal() as session:
        account=security.RbacAccount(username='totp-admin',role='admin',password_salt='',
            password_digest=security.password_hash('Totp-admin-passphrase-12!'),active=True,
            permissions=['overview:read'],created_by='admin',mfa_nonce='a'*64)
        session.add(account);session.commit();session.refresh(account)
        account_id=account.id
        secret=security.account_totp_secret(account)
    with TestClient(app,base_url='https://club.itclub-production.net',headers={'Origin':'https://club.itclub-production.net'}) as isolated_client:
        missing_code=isolated_client.post('/api/auth/login',json={'username':'totp-admin','password':'Totp-admin-passphrase-12!'})
        assert missing_code.status_code==401, missing_code.text
        counter=int(time.time()//30)
        code=security.totp_code_for_counter(secret,counter)
        login=isolated_client.post('/api/auth/login',json={'username':'totp-admin','password':'Totp-admin-passphrase-12!','totp_code':code})
        assert login.status_code==200
        assert isolated_client.get('/api/auth/me').status_code==200
    with SessionLocal() as session:
        session.delete(session.get(security.RbacAccount,account_id));session.commit()

def make_gallery_jpeg():
    from PIL import Image

    image=Image.new('RGB',(16,10),(24,120,190))
    exif=Image.Exif();exif[271]='Test camera metadata';exif[274]=6
    output=io.BytesIO();image.save(output,format='JPEG',exif=exif)
    return output.getvalue()

def test_gallery_api_upload_publication_recycle_restore_and_audit(tmp_path,monkeypatch):
    from PIL import Image
    from sqlalchemy import select
    from app.main import Audit,GalleryAlbum,GalleryPhoto

    monkeypatch.setenv('MEDIA_DIR',str(tmp_path/'gallery-media'))
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        created=admin.post('/api/admin/gallery/albums',json={
            'title':'Gallery lifecycle test','category':'workshop','description':'A private API test album',
            'album_date':'2026-04-15','sort_order':0,
        },headers=headers)
        assert created.status_code==201
        album_id=created.json()['id']

        uploaded=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
            files=[('files',('renamed-not-an-image.bin',make_gallery_jpeg(),'application/octet-stream'))],headers=headers)
        assert uploaded.status_code==201,uploaded.text
        photo=uploaded.json()['items'][0]
        photo_id=photo['id']
        assert photo['published'] is False
        assert photo['width']==10 and photo['height']==16
        assert admin.get('/api/public/gallery/photos').json()['total']==0
        assert admin.get(f'/api/public/gallery/photos/{photo_id}/image').status_code==404

        published_album=admin.patch(f'/api/admin/gallery/albums/{album_id}',json={'published':True},headers=headers)
        assert published_album.status_code==200
        assert admin.get('/api/public/gallery/photos').json()['total']==0
        published_photo=admin.patch(f'/api/admin/gallery/photos/{photo_id}',json={'published':True},headers=headers)
        assert published_photo.status_code==200
        public=admin.get('/api/public/gallery/photos?search=metadata&page=1&page_size=10')
        assert public.status_code==200 and public.json()['total']==0
        public=admin.get('/api/public/gallery/photos?search=gallery&page=1&page_size=10')
        assert public.status_code==200 and public.json()['total']==1
        assert public.headers['cache-control']=='public, max-age=30, stale-while-revalidate=60'
        source=admin.get(public.json()['items'][0]['src'])
        assert source.status_code==200 and source.headers['content-type']=='image/webp'
        assert source.headers['cache-control']=='no-store'
        with Image.open(io.BytesIO(source.content)) as normalized:
            assert normalized.format=='WEBP' and not normalized.getexif()
        assert admin.get('/api/public/gallery/albums').json()[0]['title']=='Gallery lifecycle test'

        hidden=admin.patch(f'/api/admin/gallery/albums/{album_id}',json={'published':False},headers=headers)
        assert hidden.status_code==200 and admin.get('/api/public/gallery/photos').json()['total']==0
        assert admin.patch(f'/api/admin/gallery/albums/{album_id}',json={'published':True},headers=headers).status_code==200

        deleted_photo=admin.delete(f'/api/admin/gallery/photos/{photo_id}',headers=headers)
        assert deleted_photo.status_code==200 and admin.get('/api/public/gallery/photos').json()['total']==0
        photo_bin=next(item for item in admin.get('/api/super-admin/recycle-bin').json()
                       if item['type']=='gallery_photo' and item['reference']==str(photo_id))
        assert admin.post(f"/api/super-admin/recycle-bin/{photo_bin['id']}/restore",headers=headers).status_code==200
        assert admin.get('/api/public/gallery/photos').json()['total']==1

        deleted_album=admin.delete(f'/api/admin/gallery/albums/{album_id}',headers=headers)
        assert deleted_album.status_code==200
        assert admin.get('/api/public/gallery/albums').json()==[]
        assert admin.get(f'/api/public/gallery/photos/{photo_id}/image').status_code==404
        album_bin=next(item for item in admin.get('/api/super-admin/recycle-bin').json()
                       if item['type']=='gallery_album' and item['reference']==str(album_id))
        assert admin.post(f"/api/super-admin/recycle-bin/{album_bin['id']}/restore",headers=headers).status_code==200
        assert admin.get('/api/public/gallery/photos').json()['total']==1
        actions={'create','upload','publish','unpublish','delete','restore'}
        with SessionLocal() as session:
            logged=session.scalars(select(Audit.action).where(Audit.resource.in_(['gallery_album','gallery_photo']))).all()
            assert actions<=set(logged)
            assert session.get(GalleryAlbum,album_id).deleted_at is None
            assert session.get(GalleryPhoto,photo_id).deleted_at is None

def test_gallery_upload_rejects_non_images_and_per_file_size_limit(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path/'gallery-media'))
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        album=admin.post('/api/admin/gallery/albums',json={'title':'Image validation test'},headers=headers)
        assert album.status_code==201
        album_id=album.json()['id']
        not_image=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
            files=[('files',('club-photo.jpg',b'not an image','image/jpeg'))],headers=headers)
        assert not_image.status_code==415
        oversized=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
            files=[('files',('large.webp',b'x'*(5*1024*1024+1),'image/webp'))],headers=headers)
        assert oversized.status_code==413
        partial_batch=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
            files=[('files',('valid.jpeg',make_gallery_jpeg(),'image/jpeg')),
                   ('files',('invalid.png',b'not an image','image/png'))],headers=headers)
        assert partial_batch.status_code==415
        assert admin.get(f'/api/admin/gallery/albums/{album_id}/photos').json()==[]
        assert list((tmp_path/'gallery-media').glob('*.webp'))==[]

def test_gallery_upload_rate_limit_is_enforced():
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(admin)
        album=admin.post('/api/admin/gallery/albums',json={'title':'Upload rate-limit test'},headers=headers)
        assert album.status_code==201
        album_id=album.json()['id']
        for index in range(10):
            rejected=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
                files=[('files',(f'invalid-{index}.jpg',b'not an image','image/jpeg'))],headers=headers)
            assert rejected.status_code==415
        limited=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',
            files=[('files',('rate-limited.jpg',b'not an image','image/jpeg'))],headers=headers)
        assert limited.status_code==429

@pytest.mark.parametrize('image_format',['JPEG','PNG','WEBP'])
def test_gallery_image_processor_accepts_only_supported_decodable_formats(image_format):
    from PIL import Image
    from app.gallery_images import GalleryImageError,process_gallery_image

    image=Image.new('RGBA' if image_format in {'PNG','WEBP'} else 'RGB',(12,8),(25,90,160,120) if image_format in {'PNG','WEBP'} else (25,90,160))
    content=io.BytesIO();image.save(content,format=image_format)
    original,thumbnail,width,height=process_gallery_image(content.getvalue())
    assert (width,height)==(12,8)
    for data in (original,thumbnail):
        with Image.open(io.BytesIO(data)) as decoded:
            assert decoded.format=='WEBP' and not decoded.getexif()
    invalid=io.BytesIO();image.save(invalid,format='GIF')
    with pytest.raises(GalleryImageError): process_gallery_image(invalid.getvalue())

def test_gallery_image_processor_enforces_dimension_and_pixel_limits():
    from PIL import Image
    from app.gallery_images import GalleryImageError,process_gallery_image

    for size in ((8193,1),(4001,4000)):
        image=Image.new('1',size,0)
        content=io.BytesIO();image.save(content,format='PNG',optimize=True)
        with pytest.raises(GalleryImageError): process_gallery_image(content.getvalue())

def test_gallery_storage_rejects_path_traversal_and_sanitizes_text(tmp_path,monkeypatch):
    from fastapi import HTTPException
    from app.main import gallery_file_path,gallery_text

    monkeypatch.setenv('MEDIA_DIR',str(tmp_path/'gallery-media'))
    assert gallery_file_path('../outside.webp') is None
    assert gallery_file_path('a'*32+'.jpg') is None
    valid_path=gallery_file_path('a'*32+'.webp')
    assert valid_path is not None and valid_path.parent== (tmp_path/'gallery-media').resolve()
    with pytest.raises(HTTPException): gallery_text('Bad\nTitle',160,'Album title')

def test_gallery_permissions_are_separate_for_read_edit_upload_delete_and_publish():
    with TestClient(app) as super_admin:
        assert login_with(super_admin,'admin','test-password-that-is-long-enough').status_code==200
        headers=csrf_headers(super_admin)
        album=super_admin.post('/api/admin/gallery/albums',json={'title':'Permission test album'},headers=headers)
        assert album.status_code==201
        album_id=album.json()['id']
        account=create_account(super_admin,'gallery-publisher','admin','Gallery-publisher-passphrase-12!')
        assert account.status_code==201
        account_id=account.json()['id']
        updated=super_admin.patch(f'/api/super-admin/accounts/{account_id}',json={'permissions':['gallery:publish']},headers=headers)
        assert updated.status_code==200
        with TestClient(app) as publisher:
            assert login_with(publisher,'gallery-publisher','Gallery-publisher-passphrase-12!').status_code==200
            publish_headers=csrf_headers(publisher)
            assert publisher.get('/api/admin/gallery/albums').status_code==403
            assert publisher.post('/api/admin/gallery/albums',json={'title':'No edit permission'},headers=publish_headers).status_code==403
            assert publisher.patch(f'/api/admin/gallery/albums/{album_id}',json={'published':True},headers=publish_headers).status_code==200
            assert publisher.patch(f'/api/admin/gallery/albums/{album_id}',json={'title':'No edit permission'},headers=publish_headers).status_code==403
            assert publisher.post(f'/api/admin/gallery/albums/{album_id}/photos',
                files=[('files',('no-upload.jpg',b'not an image','image/jpeg'))],headers=publish_headers).status_code==403
            assert publisher.delete(f'/api/admin/gallery/albums/{album_id}',headers=publish_headers).status_code==403

        reader=create_account(super_admin,'gallery-reader','admin','Gallery-reader-passphrase-12!')
        assert reader.status_code==201
        reader_id=reader.json()['id']
        assert super_admin.patch(f'/api/super-admin/accounts/{reader_id}',json={'permissions':['gallery:read']},headers=headers).status_code==200
        with TestClient(app) as read_only:
            assert login_with(read_only,'gallery-reader','Gallery-reader-passphrase-12!').status_code==200
            read_headers=csrf_headers(read_only)
            assert read_only.get('/api/admin/gallery/albums').status_code==200
            assert read_only.post('/api/admin/gallery/albums',json={'title':'No edit'},headers=read_headers).status_code==403
            assert read_only.patch(f'/api/admin/gallery/albums/{album_id}',json={'published':False},headers=read_headers).status_code==403

        uploader=create_account(super_admin,'gallery-uploader','admin','Gallery-uploader-passphrase-12!')
        assert uploader.status_code==201
        uploader_id=uploader.json()['id']
        assert super_admin.patch(f'/api/super-admin/accounts/{uploader_id}',json={'permissions':['gallery:upload']},headers=headers).status_code==200
        with TestClient(app) as upload_only:
            assert login_with(upload_only,'gallery-uploader','Gallery-uploader-passphrase-12!').status_code==200
            upload_headers=csrf_headers(upload_only)
            assert upload_only.get('/api/admin/gallery/albums').status_code==403
            accepted=upload_only.post(f'/api/admin/gallery/albums/{album_id}/photos',
                files=[('files',('invalid.jpg',b'not an image','image/jpeg'))],headers=upload_headers)
            assert accepted.status_code==415
            assert upload_only.delete(f'/api/admin/gallery/albums/{album_id}',headers=upload_headers).status_code==403
        with TestClient(app) as no_csrf:
            assert login_with(no_csrf,'admin','test-password-that-is-long-enough').status_code==200
            assert no_csrf.post('/api/admin/gallery/albums',json={'title':'Missing CSRF'}).status_code==403

def test_gallery_navigation_survives_saved_content_and_sitemap_lists_page():
    from app.main import SITE_CONTENT_DEFAULTS,validate_site_content

    legacy={key:value for key,value in SITE_CONTENT_DEFAULTS.items()}
    legacy['navigation']=[item for item in legacy['navigation'] if item['href']!='gallery.html']
    legacy['footer']={**legacy['footer'],'links':[item for item in legacy['footer']['links'] if item['href']!='gallery.html']}
    content=validate_site_content(legacy)
    assert any(item['href']=='gallery.html' and item['visible'] for item in content['navigation'])
    assert any(item['href']=='gallery.html' and item['visible'] for item in content['footer']['links'])
    sitemap=client.get('/sitemap.xml')
    gallery=client.get('/gallery.html')
    admin_console=client.get('/admin/')
    assert b'/gallery.html' in sitemap.content and sitemap.headers['content-type'].startswith('application/xml')
    assert gallery.status_code==200 and b'galleryLightbox' in gallery.content
    assert client.get('/gallery.css').status_code==200
    assert client.get('/gallery.js').status_code==200
    assert client.get('/admin/gallery.js').status_code==200
    assert client.get('/admin/gallery-admin.css').status_code==200
    assert "img-src 'self' data: blob:" in admin_console.headers['content-security-policy']
    assert "img-src 'self' data:;" in gallery.headers['content-security-policy']
    styles=client.get('/gallery.css').text
    assert '[data-theme="light"]' in styles and '@media (max-width: 720px)' in styles
    assert 'columns: 3 250px' in styles and 'columns: 2 150px' in styles

def test_gallery_migration_is_backed_up_before_upgrade_and_keeps_existing_rows():
    import shutil
    from alembic import command
    from alembic.config import Config
    from sqlalchemy import create_engine,inspect,text

    with tempfile.TemporaryDirectory(prefix='gallery-backup-before-migration-',dir=PROJECT_ROOT/'backend') as temporary_directory:
        database_path=Path(temporary_directory)/'existing.sqlite'
        backup_path=Path(temporary_directory)/'existing.before-gallery-migration.sqlite.bak'
        migration_engine=create_engine(f"sqlite:///{database_path.as_posix()}")
        backup_engine=None
        previous_url=os.environ.get('DATABASE_URL')
        config=Config(str(PROJECT_ROOT/'backend'/'alembic.ini'))
        try:
            with migration_engine.begin() as connection:
                connection.execute(text('CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL PRIMARY KEY)'))
                connection.execute(text("INSERT INTO alembic_version (version_num) VALUES ('0011_full_site_content_versions')"))
                connection.execute(text('CREATE TABLE records (id INTEGER PRIMARY KEY, name TEXT NOT NULL)'))
                connection.execute(text("INSERT INTO records (id,name) VALUES (41,'existing record')"))
            shutil.copy2(database_path,backup_path)
            assert backup_path.is_file()
            os.environ['DATABASE_URL']=f"sqlite:///{database_path.as_posix()}"
            command.upgrade(config,'head')
            inspector=inspect(migration_engine)
            assert {'gallery_albums','gallery_photos'}<=set(inspector.get_table_names())
            with migration_engine.connect() as connection:
                assert connection.execute(text('SELECT name FROM records WHERE id=41')).scalar_one()=='existing record'
                assert connection.execute(text('SELECT version_num FROM alembic_version')).scalar_one()=='0017_member_management'
            backup_engine=create_engine(f"sqlite:///{backup_path.as_posix()}")
            with backup_engine.connect() as backup:
                assert backup.execute(text('SELECT name FROM records WHERE id=41')).scalar_one()=='existing record'
                assert 'gallery_albums' not in inspect(backup).get_table_names()
        finally:
            if previous_url is None: os.environ.pop('DATABASE_URL',None)
            else: os.environ['DATABASE_URL']=previous_url
            if backup_engine: backup_engine.dispose()
            migration_engine.dispose()


def test_public_contact_idempotency_replays_result_and_rejects_key_reuse_with_changed_body():
    key=uuid4().hex
    body={'name':'Idempotent contact','email':'idempotent-contact@example.com','consent':True,
          'data':{'subject':'Original message','message':'A message that should only be stored once.'}}
    with TestClient(app) as visitor:
        first=visitor.post('/api/public/contacts',json=body,headers={'Idempotency-Key':key})
        replay=visitor.post('/api/public/contacts',json=body,headers={'Idempotency-Key':key})
        changed=visitor.post('/api/public/contacts',json={**body,'data':{'subject':'Changed','message':'Different content'}},
                             headers={'Idempotency-Key':key})

    assert first.status_code==200
    assert replay.status_code==200 and replay.json()==first.json()
    assert replay.headers['idempotency-replayed']=='true'
    assert changed.status_code==409
    with SessionLocal() as session:
        rows=session.scalars(select(Record).where(Record.kind=='contact',Record.name=='Idempotent contact')).all()
        assert len(rows)==1


def test_admin_record_idempotency_is_principal_scoped_and_replays_existing_record():
    key=uuid4().hex
    body={'title':'Idempotent event','status':'draft','data':{'description':'One record only'}}
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers={**csrf_headers(admin),'Idempotency-Key':key}
        first=admin.post('/api/admin/records/event',json=body,headers=headers)
        replay=admin.post('/api/admin/records/event',json=body,headers=headers)

    assert first.status_code==200 and replay.status_code==200
    assert replay.json()['id']==first.json()['id']
    assert replay.headers['idempotency-replayed']=='true'
    with SessionLocal() as session:
        rows=session.scalars(select(Record).where(Record.kind=='event',Record.name=='Idempotent event')).all()
        assert len(rows)==1


def test_expired_idempotency_key_can_be_used_for_a_new_create():
    from app.models import IdempotencyRecord

    key=uuid4().hex
    body={'name':'Expired key contact','email':'expired-key@example.com','consent':True,
          'data':{'subject':'First','message':'First create'}}
    with TestClient(app) as visitor:
        first=visitor.post('/api/public/contacts',json=body,headers={'Idempotency-Key':key})
        assert first.status_code==200
        with SessionLocal() as session:
            record=session.scalar(select(Record).where(Record.public_id==first.json()['id']))
            entry=session.scalar(select(IdempotencyRecord).where(IdempotencyRecord.operation=='public:contact',
                                                                    IdempotencyRecord.result_reference==str(record.id)))
            assert entry is not None
            entry.expires_at=datetime.now(timezone.utc)-timedelta(seconds=1)
            session.commit()
        second=visitor.post('/api/public/contacts',json={**body,'data':{'subject':'Second','message':'Second create'}},
                            headers={'Idempotency-Key':key})

    assert second.status_code==200
    assert second.json()['id']!=first.json()['id']
    assert second.headers.get('idempotency-replayed') is None


def test_public_cache_headers_are_explicit_and_private_api_responses_stay_no_store():
    events=client.get('/api/public/events')
    team=client.get('/api/public/team')
    settings=client.get('/api/public/site-settings')

    assert events.headers['cache-control']=='public, max-age=30, stale-while-revalidate=60'
    assert team.headers['cache-control']=='public, max-age=30, stale-while-revalidate=60'
    assert settings.headers['cache-control']=='no-store'
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        assert admin.get('/api/admin/overview').headers['cache-control']=='private, no-store'


def test_admin_gallery_photos_support_server_pages_without_changing_legacy_response():
    from app.models import GalleryAlbum,GalleryPhoto

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        with SessionLocal() as session:
            album=GalleryAlbum(title='Paged gallery test',slug=f'paged-gallery-{uuid4().hex}',category='event')
            session.add(album);session.flush()
            session.add_all([
                GalleryPhoto(album_id=album.id,filename=f'{uuid4().hex}.webp',thumbnail_filename=f'{uuid4().hex}.webp',
                             width=320,height=240,caption=f'Paged photo {index}',sort_order=index)
                for index in range(5)
            ])
            session.commit();album_id=album.id

        legacy=admin.get(f'/api/admin/gallery/albums/{album_id}/photos')
        first=admin.get(f'/api/admin/gallery/albums/{album_id}/photos?page=1&page_size=2')
        second=admin.get(f'/api/admin/gallery/albums/{album_id}/photos?page=2&page_size=2')

    assert legacy.status_code==200 and isinstance(legacy.json(),list) and len(legacy.json())==5
    assert first.json()['total']==5 and first.json()['page']==1 and first.json()['page_size']==2
    assert second.json()['page']==2 and len(second.json()['items'])==2
    assert {item['id'] for item in first.json()['items']}.isdisjoint(item['id'] for item in second.json()['items'])


def test_gallery_upload_idempotency_replays_photos_and_removes_duplicate_staging_files(tmp_path,monkeypatch):
    from app.models import GalleryPhoto
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    key=uuid4().hex
    image=tiny_png()
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        album_response=admin.post('/api/admin/gallery/albums',json={'title':'Idempotent upload test','category':'event',
            'album_date':None,'description':''},headers=csrf_headers(admin))
        assert album_response.status_code==201
        album_id=album_response.json()['id']
        headers={**csrf_headers(admin),'Idempotency-Key':key}
        first=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',files=[('files',('tiny.png',image,'image/png'))],headers=headers)
        replay=admin.post(f'/api/admin/gallery/albums/{album_id}/photos',files=[('files',('tiny.png',image,'image/png'))],headers=headers)

    assert first.status_code==201 and replay.status_code==201
    assert replay.headers['idempotency-replayed']=='true'
    assert replay.json()==first.json()
    assert len(list(tmp_path.iterdir()))==2
    with SessionLocal() as session:
        photos=session.scalars(select(GalleryPhoto).where(GalleryPhoto.album_id==album_id,GalleryPhoto.deleted_at.is_(None))).all()
        assert len(photos)==1


def test_media_upload_idempotency_replays_original_private_asset_without_creating_a_second_file(tmp_path,monkeypatch):
    monkeypatch.setenv('MEDIA_DIR',str(tmp_path))
    key=uuid4().hex
    image=tiny_png()
    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        headers={**csrf_headers(admin),'Idempotency-Key':key}
        first=admin.post('/api/admin/media',files={'file':('tiny.png',image,'image/png')},headers=headers)
        replay=admin.post('/api/admin/media',files={'file':('tiny.png',image,'image/png')},headers=headers)

    assert first.status_code==200 and replay.status_code==200
    assert replay.headers['idempotency-replayed']=='true'
    assert replay.json()==first.json()
    assert len(list(tmp_path.iterdir()))==1


def test_contact_replies_are_private_persisted_and_sent_through_the_worker(monkeypatch):
    monkeypatch.setenv('CELERY_BROKER_URL','memory://')
    from app import contact_mail_tasks
    from app.main import MessageReply
    queued=[]
    sent=[]
    monkeypatch.setattr(contact_mail_tasks.deliver_contact_reply,'delay',lambda reply_id:queued.append(reply_id))
    monkeypatch.setattr(contact_mail_tasks,'send_contact_reply',lambda *args:sent.append(args))

    with TestClient(app) as visitor:
        submission=visitor.post('/api/public/contacts',json={
            'name':'Inbox Visitor','email':'inbox-visitor@example.com','consent':True,
            'data':{'subject':'Club question','message':'Could you share more details?'},
        })
    assert submission.status_code==200
    with SessionLocal() as session:
        record=session.scalar(select(Record).where(Record.public_id==submission.json()['id']))
        record_id=record.id

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        assert admin.get(f'/api/admin/records/{record_id}/replies').status_code==200
        denied=admin.post(f'/api/admin/records/{record_id}/replies',json={'body':'A reply without CSRF'})
        assert denied.status_code==403
        queued_reply=admin.post(f'/api/admin/records/{record_id}/replies',json={'body':'Thanks for reaching out.'},headers=csrf_headers(admin))
        assert queued_reply.status_code==202
        reply_id=queued_reply.json()['id']
        assert queued==[reply_id]
        assert queued_reply.json()['delivery_status']=='pending'
        conversation=admin.get(f'/api/admin/records/{record_id}/replies')
        assert conversation.json()['message']['subject']=='Club question'
        assert conversation.json()['replies'][0]['body']=='Thanks for reaching out.'

    contact_mail_tasks.deliver_contact_reply.run(reply_id)
    with SessionLocal() as session:
        reply=session.get(MessageReply,reply_id)
        record=session.get(Record,record_id)
        assert reply.delivery_status=='sent'
        assert reply.delivery_attempts==1 and reply.delivered_at is not None
        assert record.status=='replied'
    assert sent[0][0]=='inbox-visitor@example.com'
    assert sent[0][1]=='Re: Club question'
    assert sent[0][2]=='Thanks for reaching out.'


def test_contact_reply_api_denies_members_and_rejects_empty_replies(monkeypatch):
    monkeypatch.setenv('CELERY_BROKER_URL','memory://')
    from app.main import Record, SessionLocal
    with TestClient(app) as super_admin:
        assert login_with(super_admin,'admin','test-password-that-is-long-enough').status_code==200
        member=create_account(super_admin,'reply-reader','member')
        assert member.status_code==201
        with SessionLocal() as session:
            record=Record(kind='contact',name='Private visitor',email='private@example.test',
                          payload={'subject':'Private','message':'Do not expose to members.'},status='new')
            session.add(record);session.commit();record_id=record.id
        with TestClient(app) as member_client:
            assert login_with(member_client,'reply-reader','Member-or-admin-passphrase-12!').status_code==200
            assert member_client.get(f'/api/admin/records/{record_id}/replies').status_code==403
            denied=member_client.post(f'/api/admin/records/{record_id}/replies',json={'body':'No access'},headers=csrf_headers(member_client))
            assert denied.status_code==403
        invalid=super_admin.post(f'/api/admin/records/{record_id}/replies',json={'body':'   '},headers=csrf_headers(super_admin))
        assert invalid.status_code==422


def test_contact_reply_is_retained_when_queue_fails_and_can_be_retried(monkeypatch):
    monkeypatch.setenv('CELERY_BROKER_URL','memory://')
    from app import contact_mail_tasks
    from app.main import MessageReply
    queued=[]
    def unavailable(_reply_id):
        raise RuntimeError('broker unavailable')
    monkeypatch.setattr(contact_mail_tasks.deliver_contact_reply,'delay',unavailable)
    with TestClient(app) as visitor:
        submission=visitor.post('/api/public/contacts',json={
            'name':'Queue Failure Visitor','email':'queue-failure@example.com','consent':True,
            'data':{'subject':'Queue check','message':'Please keep this message.'},
        })
    with SessionLocal() as session:
        record=session.scalar(select(Record).where(Record.public_id==submission.json()['id']))
        record_id=record.id

    with TestClient(app) as admin:
        assert login_with(admin,'admin','test-password-that-is-long-enough').status_code==200
        unavailable_reply=admin.post(f'/api/admin/records/{record_id}/replies',json={'body':'Saved despite queue outage.'},headers=csrf_headers(admin))
        assert unavailable_reply.status_code==503
        conversation=admin.get(f'/api/admin/records/{record_id}/replies').json()
        reply=conversation['replies'][0]
        assert reply['body']=='Saved despite queue outage.'
        assert reply['delivery_status']=='failed'
        monkeypatch.setattr(contact_mail_tasks.deliver_contact_reply,'delay',lambda reply_id:queued.append(reply_id))
        retried=admin.post(f"/api/admin/contact-replies/{reply['id']}/retry",headers=csrf_headers(admin))
        assert retried.status_code==202
        assert retried.json()['delivery_status']=='pending'
        assert queued==[reply['id']]


def test_contact_reply_body_uses_configured_kms_encryption(monkeypatch):
    from app import main as backend
    from app.models import MessageReply
    import hashlib

    with SessionLocal() as session:
        record=Record(kind='contact',name='Encrypted visitor',email='encrypted@example.com',
                      payload={'subject':'Encrypted','message':'Original message'},status='new')
        session.add(record);session.commit();record_id=record.id

        class FakeKms:
            values={}
            def encrypt(self,value,aad):
                ciphertext=f'ciphertext-{len(self.values)}'
                self.values[(ciphertext,aad)]=value
                return ciphertext
            def decrypt(self,ciphertext,aad):
                return self.values[(ciphertext,aad)]
            def hmac(self,value):
                return hashlib.sha256(value.encode()).hexdigest()

        monkeypatch.setattr(backend,'PII_FIELD_ENCRYPTION_ENABLED',True)
        monkeypatch.setattr(backend,'PII_FIELD_ENCRYPTION_ERASE_PLAINTEXT',True)
        monkeypatch.setattr(backend,'kms_client',FakeKms())
        reply=MessageReply(record_id=record_id,author='encrypted-admin',body='Private reply text.')
        session.add(reply);session.commit()
        reply_id=reply.id
        stored=session.execute(
            text('SELECT body, body_ciphertext FROM message_replies WHERE id=:id'),
            {'id':reply_id},
        ).one()
        assert stored.body==''
        assert json.loads(stored.body_ciphertext)['body'].startswith('ciphertext-')
        session.expire(reply)
        assert reply.body=='Private reply text.'


def test_permanent_contact_deletion_removes_associated_replies():
    from app.models import MessageReply, RecycleBinItem

    with SessionLocal() as session:
        record=Record(kind='contact',name='Deleted visitor',email='deleted@example.com',
                      payload={'subject':'Old question','message':'Old message'},status='replied',
                      deleted_at=datetime.now(timezone.utc),deleted_by='synthetic-admin')
        session.add(record);session.flush()
        reply=MessageReply(record_id=record.id,author='synthetic-admin',body='Reply under retention.')
        item=RecycleBinItem(item_type='record',item_id=str(record.id),label=record.name,
                            snapshot={'kind':'contact'},deleted_by='synthetic-admin')
        session.add_all([reply,item]);session.commit()
        record_id,reply_id,item_id=record.id,reply.id,item.id

    with TestClient(app) as super_admin:
        assert login_with(super_admin,'admin','test-password-that-is-long-enough').status_code==200
        response=super_admin.delete(f'/api/super-admin/recycle-bin/{item_id}',headers=csrf_headers(super_admin))
        assert response.status_code==200

    with SessionLocal() as session:
        assert session.get(Record,record_id) is None
        assert session.get(MessageReply,reply_id) is None
        assert session.get(RecycleBinItem,item_id) is None
