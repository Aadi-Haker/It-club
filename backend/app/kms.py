import base64
import json
import re
import ssl
import time
from threading import Lock
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, HTTPSHandler, Request, build_opener


class KmsUnavailable(Exception):
    pass


class _RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, response, code, message, headers, new_url):
        return None


class OpenBaoTransit:
    def __init__(self, address, token, encryption_key, lookup_key, timeout=3, require_tls=False, ca_file=None,
                 renewal_enabled=False, renewal_interval=21600):
        parsed = urlsplit(address or '')
        if (parsed.scheme not in ({'https'} if require_tls else {'http', 'https'})
                or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment):
            raise RuntimeError('KMS_TRANSIT_URL must be an absolute HTTP(S) URL without credentials or query values.')
        try:
            parsed.port
        except ValueError:
            raise RuntimeError('KMS_TRANSIT_URL has an invalid port.') from None
        if not token:
            raise RuntimeError('KMS_TOKEN must be configured when field encryption is enabled.')
        for key in (encryption_key, lookup_key):
            if not isinstance(key, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}', key):
                raise RuntimeError('KMS Transit key names contain invalid characters.')
        if renewal_enabled and (not isinstance(renewal_interval, int) or renewal_interval < 60):
            raise RuntimeError('KMS token renewal interval must be at least 60 seconds.')
        self.address = address.rstrip('/')
        self.token = token
        self.encryption_key = encryption_key
        self.lookup_key = lookup_key
        self.timeout = timeout
        self.renewal_enabled = renewal_enabled
        self.renewal_interval = renewal_interval
        self.next_renewal = 0
        self.renewal_lock = Lock()
        self.ssl_context = ssl.create_default_context(cafile=ca_file or None)
        self.opener = build_opener(_RejectRedirects, HTTPSHandler(context=self.ssl_context))

    def _request(self, path, payload):
        url = f'{self.address}/v1/{path}'
        request = Request(
            url,
            data=json.dumps(payload, separators=(',', ':')).encode('utf-8'),
            headers={'Content-Type': 'application/json', 'X-Vault-Token': self.token},
            method='POST',
        )
        try:
            with self.opener.open(request, timeout=self.timeout) as response:
                raw = response.read(1024 * 1024 + 1)
            if len(raw) > 1024 * 1024:
                raise KmsUnavailable()
            data = json.loads(raw.decode('utf-8'))
            if not isinstance(data, dict):
                raise KmsUnavailable()
            return data
        except (HTTPError, URLError, TimeoutError, OSError, ValueError, TypeError, json.JSONDecodeError):
            raise KmsUnavailable() from None

    def _renew_if_due(self):
        if not self.renewal_enabled or time.monotonic() < self.next_renewal:
            return
        with self.renewal_lock:
            if time.monotonic() < self.next_renewal:
                return
            response = self._request('auth/token/renew-self', {})
            auth = response.get('auth')
            if not isinstance(auth, dict) or auth.get('renewable') is not True:
                raise KmsUnavailable()
            lease_duration = auth.get('lease_duration')
            if not isinstance(lease_duration, int) or lease_duration < 60:
                raise KmsUnavailable()
            renewed_token = auth.get('client_token')
            if isinstance(renewed_token, str) and renewed_token:
                self.token = renewed_token
            self.next_renewal = time.monotonic() + min(self.renewal_interval, max(30, lease_duration // 2))

    def _post(self, path, payload):
        self._renew_if_due()
        response = self._request(f'transit/{path}', payload)
        result = response.get('data')
        if not isinstance(result, dict):
            raise KmsUnavailable()
        return result

    @staticmethod
    def _b64(value):
        return base64.b64encode(value).decode('ascii')

    def encrypt(self, plaintext, associated_data):
        result = self._post(f'encrypt/{quote(self.encryption_key, safe="")}', {
            'plaintext': self._b64(plaintext.encode('utf-8')),
            'associated_data': self._b64(associated_data.encode('utf-8')),
        })
        ciphertext = result.get('ciphertext')
        if not isinstance(ciphertext, str) or not re.fullmatch(r'vault:v[1-9][0-9]*:[A-Za-z0-9+/=]+', ciphertext):
            raise KmsUnavailable()
        return ciphertext

    def decrypt(self, ciphertext, associated_data):
        if not isinstance(ciphertext, str) or not re.fullmatch(r'vault:v[1-9][0-9]*:[A-Za-z0-9+/=]+', ciphertext):
            raise KmsUnavailable()
        result = self._post(f'decrypt/{quote(self.encryption_key, safe="")}', {
            'ciphertext': ciphertext,
            'associated_data': self._b64(associated_data.encode('utf-8')),
        })
        plaintext = result.get('plaintext')
        if not isinstance(plaintext, str):
            raise KmsUnavailable()
        try:
            return base64.b64decode(plaintext, validate=True).decode('utf-8')
        except (ValueError, UnicodeDecodeError):
            raise KmsUnavailable() from None

    def hmac(self, value):
        result = self._post(f'hmac/{quote(self.lookup_key, safe="")}/sha2-256', {
            'input': self._b64(value.encode('utf-8')),
        })
        digest = result.get('hmac')
        if not isinstance(digest, str) or not re.fullmatch(r'vault:v[1-9][0-9]*:[A-Za-z0-9+/=]+', digest) or len(digest) > 254:
            raise KmsUnavailable()
        return digest

    def health(self):
        marker = 'itclub-kms-health-check-v1'
        return self.decrypt(self.encrypt(marker, 'itclub-kms-health-check-v1'), 'itclub-kms-health-check-v1') == marker