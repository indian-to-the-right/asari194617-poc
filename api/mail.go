package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net"
	"net/http"
	"net/mail"
	"net/smtp"
	"net/textproto"
	"net/url"
	"strings"
	"time"
	"unicode"
)

const verificationPath = "/auth/verify"
const mailSubject = "よりみちライドにログインする"

func (a *application) sendSignInLink(ctx context.Context, email, token string) error {
	s := a.settings
	base := strings.TrimRight(s.emailBase, "/")
	u, err := url.Parse(base)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(base, "?#\\") ||
		strings.IndexFunc(base, unicode.IsSpace) >= 0 ||
		(u.Scheme != "http" && u.Scheme != "https") || (s.mailTransport == "resend" && u.Scheme != "https") {
		return errors.New("invalid sign-in URL")
	}
	link := base + verificationPath + "#token=" + url.QueryEscape(token)
	notice := fmt.Sprintf("リンクは発行から%d分以内に一度だけ使えます。心当たりがなければ、このメールは無視してください。", int(s.linkTTL.Minutes()))
	text := "以下のリンクを開いて、よりみちライドにログインしてください。\n\n" + link + "\n\n" + notice
	body := `<p>以下のリンクを開いて、よりみちライドにログインしてください。</p><p><a href="` + html.EscapeString(link) + `">` + mailSubject + "</a></p><p>" + notice + "</p>"
	if s.mailTransport == "resend" {
		if s.resendKey == "" {
			return errors.New("missing mail API credentials")
		}
		message, err := json.Marshal(map[string]any{
			"from": s.mailFrom, "to": []string{email}, "subject": mailSubject, "text": text, "html": body,
		})
		if err != nil {
			return err
		}
		request, err := http.NewRequestWithContext(ctx, "POST", a.resendURL, bytes.NewReader(message))
		if err != nil {
			return err
		}
		request.Header.Set("Authorization", "Bearer "+s.resendKey)
		request.Header.Set("Content-Type", "application/json")
		response, err := a.mailClient.Do(request)
		if err != nil {
			return err
		}
		defer response.Body.Close()
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return errors.New("mail API rejected message")
		}
		return nil
	}
	return sendSMTP(ctx, s.smtpAddress, s.mailFrom, email, text, body)
}

func sendSMTP(ctx context.Context, address, from, to, text, body string) error {
	sender, err := mail.ParseAddress(from)
	if err != nil {
		return err
	}
	var message bytes.Buffer
	parts := multipart.NewWriter(&message)
	fmt.Fprintf(&message, "From: %s\r\nTo: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=%q\r\n\r\n",
		sender.String(), (&mail.Address{Address: to}).String(), mime.BEncoding.Encode("UTF-8", mailSubject), parts.Boundary())
	for _, part := range []struct{ kind, content string }{{"plain", text}, {"html", body}} {
		header := make(textproto.MIMEHeader)
		header.Set("Content-Type", "text/"+part.kind+"; charset=UTF-8")
		header.Set("Content-Transfer-Encoding", "quoted-printable")
		out, err := parts.CreatePart(header)
		if err != nil {
			return err
		}
		encoder := quotedprintable.NewWriter(out)
		if _, err := encoder.Write([]byte(part.content)); err != nil {
			return err
		}
		if err := encoder.Close(); err != nil {
			return err
		}
	}
	if err := parts.Close(); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(ctx, "tcp", address)
	if err != nil {
		return err
	}
	defer conn.Close()
	deadline, _ := ctx.Deadline()
	if err := conn.SetDeadline(deadline); err != nil {
		return err
	}
	host, _, _ := net.SplitHostPort(address)
	client, err := smtp.NewClient(conn, host)
	if err != nil {
		return err
	}
	defer client.Close()
	if err := client.Mail(sender.Address); err != nil {
		return err
	}
	if err := client.Rcpt(to); err != nil {
		return err
	}
	dst, err := client.Data()
	if err != nil {
		return err
	}
	if _, err := message.WriteTo(dst); err != nil {
		return err
	}
	if err := dst.Close(); err != nil {
		return err
	}
	return client.Quit()
}
