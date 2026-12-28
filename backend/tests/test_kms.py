import base64
import json
from types import SimpleNamespace

import pytest

from app.kms import KmsUnavailable, OpenBaoTransit
from scripts.rekey_personal_data import decrypt_values, encrypt_values


class FakeResponse:
    def __init__(self, value):
        response = value if 'auth' in value else {'data': value}
        self.value = json.dumps(response).encode('utf-8')

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def read(self, _limit):
        return self.value


class FakeOpener:
    def __init__(self, *responses):
        self.responses = iter(responses)
        self.calls = []

    def open(self, request, timeout):
        self.calls.append((request, timeout))
        return FakeResponse(next(self.responses))


def test_transit_encrypts_with_authenticated_field_context_and_decrypts():
    client = OpenBaoTransit('https://kms.example.test', 'token', 'pii', 'lookup', require_tls=True)
    opener = FakeOpener(
        {'ciphertext': 'vault:v2:ciphertext'},
        {'plaintext': base64.b64encode(b'personal data').decode('ascii')},
    )
    client.opener = opener

    ciphertext = client.encrypt('personal data', 'record:PUBLIC-ID:name')
    plaintext = client.decrypt(ciphertext, 'record:PUBLIC-ID:name')

    assert ciphertext == 'vault:v2:ciphertext'
    assert plaintext == 'personal data'
    encrypt_payload = json.loads(opener.calls[0][0].data)
    decrypt_payload = json.loads(opener.calls[1][0].data)
    assert base64.b64decode(encrypt_payload['plaintext']) == b'personal data'
    assert base64.b64decode(encrypt_payload['associated_data']) == b'record:PUBLIC-ID:name'
    assert decrypt_payload['ciphertext'] == ciphertext
    assert base64.b64decode(decrypt_payload['associated_data']) == b'record:PUBLIC-ID:name'
    assert opener.calls[0][1] == 3


def test_transit_hmac_returns_only_versioned_digest():
    client = OpenBaoTransit('https://kms.example.test', 'token', 'pii', 'lookup', require_tls=True)
    opener = FakeOpener({'hmac': 'vault:v1:b3BhcXVlLWRpZ2VzdA=='})
    client.opener = opener

    assert client.hmac('student@example.test') == 'vault:v1:b3BhcXVlLWRpZ2VzdA=='
    request, _timeout = opener.calls[0]
    assert request.full_url.endswith('/v1/transit/hmac/lookup/sha2-256')
    assert base64.b64decode(json.loads(request.data)['input']) == b'student@example.test'


def test_transit_renews_periodic_token_before_using_it():
    client = OpenBaoTransit('https://kms.example.test', 'old-token', 'pii', 'lookup', require_tls=True,
                            renewal_enabled=True, renewal_interval=3600)
    opener = FakeOpener(
        {'auth': {'client_token': 'renewed-token', 'lease_duration': 7200, 'renewable': True}},
        {'ciphertext': 'vault:v1:ciphertext'},
    )
    client.opener = opener

    assert client.encrypt('value', 'record:1:name') == 'vault:v1:ciphertext'
    renewal_request, _ = opener.calls[0]
    encryption_request, _ = opener.calls[1]
    assert renewal_request.full_url.endswith('/v1/auth/token/renew-self')
    assert {key.lower(): value for key, value in renewal_request.header_items()}['x-vault-token'] == 'old-token'
    assert {key.lower(): value for key, value in encryption_request.header_items()}['x-vault-token'] == 'renewed-token'


def test_transit_fails_closed_when_periodic_token_cannot_renew():
    client = OpenBaoTransit('https://kms.example.test', 'old-token', 'pii', 'lookup', require_tls=True,
                            renewal_enabled=True, renewal_interval=3600)
    client.opener = FakeOpener({'auth': {'lease_duration': 7200, 'renewable': False}})

    with pytest.raises(KmsUnavailable):
        client.encrypt('value', 'record:1:name')


@pytest.mark.parametrize('address', [
    'http://kms.example.test',
    'https://user:password@kms.example.test',
    'https://kms.example.test?token=secret',
])
def test_transit_rejects_unsafe_production_address(address):
    with pytest.raises(RuntimeError):
        OpenBaoTransit(address, 'token', 'pii', 'lookup', require_tls=True)


def test_transit_rejects_unversioned_or_malformed_ciphertext():
    client = OpenBaoTransit('http://kms.example.test', 'token', 'pii', 'lookup')

    with pytest.raises(KmsUnavailable):
        client.decrypt('not-ciphertext', 'record:1:email')


def test_personal_data_rekey_preserves_values_and_writes_latest_transit_version():
    class VersionedTransit:
        version = 1

        def encrypt(self, plaintext, associated_data):
            value = base64.urlsafe_b64encode((associated_data + '\0' + plaintext).encode()).decode()
            return f'vault:v{self.version}:{value}'

        def decrypt(self, ciphertext, associated_data):
            _, _, encoded = ciphertext.split(':', 2)
            stored_context, plaintext = base64.urlsafe_b64decode(encoded).decode().split('\0', 1)
            if stored_context != associated_data:
                raise KmsUnavailable()
            return plaintext

    client = VersionedTransit()
    record = SimpleNamespace(public_id='PUBLIC-REFERENCE', personal_data_ciphertext=None)
    values = {'name': 'Student', 'email': 'student@example.test', 'payload': {'message': 'application'}}
    record.personal_data_ciphertext = encrypt_values(client, record, values)
    client.version = 2
    recovered = decrypt_values(client, record)
    rotated = encrypt_values(client, record, recovered)

    assert recovered == values
    assert all(ciphertext.startswith('vault:v2:') for field, ciphertext in rotated.items() if field != 'format')
    with pytest.raises(KmsUnavailable):
        client.decrypt(rotated['email'], 'itclub-record-v1:PUBLIC-REFERENCE:wrong-field')