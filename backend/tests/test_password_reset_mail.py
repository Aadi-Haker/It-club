import pytest

from app import password_reset_mail


def test_reset_mail_requires_starttls_and_authenticates_when_configured(monkeypatch):
    calls=[]

    class Relay:
        def __init__(self,host,port,timeout): calls.append(('connect',host,port,timeout))
        def __enter__(self): return self
        def __exit__(self,*_): return False
        def ehlo(self): calls.append(('ehlo',))
        def starttls(self,context): calls.append(('starttls',context.check_hostname))
        def login(self,username,password): calls.append(('login',username,password))
        def send_message(self,message): calls.append(('send',message))

    monkeypatch.setattr(password_reset_mail.smtplib,'SMTP',Relay)
    password_reset_mail.send_password_reset_email('member@example.org','https://club.example/password-reset.html#token=one-time',
                                                   'relay.example.org',587,'relay-user','relay-password',
                                                   'IT Club <noreply@club.example>',10)
    assert calls[:4]==[
        ('connect','relay.example.org',587,10),('ehlo',),('starttls',True),('ehlo',),
    ]
    assert calls[4]==('login','relay-user','relay-password')
    sent=calls[5][1]
    assert sent['To']=='member@example.org'
    assert 'https://club.example/password-reset.html#token=one-time' in sent.get_content()


@pytest.mark.parametrize(('recipient','link'),[
    ('bad\r\nBcc: other@example.org','https://club.example/reset#token=x'),
    ('member@example.org','http://club.example/reset#token=x'),
])
def test_reset_mail_rejects_header_injection_and_non_https_links(recipient,link):
    with pytest.raises(ValueError):
        password_reset_mail.send_password_reset_email(recipient,link,'relay.example.org',587,'','',
                                                       'noreply@club.example',10)


def test_reset_mail_requires_complete_optional_credentials():
    with pytest.raises(ValueError):
        password_reset_mail.send_password_reset_email('member@example.org','https://club.example/reset#token=x',
                                                       'relay.example.org',587,'relay-user','',
                                                       'noreply@club.example',10)