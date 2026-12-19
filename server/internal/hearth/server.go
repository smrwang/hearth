package hearth

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"

	hearthserver "hearth/server"
)

const (
	appVersion                 = "0.1.0"
	defaultProjectStatusesJSON = `["todo","in_progress","review","done"]`
	defaultProjectEventsJSON   = `["task.created","task.assigned","task.completed"]`
)

// Config holds process-level settings; runtime-editable values live in instance_settings.
type Config struct {
	Addr          string
	DBPath        string
	DataDir       string
	PublicURL     string
	AdminUser     string
	AdminPassword string
	Version       string
	ICEServers    json.RawMessage
	SMTPHost      string
	SMTPPort      string
	SMTPUser      string
	SMTPPassword  string
	SMTPFrom      string
	SMTPTLS       string
}

type Server struct {
	cfg         Config
	db          *sql.DB
	hub         *hub
	limiter     *rateLimiter
	authLimiter *rateLimiter
	mux         *http.ServeMux
	publicURL   string
	staticFS    fs.FS
	openapiYAML []byte
	openapiJSON []byte
	logger      *log.Logger
	embedMu     sync.Mutex
	mailerMu    sync.RWMutex
	mailer      mailSender
}

// New opens/creates the database, seeds first-run records and returns a ready server.
func New(cfg Config) (*Server, error) {
	if cfg.Addr == "" {
		cfg.Addr = ":8080"
	}
	if cfg.DBPath == "" {
		cfg.DBPath = "./hearth.db"
	}
	if cfg.DataDir == "" {
		cfg.DataDir = "./data"
	}
	if cfg.AdminUser == "" {
		cfg.AdminUser = "admin"
	}
	if cfg.AdminPassword == "" {
		cfg.AdminPassword = "admin12345"
	}
	if cfg.Version == "" {
		cfg.Version = appVersion
	}
	cfg.AdminUser = strings.ToLower(strings.TrimSpace(cfg.AdminUser))
	cfg.PublicURL = normalizePublicURL(cfg.PublicURL)
	if len(cfg.ICEServers) == 0 {
		cfg.ICEServers = json.RawMessage(`[{"urls":["stun:stun.l.google.com:19302"]},{"urls":["stun:stun.cloudflare.com:3478"]}]`)
	}
	if !json.Valid(cfg.ICEServers) {
		return nil, fmt.Errorf("HEARTH_ICE_SERVERS is not valid JSON")
	}
	var iceList []json.RawMessage
	if err := json.Unmarshal(cfg.ICEServers, &iceList); err != nil {
		return nil, fmt.Errorf("HEARTH_ICE_SERVERS must be a JSON array: %w", err)
	}

	if cfg.DBPath != ":memory:" && !strings.HasPrefix(cfg.DBPath, "file:") {
		if dir := filepath.Dir(cfg.DBPath); dir != "." && dir != "" {
			if err := os.MkdirAll(dir, 0o750); err != nil {
				return nil, fmt.Errorf("create database directory: %w", err)
			}
		}
	}
	if err := os.MkdirAll(filepath.Join(cfg.DataDir, "attachments"), 0o750); err != nil {
		return nil, fmt.Errorf("create data directory: %w", err)
	}

	db, err := sql.Open("sqlite", cfg.DBPath)
	if err != nil {
		return nil, fmt.Errorf("open database: %w", err)
	}
	db.SetMaxOpenConns(1)
	for _, pragma := range []string{"PRAGMA busy_timeout = 5000", "PRAGMA journal_mode = WAL", "PRAGMA foreign_keys = OFF"} {
		if _, err := db.Exec(pragma); err != nil {
			db.Close()
			return nil, fmt.Errorf("configure database: %w", err)
		}
	}

	s := &Server{
		cfg:       cfg,
		db:        db,
		publicURL: cfg.PublicURL,
		logger:    log.New(os.Stderr, "hearth ", log.LstdFlags|log.LUTC),
	}
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.seed(); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.initializeMailer(); err != nil {
		db.Close()
		return nil, fmt.Errorf("configure SMTP: %w", err)
	}

	sub, err := fs.Sub(hearthserver.Assets, "static")
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("open embedded static assets: %w", err)
	}
	s.staticFS = sub
	yamlBytes, err := hearthserver.Assets.ReadFile("openapi.yaml")
	if err != nil {
		db.Close()
		return nil, fmt.Errorf("read embedded openapi.yaml: %w", err)
	}
	s.openapiYAML = yamlBytes
	if err := s.prepareOpenAPI(); err != nil {
		db.Close()
		return nil, err
	}

	s.hub = newHub()
	s.limiter = newRateLimiter(30, 1)
	// Credential endpoints get a stricter bucket: five attempts per five minutes.
	s.authLimiter = newRateLimiter(5, 1.0/60.0)
	s.routes()
	return s, nil
}

// Close releases the database handle.
func (s *Server) Close() error {
	if s.hub != nil {
		s.hub.Close()
	}
	if s.db != nil {
		return s.db.Close()
	}
	return nil
}

// Handler returns the complete HTTP handler (CORS, logging, recovery and routes).
func (s *Server) Handler() http.Handler {
	var h http.Handler = s.mux
	h = s.recoverMiddleware(h)
	h = s.logMiddleware(h)
	h = s.corsMiddleware(h)
	h = s.securityHeadersMiddleware(h)
	return h
}

func normalizePublicURL(u string) string {
	return strings.TrimRight(strings.TrimSpace(u), "/")
}

func (s *Server) migrate() error {
	if _, err := s.db.Exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		return fmt.Errorf("create schema_migrations: %w", err)
	}
	for i, migration := range migrations {
		version := i + 1
		var got int
		err := s.db.QueryRow(`SELECT version FROM schema_migrations WHERE version = ?`, version).Scan(&got)
		if err == nil {
			continue
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("check migration %d: %w", version, err)
		}
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		if _, err := tx.Exec(migration); err != nil {
			tx.Rollback()
			return fmt.Errorf("apply migration %d: %w", version, err)
		}
		if _, err := tx.Exec(`INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)`, version, nowString()); err != nil {
			tx.Rollback()
			return fmt.Errorf("record migration %d: %w", version, err)
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) seed() error {
	// The system bot is intentionally not a platform admin and cannot log in (empty hash).
	var systemID int64
	err := s.db.QueryRow(`SELECT id FROM users WHERE username = 'hearth'`).Scan(&systemID)
	if errors.Is(err, sql.ErrNoRows) {
		_, err = s.db.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, bio, password_hash, created_at)
			VALUES ('hearth', 'Hearth', '', 'system', 'user', 'active', 'Hearth system bot', '', ?)`, nowString())
		if err != nil {
			return fmt.Errorf("seed system account: %w", err)
		}
	} else if err != nil {
		return err
	}

	// Create the initial administrator only when the configured username does not exist.
	username := strings.ToLower(strings.TrimSpace(s.cfg.AdminUser))
	if !validUsername(username) {
		return fmt.Errorf("HEARTH_ADMIN_USER %q is not a valid username", s.cfg.AdminUser)
	}
	var existing int64
	err = s.db.QueryRow(`SELECT id FROM users WHERE username = ?`, username).Scan(&existing)
	if errors.Is(err, sql.ErrNoRows) {
		if len(s.cfg.AdminPassword) < 8 || len(s.cfg.AdminPassword) > 72 {
			return fmt.Errorf("HEARTH_ADMIN_PASSWORD must be 8-72 bytes")
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(s.cfg.AdminPassword), bcrypt.DefaultCost)
		if err != nil {
			return fmt.Errorf("hash admin password: %w", err)
		}
		_, err = s.db.Exec(`INSERT INTO users(username, display_name, avatar, kind, role, status, bio, password_hash, created_at)
			VALUES (?, ?, '', 'user', 'admin', 'active', '', ?, ?)`, username, username, string(hash), nowString())
		if err != nil {
			return fmt.Errorf("seed administrator: %w", err)
		}
	} else if err != nil {
		return err
	}

	features := `["chat","projects","feedback","forum"]`
	_, err = s.db.Exec(`INSERT OR IGNORE INTO instance_settings
		(id, name, description, logo, url, version, registration, invite_required, embed_invite_enabled, embed_allow_origins, min_client_version, features, announcement)
		VALUES (1, 'Hearth', '一个温暖的协作社区', '', ?, ?, 'open', 0, 0, '*', ?, ?, '')`,
		s.cfg.PublicURL, s.cfg.Version, s.cfg.Version, features)
	if err != nil {
		return fmt.Errorf("seed instance settings: %w", err)
	}
	if s.cfg.PublicURL != "" {
		if _, err := s.db.Exec(`UPDATE instance_settings SET url = ? WHERE id = 1`, s.cfg.PublicURL); err != nil {
			return fmt.Errorf("store configured URL: %w", err)
		}
	} else {
		var stored string
		if err := s.db.QueryRow(`SELECT url FROM instance_settings WHERE id = 1`).Scan(&stored); err == nil {
			s.publicURL = normalizePublicURL(stored)
		}
	}
	return nil
}

func (s *Server) routes() {
	m := http.NewServeMux()
	register := func(pattern string, handler http.HandlerFunc) { m.HandleFunc(pattern, handler) }

	// Public instance, OpenAPI and embed endpoints.
	register("GET /api/v1/instance", s.handleInstance)
	register("GET /api/v1/healthz", s.handleHealthz)
	register("GET /api/openapi.yaml", s.handleOpenAPIYAML)
	register("GET /api/openapi.json", s.handleOpenAPIJSON)
	register("GET /api/v1/embed/info", s.handleEmbedInfo)
	register("GET /api/v1/embed/qr.png", s.handleEmbedQR)
	register("GET /embed/connect", s.handleEmbedPage)
	register("POST /mcp", s.handleMCP)
	register("GET /api/v1/files/{key}/thumb", s.handleThumbnail)
	register("GET /api/v1/files/{key}", s.handleFile)
	register("GET /files/{key}", s.handleFile)

	// Authentication.
	register("POST /api/v1/auth/register", s.handleRegister)
	register("POST /api/v1/auth/email-code", s.handleRequestEmailCode)
	register("POST /api/v1/auth/password/reset", s.handleResetPassword)
	register("POST /api/v1/auth/login", s.handleLogin)
	register("POST /api/v1/auth/refresh", s.handleRefresh)
	register("POST /api/v1/auth/logout", s.handleLogout)
	register("GET /api/v1/auth/me", s.requireAuth(s.handleMe))
	register("PATCH /api/v1/auth/me", s.requireHuman(s.handleUpdateMe))
	register("POST /api/v1/auth/change-password", s.requireHuman(s.handleChangePassword))
	register("GET /api/v1/me/onboarding", s.requireAdmin([]string{}, s.handleGetOnboarding))
	register("PATCH /api/v1/me/onboarding", s.requireAdmin([]string{}, s.handleUpdateOnboarding))

	// Administration.
	register("GET /api/v1/admin/settings", s.requireAdmin([]string{"settings:read"}, s.handleAdminGetSettings))
	register("PATCH /api/v1/admin/settings", s.requireAdmin([]string{"settings:write"}, s.handleAdminUpdateSettings))
	register("GET /api/v1/admin/stats", s.requireAdmin([]string{"settings:read"}, s.handleAdminStats))
	register("GET /api/v1/admin/backup", s.requireAdmin([]string{"settings:read"}, s.handleAdminBackup))
	register("GET /api/v1/admin/audit", s.requireAdmin([]string{"settings:read"}, s.handleAdminAudit))
	register("GET /api/v1/admin/invites", s.requireAdmin([]string{"settings:read"}, s.handleAdminListInvites))
	register("POST /api/v1/admin/invites", s.requireAdmin([]string{"settings:write"}, s.handleAdminCreateInvite))
	register("DELETE /api/v1/admin/invites/{id}", s.requireAdmin([]string{"settings:write"}, s.handleAdminDeleteInvite))
	register("GET /api/v1/users", s.requireScope([]string{"users:read"}, s.handleSearchUsers))
	register("GET /api/v1/admin/users", s.requireAdmin([]string{"admin:users"}, s.handleAdminListUsers))
	register("POST /api/v1/admin/users", s.requireAdmin([]string{"admin:users"}, s.handleAdminCreateUser))
	register("PATCH /api/v1/admin/users/{id}", s.requireAdmin([]string{"admin:users"}, s.handleAdminUpdateUser))
	register("DELETE /api/v1/admin/users/{id}", s.requireAdmin([]string{"admin:users"}, s.handleAdminDeleteUser))
	register("GET /api/v1/admin/registration-requests", s.requireAdmin([]string{"admin:users"}, s.handleAdminRegistrationRequests))
	register("POST /api/v1/admin/registration-requests/{id}/approve", s.requireAdmin([]string{"admin:users"}, s.handleAdminApproveRegistration))
	register("POST /api/v1/admin/registration-requests/{id}/reject", s.requireAdmin([]string{"admin:users"}, s.handleAdminRejectRegistration))
	register("POST /api/v1/admin/announcements", s.requireAdmin([]string{"settings:write"}, s.handleAdminCreateAnnouncement))
	register("DELETE /api/v1/admin/announcements/{id}", s.requireAdmin([]string{"settings:write"}, s.handleAdminDeleteAnnouncement))
	register("POST /api/v1/admin/releases", s.requireAdmin([]string{"settings:write"}, s.handleAdminCreateRelease))
	register("DELETE /api/v1/admin/releases/{id}", s.requireAdmin([]string{"settings:write"}, s.handleAdminDeleteRelease))
	register("PATCH /api/v1/admin/forum/threads/{id}", s.requireAdmin([]string{"forum:write"}, s.handleAdminUpdateThread))
	register("GET /api/v1/admin/embed/snippet", s.requireAdmin([]string{"settings:read"}, s.handleEmbedSnippet))
	register("GET /api/v1/admin/email-settings", s.requireHumanAdmin(s.handleAdminGetEmailSettings))
	register("PATCH /api/v1/admin/email-settings", s.requireHumanAdmin(s.handleAdminUpdateEmailSettings))

	// Conversations and messages.
	register("GET /api/v1/conversations", s.requireScope([]string{"chat:read"}, s.handleListConversations))
	register("GET /api/v1/conversations/{id}", s.requireScope([]string{"chat:read"}, s.handleGetConversation))
	register("POST /api/v1/conversations/dm", s.requireScope([]string{"chat:write"}, s.handleCreateDM))
	register("GET /api/v1/conversations/{id}/messages", s.requireScope([]string{"chat:read"}, s.handleListMessages))
	register("POST /api/v1/conversations/{id}/messages", s.requireScope([]string{"chat:write"}, s.handleSendMessage))
	register("PATCH /api/v1/messages/{id}", s.requireScope([]string{"chat:write"}, s.handleEditMessage))
	register("DELETE /api/v1/messages/{id}", s.requireScope([]string{"chat:write"}, s.handleDeleteMessage))
	register("POST /api/v1/messages/{id}/pin", s.requireScope([]string{"chat:write"}, s.handlePinMessage))
	register("DELETE /api/v1/messages/{id}/pin", s.requireScope([]string{"chat:write"}, s.handleUnpinMessage))
	register("GET /api/v1/conversations/{id}/pinned", s.requireScope([]string{"chat:read"}, s.handleListPinnedMessages))
	register("POST /api/v1/conversations/{id}/read", s.requireScope([]string{"chat:write"}, s.handleReadConversation))
	register("POST /api/v1/conversations/{id}/hide", s.requireScope([]string{"chat:write"}, s.handleHideConversation))
	register("POST /api/v1/conversations/{id}/unhide", s.requireScope([]string{"chat:write"}, s.handleUnhideConversation))

	// Groups.
	register("GET /api/v1/groups", s.requireScope([]string{"chat:read"}, s.handleListGroups))
	register("GET /api/v1/groups/discover", s.requireScope([]string{"chat:read"}, s.handleDiscoverGroups))
	register("POST /api/v1/groups", s.requireStaff([]string{"chat:write"}, s.handleCreateGroup))
	register("POST /api/v1/groups/{id}/join", s.requireScope([]string{"chat:write"}, s.handleJoinGroup))
	register("GET /api/v1/groups/{id}/join-requests", s.requireScope([]string{"chat:read"}, s.handleListGroupJoinRequests))
	register("POST /api/v1/groups/{id}/join-requests/{userId}/approve", s.requireScope([]string{"chat:write"}, s.handleApproveGroupJoinRequest))
	register("POST /api/v1/groups/{id}/join-requests/{userId}/reject", s.requireScope([]string{"chat:write"}, s.handleRejectGroupJoinRequest))
	register("GET /api/v1/groups/{id}", s.requireScope([]string{"chat:read"}, s.handleGetGroup))
	register("PATCH /api/v1/groups/{id}", s.requireScope([]string{"chat:write"}, s.handleUpdateGroup))
	register("DELETE /api/v1/groups/{id}", s.requireScope([]string{"chat:write"}, s.handleDeleteGroup))
	register("POST /api/v1/groups/{id}/members", s.requireScope([]string{"chat:write"}, s.handleAddGroupMember))
	register("DELETE /api/v1/groups/{id}/members/{userId}", s.requireScope([]string{"chat:write"}, s.handleRemoveGroupMember))
	register("PATCH /api/v1/groups/{id}/members/{userId}", s.requireScope([]string{"chat:write"}, s.handleUpdateGroupMember))
	register("POST /api/v1/groups/{id}/members/{userId}/mute", s.requireScope([]string{"chat:write"}, s.handleMuteGroupMember))
	register("DELETE /api/v1/groups/{id}/members/{userId}/mute", s.requireScope([]string{"chat:write"}, s.handleUnmuteGroupMember))

	// Attachments.
	register("POST /api/v1/attachments", s.requireScope([]string{"chat:write"}, s.handleUploadAttachment))

	// Feedback.
	register("GET /api/v1/feedback", s.requireScope([]string{"feedback:read"}, s.handleListFeedback))
	register("POST /api/v1/feedback", s.requireScope([]string{"feedback:write"}, s.handleCreateFeedback))
	register("GET /api/v1/feedback/{id}", s.requireScope([]string{"feedback:read"}, s.handleGetFeedback))
	register("PATCH /api/v1/feedback/{id}", s.requireScope([]string{"feedback:write"}, s.handleUpdateFeedback))
	register("POST /api/v1/feedback/{id}/comments", s.requireScope([]string{"feedback:write"}, s.handleCommentFeedback))
	register("POST /api/v1/feedback/{id}/vote", s.requireScope([]string{"feedback:write"}, s.handleVoteFeedback))
	register("DELETE /api/v1/feedback/{id}", s.requireScope([]string{"feedback:write"}, s.handleDeleteFeedback))
	register("POST /api/v1/feedback/{id}/watch", s.requireScope([]string{"feedback:write"}, s.handleWatchFeedback))
	register("DELETE /api/v1/feedback/{id}/watch", s.requireScope([]string{"feedback:write"}, s.handleUnwatchFeedback))
	register("POST /api/v1/feedback/{id}/convert", s.requireStaff([]string{"feedback:write", "projects:write"}, s.handleConvertFeedback))

	// Forum, announcements and releases.
	register("GET /api/v1/forum/threads", s.requireHuman(s.handleListThreads))
	register("POST /api/v1/forum/threads", s.requireScope([]string{"forum:write"}, s.handleCreateThread))
	register("GET /api/v1/forum/threads/{id}", s.requireHuman(s.handleGetThread))
	register("POST /api/v1/forum/threads/{id}/posts", s.requireScope([]string{"forum:write"}, s.handleReplyThread))
	register("DELETE /api/v1/forum/threads/{id}", s.requireScope([]string{"forum:write"}, s.handleDeleteThread))
	register("DELETE /api/v1/forum/posts/{id}", s.requireScope([]string{"forum:write"}, s.handleDeletePost))
	register("GET /api/v1/announcements", s.requireHuman(s.handleListAnnouncements))
	register("GET /api/v1/releases", s.requireHuman(s.handleListReleases))

	// Projects and tasks.
	register("GET /api/v1/projects", s.requireStaff([]string{"projects:read"}, s.handleListProjects))
	register("POST /api/v1/projects", s.requireStaff([]string{"projects:write"}, s.handleCreateProject))
	register("GET /api/v1/projects/{id}", s.requireStaff([]string{"projects:read"}, s.handleGetProject))
	register("PATCH /api/v1/projects/{id}", s.requireStaff([]string{"projects:write"}, s.handleUpdateProject))
	register("DELETE /api/v1/projects/{id}", s.requireStaff([]string{"projects:write"}, s.handleDeleteProject))
	register("POST /api/v1/projects/{id}/members", s.requireStaff([]string{"projects:write"}, s.handleAddProjectMember))
	register("DELETE /api/v1/projects/{id}/members/{userId}", s.requireStaff([]string{"projects:write"}, s.handleRemoveProjectMember))
	register("GET /api/v1/projects/{id}/tasks", s.requireStaff([]string{"projects:read"}, s.handleListTasks))
	register("GET /api/v1/projects/{id}/dependencies", s.requireStaff([]string{"projects:read"}, s.handleProjectDependencies))
	register("GET /api/v1/projects/{id}/docs", s.requireStaff([]string{"projects:read"}, s.handleListProjectDocs))
	register("POST /api/v1/projects/{id}/docs", s.requireStaff([]string{"projects:write"}, s.handleCreateProjectDoc))
	register("PATCH /api/v1/projects/{id}/docs/{docId}", s.requireStaff([]string{"projects:write"}, s.handleUpdateProjectDoc))
	register("DELETE /api/v1/projects/{id}/docs/{docId}", s.requireStaff([]string{"projects:write"}, s.handleDeleteProjectDoc))
	register("POST /api/v1/projects/{id}/tasks", s.requireStaff([]string{"projects:write"}, s.handleCreateTask))
	register("PATCH /api/v1/tasks/{id}", s.requireStaff([]string{"projects:write"}, s.handleUpdateTask))
	register("DELETE /api/v1/tasks/{id}", s.requireStaff([]string{"projects:write"}, s.handleDeleteTask))
	register("POST /api/v1/projects/{id}/groups", s.requireStaff([]string{"projects:write"}, s.handleBindProjectGroup))
	register("DELETE /api/v1/projects/{id}/groups/{groupId}", s.requireStaff([]string{"projects:write"}, s.handleUnbindProjectGroup))

	// Notifications, preferences and push subscriptions.
	register("GET /api/v1/notifications", s.requireHuman(s.handleListNotifications))
	register("GET /api/v1/notifications/unread-count", s.requireHuman(s.handleUnreadCount))
	register("POST /api/v1/notifications/read", s.requireHuman(s.handleReadNotifications))
	register("GET /api/v1/me/preferences", s.requireHuman(s.handleGetPreferences))
	register("PATCH /api/v1/me/preferences", s.requireHuman(s.handleUpdatePreferences))
	register("POST /api/v1/push/subscriptions", s.requireHuman(s.handleAddPushSubscription))
	register("DELETE /api/v1/push/subscriptions", s.requireHuman(s.handleDeletePushSubscription))

	// Agents and tokens.
	register("GET /api/v1/agents", s.requireHuman(s.handleListAgents))
	register("POST /api/v1/agents", s.requireHuman(s.handleCreateAgent))
	register("PATCH /api/v1/agents/{id}", s.requireHuman(s.handleUpdateAgent))
	register("DELETE /api/v1/agents/{id}", s.requireHuman(s.handleDeleteAgent))
	register("POST /api/v1/agents/{id}/tokens", s.requireHuman(s.handleCreateAgentToken))
	register("GET /api/v1/tokens", s.requireHuman(s.handleListTokens))
	register("DELETE /api/v1/tokens/{id}", s.requireHuman(s.handleDeleteToken))
	register("GET /api/v1/agent/catalog", s.requireAuth(s.handleAgentCatalog))

	// WebSocket (token query parameter, human access tokens only).
	register("GET /api/v1/rtc/config", s.requireScope([]string{"chat:read"}, s.handleRTCConfig))
	register("GET /api/v1/ws", s.handleWS)

	// JSON 404 for unknown API paths; SPA fallback for the rest.
	register("/api/", s.handleAPINotFound)
	register("/", s.handleSPA)
	s.mux = m
}

// ---------- middleware and shared HTTP helpers ----------

func (s *Server) recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.Printf("panic on %s %s: %v", r.Method, r.URL.Path, rec)
				writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(p)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *statusWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	h, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, fmt.Errorf("response writer does not support hijacking")
	}
	return h.Hijack()
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (s *Server) logMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		status := sw.status
		if status == 0 {
			status = http.StatusOK
		}
		// Log path only (never query strings: WS and embed URLs can carry tokens) and no bodies.
		s.logger.Printf("%s %s %d %s", r.Method, r.URL.Path, status, time.Since(start).Round(time.Millisecond))
	})
}

func (s *Server) securityHeadersMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
		w.Header().Del("Server")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Max-Age", "600")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleAPINotFound(w http.ResponseWriter, r *http.Request) {
	writeError(w, http.StatusNotFound, "not_found", "接口不存在")
}

func (s *Server) handleSPA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		writeError(w, http.StatusMethodNotAllowed, "method_not_allowed", "仅支持 GET")
		return
	}
	clean := strings.TrimPrefix(pathClean(r.URL.Path), "/")
	if clean != "" {
		if info, err := fs.Stat(s.staticFS, clean); err == nil && !info.IsDir() {
			if strings.HasPrefix(clean, "assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			} else {
				w.Header().Set("Cache-Control", "no-cache")
			}
			http.ServeFileFS(w, r, s.staticFS, clean)
			return
		}
		// A missing hashed asset must be a real 404. Returning index.html with
		// 200 here makes browsers execute HTML as JavaScript and hides the failure.
		if strings.HasPrefix(clean, "assets/") || filepath.Ext(clean) != "" {
			writeError(w, http.StatusNotFound, "not_found", "资源不存在")
			return
		}
	}
	data, err := fs.ReadFile(s.staticFS, "index.html")
	if err != nil {
		writeError(w, http.StatusNotFound, "not_found", "页面不存在")
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	if r.Method != http.MethodHead {
		_, _ = w.Write(data)
	}
}

func pathClean(p string) string {
	// path.Clean but reject an attempt to escape the embedded root.
	clean := filepath.ToSlash(filepath.Clean("/" + p))
	return clean
}

// ---------- error helpers ----------

type appError struct {
	Status  int
	Code    string
	Message string
}

func (e *appError) Error() string { return e.Message }

func apiError(status int, code, message string) *appError {
	return &appError{Status: status, Code: code, Message: message}
}

func badRequest(code, message string) *appError {
	return apiError(http.StatusBadRequest, code, message)
}

func forbidden(code, message string) *appError {
	return apiError(http.StatusForbidden, code, message)
}

func notFound(code, message string) *appError {
	return apiError(http.StatusNotFound, code, message)
}

func conflict(code, message string) *appError {
	return apiError(http.StatusConflict, code, message)
}

type errorEnvelope struct {
	Error errorBody `json:"error"`
}

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(errorEnvelope{Error: errorBody{Code: code, Message: message}})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *appError
	if errors.As(err, &ae) {
		writeError(w, ae.Status, ae.Code, ae.Message)
		return
	}
	s.logger.Printf("internal error %s %s: %v", r.Method, r.URL.Path, err)
	writeError(w, http.StatusInternalServerError, "internal_error", "服务器内部错误")
}

func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst any) error {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
	if err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			return apiError(http.StatusRequestEntityTooLarge, "body_too_large", "请求体过大")
		}
		return badRequest("invalid_json", "读取请求体失败")
	}
	if len(strings.TrimSpace(string(body))) == 0 {
		return badRequest("invalid_json", "请求体不能为空")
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

func nowString() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func parseTime(s string) time.Time {
	t, _ := time.Parse(time.RFC3339Nano, s)
	return t
}

func (s *Server) baseURL(r *http.Request) string {
	if s.publicURL != "" {
		return s.publicURL
	}
	scheme := "http"
	if r != nil {
		if r.TLS != nil {
			scheme = "https"
		} else if p := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]); p == "http" || p == "https" {
			scheme = p
		}
	}
	host := "localhost"
	if r != nil && r.Host != "" {
		host = r.Host
	}
	return scheme + "://" + host
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		if first := strings.TrimSpace(strings.Split(xff, ",")[0]); first != "" {
			return first
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil && host != "" {
		return host
	}
	if r.RemoteAddr != "" {
		return r.RemoteAddr
	}
	return "unknown"
}

func contextPrincipal(ctx context.Context) *principal {
	p, _ := ctx.Value(principalKey{}).(*principal)
	return p
}

func (s *Server) addAudit(actorID int64, action, target, detail string) {
	_, err := s.db.Exec(`INSERT INTO audit_logs(actor_id, action, target, detail, created_at) VALUES (?, ?, ?, ?, ?)`,
		actorID, action, target, detail, nowString())
	if err != nil {
		s.logger.Printf("audit write failed: %v", err)
	}
}
