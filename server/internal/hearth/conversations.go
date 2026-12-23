package hearth

import (
	"database/sql"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type convRow struct {
	ID        int64
	Kind      string
	Title     string
	GroupID   sql.NullInt64
	DMKey     sql.NullString
	CreatedAt string
	UpdatedAt string
}

func (s *Server) convByID(id int64) (*convRow, error) {
	var c convRow
	err := s.db.QueryRow(`SELECT id, kind, title, group_id, dm_key, created_at, updated_at FROM conversations WHERE id = ?`, id).
		Scan(&c.ID, &c.Kind, &c.Title, &c.GroupID, &c.DMKey, &c.CreatedAt, &c.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("conversation_not_found", "会话不存在")
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (s *Server) conversationMember(convID, userID int64) (int64, bool, bool, error) {
	var lastRead int64
	var muted int
	err := s.db.QueryRow(`SELECT last_read_message_id, muted FROM conversation_members WHERE conversation_id = ? AND user_id = ?`, convID, userID).Scan(&lastRead, &muted)
	if errors.Is(err, sql.ErrNoRows) {
		return 0, false, false, nil
	}
	if err != nil {
		return 0, false, false, err
	}
	return lastRead, muted != 0, true, nil
}

func (s *Server) requireConversationMember(convID, userID int64) (*convRow, int64, bool, error) {
	c, err := s.convByID(convID)
	if err != nil {
		return nil, 0, false, err
	}
	lastRead, muted, ok, err := s.conversationMember(convID, userID)
	if err != nil {
		return nil, 0, false, err
	}
	if !ok {
		return nil, 0, false, forbidden("not_a_member", "你不是该会话的成员")
	}
	return c, lastRead, muted, nil
}

func (s *Server) conversationParticipantIDs(convID int64) ([]int64, error) {
	rows, err := s.db.Query(`SELECT user_id FROM conversation_members WHERE conversation_id = ? ORDER BY user_id`, convID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (s *Server) conversationParticipants(convID int64) ([]User, error) {
	rows, err := s.db.Query(`SELECT u.id, u.username, u.display_name, u.avatar, u.kind, u.role, u.status, COALESCE(u.email, ''), u.bio, u.created_at
		FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id = ? AND u.status <> 'deleted' ORDER BY u.id`, convID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, u)
	}
	return out, rows.Err()
}

// conversationForViewer builds the per-user view (DM title/avatar and unread count differ by viewer).
func (s *Server) conversationForViewer(base string, convID, viewerID int64) (Conversation, error) {
	c := Conversation{}
	var kind, title string
	var groupID sql.NullInt64
	err := s.db.QueryRow(`SELECT id, kind, title, group_id FROM conversations WHERE id = ?`, convID).Scan(&c.ID, &kind, &title, &groupID)
	if errors.Is(err, sql.ErrNoRows) {
		return c, notFound("conversation_not_found", "会话不存在")
	}
	if err != nil {
		return c, err
	}
	c.Kind = kind
	c.Title = title

	lastRead, muted, ok, err := s.conversationMember(convID, viewerID)
	if err != nil {
		return c, err
	}
	if !ok {
		return c, forbidden("not_a_member", "你不是该会话的成员")
	}
	c.LastReadMessageID = lastRead
	c.Muted = muted
	c.MemberCount = 0
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM conversation_members WHERE conversation_id = ?`, convID).Scan(&c.MemberCount)

	if kind == "dm" {
		participants, err := s.conversationParticipants(convID)
		if err != nil {
			return c, err
		}
		for _, u := range participants {
			if u.ID != viewerID {
				c.Title = u.DisplayName
				c.Avatar = u.Avatar
				break
			}
		}
	} else if kind == "group" && groupID.Valid {
		gid := groupID.Int64
		c.GroupID = &gid
		var name string
		if err := s.db.QueryRow(`SELECT name FROM groups WHERE id = ?`, gid).Scan(&name); err == nil {
			c.Title = name
		}
	}

	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages
		WHERE conversation_id = ? AND id > ? AND deleted_at IS NULL
		  AND sender_id <> ? AND (on_behalf_of_id IS NULL OR on_behalf_of_id <> ?)`,
		convID, lastRead, viewerID, viewerID).Scan(&c.Unread); err != nil {
		return c, err
	}

	var lastID int64
	err = s.db.QueryRow(`SELECT id FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1`, convID).Scan(&lastID)
	if err == nil {
		m, err := s.messageByID(base, lastID)
		if err != nil {
			return c, err
		}
		c.LastMessage = m
	} else if !errors.Is(err, sql.ErrNoRows) {
		return c, err
	}
	return c, nil
}

func (s *Server) conversationDetail(base string, convID, viewerID int64) (ConversationDetail, error) {
	conv, err := s.conversationForViewer(base, convID, viewerID)
	if err != nil {
		return ConversationDetail{}, err
	}
	participants, err := s.conversationParticipants(convID)
	if err != nil {
		return ConversationDetail{}, err
	}
	detail := ConversationDetail{Conversation: conv, Participants: participants}
	if conv.GroupID != nil {
		g, err := s.groupForMember(*conv.GroupID, viewerID)
		if err != nil {
			return ConversationDetail{}, err
		}
		detail.Group = &g
	}
	return detail, nil
}

func (s *Server) listConversations(base string, viewerID int64) ([]Conversation, error) {
	rows, err := s.db.Query(`SELECT c.id FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id
		WHERE cm.user_id = ? AND (cm.hidden_at IS NULL OR cm.hidden_at = '') ORDER BY c.updated_at DESC, c.id DESC`, viewerID)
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
	out := make([]Conversation, 0, len(ids))
	for _, id := range ids {
		conv, err := s.conversationForViewer(base, id, viewerID)
		if err != nil {
			return nil, err
		}
		out = append(out, conv)
	}
	return out, nil
}

func (s *Server) handleHideConversation(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, _, err := s.requireConversationMember(id, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE conversation_members SET hidden_at = ? WHERE conversation_id = ? AND user_id = ?`, nowString(), id, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.senderID(), "conversation.hide", strconv.FormatInt(id, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleUnhideConversation(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, _, err := s.requireConversationMember(id, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE conversation_members SET hidden_at = '' WHERE conversation_id = ? AND user_id = ?`, id, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleListConversations(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	items, err := s.listConversations(s.baseURL(r), p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleGetConversation(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	detail, err := s.conversationDetail(s.baseURL(r), id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func dmKeyFor(a, b int64) string {
	if a < b {
		return strconv.FormatInt(a, 10) + ":" + strconv.FormatInt(b, 10)
	}
	return strconv.FormatInt(b, 10) + ":" + strconv.FormatInt(a, 10)
}

func (s *Server) handleCreateDM(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		UserID int64 `json:"userId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.UserID <= 0 || req.UserID == p.User.ID {
		s.fail(w, r, badRequest("invalid_user", "无效的私聊对象"))
		return
	}
	target, err := s.userByID(req.UserID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target.Kind == "system" || target.Status != "active" {
		s.fail(w, r, badRequest("invalid_user", "无法与该账号发起私聊"))
		return
	}
	key := dmKeyFor(p.User.ID, target.ID)
	var convID int64
	err = s.db.QueryRow(`SELECT id FROM conversations WHERE dm_key = ?`, key).Scan(&convID)
	created := false
	if errors.Is(err, sql.ErrNoRows) {
		tx, err := s.db.Begin()
		if err != nil {
			s.fail(w, r, err)
			return
		}
		defer tx.Rollback()
		now := nowString()
		res, err := tx.Exec(`INSERT INTO conversations(kind, title, dm_key, created_at, updated_at) VALUES ('dm', '', ?, ?, ?)`, key, now, now)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		convID, _ = res.LastInsertId()
		for _, uid := range []int64{p.User.ID, target.ID} {
			if _, err := tx.Exec(`INSERT INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, uid, now); err != nil {
				s.fail(w, r, err)
				return
			}
		}
		if err := tx.Commit(); err != nil {
			s.fail(w, r, err)
			return
		}
		created = true
	} else if err != nil {
		s.fail(w, r, err)
		return
	}
	// Opening a DM again makes a previously hidden conversation visible for this user.
	_, _ = s.db.Exec(`UPDATE conversation_members SET hidden_at = '' WHERE conversation_id = ? AND user_id = ?`, convID, p.User.ID)
	base := s.baseURL(r)
	conv, err := s.conversationForViewer(base, convID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if created {
		s.broadcastConversationCreated(base, convID, []int64{p.User.ID, target.ID})
	}
	writeJSON(w, http.StatusOK, conv)
}

// broadcastConversationCreated sends each participant their own title/avatar view.
func (s *Server) broadcastConversationCreated(base string, convID int64, userIDs []int64) {
	if s.hub == nil {
		return
	}
	for _, uid := range userIDs {
		conv, err := s.conversationForViewer(base, convID, uid)
		if err != nil {
			continue
		}
		s.hub.broadcastToUsers([]int64{uid}, "conversation.created", conv)
	}
}

func (s *Server) handleListMessages(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	convID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var beforeID, afterID *int64
	if raw := strings.TrimSpace(r.URL.Query().Get("beforeId")); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || v <= 0 {
			s.fail(w, r, badRequest("invalid_parameter", "beforeId 无效"))
			return
		}
		beforeID = &v
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("afterId")); raw != "" {
		v, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || v <= 0 {
			s.fail(w, r, badRequest("invalid_parameter", "afterId 无效"))
			return
		}
		afterID = &v
	}
	limit, err := queryInt(r, "limit", 50)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	items, err := s.listMessages(s.baseURL(r), convID, p.User.ID, beforeID, afterID, limit)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func messagePreview(content string, deleted bool, attachmentCount int) string {
	if deleted {
		return "消息已删除"
	}
	trimmed := strings.TrimSpace(content)
	if trimmed == "" {
		if attachmentCount > 0 {
			return "[附件]"
		}
		return ""
	}
	return truncateRunes(trimmed, 140)
}

func (s *Server) messageByID(base string, id int64) (*Message, error) {
	var m Message
	var senderID int64
	var replyTo, onBehalf sql.NullInt64
	var clientID, editedAt, deletedAt sql.NullString
	var pinned int
	err := s.db.QueryRow(`SELECT id, conversation_id, sender_id, content, content_type, reply_to_id, client_id, on_behalf_of_id, created_at, edited_at, deleted_at, pinned
		FROM messages WHERE id = ?`, id).Scan(&m.ID, &m.ConversationID, &senderID, &m.Content, &m.ContentType, &replyTo, &clientID, &onBehalf, &m.CreatedAt, &editedAt, &deletedAt, &pinned)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("message_not_found", "消息不存在")
	}
	if err != nil {
		return nil, err
	}
	sender, err := s.userByID(senderID)
	if err != nil {
		return nil, err
	}
	m.Sender = sender
	m.Pinned = pinned != 0
	m.Attachments = []Attachment{}
	if replyTo.Valid {
		idv := replyTo.Int64
		m.ReplyToID = &idv
		var content string
		var targetDeleted sql.NullString
		if err := s.db.QueryRow(`SELECT content, deleted_at FROM messages WHERE id = ?`, idv).Scan(&content, &targetDeleted); err == nil {
			var attCount int
			_ = s.db.QueryRow(`SELECT COUNT(*) FROM message_attachments WHERE message_id = ?`, idv).Scan(&attCount)
			m.ReplyPreview = messagePreview(content, targetDeleted.Valid, attCount)
		}
	}
	if onBehalf.Valid {
		if u, err := s.userByID(onBehalf.Int64); err == nil {
			m.OnBehalfOf = &u
		}
	}
	if editedAt.Valid {
		v := editedAt.String
		m.EditedAt = &v
	}
	if deletedAt.Valid {
		v := deletedAt.String
		m.DeletedAt = &v
		m.Content = ""
	} else {
		atts, err := s.attachmentsByMessageID(base, id)
		if err != nil {
			return nil, err
		}
		m.Attachments = atts
	}
	return &m, nil
}

// listMessages loads ids first (so rows are closed before per-message metadata queries) and returns ascending order.
func (s *Server) listMessages(base string, convID, viewerID int64, beforeID, afterID *int64, limit int) ([]Message, error) {
	if _, _, _, err := s.requireConversationMember(convID, viewerID); err != nil {
		return nil, err
	}
	query := `SELECT id FROM messages WHERE conversation_id = ?`
	args := []any{convID}
	if beforeID != nil {
		query += ` AND id < ?`
		args = append(args, *beforeID)
	}
	if afterID != nil {
		query += ` AND id > ?`
		args = append(args, *afterID)
	}
	descending := beforeID != nil && afterID == nil
	if descending {
		query += ` ORDER BY id DESC LIMIT ?`
	} else {
		query += ` ORDER BY id ASC LIMIT ?`
	}
	args = append(args, limit)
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
	if descending {
		for i, j := 0, len(ids)-1; i < j; i, j = i+1, j-1 {
			ids[i], ids[j] = ids[j], ids[i]
		}
	}
	out := make([]Message, 0, len(ids))
	for _, id := range ids {
		m, err := s.messageByID(base, id)
		if err != nil {
			return nil, err
		}
		out = append(out, *m)
	}
	return out, nil
}

func (s *Server) handleSendMessage(w http.ResponseWriter, r *http.Request) {
	convID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Content       string  `json:"content"`
		ContentType   string  `json:"contentType"`
		ReplyToID     *int64  `json:"replyToId"`
		AttachmentIDs []int64 `json:"attachmentIds"`
		ClientID      string  `json:"clientId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	msg, err := s.createMessage(s.baseURL(r), contextPrincipal(r.Context()), createMessageInput{
		ConversationID: convID, Content: req.Content, ContentType: req.ContentType, ReplyToID: req.ReplyToID,
		AttachmentIDs: req.AttachmentIDs, ClientID: req.ClientID,
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, msg)
}

type createMessageInput struct {
	ConversationID int64
	Content        string
	ContentType    string
	ReplyToID      *int64
	AttachmentIDs  []int64
	ClientID       string
}

var mentionRE = regexp.MustCompile(`@([a-z0-9_.-]{3,32})`)

func (s *Server) createMessage(base string, p *principal, in createMessageInput) (*Message, error) {
	conv, _, _, err := s.requireConversationMember(in.ConversationID, p.User.ID)
	if err != nil {
		return nil, err
	}
	if p.User.Status != "active" || (p.Agent != nil && p.Agent.Status != "active") {
		return nil, forbidden("account_disabled", "账号已禁用")
	}
	if conv.Kind == "group" && conv.GroupID.Valid {
		var allMuted int
		var role string
		var mutedUntil sql.NullString
		err := s.db.QueryRow(`SELECT COALESCE(g.all_muted, 0), COALESCE(gm.role, ''), gm.muted_until
			FROM groups g LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ? AND gm.banned = 0
			WHERE g.id = ?`, p.User.ID, conv.GroupID.Int64).Scan(&allMuted, &role, &mutedUntil)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if allMuted != 0 && role != "owner" && role != "admin" {
			return nil, forbidden("group_all_muted", "群全员禁言中")
		}
		if mutedUntil.Valid && mutedUntil.String != "" && parseTime(mutedUntil.String).After(timeNow()) {
			return nil, forbidden("group_muted", "你已被禁言至 "+parseTime(mutedUntil.String).In(time.Local).Format("15:04"))
		}
	}
	if in.ContentType == "" {
		in.ContentType = "text"
	}
	if in.ContentType != "text" && in.ContentType != "markdown" {
		return nil, badRequest("invalid_content_type", "contentType 必须是 text 或 markdown")
	}
	if len([]rune(in.Content)) > 20000 {
		return nil, badRequest("content_too_long", "消息内容不能超过 20000 个字符")
	}
	if strings.TrimSpace(in.Content) == "" && len(in.AttachmentIDs) == 0 {
		return nil, badRequest("empty_message", "消息内容不能为空")
	}
	in.ClientID = strings.TrimSpace(in.ClientID)
	if len(in.ClientID) > 128 {
		return nil, badRequest("invalid_client_id", "clientId 过长")
	}
	if len(in.AttachmentIDs) > 20 {
		return nil, badRequest("too_many_attachments", "单条消息最多 20 个附件")
	}
	senderID := p.senderID()
	effectiveID := p.User.ID

	if in.ReplyToID != nil {
		var targetConv int64
		err := s.db.QueryRow(`SELECT conversation_id FROM messages WHERE id = ?`, *in.ReplyToID).Scan(&targetConv)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && targetConv != in.ConversationID) {
			return nil, badRequest("invalid_reply", "回复的消息不存在于当前会话")
		}
		if err != nil {
			return nil, err
		}
	}

	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	if in.ClientID != "" {
		var existingID int64
		var createdAt string
		var existingConv int64
		err := tx.QueryRow(`SELECT id, created_at, conversation_id FROM messages WHERE sender_id = ? AND client_id = ?`, senderID, in.ClientID).
			Scan(&existingID, &createdAt, &existingConv)
		if err == nil {
			if timeSince(createdAt) < 5*60*1000000000 {
				_ = tx.Rollback()
				existing, err := s.messageByID(base, existingID)
				if err != nil {
					return nil, err
				}
				return existing, nil
			}
			if _, err := tx.Exec(`UPDATE messages SET client_id = NULL WHERE id = ?`, existingID); err != nil {
				return nil, err
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}

	attachmentIDs := dedupeInt64(in.AttachmentIDs)
	for _, aid := range attachmentIDs {
		var uploader int64
		err := tx.QueryRow(`SELECT uploader_id FROM attachments WHERE id = ?`, aid).Scan(&uploader)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, badRequest("attachment_not_found", "附件不存在")
		}
		if err != nil {
			return nil, err
		}
		if uploader != senderID && uploader != effectiveID {
			return nil, forbidden("attachment_forbidden", "不能使用他人上传的附件")
		}
		var used int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM message_attachments WHERE attachment_id = ?`, aid).Scan(&used); err != nil {
			return nil, err
		}
		if used > 0 {
			return nil, badRequest("attachment_in_use", "附件已被其他消息使用")
		}
	}

	now := nowString()
	var clientID any
	if in.ClientID != "" {
		clientID = in.ClientID
	}
	var replyTo any
	if in.ReplyToID != nil {
		replyTo = *in.ReplyToID
	}
	var onBehalf any
	if p.OnBehalf != nil {
		onBehalf = p.OnBehalf.ID
	}
	res, err := tx.Exec(`INSERT INTO messages(conversation_id, sender_id, content, content_type, reply_to_id, client_id, on_behalf_of_id, created_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, in.ConversationID, senderID, in.Content, in.ContentType, replyTo, clientID, onBehalf, now)
	if err != nil {
		return nil, err
	}
	msgID, _ := res.LastInsertId()
	for _, aid := range attachmentIDs {
		if _, err := tx.Exec(`INSERT INTO message_attachments(message_id, attachment_id) VALUES (?, ?)`, msgID, aid); err != nil {
			return nil, err
		}
	}
	if _, err := tx.Exec(`UPDATE conversations SET updated_at = ? WHERE id = ?`, now, in.ConversationID); err != nil {
		return nil, err
	}
	// Any new message brings a hidden conversation back for every member.
	if _, err := tx.Exec(`UPDATE conversation_members SET hidden_at = '' WHERE conversation_id = ?`, in.ConversationID); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	msg, err := s.messageByID(base, msgID)
	if err != nil {
		return nil, err
	}
	s.afterMessageCreated(base, p, conv, msg)
	return msg, nil
}

func timeSince(rfc3339 string) int64 {
	t := parseTime(rfc3339)
	if t.IsZero() {
		return 1 << 62
	}
	return int64(timeNow().Sub(t))
}

func dedupeInt64(list []int64) []int64 {
	seen := make(map[int64]bool, len(list))
	out := make([]int64, 0, len(list))
	for _, id := range list {
		if id <= 0 {
			continue
		}
		if !seen[id] {
			seen[id] = true
			out = append(out, id)
		}
	}
	return out
}

// afterMessageCreated performs best-effort notification + WebSocket side effects.
func (s *Server) afterMessageCreated(base string, p *principal, conv *convRow, msg *Message) {
	participantIDs, err := s.conversationParticipantIDs(conv.ID)
	if err != nil {
		s.logger.Printf("message side effects: load participants: %v", err)
		return
	}
	preview := messagePreview(msg.Content, false, len(msg.Attachments))
	if preview == "" {
		preview = "新消息"
	}
	notified := map[int64]bool{}
	// DM notification to the other participants (only for actual DM conversations).
	if conv.Kind == "dm" {
		for _, uid := range participantIDs {
			if uid == msg.Sender.ID || uid == p.User.ID || uid == p.senderID() {
				continue
			}
			if !s.prefAllows(uid, "dm") {
				continue
			}
			if _, err := s.notifyUser(uid, "dm", "新私信", preview, &msg.Sender.ID, "/chat?c="+strconv.FormatInt(conv.ID, 10)); err != nil {
				s.logger.Printf("dm notification failed: %v", err)
			}
			notified[uid] = true
		}
	}
	// @username mentions, plus replies to my message.
	for _, match := range mentionRE.FindAllStringSubmatch(msg.Content, -1) {
		username := strings.ToLower(match[1])
		u, err := s.userByUsername(username)
		if err != nil || u.Status != "active" || u.Kind == "system" {
			continue
		}
		if u.ID == msg.Sender.ID || u.ID == p.User.ID || u.ID == p.senderID() || notified[u.ID] {
			continue
		}
		member, _, _, err := s.requireConversationMember(conv.ID, u.ID)
		if err != nil || member == nil {
			continue
		}
		if !s.prefAllows(u.ID, "mention") {
			continue
		}
		body := truncateRunes(msg.Sender.DisplayName+"："+preview, 180)
		if _, err := s.notifyUser(u.ID, "mention", "有人提到了你", body, &msg.Sender.ID, "/chat?c="+strconv.FormatInt(conv.ID, 10)); err != nil {
			s.logger.Printf("mention notification failed: %v", err)
		}
		notified[u.ID] = true
	}
	if msg.ReplyToID != nil {
		var targetSender int64
		if err := s.db.QueryRow(`SELECT sender_id FROM messages WHERE id = ?`, *msg.ReplyToID).Scan(&targetSender); err == nil {
			if targetSender != msg.Sender.ID && targetSender != p.User.ID && targetSender != p.senderID() && !notified[targetSender] {
				member, _, _, err := s.requireConversationMember(conv.ID, targetSender)
				if err == nil && member != nil && s.prefAllows(targetSender, "mention") {
					body := truncateRunes(msg.Sender.DisplayName+" 回复了你："+preview, 180)
					if _, err := s.notifyUser(targetSender, "mention", "有人回复了你的消息", body, &msg.Sender.ID, "/chat?c="+strconv.FormatInt(conv.ID, 10)); err != nil {
						s.logger.Printf("reply notification failed: %v", err)
					}
					notified[targetSender] = true
				}
			}
		}
	}
	// Generic group-message notifications for members who were not already notified.
	if conv.Kind == "group" {
		for _, uid := range participantIDs {
			if uid == msg.Sender.ID || uid == p.User.ID || uid == p.senderID() || notified[uid] {
				continue
			}
			_, _, muted, err := s.conversationMember(conv.ID, uid)
			if err != nil || muted || !s.prefAllows(uid, "group") {
				continue
			}
			title := conv.Title
			if title == "" {
				title = "群消息"
			}
			if _, err := s.notifyUser(uid, "group_message", title, truncateRunes(msg.Sender.DisplayName+"："+preview, 180), &msg.Sender.ID, "/chat?c="+strconv.FormatInt(conv.ID, 10)); err != nil {
				s.logger.Printf("group notification failed: %v", err)
			}
		}
	}
	if s.hub != nil {
		s.hub.broadcastToUsers(participantIDs, "message.created", msg)
	}
}

func (s *Server) handleEditMessage(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	base := s.baseURL(r)
	msg, err := s.messageByID(base, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if msg.DeletedAt != nil {
		s.fail(w, r, notFound("message_not_found", "消息不存在"))
		return
	}
	if msg.Sender.ID != p.senderID() {
		s.fail(w, r, forbidden("not_sender", "只有发送者可以编辑消息"))
		return
	}
	if _, _, _, err := s.requireConversationMember(msg.ConversationID, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Content string `json:"content"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if strings.TrimSpace(req.Content) == "" {
		s.fail(w, r, badRequest("empty_message", "消息内容不能为空"))
		return
	}
	if len([]rune(req.Content)) > 20000 {
		s.fail(w, r, badRequest("content_too_long", "消息内容不能超过 20000 个字符"))
		return
	}
	now := nowString()
	if _, err := s.db.Exec(`UPDATE messages SET content = ?, edited_at = ? WHERE id = ?`, req.Content, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	updated, err := s.messageByID(base, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if ids, err := s.conversationParticipantIDs(msg.ConversationID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "message.updated", updated)
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleDeleteMessage(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	base := s.baseURL(r)
	msg, err := s.messageByID(base, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	allowed := msg.Sender.ID == p.senderID() || p.isAdmin()
	if !allowed {
		conv, err := s.convByID(msg.ConversationID)
		if err == nil && conv.Kind == "group" && conv.GroupID.Valid {
			role, err := s.groupMemberRole(conv.GroupID.Int64, p.User.ID)
			if err == nil && (role == "owner" || role == "admin") {
				allowed = true
			}
		}
	}
	if !allowed {
		s.fail(w, r, forbidden("forbidden", "无权删除该消息"))
		return
	}
	if msg.DeletedAt == nil {
		if _, err := s.db.Exec(`UPDATE messages SET content = '', deleted_at = ? WHERE id = ?`, nowString(), id); err != nil {
			s.fail(w, r, err)
			return
		}
		if ids, err := s.conversationParticipantIDs(msg.ConversationID); err == nil && s.hub != nil {
			s.hub.broadcastToUsers(ids, "message.deleted", map[string]any{"id": id, "conversationId": msg.ConversationID})
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleReadConversation(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	convID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, _, err := s.requireConversationMember(convID, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		MessageID int64 `json:"messageId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.MessageID <= 0 {
		s.fail(w, r, badRequest("invalid_message_id", "messageId 必须是正整数"))
		return
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE id = ? AND conversation_id = ?`, req.MessageID, convID).Scan(&exists); err != nil {
		s.fail(w, r, err)
		return
	}
	if exists == 0 {
		s.fail(w, r, badRequest("invalid_message_id", "消息不在当前会话中"))
		return
	}
	lastRead, _, _, err := s.conversationMember(convID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if req.MessageID > lastRead {
		if _, err := s.db.Exec(`UPDATE conversation_members SET last_read_message_id = ? WHERE conversation_id = ? AND user_id = ?`, req.MessageID, convID, p.User.ID); err != nil {
			s.fail(w, r, err)
			return
		}
		lastRead = req.MessageID
	}
	if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "conversation.read", map[string]any{"conversationId": convID, "userId": p.User.ID, "messageId": lastRead})
	}
	writeJSON(w, http.StatusOK, map[string]any{"lastReadMessageId": lastRead})
}

func (s *Server) handleListPinnedMessages(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	convID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	conv, err := s.convByID(convID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, _, err := s.requireConversationMember(convID, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	if conv.Kind != "group" {
		writeJSON(w, http.StatusOK, map[string]any{"items": []Message{}})
		return
	}
	rows, err := s.db.Query(`SELECT id FROM messages WHERE conversation_id = ? AND pinned = 1 AND deleted_at IS NULL ORDER BY id DESC LIMIT 3`, convID)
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
	items := make([]Message, 0, len(ids))
	for _, id := range ids {
		msg, err := s.messageByID(s.baseURL(r), id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, *msg)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) setMessagePinned(w http.ResponseWriter, r *http.Request, pinned bool) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	msg, err := s.messageByID(s.baseURL(r), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	conv, err := s.convByID(msg.ConversationID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if conv.Kind != "group" || !conv.GroupID.Valid {
		s.fail(w, r, badRequest("not_group_message", "只有群消息可以设为精华"))
		return
	}
	role, err := s.groupMemberRole(conv.GroupID.Int64, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role != "owner" && role != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有群主或管理员可以设置精华消息"))
		return
	}
	if msg.DeletedAt != nil {
		s.fail(w, r, badRequest("message_deleted", "已删除的消息不能设为精华"))
		return
	}
	if pinned {
		var count int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE conversation_id = ? AND pinned = 1 AND deleted_at IS NULL`, msg.ConversationID).Scan(&count); err != nil {
			s.fail(w, r, err)
			return
		}
		if !msg.Pinned && count >= 3 {
			s.fail(w, r, badRequest("pin_limit", "每个群最多保留 3 条精华消息"))
			return
		}
	}
	if _, err := s.db.Exec(`UPDATE messages SET pinned = ? WHERE id = ?`, boolInt(pinned), id); err != nil {
		s.fail(w, r, err)
		return
	}
	updated, err := s.messageByID(s.baseURL(r), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub != nil {
		if ids, err := s.conversationParticipantIDs(msg.ConversationID); err == nil {
			s.hub.broadcastToUsers(ids, "message.updated", map[string]any{"conversationId": msg.ConversationID, "messageId": id, "pinned": pinned})
		}
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handlePinMessage(w http.ResponseWriter, r *http.Request) {
	s.setMessagePinned(w, r, true)
}

func (s *Server) handleUnpinMessage(w http.ResponseWriter, r *http.Request) {
	s.setMessagePinned(w, r, false)
}
