package hearth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const (
	accessTokenTTL  = 7 * 24 * time.Hour
	refreshTokenTTL = 30 * 24 * time.Hour
)

type sqlExecer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

func randomHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func hashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}

func randomInviteCode(length int) (string, error) {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, length)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	out := make([]byte, length)
	for i := range b {
		out[i] = alphabet[int(b[i])%len(alphabet)]
	}
	return string(out), nil
}

func issueSession(exec sqlExecer, userID int64) (string, string, error) {
	accessRaw, err := randomHex(32)
	if err != nil {
		return "", "", err
	}
	refreshRaw, err := randomHex(32)
	if err != nil {
		return "", "", err
	}
	access := "hsa_" + accessRaw
	refresh := "hsr_" + refreshRaw
	now := time.Now().UTC()
	if _, err := exec.Exec(`INSERT INTO access_tokens(user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
		userID, hashToken(access), now.Add(accessTokenTTL).Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		return "", "", err
	}
	if _, err := exec.Exec(`INSERT INTO refresh_tokens(user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`,
		userID, hashToken(refresh), now.Add(refreshTokenTTL).Format(time.RFC3339Nano), now.Format(time.RFC3339Nano)); err != nil {
		return "", "", err
	}
	return access, refresh, nil
}

// authenticateToken resolves either a human access token or an agent token.
func (s *Server) authenticateToken(token string) (*principal, error) {
	token = strings.TrimSpace(token)
	switch {
	case strings.HasPrefix(token, "hsa_"):
		var tokenID, userID int64
		var expiresAt string
		err := s.db.QueryRow(`SELECT id, user_id, expires_at FROM access_tokens WHERE token_hash = ?`, hashToken(token)).Scan(&tokenID, &userID, &expiresAt)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "登录已失效")
		}
		if err != nil {
			return nil, err
		}
		if !parseTime(expiresAt).After(time.Now()) {
			_, _ = s.db.Exec(`DELETE FROM access_tokens WHERE id = ?`, tokenID)
			return nil, apiError(http.StatusUnauthorized, "token_expired", "登录已过期")
		}
		u, err := s.userByID(userID)
		if err != nil {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "登录已失效")
		}
		if u.Kind == "system" || u.Kind == "agent" || u.PasswordHashUnavailable() {
			// Human sessions are only issued to normal accounts. No-op branch kept explicit.
		}
		if u.Kind != "user" {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "登录已失效")
		}
		if u.Status != "active" {
			return nil, forbidden("account_disabled", "账号已禁用")
		}
		return &principal{User: u, Kind: "human", TokenID: tokenID, Scopes: map[string]bool{}}, nil
	case strings.HasPrefix(token, "hth_"):
		var tokenID, agentID, ownerID int64
		var scopesJSON, kind string
		var expiresAt sql.NullString
		err := s.db.QueryRow(`SELECT id, agent_id, owner_id, scopes, kind, expires_at FROM agent_tokens WHERE token_hash = ?`, hashToken(token)).
			Scan(&tokenID, &agentID, &ownerID, &scopesJSON, &kind, &expiresAt)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "令牌无效")
		}
		if err != nil {
			return nil, err
		}
		if expiresAt.Valid && expiresAt.String != "" && !parseTime(expiresAt.String).After(time.Now()) {
			return nil, apiError(http.StatusUnauthorized, "token_expired", "令牌已过期")
		}
		agent, err := s.userByID(agentID)
		if err != nil || agent.Kind != "agent" {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "令牌无效")
		}
		if agent.Status != "active" {
			return nil, forbidden("account_disabled", "Agent 账号已禁用")
		}
		owner, err := s.userByID(ownerID)
		if err != nil || owner.Status != "active" {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "令牌授权人不可用")
		}
		scopes := map[string]bool{}
		var list []string
		if err := json.Unmarshal([]byte(scopesJSON), &list); err != nil {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "令牌无效")
		}
		for _, sc := range list {
			scopes[sc] = true
		}
		p := &principal{Agent: &agent, TokenID: tokenID, Scopes: scopes, Kind: kind}
		if kind == "delegated" {
			p.User = owner
			p.OnBehalf = &owner
		} else if kind == "standalone" {
			p.User = agent
		} else {
			return nil, apiError(http.StatusUnauthorized, "invalid_token", "令牌无效")
		}
		_, _ = s.db.Exec(`UPDATE agent_tokens SET last_used_at = ? WHERE id = ?`, nowString(), tokenID)
		return p, nil
	default:
		return nil, apiError(http.StatusUnauthorized, "invalid_token", "无效的认证令牌")
	}
}

// PasswordHashUnavailable is a tiny helper kept on User so auth.go never needs extra fields.
func (u User) PasswordHashUnavailable() bool { return false }

func bearerToken(r *http.Request) (string, bool) {
	raw := strings.TrimSpace(r.Header.Get("Authorization"))
	if raw == "" {
		return "", false
	}
	parts := strings.Fields(raw)
	if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") || parts[1] == "" {
		return "", false
	}
	return parts[1], true
}

func (s *Server) authenticateRequest(r *http.Request) (*principal, error) {
	token, ok := bearerToken(r)
	if !ok {
		return nil, apiError(http.StatusUnauthorized, "unauthorized", "需要登录")
	}
	return s.authenticateToken(token)
}

func (s *Server) requireAuth(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p, err := s.authenticateRequest(r)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), principalKey{}, p)))
	}
}

func (s *Server) requireHuman(h http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		if contextPrincipal(r.Context()).Kind != "human" {
			s.fail(w, r, forbidden("human_token_required", "该接口需要人类账号的访问令牌"))
			return
		}
		h(w, r)
	})
}

func (s *Server) requireScope(scopes []string, h http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		p := contextPrincipal(r.Context())
		if p.Kind != "human" {
			for _, scope := range scopes {
				if !p.hasScope(scope) {
					s.fail(w, r, forbidden("missing_scope", "forbidden: missing scope "+scope))
					return
				}
			}
		}
		h(w, r)
	})
}

func (s *Server) requireAdmin(scopes []string, h http.HandlerFunc) http.HandlerFunc {
	return s.requireScope(scopes, func(w http.ResponseWriter, r *http.Request) {
		if !contextPrincipal(r.Context()).isAdmin() {
			s.fail(w, r, forbidden("forbidden", "需要管理员权限"))
			return
		}
		h(w, r)
	})
}

// requireHumanStaff is requireStaff plus a human-token requirement, used by
// the developer console endpoints.
func (s *Server) requireHumanStaff(scopes []string, h http.HandlerFunc) http.HandlerFunc {
	return s.requireScope(scopes, func(w http.ResponseWriter, r *http.Request) {
		p := contextPrincipal(r.Context())
		if p.Kind != "human" {
			s.fail(w, r, forbidden("human_token_required", "该接口需要人类账号的访问令牌"))
			return
		}
		if !p.isStaff() {
			s.fail(w, r, forbidden("forbidden", "需要管理员权限"))
			return
		}
		h(w, r)
	})
}

// requireStaff allows platform admins and moderators. Raw agent tokens keep
// using the scope check only, so existing automation keeps working.
func (s *Server) requireStaff(scopes []string, h http.HandlerFunc) http.HandlerFunc {
	return s.requireScope(scopes, func(w http.ResponseWriter, r *http.Request) {
		p := contextPrincipal(r.Context())
		if p.Kind == "human" && !p.isStaff() {
			s.fail(w, r, forbidden("forbidden", "需要管理员权限"))
			return
		}
		h(w, r)
	})
}

// ---------- request bodies ----------

type registerRequest struct {
	Username    string `json:"username"`
	Email       string `json:"email"`
	EmailCode   string `json:"emailCode"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
	InviteCode  string `json:"inviteCode"`
}

func validatePassword(password string) error {
	if len(password) < 8 {
		return badRequest("invalid_password", "密码至少 8 位")
	}
	if len(password) > 72 {
		return badRequest("invalid_password", "密码不能超过 72 字节")
	}
	return nil
}

func normalizeUsername(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !s.limiter.Allow("register:" + clientIP(r)) {
		w.Header().Set("Retry-After", "1")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "注册请求过于频繁，请稍后再试"))
		return
	}
	var req registerRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Username = normalizeUsername(req.Username)
	req.Email = normalizeEmail(req.Email)
	req.EmailCode = strings.TrimSpace(req.EmailCode)
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	req.InviteCode = strings.TrimSpace(req.InviteCode)
	if req.Email != "" && !validEmail(req.Email) {
		s.fail(w, r, badRequest("invalid_email", "邮箱格式不正确"))
		return
	}
	if err := validatePassword(req.Password); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.DisplayName == "" || len([]rune(req.DisplayName)) > 80 {
		s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
		return
	}

	inst, err := s.loadInstance("")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if inst.Registration == "closed" {
		s.fail(w, r, forbidden("registration_closed", "当前服务器已关闭注册"))
		return
	}

	// A valid invite is trusted: it bypasses the optional-email-verification
	// requirement and may auto-generate a username when the client omits one.
	var inviteID sql.NullInt64
	if req.InviteCode != "" {
		id, ok, err := s.inviteAvailable(s.db, req.InviteCode)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if !ok {
			s.fail(w, r, forbidden("invite_invalid", "邀请码无效或已过期"))
			return
		}
		inviteID = sql.NullInt64{Int64: id, Valid: true}
	}
	inviteNeeded := inst.Registration == "invite" || inst.InviteRequired
	if inviteNeeded && !inviteID.Valid {
		s.fail(w, r, forbidden("invite_required", "需要邀请码"))
		return
	}
	if req.Username == "" {
		if !inviteID.Valid {
			s.fail(w, r, badRequest("invalid_username", "用户名需为 3-32 位小写字母、数字、点、下划线或连字符"))
			return
		}
		req.Username, err = s.uniqueGeneratedUsername()
		if err != nil {
			s.fail(w, r, err)
			return
		}
	} else if !validUsername(req.Username) {
		s.fail(w, r, badRequest("invalid_username", "用户名需为 3-32 位小写字母、数字、点、下划线或连字符"))
		return
	}

	emailRequired := inst.EmailRequired && !inviteID.Valid
	if emailRequired && !s.mailEnabled() {
		s.fail(w, r, apiError(http.StatusServiceUnavailable, "email_unavailable", "管理员已开启邮箱验证，但邮箱发信服务当前不可用，请稍后重试"))
		return
	}
	if emailRequired && req.Email == "" {
		s.fail(w, r, badRequest("email_required", "请填写邮箱并完成邮箱验证"))
		return
	}
	if emailRequired && req.EmailCode == "" {
		s.fail(w, r, badRequest("email_code_required", "请输入邮箱验证码"))
		return
	}

	// Check conflicts against accounts and pending approval requests.
	if err := s.ensureUserUnique(req.Username, req.Email); err != nil {
		s.fail(w, r, err)
		return
	}
	if inst.Registration == "approval" {
		if exists, err := s.pendingRequestExists(req.Username, req.Email); err != nil {
			s.fail(w, r, err)
			return
		} else if exists {
			s.fail(w, r, conflict("request_pending", "该用户名或邮箱已有待审核申请"))
			return
		}
	}

	if emailRequired {
		if err := s.consumeEmailCode(req.Email, emailPurposeRegister, req.EmailCode); err != nil {
			s.fail(w, r, err)
			return
		}
	}

	hash, err := bcrypt.GenerateFromPassword([]byte(req.Password), bcrypt.DefaultCost)
	if err != nil {
		s.fail(w, r, err)
		return
	}

	if inst.Registration == "approval" {
		var email any
		if req.Email != "" {
			email = req.Email
		}
		var inv any
		if inviteID.Valid {
			inv = inviteID.Int64
		}
		_, err = s.db.Exec(`INSERT INTO registration_requests(username, email, display_name, password_hash, invite_id, status, created_at)
			VALUES (?, ?, ?, ?, ?, 'pending', ?)`, req.Username, email, req.DisplayName, string(hash), inv, nowString())
		if err != nil {
			s.fail(w, r, err)
			return
		}
		writeJSON(w, http.StatusAccepted, map[string]any{"pending": true, "message": "注册申请已提交，请等待管理员审核"})
		return
	}

	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if req.InviteCode != "" {
		if err := consumeInviteTx(tx, req.InviteCode); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	var email any
	if req.Email != "" {
		email = req.Email
	}
	res, err := tx.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, email, bio, password_hash, created_at)
		VALUES (?, ?, '', 'user', 'user', 'active', ?, '', ?, ?)`, req.Username, req.DisplayName, email, string(hash), nowString())
	if err != nil {
		s.fail(w, r, uniqueUserError(err))
		return
	}
	userID, _ := res.LastInsertId()
	access, refresh, err := issueSession(tx, userID)
	if err != nil {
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
	writeJSON(w, http.StatusCreated, map[string]any{"accessToken": access, "refreshToken": refresh, "user": u})
}

func (s *Server) uniqueGeneratedUsername() (string, error) {
	for attempt := 0; attempt < 20; attempt++ {
		suffix, err := randomInviteCode(4)
		if err != nil {
			return "", err
		}
		candidate := "user_" + strings.ToLower(suffix)
		var n int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE username = ?`, candidate).Scan(&n); err != nil {
			return "", err
		}
		if n == 0 {
			return candidate, nil
		}
	}
	return "", errors.New("could not generate a unique username")
}

func uniqueUserError(err error) error {
	msg := strings.ToLower(err.Error())
	if strings.Contains(msg, "unique") && strings.Contains(msg, "email") {
		return conflict("email_taken", "邮箱已被使用")
	}
	if strings.Contains(msg, "unique") && strings.Contains(msg, "username") {
		return conflict("username_taken", "用户名已被使用")
	}
	return err
}

func (s *Server) ensureUserUnique(username, email string) error {
	var id int64
	err := s.db.QueryRow(`SELECT id FROM users WHERE username = ?`, username).Scan(&id)
	if err == nil {
		return conflict("username_taken", "用户名已被使用")
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	if email != "" {
		err = s.db.QueryRow(`SELECT id FROM users WHERE email = ?`, email).Scan(&id)
		if err == nil {
			return conflict("email_taken", "邮箱已被使用")
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return err
		}
	}
	return nil
}

func (s *Server) pendingRequestExists(username, email string) (bool, error) {
	var id int64
	if email != "" {
		err := s.db.QueryRow(`SELECT id FROM registration_requests WHERE status = 'pending' AND (username = ? OR email = ?) LIMIT 1`, username, email).Scan(&id)
		if err == nil {
			return true, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return false, err
		}
		return false, nil
	}
	err := s.db.QueryRow(`SELECT id FROM registration_requests WHERE status = 'pending' AND username = ? LIMIT 1`, username).Scan(&id)
	if err == nil {
		return true, nil
	}
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return false, err
}

func (s *Server) inviteAvailable(q interface {
	QueryRow(query string, args ...any) *sql.Row
}, code string) (int64, bool, error) {
	var id int64
	var maxUses, used int
	var active int
	var expiresAt sql.NullString
	err := q.QueryRow(`SELECT id, max_uses, used_count, active, expires_at FROM invites WHERE code = ?`, code).Scan(&id, &maxUses, &used, &active, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, nil
	}
	if err != nil {
		return 0, false, err
	}
	if active == 0 || used >= maxUses {
		return 0, false, nil
	}
	if expiresAt.Valid && expiresAt.String != "" && !parseTime(expiresAt.String).After(time.Now()) {
		return 0, false, nil
	}
	return id, true, nil
}

func consumeInviteTx(tx *sql.Tx, code string) error {
	var id, maxUses, used, active int
	var expiresAt sql.NullString
	err := tx.QueryRow(`SELECT id, max_uses, used_count, active, expires_at FROM invites WHERE code = ?`, code).Scan(&id, &maxUses, &used, &active, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return forbidden("invite_invalid", "邀请码无效或已过期")
	}
	if err != nil {
		return err
	}
	if active == 0 || used >= maxUses || (expiresAt.Valid && expiresAt.String != "" && !parseTime(expiresAt.String).After(time.Now())) {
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

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !s.limiter.Allow("login:" + clientIP(r)) {
		w.Header().Set("Retry-After", "1")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "登录请求过于频繁，请稍后再试"))
		return
	}
	var req struct {
		Login    string `json:"login"`
		Password string `json:"password"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	login := strings.ToLower(strings.TrimSpace(req.Login))
	if login == "" || req.Password == "" {
		s.fail(w, r, badRequest("invalid_credentials", "请输入账号和密码"))
		return
	}
	if !s.authLimiter.Allow("login:" + clientIP(r) + ":" + login) {
		w.Header().Set("Retry-After", "60")
		s.fail(w, r, apiError(http.StatusTooManyRequests, "rate_limited", "登录尝试过于频繁，请稍后再试"))
		return
	}
	var u User
	var hash string
	var mustChange int
	err := s.db.QueryRow(`SELECT `+userColumns+`, password_hash, must_change_password FROM users WHERE username = ? OR email = ?`, login, login).
		Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Kind, &u.Role, &u.Status, &u.Email, &u.Bio, &u.CreatedAt, &hash, &mustChange)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_credentials", "账号或密码错误"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if u.Status != "active" {
		s.fail(w, r, forbidden("account_disabled", "账号已禁用"))
		return
	}
	if u.Kind != "user" || hash == "" || bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.Password)) != nil {
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_credentials", "账号或密码错误"))
		return
	}
	u.MustChangePassword = mustChange != 0
	access, refresh, err := issueSession(s.db, u.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"accessToken": access, "refreshToken": refresh, "user": u, "mustChangePassword": u.MustChangePassword})
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if !strings.HasPrefix(req.RefreshToken, "hsr_") {
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_refresh_token", "刷新令牌无效"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	var id, userID int64
	var expiresAt string
	err = tx.QueryRow(`SELECT id, user_id, expires_at FROM refresh_tokens WHERE token_hash = ?`, hashToken(req.RefreshToken)).Scan(&id, &userID, &expiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_refresh_token", "刷新令牌无效或已轮换"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !parseTime(expiresAt).After(time.Now()) {
		_, _ = tx.Exec(`DELETE FROM refresh_tokens WHERE id = ?`, id)
		_ = tx.Commit()
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_refresh_token", "刷新令牌已过期"))
		return
	}
	u, err := scanUser(tx.QueryRow(`SELECT `+userColumns+` FROM users WHERE id = ?`, userID))
	if err != nil {
		s.fail(w, r, apiError(http.StatusUnauthorized, "invalid_refresh_token", "用户不存在"))
		return
	}
	if u.Kind != "user" || u.Status != "active" {
		s.fail(w, r, forbidden("account_disabled", "账号已禁用"))
		return
	}
	if _, err := tx.Exec(`DELETE FROM refresh_tokens WHERE id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	access, refresh, err := issueSession(tx, userID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"accessToken": access, "refreshToken": refresh})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	body, _ := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if len(strings.TrimSpace(string(body))) > 0 {
		if err := json.Unmarshal(body, &req); err != nil {
			s.fail(w, r, badRequest("invalid_json", "请求体不是有效的 JSON"))
			return
		}
	}
	userIDs := []int64{}
	if req.RefreshToken != "" {
		var uid int64
		if err := s.db.QueryRow(`SELECT user_id FROM refresh_tokens WHERE token_hash = ?`, hashToken(req.RefreshToken)).Scan(&uid); err == nil {
			userIDs = append(userIDs, uid)
		}
		_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE token_hash = ?`, hashToken(req.RefreshToken))
	}
	bearer, hasBearer := bearerToken(r)
	if hasBearer {
		if p, err := s.authenticateToken(bearer); err == nil {
			userIDs = append(userIDs, p.User.ID)
		}
		switch {
		case strings.HasPrefix(bearer, "hsa_"):
			_, _ = s.db.Exec(`DELETE FROM access_tokens WHERE token_hash = ?`, hashToken(bearer))
		case strings.HasPrefix(bearer, "hth_"):
			_, _ = s.db.Exec(`DELETE FROM agent_tokens WHERE token_hash = ?`, hashToken(bearer))
		}
	}
	if req.RefreshToken == "" && !hasBearer {
		s.fail(w, r, apiError(http.StatusUnauthorized, "unauthorized", "需要登录"))
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	u := contextPrincipal(r.Context()).User
	if mustChange, err := s.userMustChangePassword(u.ID); err == nil {
		u.MustChangePassword = mustChange
	}
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handleUpdateMe(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		DisplayName *string `json:"displayName"`
		Bio         *string `json:"bio"`
		Avatar      *string `json:"avatar"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	sets := []string{}
	args := []any{}
	if req.DisplayName != nil {
		v := strings.TrimSpace(*req.DisplayName)
		if v == "" || len([]rune(v)) > 80 {
			s.fail(w, r, badRequest("invalid_display_name", "显示名称需为 1-80 个字符"))
			return
		}
		sets = append(sets, "display_name = ?")
		args = append(args, v)
	}
	if req.Bio != nil {
		if len([]rune(*req.Bio)) > 1000 {
			s.fail(w, r, badRequest("invalid_bio", "个人简介过长"))
			return
		}
		sets = append(sets, "bio = ?")
		args = append(args, strings.TrimSpace(*req.Bio))
	}
	if req.Avatar != nil {
		if len(*req.Avatar) > 1000 {
			s.fail(w, r, badRequest("invalid_avatar", "头像地址过长"))
			return
		}
		sets = append(sets, "avatar = ?")
		args = append(args, strings.TrimSpace(*req.Avatar))
	}
	if len(sets) > 0 {
		args = append(args, p.User.ID)
		if _, err := s.db.Exec(`UPDATE users SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	u, err := s.userByID(p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		OldPassword string `json:"oldPassword"`
		NewPassword string `json:"newPassword"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	var hash string
	if err := s.db.QueryRow(`SELECT password_hash FROM users WHERE id = ?`, p.User.ID).Scan(&hash); err != nil {
		s.fail(w, r, err)
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(req.OldPassword)) != nil {
		s.fail(w, r, badRequest("invalid_password", "原密码不正确"))
		return
	}
	if err := validatePassword(req.NewPassword); err != nil {
		s.fail(w, r, err)
		return
	}
	newHash, err := bcrypt.GenerateFromPassword([]byte(req.NewPassword), bcrypt.DefaultCost)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?`, string(newHash), p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	// Changing the password invalidates every existing session for this account.
	_, _ = s.db.Exec(`DELETE FROM access_tokens WHERE user_id = ?`, p.User.ID)
	_, _ = s.db.Exec(`DELETE FROM refresh_tokens WHERE user_id = ?`, p.User.ID)
	s.hub.closeUser(p.User.ID)
	w.WriteHeader(http.StatusNoContent)
}
