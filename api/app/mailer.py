import smtplib
from email.message import EmailMessage
from html import escape
from urllib.parse import quote, urlsplit

import httpx

from .config import Settings

RESEND_EMAILS_URL = "https://api.resend.com/emails"
DELIVERY_TIMEOUT_SECONDS = 5
SUBJECT = "よりみちライドにログインする"


class MailDeliveryError(RuntimeError):
    """The sign-in message could not be sent."""


def _verification_url(settings: Settings, token: str) -> str:
    base = settings.email_link_base_url.rstrip("/")
    try:
        url = urlsplit(base)
    except ValueError:
        raise MailDeliveryError("Sign-in email URL is invalid") from None
    if (
        url.scheme not in ("http", "https")
        or not url.hostname
        or url.username is not None
        or url.password is not None
        or "?" in base
        or "#" in base
        or any(character.isspace() for character in base)
        or (settings.mail_transport == "resend" and url.scheme != "https")
    ):
        raise MailDeliveryError("Sign-in email URL is invalid")

    return f"{base}/auth/verify#token={quote(token, safe='')}"


def send_sign_in_link(settings: Settings, email: str, token: str) -> None:
    link = _verification_url(settings, token)
    notice = (
        f"リンクは発行から{settings.magic_link_ttl_minutes}分以内に一度だけ使えます。"
        "心当たりがなければ、このメールは無視してください。"
    )
    text = f"以下のリンクを開いて、よりみちライドにログインしてください。\n\n{link}\n\n{notice}"
    html = (
        "<p>以下のリンクを開いて、よりみちライドにログインしてください。</p>"
        f'<p><a href="{escape(link, quote=True)}">よりみちライドにログインする</a></p>'
        f"<p>{notice}</p>"
    )

    if settings.mail_transport == "resend":
        if not settings.resend_api_key:
            raise MailDeliveryError("Sign-in email delivery is not configured")
        try:
            response = httpx.post(
                RESEND_EMAILS_URL,
                headers={"Authorization": f"Bearer {settings.resend_api_key}"},
                json={
                    "from": settings.mail_from,
                    "to": [email],
                    "subject": SUBJECT,
                    "text": text,
                    "html": html,
                },
                timeout=DELIVERY_TIMEOUT_SECONDS,
                follow_redirects=False,
            )
            response.raise_for_status()
        except httpx.HTTPError:
            raise MailDeliveryError("Sign-in email delivery failed") from None
        return

    try:
        message = EmailMessage()
        message["From"] = settings.mail_from
        message["To"] = email
        message["Subject"] = SUBJECT
        message.set_content(text)
        message.add_alternative(html, subtype="html")
        with smtplib.SMTP(
            settings.smtp_host, settings.smtp_port, timeout=DELIVERY_TIMEOUT_SECONDS
        ) as smtp:
            smtp.send_message(message)
    except (OSError, ValueError):
        raise MailDeliveryError("Sign-in email delivery failed") from None
