package hearth

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

func (s *Server) groupMemberRole(groupID, userID int64) (string, error) {
	var role string
	err := s.db.QueryRow(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`, groupID, userID).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return role, err
}

// groupForMember returns a group only to one of its members.
func (s *Server) groupForMember(groupID, viewerID int64) (Group, error) {
	var g Group
	var role sql.NullString
	var discoverable int
	err := s.db.QueryRow(`SELECT g.id, g.name, g.owner_id, g.announcement, g.conversation_id, g.created_at,
		g.description, g.avatar, g.discoverable, g.join_policy, gm.role,
		(SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id)
		FROM groups g LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ? WHERE g.id = ?`, viewerID, groupID).
		Scan(&g.ID, &g.Name, &g.OwnerID, &g.Announcement, &g.ConversationID, &g.CreatedAt,
			&g.Description, &g.Avatar, &discoverable, &g.JoinPolicy, &role, &g.MemberCount)
	if errors.Is(err, sql.ErrNoRows) {
		return g, notFound("group_not_found", "群组不存在")
	}
	if err != nil {
		return g, err
	}
	if !role.Valid {
		return g, forbidden("not_a_member", "你不是该群成员")
	}
	g.Role = role.String
	g.Discoverable = discoverable != 0
	g.Joined = true
	return g, nil
}

func (s *Server) groupDetail(groupID, viewerID int64) (GroupDetail, error) {
	g, err := s.groupForMember(groupID, viewerID)
	if err != nil {
		return GroupDetail{}, err
	}
	rows, err := s.db.Query(`SELECT u.id, u.username, u.display_name, u.avatar, u.kind, u.role, u.status, COALESCE(u.email, ''), u.bio, u.created_at, gm.role
		FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ?
		ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.id`, groupID)
	if err != nil {
		return GroupDetail{}, err
	}
	defer rows.Close()
	members := []GroupMember{}
	for rows.Next() {
		var m GroupMember
		var u User
		err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Kind, &u.Role, &u.Status, &u.Email, &u.Bio, &u.CreatedAt, &m.Role)
		if err != nil {
			return GroupDetail{}, err
		}
		m.User = u
		members = append(members, m)
	}
	if err := rows.Err(); err != nil {
		return GroupDetail{}, err
	}
	return GroupDetail{Group: g, Members: members}, nil
}

func (s *Server) handleListGroups(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	rows, err := s.db.Query(`SELECT g.id FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY g.created_at DESC, g.id DESC`, p.User.ID)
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
	items := make([]Group, 0, len(ids))
	for _, id := range ids {
		g, err := s.groupForMember(id, p.User.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, g)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) groupDirectoryEntry(groupID, viewerID int64) (Group, error) {
	var g Group
	var discoverable, joined, pending int
	var role sql.NullString
	err := s.db.QueryRow(`SELECT g.id, g.name, g.owner_id, g.announcement, g.conversation_id, g.created_at,
		g.description, g.avatar, g.discoverable, g.join_policy,
		(SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id),
		gm.role,
		(SELECT COUNT(*) FROM group_members m2 WHERE m2.group_id = g.id AND m2.user_id = ?),
		(SELECT COUNT(*) FROM group_join_requests r WHERE r.group_id = g.id AND r.user_id = ? AND r.status = 'pending')
		FROM groups g LEFT JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
		WHERE g.id = ? AND g.discoverable = 1`, viewerID, viewerID, viewerID, groupID).
		Scan(&g.ID, &g.Name, &g.OwnerID, &g.Announcement, &g.ConversationID, &g.CreatedAt,
			&g.Description, &g.Avatar, &discoverable, &g.JoinPolicy, &g.MemberCount, &role, &joined, &pending)
	if errors.Is(err, sql.ErrNoRows) {
		return g, notFound("group_not_found", "群组不存在或未公开")
	}
	if err != nil {
		return g, err
	}
	if role.Valid {
		g.Role = role.String
	}
	g.Discoverable = discoverable != 0
	g.Joined = joined > 0
	g.Pending = pending > 0
	return g, nil
}

func (s *Server) handleDiscoverGroups(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	search := strings.TrimSpace(r.URL.Query().Get("search"))
	if len([]rune(search)) > 100 {
		s.fail(w, r, badRequest("invalid_search", "搜索词过长"))
		return
	}
	query := `SELECT g.id FROM groups g WHERE g.discoverable = 1`
	args := []any{}
	if search != "" {
		pat := likePattern(search)
		query += ` AND (g.name LIKE ? ESCAPE '\' OR g.description LIKE ? ESCAPE '\')`
		args = append(args, pat, pat)
	}
	query += ` ORDER BY (SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id) DESC, g.id DESC LIMIT 100`
	rows, err := s.db.Query(query, args...)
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
	items := make([]Group, 0, len(ids))
	for _, id := range ids {
		g, err := s.groupDirectoryEntry(id, p.User.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, g)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleJoinGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var name string
	var convID int64
	var policy string
	err = s.db.QueryRow(`SELECT name, conversation_id, join_policy FROM groups WHERE id = ?`, groupID).Scan(&name, &convID, &policy)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("group_not_found", "群组不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role != "" {
		writeJSON(w, http.StatusOK, map[string]any{"status": "joined", "joined": true, "conversationId": convID})
		return
	}
	if policy == "closed" {
		s.fail(w, r, forbidden("group_join_closed", "该群仅限邀请，不能直接加入"))
		return
	}
	if policy == "open" {
		tx, err := s.db.Begin()
		if err != nil {
			s.fail(w, r, err)
			return
		}
		defer tx.Rollback()
		now := nowString()
		if _, err := tx.Exec(`INSERT OR IGNORE INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`, groupID, p.User.ID, now); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, p.User.ID, now); err != nil {
			s.fail(w, r, err)
			return
		}
		if err := tx.Commit(); err != nil {
			s.fail(w, r, err)
			return
		}
		s.broadcastConversationCreated(s.baseURL(r), convID, []int64{p.User.ID})
		if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
			s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "joined", "joined": true, "conversationId": convID})
		return
	}
	// approval（默认）：写入或重置一条待审批申请。
	_, err = s.db.Exec(`INSERT INTO group_join_requests(group_id, user_id, status, created_at) VALUES (?, ?, 'pending', ?)
		ON CONFLICT(group_id, user_id) DO UPDATE SET status = 'pending', created_at = excluded.created_at`, groupID, p.User.ID, nowString())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	_ = name
	writeJSON(w, http.StatusOK, map[string]any{"status": "pending", "pending": true})
}

func (s *Server) groupJoinManagementRole(w http.ResponseWriter, r *http.Request, groupID int64) (string, bool) {
	p := contextPrincipal(r.Context())
	role, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return "", false
	}
	if role == "" {
		var exists int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM groups WHERE id = ?`, groupID).Scan(&exists); err != nil {
			s.fail(w, r, err)
			return "", false
		}
		if exists == 0 {
			s.fail(w, r, notFound("group_not_found", "群组不存在"))
		} else {
			s.fail(w, r, forbidden("not_a_member", "你不是该群成员"))
		}
		return "", false
	}
	if role != "owner" && role != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有群主或管理员可以审批入群申请"))
		return "", false
	}
	return role, true
}

func (s *Server) handleListGroupJoinRequests(w http.ResponseWriter, r *http.Request) {
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, ok := s.groupJoinManagementRole(w, r, groupID); !ok {
		return
	}
	rows, err := s.db.Query(`SELECT user_id, status, created_at FROM group_join_requests WHERE group_id = ? AND status = 'pending' ORDER BY created_at, user_id`, groupID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	type row struct {
		userID    int64
		status    string
		createdAt string
	}
	list := []row{}
	for rows.Next() {
		var item row
		if err := rows.Scan(&item.userID, &item.status, &item.createdAt); err != nil {
			rows.Close()
			s.fail(w, r, err)
			return
		}
		list = append(list, item)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		s.fail(w, r, err)
		return
	}
	rows.Close()
	items := make([]GroupJoinRequest, 0, len(list))
	for _, item := range list {
		u, err := s.userByID(item.userID)
		if err != nil {
			continue
		}
		items = append(items, GroupJoinRequest{GroupID: groupID, UserID: item.userID, User: u, Status: item.status, CreatedAt: item.createdAt})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) resolveGroupJoinRequest(w http.ResponseWriter, r *http.Request, approve bool) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	userID, err := pathID(r, "userId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, ok := s.groupJoinManagementRole(w, r, groupID); !ok {
		return
	}
	var name string
	var convID int64
	if err := s.db.QueryRow(`SELECT name, conversation_id FROM groups WHERE id = ?`, groupID).Scan(&name, &convID); err != nil {
		s.fail(w, r, err)
		return
	}
	var status string
	err = s.db.QueryRow(`SELECT status FROM group_join_requests WHERE group_id = ? AND user_id = ?`, groupID, userID).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("join_request_not_found", "入群申请不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if status != "pending" {
		s.fail(w, r, conflict("join_request_resolved", "该入群申请已处理"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	targetStatus := "rejected"
	if approve {
		targetStatus = "approved"
	}
	if _, err := tx.Exec(`UPDATE group_join_requests SET status = ? WHERE group_id = ? AND user_id = ? AND status = 'pending'`, targetStatus, groupID, userID); err != nil {
		s.fail(w, r, err)
		return
	}
	if approve {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`, groupID, userID, now); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, userID, now); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if approve {
		s.broadcastConversationCreated(s.baseURL(r), convID, []int64{userID})
		if _, err := s.notifyUser(userID, "group_join", "入群申请已通过", "你已加入群聊「"+name+"」", &p.User.ID, "/chat?c="+strconv.FormatInt(convID, 10)); err != nil {
			s.logger.Printf("group join notification failed: %v", err)
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "approved"})
	} else {
		if _, err := s.notifyUser(userID, "group_join", "入群申请未通过", "你申请加入的群聊「"+name+"」未通过", &p.User.ID, "/groups"); err != nil {
			s.logger.Printf("group join notification failed: %v", err)
		}
		writeJSON(w, http.StatusOK, map[string]any{"status": "rejected"})
	}
}

func (s *Server) handleApproveGroupJoinRequest(w http.ResponseWriter, r *http.Request) {
	s.resolveGroupJoinRequest(w, r, true)
}

func (s *Server) handleRejectGroupJoinRequest(w http.ResponseWriter, r *http.Request) {
	s.resolveGroupJoinRequest(w, r, false)
}

func (s *Server) handleCreateGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Name string `json:"name"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 100 {
		s.fail(w, r, badRequest("invalid_name", "群名称需为 1-100 个字符"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	res, err := tx.Exec(`INSERT INTO conversations(kind, title, created_at, updated_at) VALUES ('group', ?, ?, ?)`, req.Name, now, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	convID, _ := res.LastInsertId()
	res, err = tx.Exec(`INSERT INTO groups(name, owner_id, announcement, conversation_id, created_at) VALUES (?, ?, '', ?, ?)`, req.Name, p.User.ID, convID, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	groupID, _ := res.LastInsertId()
	if _, err := tx.Exec(`UPDATE conversations SET group_id = ? WHERE id = ?`, groupID, convID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`INSERT INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`, groupID, p.User.ID, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`INSERT INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, p.User.ID, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	base := s.baseURL(r)
	g, err := s.groupForMember(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.broadcastConversationCreated(base, convID, []int64{p.User.ID})
	writeJSON(w, http.StatusCreated, g)
}

func (s *Server) handleGetGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	detail, err := s.groupDetail(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleUpdateGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role == "" {
		s.fail(w, r, forbidden("not_a_member", "你不是该群成员"))
		return
	}
	if role != "owner" && role != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有群主或管理员可以修改群设置"))
		return
	}
	var req struct {
		Name         *string `json:"name"`
		Announcement *string `json:"announcement"`
		Description  *string `json:"description"`
		Avatar       *string `json:"avatar"`
		Discoverable *bool   `json:"discoverable"`
		JoinPolicy   *string `json:"joinPolicy"`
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
	convID := int64(0)
	if err := tx.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, groupID).Scan(&convID); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Name != nil {
		v := strings.TrimSpace(*req.Name)
		if v == "" || len([]rune(v)) > 100 {
			s.fail(w, r, badRequest("invalid_name", "群名称需为 1-100 个字符"))
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET name = ? WHERE id = ?`, v, groupID); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`UPDATE conversations SET title = ? WHERE id = ?`, v, convID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Announcement != nil {
		if len([]rune(*req.Announcement)) > 4000 {
			s.fail(w, r, badRequest("invalid_announcement", "群公告过长"))
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET announcement = ? WHERE id = ?`, *req.Announcement, groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Description != nil {
		if len([]rune(*req.Description)) > 1000 {
			s.fail(w, r, badRequest("invalid_description", "群简介过长"))
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET description = ? WHERE id = ?`, strings.TrimSpace(*req.Description), groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Avatar != nil {
		if len(*req.Avatar) > 1000 {
			s.fail(w, r, badRequest("invalid_avatar", "群头像地址过长"))
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET avatar = ? WHERE id = ?`, strings.TrimSpace(*req.Avatar), groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.Discoverable != nil {
		if _, err := tx.Exec(`UPDATE groups SET discoverable = ? WHERE id = ?`, boolInt(*req.Discoverable), groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if req.JoinPolicy != nil {
		if *req.JoinPolicy != "open" && *req.JoinPolicy != "approval" && *req.JoinPolicy != "closed" {
			s.fail(w, r, badRequest("invalid_join_policy", "joinPolicy 必须是 open、approval 或 closed"))
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET join_policy = ? WHERE id = ?`, *req.JoinPolicy, groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	g, err := s.groupForMember(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
	}
	writeJSON(w, http.StatusOK, g)
}

func (s *Server) handleDeleteGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role == "" {
		s.fail(w, r, notFound("group_not_found", "群组不存在"))
		return
	}
	if role != "owner" {
		s.fail(w, r, forbidden("forbidden", "只有群主可以解散群组"))
		return
	}
	var convID int64
	if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, groupID).Scan(&convID); err != nil {
		s.fail(w, r, err)
		return
	}
	ids, _ := s.conversationParticipantIDs(convID)
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)`,
		`DELETE FROM messages WHERE conversation_id = ?`,
		`DELETE FROM conversation_members WHERE conversation_id = ?`,
		`DELETE FROM project_groups WHERE group_id = ?`,
		`DELETE FROM group_join_requests WHERE group_id = ?`,
		`DELETE FROM group_members WHERE group_id = ?`,
		`DELETE FROM conversations WHERE id = ?`,
		`DELETE FROM groups WHERE id = ?`,
	} {
		arg := convID
		if strings.Contains(q, "group_id = ?") {
			arg = groupID
		}
		if _, err := tx.Exec(q, arg); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAddGroupMember(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role == "" {
		s.fail(w, r, forbidden("not_a_member", "你不是该群成员"))
		return
	}
	if role != "owner" && role != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有群主或管理员可以添加成员"))
		return
	}
	var req struct {
		UserID int64 `json:"userId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.UserID <= 0 {
		s.fail(w, r, badRequest("invalid_user", "无效的用户"))
		return
	}
	target, err := s.userByID(req.UserID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target.Status != "active" || target.Kind == "system" {
		s.fail(w, r, badRequest("invalid_user", "该账号不能被加入群组"))
		return
	}
	var convID int64
	if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, groupID).Scan(&convID); err != nil {
		s.fail(w, r, err)
		return
	}
	var existing int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM group_members WHERE group_id = ? AND user_id = ?`, groupID, req.UserID).Scan(&existing); err != nil {
		s.fail(w, r, err)
		return
	}
	if existing > 0 {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	if _, err := tx.Exec(`INSERT INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`, groupID, req.UserID, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`INSERT OR IGNORE INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, req.UserID, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	base := s.baseURL(r)
	s.broadcastConversationCreated(base, convID, []int64{req.UserID})
	if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRemoveGroupMember(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	targetID, err := pathID(r, "userId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	callerRole, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if callerRole == "" {
		s.fail(w, r, forbidden("not_a_member", "你不是该群成员"))
		return
	}
	targetRole, err := s.groupMemberRole(groupID, targetID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if targetRole == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if targetRole == "owner" {
		s.fail(w, r, forbidden("owner_cannot_leave", "群主不能退出或被移除，请先转让群主"))
		return
	}
	if p.User.ID != targetID && callerRole != "owner" && callerRole != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有群主或管理员可以移除成员"))
		return
	}
	var convID int64
	if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, groupID).Scan(&convID); err != nil {
		s.fail(w, r, err)
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?`, groupID, targetID); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM conversation_members WHERE conversation_id = ? AND user_id = ?`, convID, targetID); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleUpdateGroupMember(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	groupID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	targetID, err := pathID(r, "userId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	callerRole, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if callerRole != "owner" {
		s.fail(w, r, forbidden("forbidden", "只有群主可以调整成员角色"))
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Role != "admin" && req.Role != "member" && req.Role != "owner" {
		s.fail(w, r, badRequest("invalid_role", "角色必须是 admin、member 或 owner"))
		return
	}
	if targetID == p.User.ID {
		if req.Role != "owner" {
			s.fail(w, r, forbidden("owner_cannot_demote", "群主不能降级自己，请转让群主"))
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	targetRole, err := s.groupMemberRole(groupID, targetID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if targetRole == "" {
		s.fail(w, r, badRequest("not_a_member", "目标用户不是群成员"))
		return
	}
	if targetRole == "owner" {
		s.fail(w, r, forbidden("owner_cannot_demote", "不能调整群主的角色"))
		return
	}
	var convID int64
	if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, groupID).Scan(&convID); err != nil {
		s.fail(w, r, err)
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if req.Role == "owner" {
		if _, err := tx.Exec(`UPDATE group_members SET role = 'member' WHERE group_id = ? AND user_id = ?`, groupID, p.User.ID); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`UPDATE group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?`, groupID, targetID); err != nil {
			s.fail(w, r, err)
			return
		}
		if _, err := tx.Exec(`UPDATE groups SET owner_id = ? WHERE id = ?`, targetID, groupID); err != nil {
			s.fail(w, r, err)
			return
		}
	} else {
		if _, err := tx.Exec(`UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?`, req.Role, groupID, targetID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
		s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": groupID})
	}
	w.WriteHeader(http.StatusNoContent)
}
