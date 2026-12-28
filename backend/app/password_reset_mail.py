import ssl
import smtplib
from email.message import EmailMessage


def send_password_reset_email(recipient, link, host, port, username, password, sender, timeout_seconds):
    if not recipient or any(character in recipient for character in '\r\n'):
        raise ValueError('Invalid password-reset recipient.')
    if not link.startswith('https://') or not host or not sender:
        raise ValueError('Password-reset email delivery is not configured securely.')
    if bool(username) != bool(password):
        raise ValueError('Both SMTP username and password are required when SMTP authentication is used.')
    message = EmailMessage()
    message['Subject'] = 'Reset your IT Club password'
    message['From'] = sender
    message['To'] = recipient
    message.set_content(
        'A password reset was requested for your IT Club account.\n\n'
        f'Use this one-time link within the allowed time: {link}\n\n'
        'If you did not request this change, you can ignore this message.'
    )
    with smtplib.SMTP(host, int(port), timeout=int(timeout_seconds)) as relay:
        relay.ehlo()
        relay.starttls(context=ssl.create_default_context())
        relay.ehlo()
        if username or password:
            relay.login(username, password)
        relay.send_message(message)