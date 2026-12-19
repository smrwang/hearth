package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"net/mail"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

var (
	usernameRE = regexp.MustCompile(`^[a-z0-9_.-]{3,32}$`)
	emailRE    = regexp.MustCompile(`^[A-Za-z0-9.!#$%&'*+/=?^_` + "`" + `{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$`)
)

const userColumns = `id, username, display_name, avatar, kind, role, status, COALESCE(email, ''), bio, created_at`

type rowScanner interface {
	Scan(dest ...any) error
}

func scanUser(sc rowScanner) (User, error) {
	var u User
	err := sc.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Kind, &u.Role, &u.Status, &u.Email, &u.Bio, &u.CreatedAt)
	if err == nil && u.Status == "deleted" {
		// Soft-deleted users keep their rows for message/feedback/forum history,
		// but must never be re-identified through public payloads.
		u.DisplayName = "已注销用户"
		u.Avatar = ""
		u.Email = ""
		u.Bio = ""
	}
	return u, err
}

// userMustChangePassword reads the forced-password-change flag separately so
// the common userColumns scan stays unchanged for every other caller.
func (s *Server) userMustChangePassword(userID int64) (bool, error) {
	var v int
	if err := s.db.QueryRow(`SELECT must_change_password FROM users WHERE id = ?`, userID).Scan(&v); err != nil {
		return false, err
	}
	return v != 0, nil
}

func validUsername(s string) bool { return usernameRE.MatchString(s) }

func normalizeEmail(s string) string { return strings.ToLower(strings.TrimSpace(s)) }

func validEmail(s string) bool {
	if s == "" || len(s) > 254 {
		return false
	}
	if !emailRE.MatchString(s) {
		return false
	}
	addr, err := mail.ParseAddress(s)
	return err == nil && addr.Address == s
}

func (s *Server) userByID(id int64) (User, error) {
	row := s.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE id = ?`, id)
	u, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, notFound("user_not_found", "用户不存在")
	}
	if err != nil {
		return User{}, err
	}
	return u, nil
}

func (s *Server) userByUsername(username string) (User, error) {
	row := s.db.QueryRow(`SELECT `+userColumns+` FROM users WHERE username = ?`, strings.ToLower(strings.TrimSpace(username)))
	u, err := scanUser(row)
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, notFound("user_not_found", "用户不存在")
	}
	if err != nil {
		return User{}, err
	}
	return u, nil
}

func (s *Server) loadInstance(base string) (Instance, error) {
	var in Instance
	var inviteRequired, embedInviteEnabled, emailRequired int
	var features, feedbackTemplate, setupCompletedAt string
	err := s.db.QueryRow(`SELECT name, description, logo, version, registration, invite_required, embed_invite_enabled,
		embed_allow_origins, min_client_version, features, announcement, email_required, setup_completed_at, feedback_template FROM instance_settings WHERE id = 1`).
		Scan(&in.Name, &in.Description, &in.Logo, &in.Version, &in.Registration, &inviteRequired, &embedInviteEnabled,
			&in.EmbedAllowOrigins, &in.MinClientVersion, &features, &in.Announcement, &emailRequired, &setupCompletedAt, &feedbackTemplate)
	if err != nil {
		return Instance{}, err
	}
	in.URL = base
	in.EmailEnabled = s.mailEnabled()
	in.EmailRequired = emailRequired != 0
	in.SetupCompleted = setupCompletedAt != ""
	in.InviteRequired = inviteRequired != 0
	in.EmbedInviteEnabled = embedInviteEnabled != 0
	in.Features = []string{}
	_ = json.Unmarshal([]byte(features), &in.Features)
	if in.Features == nil {
		in.Features = []string{}
	}
	in.FeedbackTemplate = []string{}
	_ = json.Unmarshal([]byte(feedbackTemplate), &in.FeedbackTemplate)
	if in.FeedbackTemplate == nil {
		in.FeedbackTemplate = []string{}
	}
	return in, nil
}

func pathID(r *http.Request, name string) (int64, error) {
	raw := r.PathValue(name)
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id <= 0 {
		return 0, badRequest("invalid_id", "无效的 "+name)
	}
	return id, nil
}

func queryInt(r *http.Request, name string, def int) (int, error) {
	raw := strings.TrimSpace(r.URL.Query().Get(name))
	if raw == "" {
		return def, nil
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return 0, badRequest("invalid_parameter", name+" 必须是整数")
	}
	return n, nil
}

func queryLimitOffset(r *http.Request, defLimit, maxLimit int) (int, int, error) {
	limit, err := queryInt(r, "limit", defLimit)
	if err != nil {
		return 0, 0, err
	}
	offset, err := queryInt(r, "offset", 0)
	if err != nil {
		return 0, 0, err
	}
	if limit < 1 {
		limit = defLimit
	}
	if limit > maxLimit {
		limit = maxLimit
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset, nil
}

func queryFlag(r *http.Request, name string) bool {
	v := strings.ToLower(strings.TrimSpace(r.URL.Query().Get(name)))
	return v == "1" || v == "true" || v == "yes"
}

func truncateRunes(s string, max int) string {
	if max <= 0 || utf8.RuneCountInString(s) <= max {
		return s
	}
	r := []rune(s)
	return string(r[:max]) + "…"
}

func containsString(list []string, target string) bool {
	for _, v := range list {
		if v == target {
			return true
		}
	}
	return false
}

func timeNow() time.Time { return time.Now() }

func dedupeStrings(list []string) []string {
	seen := make(map[string]bool, len(list))
	out := make([]string, 0, len(list))
	for _, v := range list {
		if !seen[v] {
			seen[v] = true
			out = append(out, v)
		}
	}
	return out
}

// ---------- principal ----------

type principalKey struct{}

type principal struct {
	User     User
	Agent    *User
	OnBehalf *User
	Kind     string // human | standalone | delegated
	Scopes   map[string]bool
	TokenID  int64
}

func (p *principal) isAdmin() bool {
	return p != nil && p.User.Role == "admin" && p.User.Status == "active"
}

// isStaff reports whether the principal can use staff-only areas such as
// projects. Platform admins and moderators qualify; regular users do not.
func (p *principal) isStaff() bool {
	return p != nil && (p.User.Role == "admin" || p.User.Role == "moderator") && p.User.Status == "active"
}

func (p *principal) senderID() int64 {
	if p.Agent != nil {
		return p.Agent.ID
	}
	return p.User.ID
}

func (p *principal) sender() User {
	if p.Agent != nil {
		return *p.Agent
	}
	return p.User
}

func (p *principal) hasScope(scope string) bool {
	return p != nil && p.Scopes[scope]
}

// ---------- token bucket rate limiter ----------

type bucket struct {
	tokens float64
	last   time.Time
}

type rateLimiter struct {
	mu       sync.Mutex
	buckets  map[string]*bucket
	capacity float64
	perSec   float64
	lastGC   time.Time
}

func newRateLimiter(capacity int, refillPerSecond float64) *rateLimiter {
	return &rateLimiter{buckets: map[string]*bucket{}, capacity: float64(capacity), perSec: refillPerSecond, lastGC: time.Now()}
}

func (l *rateLimiter) Allow(key string) bool {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if now.Sub(l.lastGC) > 10*time.Minute {
		for k, b := range l.buckets {
			if now.Sub(b.last) > 30*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.lastGC = now
	}
	b, ok := l.buckets[key]
	if !ok {
		b = &bucket{tokens: l.capacity, last: now}
		l.buckets[key] = b
	}
	elapsed := now.Sub(b.last).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * l.perSec
		if b.tokens > l.capacity {
			b.tokens = l.capacity
		}
	}
	b.last = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}
