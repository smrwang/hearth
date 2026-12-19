package hearth

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

var prefForType = map[string]string{
	"dm": "directMessages", "mention": "mentions", "task_assigned": "tasks", "feedback_status": "feedback",
	"announcement": "announcements", "group_message": "groupMessages",
}

func prefColumn(key string) string {
	switch key {
	case "dm", "direct_messages", "directMessages":
		return "direct_messages"
	case "mention", "mentions":
		return "mentions"
	case "task", "task_assigned", "tasks":
		return "tasks"
	case "feedback", "feedback_status":
		return "feedback"
	case "announcement", "announcements":
		return "announcements"
	case "group", "group_message", "group_messages", "groupMessages":
		return "group_messages"
	}
	return ""
}

func (s *Server) prefAllows(userID int64, key string) bool {
	col := prefColumn(key)
	if col == "" {
		return true
	}
	var v int
	err := s.db.QueryRow(`SELECT `+col+` FROM notification_prefs WHERE user_id = ?`, userID).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return true
	}
	if err != nil {
		return false
	}
	return v != 0
}

func (s *Server) notifyUser(userID int64, typ, title, body string, actorID *int64, link string) (*Notification, error) {
	if key := prefForType[typ]; key != "" && !s.prefAllows(userID, key) {
		return nil, nil
	}
	var actorArg any
	if actorID != nil && *actorID > 0 {
		actorArg = *actorID
	}
	res, err := s.db.Exec(`INSERT INTO notifications(user_id, type, title, body, actor_id, link, read, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
		userID, typ, title, body, actorArg, link, nowString())
	if err != nil {
		return nil, err
	}
	nid, _ := res.LastInsertId()
	n, err := s.notificationByID(userID, nid)
	if err != nil {
		return nil, err
	}
	if s.hub != nil {
		s.hub.broadcastToUsers([]int64{userID}, "notification.created", n)
	}
	return n, nil
}

func (s *Server) notificationByID(userID, id int64) (*Notification, error) {
	var n Notification
	var actor sql.NullInt64
	var read int
	err := s.db.QueryRow(`SELECT id, type, title, body, actor_id, link, read, created_at FROM notifications WHERE id = ? AND user_id = ?`, id, userID).
		Scan(&n.ID, &n.Type, &n.Title, &n.Body, &actor, &n.Link, &read, &n.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("notification_not_found", "通知不存在")
	}
	if err != nil {
		return nil, err
	}
	n.Read = read != 0
	if actor.Valid {
		if u, err := s.userByID(actor.Int64); err == nil {
			n.Actor = &u
		}
	}
	return &n, nil
}

func (s *Server) handleListNotifications(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	limit, offset, err := queryLimitOffset(r, 30, 200)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	where := "user_id = ?"
	args := []any{p.User.ID}
	if queryFlag(r, "unread") {
		where += " AND read = 0"
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM notifications WHERE `+where, args...).Scan(&total); err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT id FROM notifications WHERE `+where+` ORDER BY id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			s.fail(w, r, err)
			return
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.fail(w, r, err)
		return
	}
	rows.Close()
	items := make([]Notification, 0, len(ids))
	for _, id := range ids {
		n, err := s.notificationByID(p.User.ID, id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, *n)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) handleUnreadCount(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var count int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read = 0`, p.User.ID).Scan(&count); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": count})
}

func (s *Server) handleReadNotifications(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		IDs []int64 `json:"ids"`
		All bool    `json:"all"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.All {
		if _, err := s.db.Exec(`UPDATE notifications SET read = 1 WHERE user_id = ?`, p.User.ID); err != nil {
			s.fail(w, r, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	ids := dedupeInt64(req.IDs)
	if len(ids) == 0 {
		s.fail(w, r, badRequest("invalid_ids", "请提供 ids 或设置 all=true"))
		return
	}
	if len(ids) > 500 {
		s.fail(w, r, badRequest("invalid_ids", "一次最多标记 500 条通知"))
		return
	}
	placeholders := make([]string, len(ids))
	args := []any{p.User.ID}
	for i, id := range ids {
		placeholders[i] = "?"
		args = append(args, id)
	}
	if _, err := s.db.Exec(`UPDATE notifications SET read = 1 WHERE user_id = ? AND id IN (`+strings.Join(placeholders, ",")+`)`, args...); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func boolPtrValue(p *bool) bool { return p != nil && *p }

func (s *Server) getNotificationPrefs(userID int64) (NotificationPrefs, error) {
	var p NotificationPrefs
	var a, b, c, d, e, f int
	err := s.db.QueryRow(`SELECT mentions, direct_messages, group_messages, tasks, feedback, announcements FROM notification_prefs WHERE user_id = ?`, userID).
		Scan(&a, &b, &c, &d, &e, &f)
	if errors.Is(err, sql.ErrNoRows) {
		return NotificationPrefs{Mentions: true, DirectMessages: true, GroupMessages: true, Tasks: true, Feedback: true, Announcements: true}, nil
	}
	if err != nil {
		return p, err
	}
	p = NotificationPrefs{Mentions: a != 0, DirectMessages: b != 0, GroupMessages: c != 0, Tasks: d != 0, Feedback: e != 0, Announcements: f != 0}
	return p, nil
}

func (s *Server) handleGetPreferences(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	prefs, err := s.getNotificationPrefs(p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

func (s *Server) handleUpdatePreferences(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Mentions       *bool `json:"mentions"`
		DirectMessages *bool `json:"directMessages"`
		GroupMessages  *bool `json:"groupMessages"`
		Tasks          *bool `json:"tasks"`
		Feedback       *bool `json:"feedback"`
		Announcements  *bool `json:"announcements"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	prefs, err := s.getNotificationPrefs(p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Mentions != nil {
		prefs.Mentions = *req.Mentions
	}
	if req.DirectMessages != nil {
		prefs.DirectMessages = *req.DirectMessages
	}
	if req.GroupMessages != nil {
		prefs.GroupMessages = *req.GroupMessages
	}
	if req.Tasks != nil {
		prefs.Tasks = *req.Tasks
	}
	if req.Feedback != nil {
		prefs.Feedback = *req.Feedback
	}
	if req.Announcements != nil {
		prefs.Announcements = *req.Announcements
	}
	if _, err := s.db.Exec(`INSERT INTO notification_prefs(user_id, mentions, direct_messages, group_messages, tasks, feedback, announcements)
		VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET mentions=excluded.mentions, direct_messages=excluded.direct_messages,
		group_messages=excluded.group_messages, tasks=excluded.tasks, feedback=excluded.feedback, announcements=excluded.announcements`,
		p.User.ID, boolInt(prefs.Mentions), boolInt(prefs.DirectMessages), boolInt(prefs.GroupMessages), boolInt(prefs.Tasks), boolInt(prefs.Feedback), boolInt(prefs.Announcements)); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, prefs)
}

var pushPlatforms = map[string]bool{"harmony": true, "android": true, "web": true, "desktop": true}

func (s *Server) handleAddPushSubscription(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Platform string `json:"platform"`
		Token    string `json:"token"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if !pushPlatforms[req.Platform] {
		s.fail(w, r, badRequest("invalid_platform", "platform 必须是 harmony、android、web 或 desktop"))
		return
	}
	if strings.TrimSpace(req.Token) == "" || len(req.Token) > 4096 {
		s.fail(w, r, badRequest("invalid_token", "推送 token 无效"))
		return
	}
	if _, err := s.db.Exec(`INSERT INTO push_subscriptions(user_id, platform, token, created_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(user_id, platform, token) DO NOTHING`, p.User.ID, req.Platform, req.Token, nowString()); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeletePushSubscription(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	platform := strings.TrimSpace(r.URL.Query().Get("platform"))
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	if platform == "" || token == "" {
		s.fail(w, r, badRequest("invalid_request", "需要 platform 与 token"))
		return
	}
	if _, err := s.db.Exec(`DELETE FROM push_subscriptions WHERE user_id = ? AND platform = ? AND token = ?`, p.User.ID, platform, token); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

var _ = strconv.Itoa
