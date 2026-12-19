package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
)

func (s *Server) handleInstance(w http.ResponseWriter, r *http.Request) {
	inst, err := s.loadInstance(s.baseURL(r))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, inst)
}

func (s *Server) handleHealthz(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok"})
}

// originsValue accepts either a comma-separated string or a JSON string array.
// Responses always normalize to a comma-separated string.
type originsValue struct {
	Value string
}

func (o *originsValue) UnmarshalJSON(data []byte) error {
	var str string
	if err := json.Unmarshal(data, &str); err == nil {
		v, err := normalizeEmbedOrigins(str)
		if err != nil {
			return err
		}
		o.Value = v
		return nil
	}
	var arr []string
	if err := json.Unmarshal(data, &arr); err == nil {
		for i := range arr {
			arr[i] = strings.TrimSpace(arr[i])
		}
		v, err := normalizeEmbedOrigins(strings.Join(arr, ","))
		if err != nil {
			return err
		}
		o.Value = v
		return nil
	}
	return badRequest("invalid_embed_allow_origins", "embedAllowOrigins 必须是逗号分隔字符串或字符串数组")
}

// normalizeEmbedOrigins validates each CSP frame-ancestors source and returns a comma-separated string.
func normalizeEmbedOrigins(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "*", nil
	}
	// Accept commas and whitespace as separators; responses always use commas.
	fields := strings.FieldsFunc(raw, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' || r == '\n' || r == '\r' })
	out := make([]string, 0, len(fields))
	hasStar, hasNone := false, false
	for _, field := range fields {
		if field == "" {
			continue
		}
		if field == "*" {
			hasStar = true
			out = append(out, field)
			continue
		}
		if field == "'self'" || field == "'none'" {
			if field == "'none'" {
				hasNone = true
			}
			out = append(out, field)
			continue
		}
		u, err := url.Parse(field)
		if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
			return "", badRequest("invalid_embed_allow_origins", "embedAllowOrigins 包含无效的源: "+field)
		}
		if u.Path != "" && u.Path != "/" {
			return "", badRequest("invalid_embed_allow_origins", "embedAllowOrigins 只能包含源，不能包含路径")
		}
		out = append(out, u.Scheme+"://"+u.Host)
	}
	if len(out) == 0 {
		return "*", nil
	}
	if hasNone && len(out) > 1 {
		return "", badRequest("invalid_embed_allow_origins", "'none' 不能与其他源并列")
	}
	if hasStar {
		return "*", nil
	}
	return strings.Join(dedupeStrings(out), ","), nil
}

type settingsPatch struct {
	Name               *string       `json:"name"`
	Description        *string       `json:"description"`
	Logo               *string       `json:"logo"`
	Registration       *string       `json:"registration"`
	InviteRequired     *bool         `json:"inviteRequired"`
	EmbedInviteEnabled *bool         `json:"embedInviteEnabled"`
	EmbedAllowOrigins  *originsValue `json:"embedAllowOrigins"`
	FeedbackTemplate   *[]string     `json:"feedbackTemplate"`
}

func (p *settingsPatch) validate() error {
	if p.Name != nil {
		v := strings.TrimSpace(*p.Name)
		if v == "" || len([]rune(v)) > 100 {
			return badRequest("invalid_name", "站点名称需为 1-100 个字符")
		}
		*p.Name = v
	}
	if p.Description != nil && len([]rune(*p.Description)) > 2000 {
		return badRequest("invalid_description", "站点描述过长")
	}
	if p.Logo != nil && len(*p.Logo) > 1000 {
		return badRequest("invalid_logo", "Logo 地址过长")
	}
	if p.Registration != nil {
		switch *p.Registration {
		case "open", "invite", "approval", "closed":
		default:
			return badRequest("invalid_registration", "registration 必须是 open、invite、approval 或 closed")
		}
	}
	if p.FeedbackTemplate != nil {
		if len(*p.FeedbackTemplate) > 12 {
			return badRequest("invalid_feedback_template", "反馈模板最多 12 个输入项")
		}
		clean := make([]string, 0, len(*p.FeedbackTemplate))
		for i := range *p.FeedbackTemplate {
			v := strings.TrimSpace((*p.FeedbackTemplate)[i])
			if v == "" || len([]rune(v)) > 40 {
				return badRequest("invalid_feedback_template", "反馈模板输入项需为 1-40 个字符")
			}
			clean = append(clean, v)
		}
		*p.FeedbackTemplate = clean
	}
	return nil
}

func (s *Server) applySettingsPatch(p *principal, patch settingsPatch) (Instance, error) {
	if !p.isAdmin() {
		return Instance{}, forbidden("forbidden", "需要管理员权限")
	}
	if err := patch.validate(); err != nil {
		return Instance{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Instance{}, err
	}
	defer tx.Rollback()
	sets := []string{}
	args := []any{}
	changed := []string{}
	if patch.Name != nil {
		sets, args, changed = append(sets, "name = ?"), append(args, *patch.Name), append(changed, "name")
	}
	if patch.Description != nil {
		sets, args, changed = append(sets, "description = ?"), append(args, *patch.Description), append(changed, "description")
	}
	if patch.Logo != nil {
		sets, args, changed = append(sets, "logo = ?"), append(args, strings.TrimSpace(*patch.Logo)), append(changed, "logo")
	}
	if patch.Registration != nil {
		sets, args, changed = append(sets, "registration = ?"), append(args, *patch.Registration), append(changed, "registration")
	}
	if patch.InviteRequired != nil {
		sets, args, changed = append(sets, "invite_required = ?"), append(args, boolInt(*patch.InviteRequired)), append(changed, "inviteRequired")
	}
	if patch.EmbedInviteEnabled != nil {
		sets, args, changed = append(sets, "embed_invite_enabled = ?"), append(args, boolInt(*patch.EmbedInviteEnabled)), append(changed, "embedInviteEnabled")
	}
	if patch.EmbedAllowOrigins != nil {
		sets, args, changed = append(sets, "embed_allow_origins = ?"), append(args, patch.EmbedAllowOrigins.Value), append(changed, "embedAllowOrigins")
	}
	if patch.FeedbackTemplate != nil {
		encoded, _ := json.Marshal(*patch.FeedbackTemplate)
		sets, args, changed = append(sets, "feedback_template = ?"), append(args, string(encoded)), append(changed, "feedbackTemplate")
	}
	if len(sets) > 0 {
		args = append(args, 1)
		if _, err := tx.Exec(`UPDATE instance_settings SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
			return Instance{}, err
		}
	}
	if err := tx.Commit(); err != nil {
		return Instance{}, err
	}
	if len(changed) > 0 {
		s.addAudit(p.User.ID, "settings.update", "instance", strings.Join(changed, ","))
	}
	return s.loadInstance(s.publicURL)
}

func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}

func (s *Server) handleAdminGetSettings(w http.ResponseWriter, r *http.Request) {
	inst, err := s.loadInstance(s.baseURL(r))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, inst)
}

func (s *Server) handleAdminUpdateSettings(w http.ResponseWriter, r *http.Request) {
	var patch settingsPatch
	if err := decodeJSONBody(w, r, &patch); err != nil {
		var ae *appError
		if errors.As(err, &ae) && ae.Code == "invalid_embed_allow_origins" {
			s.fail(w, r, ae)
			return
		}
		// JSON unmarshal errors produced inside originsValue arrive here as generic decode errors.
		if strings.Contains(strings.ToLower(err.Error()), "embed") {
			s.fail(w, r, badRequest("invalid_embed_allow_origins", "embedAllowOrigins 格式不正确"))
			return
		}
		s.fail(w, r, err)
		return
	}
	inst, err := s.applySettingsPatch(contextPrincipal(r.Context()), patch)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, inst)
}

// loadInstanceForBase is a small no-error fallback used by background code paths.
func (s *Server) loadInstanceOrZero(base string) Instance {
	inst, err := s.loadInstance(base)
	if err != nil {
		return Instance{URL: base, Version: appVersion, Features: []string{}}
	}
	return inst
}

var _ = sql.ErrNoRows
