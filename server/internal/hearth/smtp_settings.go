package hearth

import (
	"database/sql"
	"errors"
	"strings"
)

// storedSMTP is the persisted SMTP configuration. Password is a provider
// authorization code/password and is never returned by admin APIs.
type storedSMTP struct {
	Host     string
	Port     string
	TLS      string
	User     string
	Password string
	From     string
}

func (c storedSMTP) info() SMTPInfo {
	return SMTPInfo{
		Host:        c.Host,
		Port:        c.Port,
		TLS:         c.TLS,
		User:        c.User,
		From:        c.From,
		PasswordSet: c.Password != "",
	}
}

func (c storedSMTP) empty() bool {
	return strings.TrimSpace(c.Host) == "" &&
		strings.TrimSpace(c.User) == "" &&
		c.Password == "" &&
		strings.TrimSpace(c.From) == ""
}

func (s *Server) loadStoredSMTP() (storedSMTP, error) {
	var c storedSMTP
	err := s.db.QueryRow(`SELECT smtp_host, smtp_port, smtp_tls, smtp_user, smtp_password, smtp_from
		FROM instance_settings WHERE id = 1`).
		Scan(&c.Host, &c.Port, &c.TLS, &c.User, &c.Password, &c.From)
	if errors.Is(err, sql.ErrNoRows) {
		return storedSMTP{}, nil
	}
	return c, err
}

func (s *Server) saveStoredSMTP(c storedSMTP) error {
	_, err := s.db.Exec(`UPDATE instance_settings SET smtp_host = ?, smtp_port = ?, smtp_tls = ?,
		smtp_user = ?, smtp_password = ?, smtp_from = ? WHERE id = 1`,
		c.Host, c.Port, c.TLS, c.User, c.Password, c.From)
	return err
}

func smtpFromConfig(cfg Config) storedSMTP {
	c := storedSMTP{
		Host:     strings.TrimSpace(cfg.SMTPHost),
		Port:     strings.TrimSpace(cfg.SMTPPort),
		TLS:      strings.TrimSpace(cfg.SMTPTLS),
		User:     strings.TrimSpace(cfg.SMTPUser),
		Password: cfg.SMTPPassword,
		From:     strings.TrimSpace(cfg.SMTPFrom),
	}
	if c.Port == "" {
		c.Port = "465"
	}
	if c.TLS == "" {
		if c.Port == "465" {
			c.TLS = "ssl"
		} else {
			c.TLS = "starttls"
		}
	}
	return c
}

func normalizeSMTP(c storedSMTP) (storedSMTP, error) {
	c.Host = strings.TrimSpace(c.Host)
	c.Port = strings.TrimSpace(c.Port)
	c.TLS = strings.ToLower(strings.TrimSpace(c.TLS))
	c.User = strings.TrimSpace(c.User)
	c.From = strings.TrimSpace(c.From)
	if c.User == "" {
		return c, errors.New("请填写发信邮箱")
	}
	if !validEmail(c.User) {
		return c, errors.New("发信邮箱格式不正确")
	}
	if c.Host == "" {
		if at := strings.LastIndex(c.User, "@"); at >= 0 && at+1 < len(c.User) {
			c.Host = "smtp." + strings.ToLower(c.User[at+1:])
		}
	}
	if c.Host == "" || strings.ContainsAny(c.Host, " \t\r\n/:") {
		return c, errors.New("SMTP 服务器地址格式不正确")
	}
	if c.From == "" {
		c.From = c.User
	}
	if !validEmail(c.From) {
		return c, errors.New("发件地址格式不正确")
	}
	if c.Port == "" {
		c.Port = "465"
	}
	if c.TLS == "" {
		if c.Port == "465" {
			c.TLS = "ssl"
		} else {
			c.TLS = "starttls"
		}
	}
	if c.Password == "" {
		return c, errors.New("请填写邮箱授权码或密码")
	}
	if _, err := newSMTPMailer(Config{
		SMTPHost: c.Host, SMTPPort: c.Port, SMTPTLS: c.TLS,
		SMTPUser: c.User, SMTPPassword: c.Password, SMTPFrom: c.From,
	}); err != nil {
		return c, err
	}
	return c, nil
}

func (s *Server) initializeMailer() error {
	c, err := s.loadStoredSMTP()
	if err != nil {
		return err
	}
	// First upgrade that adds SMTP columns: import legacy environment settings
	// once, then let the database be the source of truth for admin edits.
	if c.empty() && smtpConfigured(s.cfg) {
		envCfg := smtpFromConfig(s.cfg)
		normalized, err := normalizeSMTP(envCfg)
		if err != nil {
			return err
		}
		if err := s.saveStoredSMTP(normalized); err != nil {
			return err
		}
		c = normalized
	} else if !c.empty() {
		normalized, err := normalizeSMTP(c)
		if err != nil {
			return err
		}
		if normalized != c {
			if err := s.saveStoredSMTP(normalized); err != nil {
				return err
			}
			c = normalized
		}
	}
	if c.empty() {
		s.setMailer(nil)
		return nil
	}
	m, err := newSMTPMailer(Config{
		SMTPHost: c.Host, SMTPPort: c.Port, SMTPTLS: c.TLS,
		SMTPUser: c.User, SMTPPassword: c.Password, SMTPFrom: c.From,
	})
	if err != nil {
		return err
	}
	s.setMailer(m)
	return nil
}

func (s *Server) setMailer(m mailSender) {
	s.mailerMu.Lock()
	s.mailer = m
	s.mailerMu.Unlock()
}

func (s *Server) getMailer() mailSender {
	s.mailerMu.RLock()
	defer s.mailerMu.RUnlock()
	return s.mailer
}

func (s *Server) mailEnabled() bool {
	return s.getMailer() != nil
}

func (s *Server) loadEmailPolicy() (bool, error) {
	var required int
	err := s.db.QueryRow(`SELECT email_required FROM instance_settings WHERE id = 1`).Scan(&required)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return required != 0, err
}

func (s *Server) saveEmailSettings(required bool, c storedSMTP, saveSMTP bool) error {
	if saveSMTP {
		_, err := s.db.Exec(`UPDATE instance_settings SET email_required = ?,
			smtp_host = ?, smtp_port = ?, smtp_tls = ?, smtp_user = ?, smtp_password = ?, smtp_from = ?
			WHERE id = 1`, boolInt(required), c.Host, c.Port, c.TLS, c.User, c.Password, c.From)
		return err
	}
	_, err := s.db.Exec(`UPDATE instance_settings SET email_required = ? WHERE id = 1`, boolInt(required))
	return err
}

func (s *Server) loadAdminEmailSettings() (AdminEmailSettings, error) {
	required, err := s.loadEmailPolicy()
	if err != nil {
		return AdminEmailSettings{}, err
	}
	c, err := s.loadStoredSMTP()
	if err != nil {
		return AdminEmailSettings{}, err
	}
	return AdminEmailSettings{EmailRequired: required, Ready: s.mailEnabled(), SMTP: c.info()}, nil
}

func smtpValidationError(err error) error {
	if err == nil {
		return nil
	}
	return badRequest("invalid_smtp", err.Error())
}
