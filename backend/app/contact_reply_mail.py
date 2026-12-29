import smtplib
import ssl
from email.message import EmailMessage


def send_contact_reply(recipient, subject, body, host, port, username, password, sender, timeout_seconds):
    if not recipient or any(character in recipient for character in '\r\n'):
        raise ValueError('Invalid contact-reply recipient.')
    if any(character in subject for character in '\r\n'):
        raise ValueError('Invalid contact-reply subject.')
    if not host or not sender:
        raise ValueError('Contact-reply email delivery is not configured.')
    if bool(username) != bool(password):
        raise ValueError('Both SMTP username and password are required when SMTP authentication is used.')
    message = EmailMessage()
    message['Subject'] = subject
    message['From'] = sender
    message['To'] = recipient
    message.set_content(body)
    with smtplib.SMTP(host, int(port), timeout=int(timeout_seconds)) as relay:
        relay.ehlo()
        relay.starttls(context=ssl.create_default_context())
        relay.ehlo()
        if username or password:
            relay.login(username, password)
        refused = relay.send_message(message)
        if refused:
            raise smtplib.SMTPRecipientsRefused(refused)
