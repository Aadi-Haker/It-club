import json
import os
import time
from urllib.error import URLError
from urllib.request import Request, urlopen


BASE_URL=os.getenv('RELEASE_SMOKE_BASE_URL','http://127.0.0.1:8000').rstrip('/')
ENDPOINTS=('/api/health/live','/api/health/ready','/api/public/events','/api/public/site-settings')
PRIVATE_KEYS={'email','phone','password','session','token','authorization','internal_notes'}


def request_json(endpoint):
    request=Request(BASE_URL+endpoint,headers={'Accept':'application/json'})
    with urlopen(request,timeout=5) as response:
        if response.status!=200: raise RuntimeError(f'{endpoint} returned HTTP {response.status}.')
        return json.loads(response.read())


def validate_payload(endpoint,payload):
    if endpoint.startswith('/api/health/') or endpoint=='/api/health/ready':
        if not isinstance(payload,dict) or payload.get('status')!='ok':
            raise RuntimeError(f'{endpoint} did not report a healthy service.')
    elif endpoint=='/api/public/events':
        if not isinstance(payload,list) or any(not isinstance(item,dict) or PRIVATE_KEYS.intersection(item) for item in payload):
            raise RuntimeError('The public events projection is invalid or contains private fields.')
    elif endpoint=='/api/public/site-settings':
        allowed={'facebook_url','instagram_url','discord_url','newsletter_url'}
        if not isinstance(payload,dict) or not set(payload).issubset(allowed):
            raise RuntimeError('The public site-settings projection contains unexpected fields.')


def run_smoke_check():
    for endpoint in ENDPOINTS:
        last_error=None
        for attempt in range(5):
            try:
                validate_payload(endpoint,request_json(endpoint))
                break
            except (OSError,URLError,ValueError,RuntimeError) as error:
                last_error=type(error).__name__
                if attempt==4: raise RuntimeError(f'Release smoke check failed for {endpoint} ({last_error}).') from None
                time.sleep(2)
    return {'status':'ok','checked':len(ENDPOINTS)}


if __name__=='__main__':
    print(json.dumps(run_smoke_check(),separators=(',',':')))