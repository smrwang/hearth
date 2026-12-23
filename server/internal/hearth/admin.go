package hearth

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func likePattern(q string) string {
	q = strings.ReplaceAll(q, `\`, `\\`)
	q = strings.ReplaceAll(q, `%`, `\%`)
	q = strings.ReplaceAll(q, `_`, `\_`)
	return "%" + q + "%"
}

func (s *Server) handleSearchUsers(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(q)) > 100 {
		s.fail(w, r, badRequest("invalid_query", "搜索词过长"))
		return
	}
	query := `SELECT ` + userColumns + ` FROM users WHERE kind <> 'system' AND status <> 'deleted'`
	args := []any{}
	if q != "" {
		query += ` AND (username LIKE ? ESCAPE '\' OR display_name LIKE ? ESCAPE '\')`
		pat := likePattern(strings.ToLower(q))
		args = append(args, pat, pat)
	}
	query += ` ORDER BY username LIMIT 200`
	rows, err := s.db.Query(query, args...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rows.Close()
	items := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, u)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleAdminListUsers(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(q)) > 100 {
		s.fail(w, r, badRequest("invalid_query", "搜索词过长"))
		return
	}
	limit, offset, err := queryLimitOffset(r, 100, 200)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	where := `kind <> 'system' AND status <> 'deleted'`
	args := []any{}
	if q != "" {
		where += ` AND (username LIKE ? ESCAPE '\' OR display_name LIKE ? ESCAPE '\')`
		pat := likePattern(strings.ToLower(q))
		args = append(args, pat, pat)
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE `+where, args...).Scan(&total); err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT `+userColumns+` FROM users WHERE `+where+` ORDER BY id LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rows.Close()
	items := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, u)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) handleAdminCreateUser(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"displayName"`
		Password    string `json:"password"`
		Role        string `json:"role"`
		Email       string `json:"email"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Username = strings.ToLower(strings.TrimSpace(req.Username))
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if !validUsername(req.Username) {
		s.fail(w, r, badRequest("invalid_username", "用户名需为 3-32 位小写字母、数字或 _ . -"))
		return
	}
	if req.DisplayName == "" {
		req.DisplayName = req.Username
	}
	if len([]rune(req.DisplayName)) > 80 {
		s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
		return
	}
	if err := validatePassword(req.Password); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Role == "" {
		req.Role = "user"
	}
	switch req.Role {
	case "admin", "moderator", "user", "guest":
	default:
		s.fail(w, r, badRequest("invalid_role", "role 必须是 admin、moderator、user 或 guest"))
		return
	}
	email := normalizeEmail(req.Email)
	if email != "" && !validEmail(email) {
		s.fail(w, r, badRequest("invalid_email", "邮箱格式不正确"))
		return
	}
	if err := s.ensureUserUnique(req.Username, email); err != nil {
		s.fail(w, r, err)
		return
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var emailArg any
	if email != "" {
		emailArg = email
	}
	res, err := s.db.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, email, bio, password_hash, created_at, must_change_password)
		VALUES (?, ?, '', 'user', ?, 'active', ?, '', ?, ?, 1)`, req.Username, req.DisplayName, req.Role, emailArg, string(hash), nowString())
	if err != nil {
		s.fail(w, r, uniqueUserError(err))
		return
	}
	id, _ := res.LastInsertId()
	u, err := s.userByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	u.MustChangePassword = true
	s.addAudit(p.User.ID, "user.create", strconv.FormatInt(id, 10), "username="+req.Username+" role="+req.Role)
	writeJSON(w, http.StatusCreated, u)
}

func (s *Server) handleAdminDeleteUser(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	target, err := s.userByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target.Kind != "user" && target.Kind != "agent" {
		s.fail(w, r, badRequest("invalid_user", "只能注销用户或机器人账号"))
		return
	}
	if target.ID == p.User.ID {
		s.fail(w, r, forbidden("cannot_modify_self", "不能注销自己"))
		return
	}
	if target.Status == "deleted" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if target.Role == "admin" && target.Status == "active" {
		var others int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE kind = 'user' AND role = 'admin' AND status = 'active' AND id <> ?`, target.ID).Scan(&others); err != nil {
			s.fail(w, r, err)
			return
		}
		if others == 0 {
			s.fail(w, r, badRequest("last_admin", "至少需要保留一名启用中的管理员"))
			return
		}
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if target.Kind == "agent" {
		if _, err := tx.Exec(`DELETE FROM agent_tokens WHERE agent_id = ?`, target.ID); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`DELETE FROM agent_profiles WHERE user_id = ?`, target.ID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if _, err := tx.Exec(`UPDATE users SET status = 'deleted' WHERE id = ?`, target.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM access_tokens WHERE user_id = ?`, target.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM refresh_tokens WHERE user_id = ?`, target.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.closeUser(target.ID)
	}
	s.addAudit(p.User.ID, "user.delete", strconv.FormatInt(target.ID, 10), "soft-delete "+target.Kind)
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUpdateUser(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	target, err := s.userByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target.Kind == "system" {
		s.fail(w, r, forbidden("forbidden", "系统账号不可修改"))
		return
	}
	if target.Status == "deleted" {
		s.fail(w, r, forbidden("user_deleted", "已注销用户不可修改"))
		return
	}
	var req struct {
		Role        *string `json:"role"`
		Status      *string `json:"status"`
		DisplayName *string `json:"displayName"`
		Email       *string `json:"email"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	sets := []string{}
	args := []any{}
	changed := []string{}
	newRole, newStatus := target.Role, target.Status
	if req.Role != nil {
		switch *req.Role {
		case "admin", "moderator", "user", "guest":
		default:
			s.fail(w, r, badRequest("invalid_role", "role 必须是 admin、moderator、user 或 guest"))
			return
		}
		newRole = *req.Role
		sets = append(sets, "role = ?")
		args = append(args, newRole)
		changed = append(changed, "role")
	}
	if req.Status != nil {
		if *req.Status != "active" && *req.Status != "disabled" {
			s.fail(w, r, badRequest("invalid_status", "status 必须是 active 或 disabled"))
			return
		}
		newStatus = *req.Status
		sets = append(sets, "status = ?")
		args = append(args, newStatus)
		changed = append(changed, "status")
	}
	if req.DisplayName != nil {
		v := strings.TrimSpace(*req.DisplayName)
		if v == "" || len([]rune(v)) > 80 {
			s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
			return
		}
		sets = append(sets, "display_name = ?")
		args = append(args, v)
		changed = append(changed, "displayName")
	}
	newEmail := normalizeEmail(target.Email)
	if req.Email != nil {
		v := normalizeEmail(*req.Email)
		if v != "" && !validEmail(v) {
			s.fail(w, r, badRequest("invalid_email", "邮箱格式不正确"))
			return
		}
		newEmail = v
		sets = append(sets, "email = ?")
		if v == "" {
			args = append(args, nil)
		} else {
			args = append(args, v)
		}
		changed = append(changed, "email")
	}
	if target.ID == p.User.ID && (newRole != "admin" || newStatus != "active") {
		s.fail(w, r, forbidden("cannot_modify_self", "不能禁用或降级自己"))
		return
	}
	if target.Kind == "user" && target.Role == "admin" && target.Status == "active" && (newRole != "admin" || newStatus != "active") {
		var others int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE kind = 'user' AND role = 'admin' AND status = 'active' AND id <> ?`, target.ID).Scan(&others); err != nil {
			s.fail(w, r, err)
			return
		}
		if others == 0 {
			s.fail(w, r, badRequest("last_admin", "至少需要保留一名启用中的管理员"))
			return
		}
	}
	if req.Email != nil && newEmail != "" {
		var owner int64
		err := s.db.QueryRow(`SELECT id FROM users WHERE email = ? AND id <> ?`, newEmail, target.ID).Scan(&owner)
		if err == nil {
			s.fail(w, r, conflict("email_taken", "邮箱已被使用"))
			return
		}
		if !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
	}
	if len(sets) > 0 {
		args = append(args, target.ID)
		if _, err := s.db.Exec(`UPDATE users SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
			s.fail(w, r, conflict("user_update_failed", "无法更新该用户"))
			return
		}
		if newStatus == "disabled" {
			_, _ = s.db.Exec(`DELETE FROM access_tokens WHERE user_id = ?`, target.ID)
			_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE user_id = ?`, target.ID)
			if s.hub != nil {
				s.hub.closeUser(target.ID)
			}
		}
		s.addAudit(p.User.ID, "user.update", strconv.FormatInt(target.ID, 10), strings.Join(dedupeStrings(changed), ","))
	}
	u, err := s.userByID(target.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handleAdminStats(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var st AdminStats
	countArgs := []struct {
		query string
		dst   *int
	}{
		{`SELECT COUNT(*) FROM users WHERE kind = 'user' AND status <> 'deleted'`, &st.Users},
		{`SELECT COUNT(*) FROM users WHERE kind = 'agent'`, &st.Agents},
		{`SELECT COUNT(*) FROM groups`, &st.Groups},
		{`SELECT COUNT(*) FROM projects`, &st.Projects},
		{`SELECT COUNT(*) FROM feedback`, &st.Feedback},
		{`SELECT COUNT(*) FROM messages WHERE deleted_at IS NULL`, &st.Messages},
	}
	for _, c := range countArgs {
		if err := s.db.QueryRow(c.query).Scan(c.dst); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if s.hub != nil {
		st.Online = s.hub.onlineCount()
	}
	weekAgo := time.Now().UTC().Add(-7 * 24 * time.Hour).Format(time.RFC3339Nano)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM registration_requests WHERE status = 'pending'`).Scan(&st.PendingRegistrations)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE deleted_at IS NULL AND created_at >= ?`, weekAgo).Scan(&st.WeekFeedback)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = 'announcement' AND read = 0`, p.User.ID).Scan(&st.UnreadAnnouncements)
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleAdminAudit(w http.ResponseWriter, r *http.Request) {
	limit, offset, err := queryLimitOffset(r, 100, 200)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM audit_logs`).Scan(&total); err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT id, actor_id, action, target, detail, created_at FROM audit_logs ORDER BY id DESC LIMIT ? OFFSET ?`, limit, offset)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	type rawAudit struct {
		entry   AuditEntry
		actorID sql.NullInt64
	}
	raw := []rawAudit{}
	for rows.Next() {
		var a rawAudit
		var actorID sql.NullInt64
		if err := rows.Scan(&a.entry.ID, &actorID, &a.entry.Action, &a.entry.Target, &a.entry.Detail, &a.entry.CreatedAt); err != nil {
			rows.Close()
			s.fail(w, r, err)
			return
		}
		a.actorID = actorID
		raw = append(raw, a)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.fail(w, r, err)
		return
	}
	rows.Close()
	items := make([]AuditEntry, 0, len(raw))
	for _, a := range raw {
		if a.actorID.Valid {
			if u, err := s.userByID(a.actorID.Int64); err == nil {
				uCopy := u
				a.entry.Actor = &uCopy
			}
		}
		items = append(items, a.entry)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) scanInvite(sc rowScanner) (Invite, error) {
	var inv Invite
	var active int
	var expires sql.NullString
	var note string
	var createdBy sql.NullInt64
	err := sc.Scan(&inv.ID, &inv.Code, &inv.MaxUses, &inv.UsedCount, &expires, &inv.CreatedAt, &active, &note, &createdBy)
	if err != nil {
		return inv, err
	}
	inv.Note = note
	if createdBy.Valid {
		inv.CreatedByID = createdBy.Int64
	}
	inv.Active = active != 0 && inv.UsedCount < inv.MaxUses
	if expires.Valid {
		s := expires.String
		inv.ExpiresAt = &s
		if !parseTime(s).After(time.Now()) {
			inv.Active = false
		}
	}
	return inv, nil
}

func (s *Server) hydrateInviteCreator(inv *Invite) {
	if inv.CreatedByID <= 0 {
		return
	}
	u, err := s.userByID(inv.CreatedByID)
	if err == nil && u.Status != "deleted" {
		inv.CreatedBy = &u
	}
}

func (s *Server) handleAdminListInvites(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT id, code, max_uses, used_count, expires_at, created_at, active, note, created_by FROM invites WHERE auto_embed = 0 ORDER BY id DESC`)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	now := timeNow()
	items := []Invite{}
	expired := []int64{}
	for rows.Next() {
		inv, err := s.scanInvite(rows)
		if err != nil {
			rows.Close()
			s.fail(w, r, err)
			return
		}
		if inv.ExpiresAt != nil && !parseTime(*inv.ExpiresAt).After(now) {
			expired = append(expired, inv.ID)
			continue
		}
		items = append(items, inv)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.fail(w, r, err)
		return
	}
	rows.Close()
	for _, id := range expired {
		_, _ = s.db.Exec(`DELETE FROM invites WHERE id = ? AND auto_embed = 0`, id)
	}
	for i := range items {
		s.hydrateInviteCreator(&items[i])
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleAdminCreateInvite(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		MaxUses        *int   `json:"maxUses"`
		ExpiresInHours *int   `json:"expiresInHours"`
		Note           string `json:"note"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	maxUses := 1
	if req.MaxUses != nil {
		maxUses = *req.MaxUses
	}
	if maxUses < 1 || maxUses > 1000000 {
		s.fail(w, r, badRequest("invalid_max_uses", "maxUses 需为 1-1000000"))
		return
	}
	hours := 72
	if req.ExpiresInHours != nil {
		hours = *req.ExpiresInHours
	}
	if hours < 0 || hours > 24*365*10 {
		s.fail(w, r, badRequest("invalid_expires_in_hours", "expiresInHours 无效"))
		return
	}
	note := strings.TrimSpace(req.Note)
	if len([]rune(note)) > 200 {
		s.fail(w, r, badRequest("invalid_note", "邀请码用途最多 200 个字符"))
		return
	}
	var expiresAt any
	if hours > 0 {
		expiresAt = time.Now().UTC().Add(time.Duration(hours) * time.Hour).Format(time.RFC3339Nano)
	}
	var id int64
	for attempt := 0; attempt < 5; attempt++ {
		code, err := randomInviteCode(10)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		res, err := s.db.Exec(`INSERT INTO invites(code, max_uses, used_count, expires_at, created_at, active, created_by, auto_embed, note) VALUES (?, ?, 0, ?, ?, 1, ?, 0, ?)`,
			code, maxUses, expiresAt, nowString(), p.User.ID, note)
		if err == nil {
			id, _ = res.LastInsertId()
			break
		}
		if !strings.Contains(strings.ToLower(err.Error()), "unique") {
			s.fail(w, r, err)
			return
		}
	}
	if id == 0 {
		s.fail(w, r, errors.New("could not generate a unique invite code"))
		return
	}
	inv, err := s.scanInvite(s.db.QueryRow(`SELECT id, code, max_uses, used_count, expires_at, created_at, active, note, created_by FROM invites WHERE id = ?`, id))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "invite.create", strconv.FormatInt(id, 10), "maxUses="+strconv.Itoa(maxUses)+"; note="+note)
	writeJSON(w, http.StatusCreated, inv)
}

func (s *Server) handleAdminDeleteInvite(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	res, err := s.db.Exec(`DELETE FROM invites WHERE id = ? AND auto_embed = 0`, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		s.fail(w, r, notFound("invite_not_found", "邀请码不存在"))
		return
	}
	s.addAudit(p.User.ID, "invite.delete", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminRegistrationRequests(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(`SELECT id, username, COALESCE(email, ''), display_name, status, created_at FROM registration_requests
		ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, id DESC`)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rows.Close()
	items := []RegistrationRequest{}
	for rows.Next() {
		var req RegistrationRequest
		if err := rows.Scan(&req.ID, &req.Username, &req.Email, &req.DisplayName, &req.Status, &req.CreatedAt); err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, req)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) consumeInviteByIDTx(tx *sql.Tx, id int64) error {
	var active, maxUses, used int
	var expires sql.NullString
	err := tx.QueryRow(`SELECT active, max_uses, used_count, expires_at FROM invites WHERE id = ?`, id).Scan(&active, &maxUses, &used, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return forbidden("invite_invalid", "邀请码无效或已过期")
	}
	if err != nil {
		return err
	}
	if active == 0 || used >= maxUses || (expires.Valid && expires.String != "" && !parseTime(expires.String).After(time.Now())) {
		return forbidden("invite_invalid", "邀请码无效或已过期")
	}
	res, err := tx.Exec(`UPDATE invites SET used_count = used_count + 1, active = CASE WHEN used_count + 1 >= max_uses THEN 0 ELSE active END
		WHERE id = ? AND active = 1 AND used_count < max_uses`, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return forbidden("invite_invalid", "邀请码无效或已过期")
	}
	return nil
}

func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		return badRequest("invalid_json", "读取请求体失败")
	}
	if len(bytes.TrimSpace(body)) == 0 {
		return nil
	}
	if err := json.Unmarshal(body, dst); err != nil {
		var ae *appError
		if errors.As(err, &ae) {
			return ae
		}
		return badRequest("invalid_json", "请求体不是有效的 JSON")
	}
	return nil
}

func (s *Server) handleAdminApproveRegistration(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	if err := decodeOptionalJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Role == "" {
		req.Role = "user"
	}
	if req.Role != "user" && req.Role != "admin" {
		s.fail(w, r, badRequest("invalid_role", "role 只能是 user 或 admin"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	var username, displayName, passwordHash, status string
	var email sql.NullString
	var inviteID sql.NullInt64
	err = tx.QueryRow(`SELECT username, email, display_name, password_hash, invite_id, status FROM registration_requests WHERE id = ?`, id).
		Scan(&username, &email, &displayName, &passwordHash, &inviteID, &status)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("request_not_found", "注册申请不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if status != "pending" {
		s.fail(w, r, conflict("request_not_pending", "该注册申请已处理"))
		return
	}
	var existing int64
	if err := tx.QueryRow(`SELECT id FROM users WHERE username = ?`, username).Scan(&existing); err == nil {
		s.fail(w, r, conflict("username_taken", "用户名已被使用"))
		return
	} else if !errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, err)
		return
	}
	if email.Valid && email.String != "" {
		if err := tx.QueryRow(`SELECT id FROM users WHERE email = ?`, email.String).Scan(&existing); err == nil {
			s.fail(w, r, conflict("email_taken", "邮箱已被使用"))
			return
		} else if !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
	}
	if inviteID.Valid {
		if err := s.consumeInviteByIDTx(tx, inviteID.Int64); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	var emailArg any
	if email.Valid && email.String != "" {
		emailArg = email.String
	}
	res, err := tx.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, email, bio, password_hash, created_at)
		VALUES (?, ?, '', 'user', ?, 'active', ?, '', ?, ?)`, username, displayName, req.Role, emailArg, passwordHash, nowString())
	if err != nil {
		s.fail(w, r, uniqueUserError(err))
		return
	}
	userID, _ := res.LastInsertId()
	if _, err := tx.Exec(`UPDATE registration_requests SET status = 'approved', decided_at = ? WHERE id = ?`, nowString(), id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	u, err := s.userByID(userID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "registration.approve", strconv.FormatInt(id, 10), "role="+req.Role)
	writeJSON(w, http.StatusCreated, map[string]any{"user": u})
}

func (s *Server) handleAdminRejectRegistration(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	var status string
	err = tx.QueryRow(`SELECT status FROM registration_requests WHERE id = ?`, id).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("request_not_found", "注册申请不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if status != "pending" {
		s.fail(w, r, conflict("request_not_pending", "该注册申请已处理"))
		return
	}
	if _, err := tx.Exec(`UPDATE registration_requests SET status = 'rejected', decided_at = ? WHERE id = ?`, nowString(), id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "registration.reject", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminCreateAnnouncement(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Title      string `json:"title"`
		Body       string `json:"body"`
		Pinned     bool   `json:"pinned"`
		ShowBanner bool   `json:"showBanner"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || len([]rune(req.Title)) > 200 {
		s.fail(w, r, badRequest("invalid_title", "标题需为 1-200 个字符"))
		return
	}
	if strings.TrimSpace(req.Body) == "" || len([]rune(req.Body)) > 20000 {
		s.fail(w, r, badRequest("invalid_body", "正文需为 1-20000 个字符"))
		return
	}
	res, err := s.db.Exec(`INSERT INTO announcements(title, body, author_id, pinned, show_banner, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		req.Title, req.Body, p.User.ID, boolInt(req.Pinned), boolInt(req.ShowBanner), nowString())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	a, err := s.announcementByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "announcement.create", strconv.FormatInt(id, 10), "")
	// Best-effort notification to users who left the announcements preference enabled.
	rows, err := s.db.Query(`SELECT id FROM users WHERE kind != 'system' AND status = 'active'`)
	if err == nil {
		ids := []int64{}
		for rows.Next() {
			var uid int64
			if rows.Scan(&uid) == nil && uid != p.User.ID {
				ids = append(ids, uid)
			}
		}
		rows.Close()
		for _, uid := range ids {
			if _, err := s.notifyUser(uid, "announcement", "新公告："+a.Title, truncateRunes(a.Body, 180), &p.User.ID, "/notifications?tab=announcements"); err != nil {
				s.logger.Printf("announcement notification failed: %v", err)
			}
		}
	}
	writeJSON(w, http.StatusCreated, a)
}

func (s *Server) handleAdminDeleteAnnouncement(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	res, err := s.db.Exec(`DELETE FROM announcements WHERE id = ?`, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		s.fail(w, r, notFound("announcement_not_found", "公告不存在"))
		return
	}
	s.addAudit(p.User.ID, "announcement.delete", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

var releasePlatforms = map[string]bool{"web": true, "windows": true, "linux": true, "android": true, "harmonyos": true, "server": true, "source": true}

// notifyReleasePublished fans a release out to every active human account in
// small transactions so a large instance does not hold a long write lock.
func (s *Server) notifyReleasePublished(actorID int64, rel Release) {
	rows, err := s.db.Query(`SELECT id FROM users WHERE kind = 'user' AND status = 'active' ORDER BY id`)
	if err != nil {
		s.logger.Printf("release notification: list users: %v", err)
		return
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	_ = rows.Close()
	title := "新版本发布：" + rel.Version
	body := truncateRunes(strings.TrimSpace(rel.Notes), 180)
	if body == "" {
		body = "查看更新说明与下载。"
	}
	type sentNotification struct{ userID, id int64 }
	sent := []sentNotification{}
	const batchSize = 200
	for start := 0; start < len(ids); start += batchSize {
		end := start + batchSize
		if end > len(ids) {
			end = len(ids)
		}
		tx, err := s.db.Begin()
		if err != nil {
			s.logger.Printf("release notification: begin batch: %v", err)
			return
		}
		stmt, err := tx.Prepare(`INSERT INTO notifications(user_id, type, title, body, actor_id, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`)
		if err != nil {
			_ = tx.Rollback()
			s.logger.Printf("release notification: prepare: %v", err)
			return
		}
		now := nowString()
		for _, uid := range ids[start:end] {
			res, err := stmt.Exec(uid, "release", title, body, actorID, "/notifications?tab=releases", now)
			if err != nil {
				_ = stmt.Close()
				_ = tx.Rollback()
				s.logger.Printf("release notification: insert: %v", err)
				return
			}
			nid, _ := res.LastInsertId()
			sent = append(sent, sentNotification{userID: uid, id: nid})
		}
		_ = stmt.Close()
		if err := tx.Commit(); err != nil {
			s.logger.Printf("release notification: commit: %v", err)
			return
		}
	}
	if s.hub == nil {
		return
	}
	for _, item := range sent {
		n, err := s.notificationByID(item.userID, item.id)
		if err != nil {
			continue
		}
		s.hub.broadcastToUsers([]int64{item.userID}, "notification.created", n)
	}
}

func (s *Server) handleAdminCreateRelease(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Version string         `json:"version"`
		Notes   string         `json:"notes"`
		Assets  []ReleaseAsset `json:"assets"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Version = strings.TrimSpace(req.Version)
	if req.Version == "" || len([]rune(req.Version)) > 50 {
		s.fail(w, r, badRequest("invalid_version", "版本号需为 1-50 个字符"))
		return
	}
	if len([]rune(req.Notes)) > 20000 {
		s.fail(w, r, badRequest("invalid_notes", "更新说明过长"))
		return
	}
	if req.Assets == nil {
		req.Assets = []ReleaseAsset{}
	}
	if len(req.Assets) > 50 {
		s.fail(w, r, badRequest("too_many_assets", "下载资产过多"))
		return
	}
	for i := range req.Assets {
		a := &req.Assets[i]
		if !releasePlatforms[a.Platform] {
			s.fail(w, r, badRequest("invalid_platform", "不支持的发布平台"))
			return
		}
		a.URL = strings.TrimSpace(a.URL)
		if a.URL == "" || len(a.URL) > 1000 || strings.ContainsAny(a.URL, "\r\n") {
			s.fail(w, r, badRequest("invalid_url", "资产 URL 无效"))
			return
		}
		if a.Size != nil && *a.Size < 0 {
			s.fail(w, r, badRequest("invalid_size", "资产大小无效"))
			return
		}
		if len(a.SHA256) > 128 {
			s.fail(w, r, badRequest("invalid_sha256", "sha256 过长"))
			return
		}
	}
	assetsJSON, err := json.Marshal(req.Assets)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	res, err := s.db.Exec(`INSERT INTO releases(version, notes, assets, created_by, created_at) VALUES (?, ?, ?, ?, ?)`,
		req.Version, req.Notes, string(assetsJSON), p.User.ID, nowString())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	rel, err := s.releaseByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "release.create", strconv.FormatInt(id, 10), req.Version)
	s.notifyReleasePublished(p.User.ID, rel)
	writeJSON(w, http.StatusCreated, rel)
}

func (s *Server) handleAdminDeleteRelease(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	res, err := s.db.Exec(`DELETE FROM releases WHERE id = ?`, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		s.fail(w, r, notFound("release_not_found", "版本不存在"))
		return
	}
	s.addAudit(p.User.ID, "release.delete", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminBackup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	tmp, err := os.CreateTemp("", "hearth-backup-*.db")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	name := tmp.Name()
	_ = tmp.Close()
	_ = os.Remove(name)
	defer os.Remove(name)
	if _, err := s.db.Exec(`VACUUM INTO ?`, name); err != nil {
		s.fail(w, r, err)
		return
	}
	f, err := os.Open(name)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer f.Close()
	s.addAudit(p.senderID(), "admin.backup", "database", "download")
	filename := "hearth-backup-" + time.Now().UTC().Format("20060102-150405") + ".db"
	w.Header().Set("Content-Type", "application/vnd.sqlite3")
	w.Header().Set("Content-Disposition", contentDisposition("attachment", filename))
	w.Header().Set("Cache-Control", "no-store")
	http.ServeContent(w, r, "", time.Time{}, f)
}
