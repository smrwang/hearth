package hearth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/tls"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"golang.org/x/crypto/bcrypt"
	"math/big"
	"mime"
	"net"
	"net/http"
	netmail "net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"
)

const (
	emailPurposeRegister = "register"
	emailPurposeReset    = "reset"

	emailCodeTTL        = 10 * time.Minute
	emailCodeResendWait = 60 * time.Second
	emailCodeHourLimit  = 5
	emailCodeMaxTries   = 10
)

// mailSender is intentionally small so tests and future providers can replace SMTP.
type mailSender interface {
	Send(to, subject, body string) error
}

// smtpMailer sends plain-text mail using one of the two common SMTP transport modes.
// Port 465 normally uses implicit TLS; 587/25 use STARTTLS when advertised.
type smtpMailer struct {
	host     string
	port     string
	user     string
	password string
	from     string
	mode     string // ssl or starttls
}

func smtpConfigured(cfg Config) bool {
	return strings.TrimSpace(cfg.SMTPHost) != "" ||
		strings.TrimSpace(cfg.SMTPUser) != "" ||
		strings.TrimSpace(cfg.SMTPPassword) != "" ||
		strings.TrimSpace(cfg.SMTPFrom) != ""
}

func newSMTPMailer(cfg Config) (*smtpMailer, error) {
	host := strings.TrimSpace(cfg.SMTPHost)
	port := strings.TrimSpace(cfg.SMTPPort)
	if port == "" {
		port = "465"
	}
	user := strings.TrimSpace(cfg.SMTPUser)
	password := cfg.SMTPPassword
	from := strings.TrimSpace(cfg.SMTPFrom)
	if from == "" {
		from = user
	}
	mode := strings.ToLower(strings.TrimSpace(cfg.SMTPTLS))
	if mode == "" {
		if port == "465" {
			mode = "ssl"
		} else {
			mode = "starttls"
		}
	}
	switch mode {
	case "ssl", "tls":
		mode = "ssl"
	case "starttls", "start":
		mode = "starttls"
	default:
		return nil, fmt.Errorf("HEARTH_SMTP_TLS must be ssl or starttls")
	}
	if host == "" {
		return nil, fmt.Errorf("HEARTH_SMTP_HOST is required when SMTP is configured")
	}
	if user == "" || password == "" {
		return nil, fmt.Errorf("HEARTH_SMTP_USER and HEARTH_SMTP_PASSWORD are required when SMTP is configured")
	}
	if !validEmail(from) {
		return nil, fmt.Errorf("HEARTH_SMTP_FROM must be a valid email address")
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return nil, fmt.Errorf("HEARTH_SMTP_PORT must be a valid port")
	}
	return &smtpMailer{host: host, port: port, user: user, password: password, from: from, mode: mode}, nil
}

func emailMessage(fromName, from, to, subject, body string) []byte {
	if strings.TrimSpace(fromName) == "" {
		fromName = "Hearth"
	}
	clean := func(s string) string {
		return strings.NewReplacer("\r", " ", "\n", " ").Replace(strings.TrimSpace(s))
	}
	fromHeader := (&netmail.Address{Name: clean(fromName), Address: from}).String()
	toHeader := (&netmail.Address{Address: to}).String()
	headers := []string{
		"From: " + fromHeader,
		"To: " + toHeader,
		"Subject: " + mime.QEncoding.Encode("utf-8", clean(subject)),
		"Date: " + time.Now().Format(time.RFC1123Z),
		"MIME-Version: 1.0",
		"Content-Type: text/plain; charset=UTF-8",
		"Content-Transfer-Encoding: 8bit",
		"Auto-Submitted: auto-generated",
	}
	body = strings.ReplaceAll(body, "\r\n", "\n")
	body = strings.ReplaceAll(body, "\n", "\r\n")
	return []byte(strings.Join(headers, "\r\n") + "\r\n\r\n" + body + "\r\n")
}

func (m *smtpMailer) Send(to, subject, body string) error {
	if !validEmail(to) {
		return errors.New("invalid recipient email")
	}
	addr := net.JoinHostPort(m.host, m.port)
	var conn net.Conn
	var err error
	if m.mode == "ssl" {
		conn, err = tls.DialWithDialer(&net.Dialer{Timeout: 15 * time.Second}, "tcp", addr, &tls.Config{
			ServerName: m.host,
			MinVersion: tls.VersionTLS12,
		})
	} else {
		conn, err = net.DialTimeout("tcp", addr, 15*time.Second)
	}
	if err != nil {
		return fmt.Errorf("smtp connect: %w", err)
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(30 * time.Second))

	c, err := smtp.NewClient(conn, m.host)
	if err != nil {
		return fmt.Errorf("smtp client: %w", err)
	}
	defer c.Close()
	if m.mode == "starttls" {
		if ok, _ := c.Extension("STARTTLS"); !ok {
			return errors.New("smtp server does not support STARTTLS")
		}
		if err := c.StartTLS(&tls.Config{ServerName: m.host, MinVersion: tls.VersionTLS12}); err != nil {
			return fmt.Errorf("smtp starttls: %w", err)
		}
	}
	if ok, _ := c.Extension("AUTH"); !ok {
		return errors.New("smtp server does not support AUTH")
	}
	if err := c.Auth(smtp.PlainAuth("", m.user, m.password, m.host)); err != nil {
		return fmt.Errorf("smtp auth: %w", err)
	}
	if err := c.Mail(m.from); err != nil {
		return fmt.Errorf("smtp mail from: %w", err)
	}
	if err := c.Rcpt(to); err != nil {
		return fmt.Errorf("smtp rcpt: %w", err)
	}
	w, err := c.Data()
	if err != nil {
		return fmt.Errorf("smtp data: %w", err)
	}
	if _, err := w.Write(emailMessage("Hearth", m.from, to, subject, body)); err != nil {
		_ = w.Close()
		return fmt.Errorf("smtp write: %w", err)
	}
	if err := w.Close(); err != nil {
		return fmt.Errorf("smtp data close: %w", err)
	}
	_ = c.Quit()
	return nil
}

func randomEmailCode() (string, error) {
	n, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%06d", n.Int64()), nil
}

func emailCodeHash(email, purpose, code string) string {
	sum := sha256.Sum256([]byte(purpose + "\x00" + email + "\x00" + code))
	return hex.EncodeToString(sum[:])
}

func emailCodeMessage(instanceName, purpose, code, url string, ttl time.Duration) (string, string) {
	name := strings.TrimSpace(instanceName)
	if name == "" {
		name = "Hearth"
	}
	var subject string
	if purpose == emailPurposeReset {
		subject = fmt.Sprintf("【%s】重置密码验证码", name)
	} else {
		subject = fmt.Sprintf("【%s】邮箱注册验证码", name)
	}
	minutes := int(ttl / time.Minute)
	action := "注册账号"
	if purpose == emailPurposeReset {
		action = "重置密码"
	}
	body := fmt.Sprintf("你好，\n\n你正在 %s %s。\n本次验证码：%s\n\n验证码 %d 分钟内有效，且只能使用一次，请勿转发给他人。\n如果这不是你的操作，请忽略这封邮件。\n", name, action, code, minutes)
	if url != "" {
		body += "\n" + strings.TrimRight(url, "/") + "\n"
	}
	return subject, body
}

func (s *Server) handleRequestEmailCode(w http.ResponseWriter, r *http.Request) {
	mailer := s.getMailer()
	if mailer == nil {
		s.fail(w, r, apiError(http.StatusServiceUnavailable, "email_unavailable", "服务器尚未配置邮箱服务"))
		return
	}
	if !s.limiter.Allow("email-code:" + clientIP(r)) {
		w.Header().Set("Retry-After", "1")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "验证码请求过于频繁，请稍后再试"))
		return
	}
	var req struct {
		Email   string `json:"email"`
		Purpose string `json:"purpose"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	email := normalizeEmail(req.Email)
	purpose := strings.ToLower(strings.TrimSpace(req.Purpose))
	if !validEmail(email) {
		s.fail(w, r, badRequest("invalid_email", "邮箱格式不正确"))
		return
	}
	if !s.authLimiter.Allow("email-code:" + clientIP(r) + ":" + email) {
		w.Header().Set("Retry-After", "60")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "验证码请求过于频繁，请稍后再试"))
		return
	}
	if purpose != emailPurposeRegister && purpose != emailPurposeReset {
		s.fail(w, r, badRequest("invalid_purpose", "验证码用途无效"))
		return
	}
	inst, err := s.loadInstance("")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if purpose == emailPurposeRegister {
		if inst.Registration == "closed" {
			s.fail(w, r, forbidden("registration_closed", "当前服务器已关闭注册"))
			return
		}
		var existing int64
		err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? LIMIT 1`, email).Scan(&existing)
		if err == nil {
			s.fail(w, r, conflict("email_taken", "这个邮箱已注册，请直接登录或使用找回密码"))
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
		err = s.db.QueryRow(`SELECT id FROM registration_requests WHERE status = 'pending' AND email = ? LIMIT 1`, email).Scan(&existing)
		if err == nil {
			s.fail(w, r, conflict("request_pending", "该邮箱已有待审核的注册申请"))
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
	}

	// Find the account for password resets. Never reveal whether it exists.
	var userID int64
	accountExists := true
	if purpose == emailPurposeReset {
		err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? AND kind = 'user' AND status = 'active' LIMIT 1`, email).Scan(&userID)
		if errors.Is(err, sql.ErrNoRows) {
			accountExists = false
		} else if err != nil {
			s.fail(w, r, err)
			return
		}
	}

	if accountExists {
		var last string
		err := s.db.QueryRow(`SELECT created_at FROM email_codes WHERE email = ? AND purpose = ? ORDER BY id DESC LIMIT 1`, email, purpose).Scan(&last)
		if err == nil && time.Since(parseTime(last)) < emailCodeResendWait {
			if purpose == emailPurposeRegister {
				w.Header().Set("Retry-After", strconv.Itoa(int(emailCodeResendWait/time.Second)))
				s.fail(w, r, apiError(http.StatusTooManyRequests, "email_code_cooldown", "验证码刚发送过，请稍后再试"))
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresInSeconds": int(emailCodeTTL / time.Second), "resendAfterSeconds": int(emailCodeResendWait / time.Second)})
			return
		}
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
		var recent int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM email_codes WHERE email = ? AND purpose = ? AND created_at > ?`, email, purpose, time.Now().UTC().Add(-time.Hour).Format(time.RFC3339Nano)).Scan(&recent); err != nil {
			s.fail(w, r, err)
			return
		}
		if recent >= emailCodeHourLimit {
			if purpose == emailPurposeRegister {
				s.fail(w, r, apiError(http.StatusTooManyRequests, "email_code_rate_limited", "该邮箱一小时内获取验证码次数过多，请稍后再试"))
				return
			}
			writeJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresInSeconds": int(emailCodeTTL / time.Second), "resendAfterSeconds": int(emailCodeResendWait / time.Second)})
			return
		}
	}

	// For password resets an unknown email still gets the same response.
	if purpose == emailPurposeReset && !accountExists {
		writeJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresInSeconds": int(emailCodeTTL / time.Second), "resendAfterSeconds": int(emailCodeResendWait / time.Second)})
		return
	}

	code, err := randomEmailCode()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	now := time.Now().UTC()
	// Only the newest code for this email/purpose is valid.
	if _, err := s.db.Exec(`UPDATE email_codes SET used_at = ? WHERE email = ? AND purpose = ? AND used_at IS NULL`, now.Format(time.RFC3339Nano), email, purpose); err != nil {
		s.fail(w, r, err)
		return
	}
	res, err := s.db.Exec(`INSERT INTO email_codes(email, purpose, code_hash, expires_at, used_at, attempts, created_at)
		VALUES (?, ?, ?, ?, ?, 0, ?)`, email, purpose, emailCodeHash(email, purpose, code), now.Add(emailCodeTTL).Format(time.RFC3339Nano), nil, now.Format(time.RFC3339Nano))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	codeID, _ := res.LastInsertId()
	subject, body := emailCodeMessage(inst.Name, purpose, code, s.baseURL(r), emailCodeTTL)
	if err := mailer.Send(email, subject, body); err != nil {
		_, _ = s.db.Exec(`DELETE FROM email_codes WHERE id = ?`, codeID)
		s.logger.Printf("email send failed for %s (%s): %v", email, purpose, err)
		if purpose == emailPurposeRegister {
			s.fail(w, r, apiError(http.StatusServiceUnavailable, "email_send_failed", "验证码邮件发送失败，请稍后重试或联系管理员"))
			return
		}
		// Reset requests stay non-enumerating even when the provider is temporarily down.
		writeJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresInSeconds": int(emailCodeTTL / time.Second), "resendAfterSeconds": int(emailCodeResendWait / time.Second)})
		return
	}
	// Opportunistic cleanup of old records; failures must not affect sending.
	_, _ = s.db.Exec(`DELETE FROM email_codes WHERE created_at < ?`, now.Add(-24*time.Hour).Format(time.RFC3339Nano))
	writeJSON(w, http.StatusOK, map[string]any{"sent": true, "expiresInSeconds": int(emailCodeTTL / time.Second), "resendAfterSeconds": int(emailCodeResendWait / time.Second)})
}

// consumeEmailCode atomically marks the current code for email/purpose as used.
// The caller decides how to handle a failed verification.
func (s *Server) consumeEmailCode(email, purpose, code string) error {
	code = strings.TrimSpace(code)
	invalid := badRequest("email_code_invalid", "验证码不正确或已过期，请重新获取")
	if code == "" {
		return invalid
	}
	var id int64
	var storedHash, expiresAt string
	var attempts int
	err := s.db.QueryRow(`SELECT id, code_hash, expires_at, attempts FROM email_codes
		WHERE email = ? AND purpose = ? AND used_at IS NULL ORDER BY id DESC LIMIT 1`, email, purpose).Scan(&id, &storedHash, &expiresAt, &attempts)
	if errors.Is(err, sql.ErrNoRows) {
		return invalid
	}
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	if !parseTime(expiresAt).After(now) || attempts >= emailCodeMaxTries {
		_, _ = s.db.Exec(`UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`, now.Format(time.RFC3339Nano), id)
		return invalid
	}
	expected := emailCodeHash(email, purpose, code)
	if subtle.ConstantTimeCompare([]byte(storedHash), []byte(expected)) != 1 {
		next := attempts + 1
		if next >= emailCodeMaxTries {
			_, _ = s.db.Exec(`UPDATE email_codes SET attempts = ?, used_at = ? WHERE id = ?`, next, now.Format(time.RFC3339Nano), id)
		} else {
			_, _ = s.db.Exec(`UPDATE email_codes SET attempts = ? WHERE id = ?`, next, id)
		}
		return invalid
	}
	res, err := s.db.Exec(`UPDATE email_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`, now.Format(time.RFC3339Nano), id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return invalid
	}
	return nil
}

func (s *Server) handleResetPassword(w http.ResponseWriter, r *http.Request) {
	if s.getMailer() == nil {
		s.fail(w, r, apiError(http.StatusServiceUnavailable, "email_unavailable", "服务器尚未配置邮箱服务"))
		return
	}
	if !s.limiter.Allow("password-reset:" + clientIP(r)) {
		w.Header().Set("Retry-After", "1")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "请求过于频繁，请稍后再试"))
		return
	}
	var req struct {
		Email    string `json:"email"`
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	email := normalizeEmail(req.Email)
	if !validEmail(email) {
		s.fail(w, r, badRequest("invalid_email", "邮箱格式不正确"))
		return
	}
	if !s.authLimiter.Allow("password-reset:" + clientIP(r) + ":" + email) {
		w.Header().Set("Retry-After", "60")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "重置密码请求过于频繁，请稍后再试"))
		return
	}
	if err := validatePassword(req.Password); err != nil {
		s.fail(w, r, err)
		return
	}
	var userID int64
	err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? AND kind = 'user' AND status = 'active' LIMIT 1`, email).Scan(&userID)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, badRequest("email_code_invalid", "邮箱或验证码不正确，或验证码已过期"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if err := s.consumeEmailCode(email, emailPurposeReset, req.Code); err != nil {
		s.fail(w, r, err)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE users SET password_hash = ? WHERE id = ?`, hash, userID); err != nil {
		s.fail(w, r, err)
		return
	}
	_, _ = s.db.Exec(`UPDATE email_codes SET used_at = ? WHERE email = ? AND purpose = ? AND used_at IS NULL`, nowString(), email, emailPurposeReset)
	_, _ = s.db.Exec(`DELETE FROM access_tokens WHERE user_id = ?`, userID)
	_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE user_id = ?`, userID)
	if s.hub != nil {
		s.hub.closeUser(userID)
	}
	s.addAudit(userID, "user.password_reset", strconv.FormatInt(userID, 10), "email")
	w.WriteHeader(http.StatusNoContent)
}
