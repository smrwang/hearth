package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var scopeDescriptions = map[string]string{
	"chat:read":      "读取会话、消息、群与用户",
	"chat:write":     "发送、编辑、删除消息并操作会话",
	"users:read":     "搜索用户",
	"feedback:read":  "查看反馈",
	"feedback:write": "创建反馈、评论与投票",
	"forum:write":    "发帖与回复",
	"projects:read":  "查看项目与任务",
	"projects:write": "创建与修改项目、任务",
	"settings:read":  "读取站点设置",
	"settings:write": "修改站点设置",
	"admin:users":    "管理员用户能力（v1 保留）",
}

var scopeOrder = []string{"chat:read", "chat:write", "users:read", "feedback:read", "feedback:write", "forum:write", "projects:read", "projects:write", "settings:read", "settings:write", "admin:users"}

var toolCatalog = []ToolCatalogItem{
	{"whoami", "", "返回当前 Agent 身份与权限"},
	{"list_conversations", "chat:read", "列出可见会话"},
	{"get_messages", "chat:read", "读取会话消息"},
	{"send_message", "chat:write", "向会话发送消息"},
	{"list_groups", "chat:read", "列出可见群"},
	{"create_group", "chat:write", "创建群"},
	{"add_group_member", "chat:write", "添加群成员"},
	{"list_users", "users:read", "搜索用户"},
	{"list_projects", "projects:read", "列出项目"},
	{"get_project", "projects:read", "查看项目"},
	{"list_project_tasks", "projects:read", "列出项目任务"},
	{"create_project", "projects:write", "创建项目"},
	{"create_task", "projects:write", "创建任务"},
	{"update_task", "projects:write", "更新任务"},
	{"list_feedback", "feedback:read", "列出反馈"},
	{"get_feedback", "feedback:read", "查看反馈"},
	{"create_feedback", "feedback:write", "创建反馈"},
	{"comment_feedback", "feedback:write", "评论反馈"},
	{"create_thread", "forum:write", "发布论坛帖子"},
	{"reply_thread", "forum:write", "回复论坛帖子"},
	{"get_server_settings", "settings:read", "读取站点设置"},
	{"update_server_settings", "settings:write", "修改站点设置"},
}

func (s *Server) agentAccountByID(id int64) (AgentAccount, error) {
	var a AgentAccount
	var ownerID sql.NullInt64
	err := s.db.QueryRow(`SELECT u.id, u.username, u.display_name, u.avatar, u.kind, u.role, u.status, COALESCE(u.email, ''), u.bio, u.created_at,
		COALESCE(ap.description, ''), ap.owner_id, COALESCE(o.display_name, ''), COALESCE(o.username, ''),
		(SELECT COUNT(*) FROM agent_tokens t WHERE t.agent_id = u.id)
		FROM users u LEFT JOIN agent_profiles ap ON ap.user_id = u.id
		LEFT JOIN users o ON o.id = ap.owner_id
		WHERE u.id = ? AND u.kind = 'agent'`, id).
		Scan(&a.ID, &a.Username, &a.DisplayName, &a.Avatar, &a.Kind, &a.Role, &a.Status, &a.Email, &a.Bio, &a.CreatedAt, &a.Description, &ownerID, &a.OwnerName, &a.OwnerUsername, &a.TokenCount)
	if errors.Is(err, sql.ErrNoRows) {
		return a, notFound("agent_not_found", "Agent 不存在")
	}
	if err != nil {
		return a, err
	}
	if ownerID.Valid {
		a.OwnerID = ownerID.Int64
	}
	return a, nil
}

func (s *Server) listAgentAccounts(ownerID int64, all bool) ([]AgentAccount, error) {
	query := `SELECT u.id FROM users u JOIN agent_profiles ap ON ap.user_id = u.id WHERE u.kind = 'agent' AND u.status = 'active'`
	args := []any{}
	if !all {
		query += ` AND ap.owner_id = ?`
		args = append(args, ownerID)
	}
	query += ` ORDER BY u.id`
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	items := make([]AgentAccount, 0, len(ids))
	for _, id := range ids {
		a, err := s.agentAccountByID(id)
		if err != nil {
			return nil, err
		}
		items = append(items, a)
	}
	return items, nil
}

func (s *Server) handleListAgents(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	items, err := s.listAgentAccounts(p.User.ID, p.isAdmin())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func agentUsernameBase(displayName string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(displayName) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '_' || r == '.' || r == '-' {
			b.WriteRune(r)
		} else if b.Len() > 0 {
			b.WriteRune('-')
		}
	}
	base := strings.Trim(b.String(), "-._")
	for len(base) > 24 {
		base = base[:24]
	}
	if len(base) < 3 {
		base = "agent"
	}
	return base
}

func (s *Server) uniqueAgentUsername(base string) (string, error) {
	candidate := base
	for i := 0; i < 50; i++ {
		if i > 0 {
			suffix := "-" + strconv.Itoa(i+1)
			cut := len(base)
			if cut+len(suffix) > 32 {
				cut = 32 - len(suffix)
			}
			candidate = base[:cut] + suffix
		}
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE username = ?`, candidate).Scan(&n); err != nil {
			return "", err
		}
		if n == 0 {
			return candidate, nil
		}
	}
	// Fall back to a random suffix if the readable namespace is exhausted.
	for i := 0; i < 20; i++ {
		suffix, err := randomHex(4)
		if err != nil {
			return "", err
		}
		candidate = base
		if len(candidate) > 32-1-len(suffix) {
			candidate = candidate[:32-1-len(suffix)]
		}
		candidate = candidate + "-" + suffix
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE username = ?`, candidate).Scan(&n); err != nil {
			return "", err
		}
		if n == 0 {
			return candidate, nil
		}
	}
	return "", errors.New("could not generate a unique agent username")
}

func (s *Server) handleCreateAgent(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	if p.User.Kind != "user" {
		s.fail(w, r, forbidden("forbidden", "只有用户账号可以创建 Agent"))
		return
	}
	var ownedCount int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM agent_profiles ap JOIN users u ON u.id = ap.user_id WHERE ap.owner_id = ? AND u.status = 'active'`, p.User.ID).Scan(&ownedCount); err != nil {
		s.fail(w, r, err)
		return
	}
	if ownedCount >= 10 {
		s.fail(w, r, apiError(http.StatusTooManyRequests, "agent_limit_reached", "每个账号最多创建 10 个机器人"))
		return
	}
	var req struct {
		DisplayName string `json:"displayName"`
		Username    string `json:"username"`
		Description string `json:"description"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if req.DisplayName == "" || len([]rune(req.DisplayName)) > 80 {
		s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
		return
	}
	if len([]rune(req.Description)) > 1000 {
		s.fail(w, r, badRequest("invalid_description", "描述过长"))
		return
	}
	username := strings.ToLower(strings.TrimSpace(req.Username))
	if username != "" {
		if !validUsername(username) {
			s.fail(w, r, badRequest("invalid_username", "用户名需为 3-32 位小写字母、数字或 _ . -"))
			return
		}
		u, err := s.userByUsername(username)
		if err == nil && u.ID > 0 {
			s.fail(w, r, conflict("username_taken", "用户名已被使用"))
			return
		}
	} else {
		var err error
		username, err = s.uniqueAgentUsername(agentUsernameBase(req.DisplayName))
		if err != nil {
			s.fail(w, r, err)
			return
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	res, err := tx.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, bio, password_hash, created_at)
		VALUES (?, ?, '', 'agent', 'user', 'active', '', '', ?)`, username, req.DisplayName, now)
	if err != nil {
		s.fail(w, r, uniqueUserError(err))
		return
	}
	id, _ := res.LastInsertId()
	if _, err := tx.Exec(`INSERT INTO agent_profiles(user_id, owner_id, description, created_at) VALUES (?, ?, ?, ?)`, id, p.User.ID, req.Description, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	acct, err := s.agentAccountByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "agent.create", strconv.FormatInt(id, 10), "username="+username)
	writeJSON(w, http.StatusCreated, acct)
}

func (s *Server) handleUpdateAgent(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	acct, err := s.agentAccountByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if acct.OwnerID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有 owner 或管理员可以修改 Agent"))
		return
	}
	var req struct {
		DisplayName *string `json:"displayName"`
		Description *string `json:"description"`
		Avatar      *string `json:"avatar"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if req.DisplayName != nil {
		v := strings.TrimSpace(*req.DisplayName)
		if v == "" || len([]rune(v)) > 80 {
			s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
			return
		}
		if _, err := tx.Exec(`UPDATE users SET display_name = ? WHERE id = ?`, v, id); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Avatar != nil {
		if len(*req.Avatar) > 1000 {
			s.fail(w, r, badRequest("invalid_avatar", "头像地址过长"))
			return
		}
		if _, err := tx.Exec(`UPDATE users SET avatar = ? WHERE id = ?`, strings.TrimSpace(*req.Avatar), id); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Description != nil {
		if len([]rune(*req.Description)) > 1000 {
			s.fail(w, r, badRequest("invalid_description", "描述过长"))
			return
		}
		if _, err := tx.Exec(`UPDATE agent_profiles SET description = ? WHERE user_id = ?`, *req.Description, id); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	acct, err = s.agentAccountByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, acct)
}

func (s *Server) handleDeleteAgent(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	acct, err := s.agentAccountByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if acct.OwnerID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有 owner 或管理员可以删除 Agent"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE users SET status = 'deleted' WHERE id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM agent_tokens WHERE agent_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM agent_profiles WHERE user_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM access_tokens WHERE user_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM refresh_tokens WHERE user_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "agent.delete", strconv.FormatInt(id, 10), "")
	s.addAudit(p.User.ID, "token.revoke", "agent:"+strconv.FormatInt(id, 10), "agent deleted")
	w.WriteHeader(http.StatusNoContent)
}

func scanTokenInfo(sc rowScanner) (TokenInfo, error) {
	var t TokenInfo
	var scopesJSON string
	var lastUsed, expires sql.NullString
	err := sc.Scan(&t.ID, &t.Name, &t.AgentID, &t.AgentName, &scopesJSON, &t.Kind, &lastUsed, &expires, &t.CreatedAt)
	if err != nil {
		return t, err
	}
	t.Scopes = []string{}
	_ = json.Unmarshal([]byte(scopesJSON), &t.Scopes)
	if t.Scopes == nil {
		t.Scopes = []string{}
	}
	if lastUsed.Valid {
		v := lastUsed.String
		t.LastUsedAt = &v
	}
	if expires.Valid {
		v := expires.String
		t.ExpiresAt = &v
	}
	return t, nil
}

func (s *Server) handleCreateAgentToken(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	agentID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	acct, err := s.agentAccountByID(agentID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if acct.OwnerID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有 Agent 的 owner 或管理员可以创建令牌"))
		return
	}
	var req struct {
		Name          string   `json:"name"`
		Scopes        []string `json:"scopes"`
		Kind          string   `json:"kind"`
		ExpiresInDays *int     `json:"expiresInDays"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 80 {
		s.fail(w, r, badRequest("invalid_name", "令牌名称需为 1-80 个字符"))
		return
	}
	if req.Kind == "" {
		req.Kind = "delegated"
	}
	if req.Kind != "delegated" && req.Kind != "standalone" {
		s.fail(w, r, badRequest("invalid_kind", "kind 必须是 delegated 或 standalone"))
		return
	}
	scopes := dedupeStrings(req.Scopes)
	for _, sc := range scopes {
		if _, ok := scopeDescriptions[sc]; !ok {
			s.fail(w, r, badRequest("invalid_scope", "不支持的 scope: "+sc))
			return
		}
		if (sc == "settings:read" || sc == "settings:write" || sc == "admin:users") && !p.isAdmin() {
			s.fail(w, r, forbidden("scope_requires_admin", "只有管理员可以授予 "+sc))
			return
		}
	}
	days := 30
	if req.ExpiresInDays != nil {
		days = *req.ExpiresInDays
	}
	if days < 0 || days > 3650 {
		s.fail(w, r, badRequest("invalid_expires_in_days", "expiresInDays 需在 0-3650 之间"))
		return
	}
	raw, err := randomHex(32)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	token := "hth_" + raw
	scopeJSON, _ := json.Marshal(scopes)
	var expiresAt any
	if days > 0 {
		expiresAt = time.Now().UTC().Add(time.Duration(days) * 24 * time.Hour).Format(time.RFC3339Nano)
	}
	now := nowString()
	res, err := s.db.Exec(`INSERT INTO agent_tokens(agent_id, owner_id, name, token_hash, scopes, kind, expires_at, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, agentID, acct.OwnerID, req.Name, hashToken(token), string(scopeJSON), req.Kind, expiresAt, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	info, err := s.tokenInfoByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "token.create", strconv.FormatInt(id, 10), "agent="+strconv.FormatInt(agentID, 10)+" kind="+req.Kind+" scopes="+strings.Join(scopes, ","))
	writeJSON(w, http.StatusCreated, map[string]any{"token": token, "info": info})
}

func (s *Server) tokenInfoByID(id int64) (TokenInfo, error) {
	return scanTokenInfo(s.db.QueryRow(`SELECT t.id, t.name, t.agent_id, u.display_name, t.scopes, t.kind, t.last_used_at, t.expires_at, t.created_at
		FROM agent_tokens t JOIN users u ON u.id = t.agent_id WHERE t.id = ?`, id))
}

func (s *Server) handleListTokens(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	query := `SELECT t.id, t.name, t.agent_id, u.display_name, t.scopes, t.kind, t.last_used_at, t.expires_at, t.created_at
		FROM agent_tokens t JOIN users u ON u.id = t.agent_id`
	args := []any{}
	if !p.isAdmin() {
		query += ` WHERE t.owner_id = ?`
		args = append(args, p.User.ID)
	}
	query += ` ORDER BY t.id DESC`
	rows, err := s.db.Query(query, args...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rows.Close()
	items := []TokenInfo{}
	for rows.Next() {
		t, err := scanTokenInfo(rows)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, t)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleDeleteToken(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var ownerID int64
	err = s.db.QueryRow(`SELECT owner_id FROM agent_tokens WHERE id = ?`, id).Scan(&ownerID)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("token_not_found", "令牌不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if ownerID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有创建者或管理员可以撤销令牌"))
		return
	}
	if _, err := s.db.Exec(`DELETE FROM agent_tokens WHERE id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "token.revoke", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAgentCatalog(w http.ResponseWriter, r *http.Request) {
	base := s.baseURL(r)
	scopes := make([]ScopeInfo, 0, len(scopeOrder))
	for _, sc := range scopeOrder {
		scopes = append(scopes, ScopeInfo{Scope: sc, Description: scopeDescriptions[sc]})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"name":       "Hearth",
		"version":    s.cfg.Version,
		"scopes":     scopes,
		"mcpUrl":     strings.TrimRight(base, "/") + "/mcp",
		"openapiUrl": strings.TrimRight(base, "/") + "/api/openapi.yaml",
		"tools":      toolCatalog,
	})
}
