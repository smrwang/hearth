package hearth

import (
	"net/http"
	"strings"
)

type smtpPatch struct {
	Host     *string `json:"host"`
	Port     *string `json:"port"`
	TLS      *string `json:"tls"`
	User     *string `json:"user"`
	Password *string `json:"password"`
	From     *string `json:"from"`
}

func mergeSMTP(current storedSMTP, p *smtpPatch) storedSMTP {
	if p == nil {
		return current
	}
	if p.Host != nil {
		current.Host = *p.Host
	}
	if p.Port != nil {
		current.Port = *p.Port
	}
	if p.TLS != nil {
		current.TLS = *p.TLS
	}
	if p.User != nil {
		current.User = *p.User
	}
	// An omitted or empty password means "keep the saved credential". The API
	// never returns the password, so the UI sends it only when changing it.
	if p.Password != nil && *p.Password != "" {
		current.Password = *p.Password
	}
	if p.From != nil {
		current.From = *p.From
	}
	return current
}

func (s *Server) requireHumanAdmin(h http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		p := contextPrincipal(r.Context())
		if p.Kind != "human" {
			s.fail(w, r, forbidden("human_token_required", "该接口需要人类账号的访问令牌"))
			return
		}
		if !p.isAdmin() {
			s.fail(w, r, forbidden("forbidden", "需要管理员权限"))
			return
		}
		h(w, r)
	})
}

func (s *Server) handleAdminGetEmailSettings(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	settings, err := s.loadAdminEmailSettings()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}

func (s *Server) handleAdminUpdateEmailSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		EmailRequired *bool      `json:"emailRequired"`
		SMTP          *smtpPatch `json:"smtp"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	current, err := s.loadStoredSMTP()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	required, err := s.loadEmailPolicy()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	newRequired := required
	if req.EmailRequired != nil {
		newRequired = *req.EmailRequired
	}
	newSMTP := current
	var candidate mailSender
	saveSMTP := req.SMTP != nil
	if saveSMTP {
		newSMTP = mergeSMTP(current, req.SMTP)
		normalized, err := normalizeSMTP(newSMTP)
		if err != nil {
			s.fail(w, r, badRequest("invalid_smtp", err.Error()))
			return
		}
		newSMTP = normalized
		m, err := newSMTPMailer(Config{
			SMTPHost: newSMTP.Host, SMTPPort: newSMTP.Port, SMTPTLS: newSMTP.TLS,
			SMTPUser: newSMTP.User, SMTPPassword: newSMTP.Password, SMTPFrom: newSMTP.From,
		})
		if err != nil {
			s.fail(w, r, badRequest("invalid_smtp", err.Error()))
			return
		}
		candidate = m
	}
	if newRequired {
		if saveSMTP {
			if candidate == nil {
				s.fail(w, r, badRequest("email_not_configured", "请先配置可用的邮箱发信服务，再开启强制邮箱验证"))
				return
			}
		} else if !s.mailEnabled() && newSMTP.empty() {
			s.fail(w, r, badRequest("email_not_configured", "请先配置可用的邮箱发信服务，再开启强制邮箱验证"))
			return
		}
	}
	if err := s.saveEmailSettings(newRequired, newSMTP, saveSMTP); err != nil {
		s.fail(w, r, err)
		return
	}
	if candidate != nil {
		s.setMailer(candidate)
	}
	if req.EmailRequired != nil || saveSMTP {
		detail := []string{}
		if req.EmailRequired != nil {
			detail = append(detail, "emailRequired")
		}
		if saveSMTP {
			detail = append(detail, "smtp")
		}
		s.addAudit(contextPrincipal(r.Context()).User.ID, "email.settings.update", "instance", strings.Join(detail, ","))
	}
	w.Header().Set("Cache-Control", "no-store")
	settings, err := s.loadAdminEmailSettings()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, settings)
}
