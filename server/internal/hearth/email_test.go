package hearth

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"testing"
)

type fakeMailer struct {
	mu       sync.Mutex
	sends    int
	lastTo   string
	lastSub  string
	lastBody string
}

func (f *fakeMailer) Send(to, subject, body string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sends++
	f.lastTo = to
	f.lastSub = subject
	f.lastBody = body
	return nil
}

func lastEmailCode(t *testing.T, body string) string {
	t.Helper()
	m := regexp.MustCompile(`验证码：(\d{6})`).FindStringSubmatch(body)
	if len(m) != 2 {
		t.Fatalf("verification code not found in email body: %q", body)
	}
	return m[1]
}

func TestEmailVerifiedRegistrationAndPasswordReset(t *testing.T) {
	api := newTestAPI(t)
	mail := &fakeMailer{}
	api.srv.setMailer(mail)
	if _, err := api.srv.db.Exec(`UPDATE instance_settings SET email_required = 1 WHERE id = 1`); err != nil {
		t.Fatalf("enable email requirement: %v", err)
	}

	instance := api.expect("GET", "/api/v1/instance", nil, "", http.StatusOK)
	if instance["emailEnabled"] != true || instance["emailRequired"] != true {
		t.Fatalf("instance email flags = %v, want true/true", instance)
	}

	// SMTP-backed registration requires an email and its verification code.
	api.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": "newuser", "password": "new-password", "displayName": "New User",
	}, "", http.StatusBadRequest)

	sent := api.expect("POST", "/api/v1/auth/email-code", map[string]any{
		"email": "newuser@example.test", "purpose": "register",
	}, "", http.StatusOK)
	if sent["sent"] != true || mail.sends != 1 || mail.lastTo != "newuser@example.test" {
		t.Fatalf("email code response=%v sends=%d to=%q", sent, mail.sends, mail.lastTo)
	}
	if !strings.Contains(mail.lastSub, "邮箱注册验证码") {
		t.Fatalf("unexpected subject: %q", mail.lastSub)
	}
	code := lastEmailCode(t, mail.lastBody)

	api.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": "newuser", "email": "newuser@example.test", "emailCode": "000000",
		"password": "new-password", "displayName": "New User",
	}, "", http.StatusBadRequest)

	registered := api.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": "newuser", "email": "newuser@example.test", "emailCode": code,
		"password": "new-password", "displayName": "New User",
	}, "", http.StatusCreated)
	if registered["accessToken"] == "" {
		t.Fatalf("registration did not return a session: %v", registered)
	}

	// A used registration code cannot be replayed.
	if err := api.srv.consumeEmailCode("newuser@example.test", emailPurposeRegister, code); err == nil {
		t.Fatal("used registration code was accepted again")
	}

	// A password reset code is sent to the registered mailbox.
	api.expect("POST", "/api/v1/auth/email-code", map[string]any{
		"email": "newuser@example.test", "purpose": "reset",
	}, "", http.StatusOK)
	resetCode := lastEmailCode(t, mail.lastBody)
	if !strings.Contains(mail.lastSub, "重置密码验证码") {
		t.Fatalf("unexpected reset subject: %q", mail.lastSub)
	}

	api.expect("POST", "/api/v1/auth/password/reset", map[string]any{
		"email": "newuser@example.test", "code": "000000", "password": "brand-new-password",
	}, "", http.StatusBadRequest)
	api.expect("POST", "/api/v1/auth/password/reset", map[string]any{
		"email": "newuser@example.test", "code": resetCode, "password": "brand-new-password",
	}, "", http.StatusNoContent)

	api.expect("POST", "/api/v1/auth/login", map[string]any{
		"login": "newuser@example.test", "password": "new-password",
	}, "", http.StatusUnauthorized)
	login := api.expect("POST", "/api/v1/auth/login", map[string]any{
		"login": "newuser@example.test", "password": "brand-new-password",
	}, "", http.StatusOK)
	if login["accessToken"] == "" {
		t.Fatalf("login after reset failed: %v", login)
	}
}

func TestPasswordResetRequestDoesNotRevealUnknownEmail(t *testing.T) {
	api := newTestAPI(t)
	mail := &fakeMailer{}
	api.srv.setMailer(mail)

	// Unknown addresses get the same 200 response and no message is sent.
	api.expect("POST", "/api/v1/auth/email-code", map[string]any{
		"email": "nobody@example.test", "purpose": "reset",
	}, "", http.StatusOK)
	if mail.sends != 0 {
		t.Fatalf("unexpected email sends for unknown address: %d", mail.sends)
	}

	// Without SMTP, both email flows report that the service is unavailable.
	api.srv.setMailer(nil)
	errBody := api.expect("POST", "/api/v1/auth/email-code", map[string]any{
		"email": "newuser@example.test", "purpose": "register",
	}, "", http.StatusServiceUnavailable)
	errorObj, _ := errBody["error"].(map[string]any)
	if errorObj["code"] != "email_unavailable" {
		t.Fatalf("email-code without SMTP = %v", errBody)
	}
}

func TestAdminEmailSettingsAreAdminOnlyAndWriteOnly(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)

	initial := api.expect("GET", "/api/v1/admin/email-settings", nil, adminTok, http.StatusOK)
	if initial["emailRequired"] != false || initial["ready"] != false {
		t.Fatalf("initial email settings = %v", initial)
	}

	// Enabling the requirement without a configured mailer must be rejected.
	denied := api.expect("PATCH", "/api/v1/admin/email-settings", map[string]any{
		"emailRequired": true,
	}, adminTok, http.StatusBadRequest)
	errObj, _ := denied["error"].(map[string]any)
	if errObj["code"] != "email_not_configured" {
		t.Fatalf("missing SMTP error = %v", denied)
	}

	// A regular member cannot read or change the mail configuration.
	_, userTok := api.register("mailmember", "member-password")
	api.expect("GET", "/api/v1/admin/email-settings", nil, userTok, http.StatusForbidden)
	api.expect("PATCH", "/api/v1/admin/email-settings", map[string]any{"emailRequired": false}, userTok, http.StatusForbidden)

	updated := api.expect("PATCH", "/api/v1/admin/email-settings", map[string]any{
		"emailRequired": true,
		"smtp": map[string]any{
			"host": "smtp.example.test", "port": "465", "tls": "ssl",
			"user": "bot@example.test", "password": "one-time-secret", "from": "bot@example.test",
		},
	}, adminTok, http.StatusOK)
	if updated["emailRequired"] != true || updated["ready"] != true {
		t.Fatalf("updated email settings = %v", updated)
	}
	smtp, _ := updated["smtp"].(map[string]any)
	if smtp["passwordSet"] != true || smtp["user"] != "bot@example.test" {
		t.Fatalf("smtp info = %v", smtp)
	}
	serialized := fmt.Sprint(updated)
	if strings.Contains(serialized, "one-time-secret") {
		t.Fatal("SMTP password leaked in response")
	}
	public := api.expect("GET", "/api/v1/instance", nil, "", http.StatusOK)
	if public["emailEnabled"] != true || public["emailRequired"] != true {
		t.Fatalf("public instance flags = %v", public)
	}
	if _, leaked := public["smtp"]; leaked {
		t.Fatalf("public instance leaked smtp field: %v", public)
	}
	general := api.expect("GET", "/api/v1/admin/settings", nil, adminTok, http.StatusOK)
	if _, leaked := general["smtp"]; leaked {
		t.Fatalf("general admin settings leaked smtp field: %v", general)
	}

	// Turning the requirement off keeps SMTP configured for password resets,
	// but registrations no longer require an email or code.
	api.srv.setMailer(&fakeMailer{})
	off := api.expect("PATCH", "/api/v1/admin/email-settings", map[string]any{"emailRequired": false}, adminTok, http.StatusOK)
	if off["emailRequired"] != false || off["ready"] != true {
		t.Fatalf("disabled email requirement = %v", off)
	}
	api.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": "noemail", "password": "noemail-password", "displayName": "No Email",
	}, "", http.StatusCreated)
}
