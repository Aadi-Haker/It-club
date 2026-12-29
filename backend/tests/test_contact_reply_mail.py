import smtplib

import pytest

from app import contact_reply_mail


def test_contact_reply_requires_starttls_and_provider_acceptance(monkeypatch):
    calls = []

    class Relay:
        def __init__(self, host, port, timeout):
            calls.append(('connect', host, port, timeout))

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def ehlo(self):
            calls.append(('ehlo',))

        def starttls(self, context):
            calls.append(('starttls', context.check_hostname))

        def login(self, username, password):
            calls.append(('login', username, password))

        def send_message(self, message):
            calls.append(('send', message))
            return {}

    monkeypatch.setattr(contact_reply_mail.smtplib, 'SMTP', Relay)
    contact_reply_mail.send_contact_reply(
        'visitor@example.org', 'Re: Question', 'Thanks for your message.',
        'relay.example.org', 587, 'relay-user', 'relay-password',
        'IT Club <noreply@club.example>', 10,
    )

    assert calls[:4] == [
        ('connect', 'relay.example.org', 587, 10),
        ('ehlo',),
        ('starttls', True),
        ('ehlo',),
    ]
    assert calls[4] == ('login', 'relay-user', 'relay-password')
    message = calls[5][1]
    assert message['To'] == 'visitor@example.org'
    assert message.get_content() == 'Thanks for your message.\n'


def test_contact_reply_rejects_recipient_refusal_and_header_injection(monkeypatch):
    class Relay:
        def __init__(self, *_args, **_kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def ehlo(self):
            pass

        def starttls(self, **_kwargs):
            pass

        def send_message(self, _message):
            return {'visitor@example.org': (550, b'not accepted')}

    monkeypatch.setattr(contact_reply_mail.smtplib, 'SMTP', Relay)
    with pytest.raises(smtplib.SMTPRecipientsRefused):
        contact_reply_mail.send_contact_reply(
            'visitor@example.org', 'Re: Question', 'Reply',
            'relay.example.org', 587, '', '',
            'noreply@club.example', 10,
        )
    with pytest.raises(ValueError):
        contact_reply_mail.send_contact_reply(
            'visitor@example.org\r\nBcc: other@example.org', 'Re: Question', 'Reply',
            'relay.example.org', 587, '', '',
            'noreply@club.example', 10,
        )
