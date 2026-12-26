import smtplib
import traceback
from unittest.mock import MagicMock, Mock

import httpx
import pytest

from app.config import Settings
from app.mailer import MailDeliveryError, send_sign_in_link


def test_smtp_sends_multipart_sign_in_email(monkeypatch):
    smtp = MagicMock()
    monkeypatch.setattr("app.mailer.smtplib.SMTP", smtp)
    settings = Settings(
        _env_file=None,
        mail_transport="smtp",
        mail_from="Riders <auth@yorimichi.test>",
        smtp_host="mailpit",
        smtp_port=1025,
        email_link_base_url="http://localhost:8081",
    )

    send_sign_in_link(settings, "rider@example.com", "one-time-token")

    smtp.assert_called_once_with("mailpit", 1025, timeout=5)
    delivery = smtp.return_value.__enter__.return_value.send_message
    delivery.assert_called_once()
    message = delivery.call_args.args[0]
    link = "http://localhost:8081/auth/verify#token=one-time-token"
    assert message["To"] == "rider@example.com"
    assert message["From"] == "Riders <auth@yorimichi.test>"
    assert "ログイン" in message["Subject"]
    assert link in message.get_body(preferencelist=("plain",)).get_content()
    assert f'href="{link}"' in message.get_body(preferencelist=("html",)).get_content()


@pytest.fixture
def resend_settings():
    return Settings(
        _env_file=None,
        mail_transport="resend",
        mail_from="Riders <auth@example.com>",
        resend_api_key="resend-test-key",
        email_link_base_url="https://ride.example.com/mobile/",
    )


def test_resend_sends_to_fixed_https_endpoint_and_encodes_fragment(monkeypatch, resend_settings):
    response = httpx.Response(200, request=httpx.Request("POST", "https://api.resend.com/emails"))
    post = Mock(return_value=response)
    monkeypatch.setattr("app.mailer.httpx.post", post)

    send_sign_in_link(resend_settings, "rider@example.com", "a&b#c")

    post.assert_called_once()
    args, kwargs = post.call_args
    assert args == ("https://api.resend.com/emails",)
    assert kwargs["headers"] == {"Authorization": "Bearer resend-test-key"}
    assert kwargs["timeout"] == 5
    assert kwargs["follow_redirects"] is False
    payload = kwargs["json"]
    assert payload["from"] == "Riders <auth@example.com>"
    assert payload["to"] == ["rider@example.com"]
    assert "resend-test-key" not in repr(payload)
    link = "https://ride.example.com/mobile/auth/verify#token=a%26b%23c"
    assert link in payload["text"]
    assert f'href="{link}"' in payload["html"]


@pytest.mark.parametrize("status", [307, 401, 429, 500])
def test_resend_rejection_hides_upstream_response(monkeypatch, resend_settings, status):
    post = Mock(
        return_value=httpx.Response(
            status,
            content=b"provider detail with an email or token",
            request=httpx.Request("POST", "https://api.resend.com/emails"),
        )
    )
    monkeypatch.setattr("app.mailer.httpx.post", post)

    with pytest.raises(MailDeliveryError, match="^Sign-in email delivery failed$") as error:
        send_sign_in_link(resend_settings, "rider@example.com", "private-token")

    assert "provider detail" not in "".join(traceback.format_exception(error.value))
    post.assert_called_once()


def test_resend_network_failure_uses_safe_error(monkeypatch, resend_settings):
    post = Mock(side_effect=httpx.ConnectError("private provider details"))
    monkeypatch.setattr("app.mailer.httpx.post", post)

    with pytest.raises(MailDeliveryError, match="^Sign-in email delivery failed$") as error:
        send_sign_in_link(resend_settings, "rider@example.com", "private-token")

    assert "private provider details" not in "".join(traceback.format_exception(error.value))


@pytest.mark.parametrize(
    "origin",
    [
        "http://ride.example.com",
        "https://ride.example.com?",
        "https://ride.example.com#",
        "https://admin@ride.example.com",
        "https://[bad-ipv6",
        "https://ride .example.com",
    ],
)
def test_resend_rejects_invalid_link_origin(monkeypatch, resend_settings, origin):
    post = Mock()
    monkeypatch.setattr("app.mailer.httpx.post", post)
    settings = resend_settings.model_copy(update={"email_link_base_url": origin})

    with pytest.raises(MailDeliveryError, match="^Sign-in email URL is invalid$"):
        send_sign_in_link(settings, "rider@example.com", "private-token")

    post.assert_not_called()


def test_resend_does_not_attempt_delivery_without_key(monkeypatch, resend_settings):
    post = Mock()
    smtp = Mock()
    monkeypatch.setattr("app.mailer.httpx.post", post)
    monkeypatch.setattr("app.mailer.smtplib.SMTP", smtp)
    settings = resend_settings.model_copy(update={"resend_api_key": None})

    with pytest.raises(MailDeliveryError, match="^Sign-in email delivery is not configured$"):
        send_sign_in_link(settings, "rider@example.com", "private-token")

    post.assert_not_called()
    smtp.assert_not_called()


def test_smtp_failure_hides_recipient_details(monkeypatch):
    smtp = MagicMock()
    smtp.return_value.__enter__.return_value.send_message.side_effect = (
        smtplib.SMTPRecipientsRefused({"private@example.com": (550, b"private SMTP details")})
    )
    monkeypatch.setattr("app.mailer.smtplib.SMTP", smtp)

    with pytest.raises(MailDeliveryError, match="^Sign-in email delivery failed$") as error:
        send_sign_in_link(Settings(_env_file=None), "private@example.com", "private-token")

    assert "private SMTP details" not in "".join(traceback.format_exception(error.value))
