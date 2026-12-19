package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"
)

type mcpTool struct {
	Name        string
	Scope       string
	Description string
	InputSchema map[string]any
}

func jsonProp(typ string) map[string]any { return map[string]any{"type": typ} }

func schemaObject(props map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		requiredAny := make([]any, len(required))
		for i, r := range required {
			requiredAny[i] = r
		}
		s["required"] = requiredAny
	}
	return s
}

func intProp() map[string]any    { return map[string]any{"type": "integer"} }
func stringProp() map[string]any { return map[string]any{"type": "string"} }
func enumProp(values ...string) map[string]any {
	vals := make([]any, len(values))
	for i, v := range values {
		vals[i] = v
	}
	return map[string]any{"type": "string", "enum": vals}
}

var mcpTools = []mcpTool{
	{"whoami", "", "返回当前 Agent 身份与权限", schemaObject(map[string]any{})},
	{"list_conversations", "chat:read", "列出可见会话", schemaObject(map[string]any{})},
	{"get_messages", "chat:read", "读取会话消息", schemaObject(map[string]any{"conversationId": intProp(), "limit": intProp(), "beforeId": intProp()}, "conversationId")},
	{"send_message", "chat:write", "向会话发送消息", schemaObject(map[string]any{"conversationId": intProp(), "content": stringProp(), "replyToId": intProp()}, "conversationId", "content")},
	{"list_groups", "chat:read", "列出可见群", schemaObject(map[string]any{})},
	{"create_group", "chat:write", "创建群", schemaObject(map[string]any{"name": stringProp()}, "name")},
	{"add_group_member", "chat:write", "添加群成员", schemaObject(map[string]any{"groupId": intProp(), "userId": intProp()}, "groupId", "userId")},
	{"list_projects", "projects:read", "列出项目", schemaObject(map[string]any{})},
	{"get_project", "projects:read", "查看项目", schemaObject(map[string]any{"projectId": intProp()}, "projectId")},
	{"list_project_tasks", "projects:read", "列出项目任务", schemaObject(map[string]any{"projectId": intProp()}, "projectId")},
	{"create_project", "projects:write", "创建项目", schemaObject(map[string]any{"name": stringProp(), "key": stringProp(), "description": stringProp()}, "name")},
	{"create_task", "projects:write", "创建任务", schemaObject(map[string]any{"projectId": intProp(), "title": stringProp(), "description": stringProp(), "type": enumProp("task", "feature", "bug", "test"), "priority": enumProp("low", "medium", "high", "urgent"), "assigneeId": intProp(), "dueDate": stringProp()}, "projectId", "title")},
	{"update_task", "projects:write", "更新任务", schemaObject(map[string]any{"taskId": intProp(), "title": stringProp(), "description": stringProp(), "status": stringProp(), "priority": stringProp(), "assigneeId": map[string]any{"type": []any{"integer", "null"}}, "dueDate": map[string]any{"type": []any{"string", "null"}}}, "taskId")},
	{"list_feedback", "feedback:read", "列出反馈", schemaObject(map[string]any{"status": stringProp(), "type": stringProp(), "limit": intProp()})},
	{"get_feedback", "feedback:read", "查看反馈详情", schemaObject(map[string]any{"feedbackId": intProp()}, "feedbackId")},
	{"create_feedback", "feedback:write", "创建反馈", schemaObject(map[string]any{"type": enumProp("bug", "suggestion", "question"), "title": stringProp(), "body": stringProp()}, "type", "title", "body")},
	{"comment_feedback", "feedback:write", "评论反馈", schemaObject(map[string]any{"feedbackId": intProp(), "body": stringProp()}, "feedbackId", "body")},
	{"create_thread", "forum:write", "发布论坛帖子", schemaObject(map[string]any{"title": stringProp(), "body": stringProp(), "category": enumProp("general", "help", "showcase")}, "title", "body")},
	{"reply_thread", "forum:write", "回复论坛帖子", schemaObject(map[string]any{"threadId": intProp(), "body": stringProp()}, "threadId", "body")},
	{"get_server_settings", "settings:read", "读取站点设置", schemaObject(map[string]any{})},
	{"update_server_settings", "settings:write", "修改站点设置", schemaObject(map[string]any{"name": stringProp(), "description": stringProp(), "logo": stringProp(), "registration": enumProp("open", "invite", "approval", "closed"), "inviteRequired": map[string]any{"type": "boolean"}, "embedInviteEnabled": map[string]any{"type": "boolean"}, "embedAllowOrigins": map[string]any{"oneOf": []any{map[string]any{"type": "string"}, map[string]any{"type": "array", "items": map[string]any{"type": "string"}}}}})},
}

func (p *principal) allowsScope(scope string) bool {
	if scope == "" || p.Kind == "human" {
		return true
	}
	return p.hasScope(scope)
}

func rpcErrorResponse(id json.RawMessage, code int, message string) map[string]any {
	return map[string]any{"jsonrpc": "2.0", "id": rawID(id), "error": map[string]any{"code": code, "message": message}}
}

func rawID(id json.RawMessage) any {
	if len(id) == 0 {
		return nil
	}
	return id
}

func (s *Server) writeMCPResult(w http.ResponseWriter, id json.RawMessage, result any) {
	writeJSON(w, http.StatusOK, map[string]any{"jsonrpc": "2.0", "id": rawID(id), "result": result})
}

func decodeArgs(raw json.RawMessage, dst any) error {
	if len(raw) == 0 || string(raw) == "null" {
		raw = []byte("{}")
	}
	if err := json.Unmarshal(raw, dst); err != nil {
		return badRequest("invalid_params", "参数格式不正确")
	}
	return nil
}

func (s *Server) handleMCP(w http.ResponseWriter, r *http.Request) {
	p, err := s.authenticateRequest(r)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	const maxBody = 4 << 20
	body, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(body) > maxBody {
		writeJSON(w, http.StatusOK, rpcErrorResponse(nil, -32700, "Parse error"))
		return
	}
	var req struct {
		JSONRPC string          `json:"jsonrpc"`
		ID      json.RawMessage `json:"id"`
		Method  string          `json:"method"`
		Params  json.RawMessage `json:"params"`
	}
	if err := json.Unmarshal(body, &req); err != nil || req.Method == "" {
		writeJSON(w, http.StatusOK, rpcErrorResponse(nil, -32700, "Parse error"))
		return
	}
	if req.JSONRPC != "" && req.JSONRPC != "2.0" {
		writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32600, "Invalid Request"))
		return
	}
	hasID := len(req.ID) > 0
	isNotification := !hasID || string(req.ID) == "null"
	if req.Method == "notifications/initialized" {
		if isNotification {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		s.writeMCPResult(w, req.ID, map[string]any{})
		return
	}
	switch req.Method {
	case "initialize":
		if isNotification {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		s.writeMCPResult(w, req.ID, map[string]any{
			"protocolVersion": "2025-03-26",
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": "hearth", "version": s.cfg.Version},
		})
		return
	case "tools/list":
		if isNotification {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		tools := []map[string]any{}
		for _, t := range mcpTools {
			if !p.allowsScope(t.Scope) {
				continue
			}
			tools = append(tools, map[string]any{"name": t.Name, "description": t.Description, "inputSchema": t.InputSchema})
		}
		s.writeMCPResult(w, req.ID, map[string]any{"tools": tools})
		return
	case "tools/call":
		if isNotification {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		var params struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &params); err != nil || params.Name == "" {
			writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32602, "Invalid params"))
			return
		}
		var tool *mcpTool
		for i := range mcpTools {
			if mcpTools[i].Name == params.Name {
				tool = &mcpTools[i]
				break
			}
		}
		if tool == nil {
			writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32601, "Unknown tool: "+params.Name))
			return
		}
		if !p.allowsScope(tool.Scope) {
			writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32003, "forbidden: missing scope "+tool.Scope))
			return
		}
		result, err := s.callMCPTool(r, p, params.Name, params.Arguments)
		if err != nil {
			var ae *appError
			if errors.As(err, &ae) {
				switch ae.Status {
				case http.StatusBadRequest:
					writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32602, "Invalid params: "+ae.Message))
				case http.StatusForbidden:
					writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32003, "forbidden: "+ae.Message))
				default:
					s.writeMCPResult(w, req.ID, map[string]any{"content": []any{map[string]any{"type": "text", "text": ae.Message}}, "isError": true})
				}
				return
			}
			s.writeMCPResult(w, req.ID, map[string]any{"content": []any{map[string]any{"type": "text", "text": err.Error()}}, "isError": true})
			return
		}
		b, err := json.Marshal(result)
		if err != nil {
			writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32603, "Internal error"))
			return
		}
		s.writeMCPResult(w, req.ID, map[string]any{"content": []any{map[string]any{"type": "text", "text": string(b)}}})
		return
	default:
		if isNotification {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		writeJSON(w, http.StatusOK, rpcErrorResponse(req.ID, -32601, "Method not found"))
	}
}

func (s *Server) callMCPTool(r *http.Request, p *principal, name string, args json.RawMessage) (any, error) {
	base := s.baseURL(r)
	switch name {
	case "whoami":
		scopes := []string{}
		for _, sc := range scopeOrder {
			if p.Scopes[sc] {
				scopes = append(scopes, sc)
			}
		}
		return map[string]any{"agent": p.Agent, "onBehalfOf": p.OnBehalf, "scopes": scopes, "kind": p.Kind}, nil
	case "list_conversations":
		rows, err := s.db.Query(`SELECT conversation_id FROM conversation_members WHERE user_id = ? ORDER BY conversation_id DESC`, p.User.ID)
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
		rows.Close()
		items := make([]Conversation, 0, len(ids))
		for _, id := range ids {
			c, err := s.conversationForViewer(base, id, p.User.ID)
			if err != nil {
				return nil, err
			}
			items = append(items, c)
		}
		return map[string]any{"items": items}, nil
	case "get_messages":
		var a struct {
			ConversationID int64  `json:"conversationId"`
			Limit          int    `json:"limit"`
			BeforeID       *int64 `json:"beforeId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ConversationID <= 0 {
			return nil, badRequest("invalid_params", "conversationId 无效")
		}
		if a.Limit <= 0 {
			a.Limit = 50
		}
		if a.Limit > 200 {
			a.Limit = 200
		}
		if a.BeforeID != nil && *a.BeforeID <= 0 {
			return nil, badRequest("invalid_params", "beforeId 无效")
		}
		items, err := s.listMessages(base, a.ConversationID, p.User.ID, a.BeforeID, nil, a.Limit)
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": items}, nil
	case "send_message":
		var a struct {
			ConversationID int64  `json:"conversationId"`
			Content        string `json:"content"`
			ReplyToID      *int64 `json:"replyToId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ConversationID <= 0 {
			return nil, badRequest("invalid_params", "conversationId 无效")
		}
		msg, err := s.createMessage(base, p, createMessageInput{ConversationID: a.ConversationID, Content: a.Content, ReplyToID: a.ReplyToID})
		if err != nil {
			return nil, err
		}
		return msg, nil
	case "list_groups":
		rows, err := s.db.Query(`SELECT g.id FROM groups g JOIN group_members gm ON gm.group_id = g.id WHERE gm.user_id = ? ORDER BY g.created_at DESC, g.id DESC`, p.User.ID)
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
		rows.Close()
		items := make([]Group, 0, len(ids))
		for _, id := range ids {
			g, err := s.groupForMember(id, p.User.ID)
			if err != nil {
				return nil, err
			}
			items = append(items, g)
		}
		return map[string]any{"items": items}, nil
	case "create_group":
		var a struct {
			Name string `json:"name"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		name := strings.TrimSpace(a.Name)
		if name == "" || len([]rune(name)) > 100 {
			return nil, badRequest("invalid_params", "群名称需为 1-100 个字符")
		}
		tx, err := s.db.Begin()
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		now := nowString()
		res, err := tx.Exec(`INSERT INTO conversations(kind, title, created_at, updated_at) VALUES ('group', ?, ?, ?)`, name, now, now)
		if err != nil {
			return nil, err
		}
		convID, _ := res.LastInsertId()
		res, err = tx.Exec(`INSERT INTO groups(name, owner_id, announcement, conversation_id, created_at) VALUES (?, ?, '', ?, ?)`, name, p.User.ID, convID, now)
		if err != nil {
			return nil, err
		}
		groupId, _ := res.LastInsertId()
		for _, q := range []struct {
			sql  string
			args []any
		}{
			{`UPDATE conversations SET group_id = ? WHERE id = ?`, []any{groupId, convID}},
			{`INSERT INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`, []any{groupId, p.User.ID, now}},
			{`INSERT INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, []any{convID, p.User.ID, now}},
		} {
			if _, err := tx.Exec(q.sql, q.args...); err != nil {
				return nil, err
			}
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		s.broadcastConversationCreated(base, convID, []int64{p.User.ID})
		return s.groupForMember(groupId, p.User.ID)
	case "add_group_member":
		var a struct {
			GroupID int64 `json:"groupId"`
			UserID  int64 `json:"userId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.GroupID <= 0 || a.UserID <= 0 {
			return nil, badRequest("invalid_params", "groupId 与 userId 必填")
		}
		role, err := s.groupMemberRole(a.GroupID, p.User.ID)
		if err != nil {
			return nil, err
		}
		if role != "owner" && role != "admin" {
			return nil, forbidden("forbidden", "只有群主或管理员可以添加成员")
		}
		target, err := s.userByID(a.UserID)
		if err != nil {
			return nil, err
		}
		if target.Status != "active" || target.Kind == "system" {
			return nil, badRequest("invalid_params", "该账号不能被加入群组")
		}
		var convID int64
		if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, a.GroupID).Scan(&convID); err != nil {
			return nil, err
		}
		var existing int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM group_members WHERE group_id = ? AND user_id = ?`, a.GroupID, a.UserID).Scan(&existing); err != nil {
			return nil, err
		}
		if existing == 0 {
			tx, err := s.db.Begin()
			if err != nil {
				return nil, err
			}
			defer tx.Rollback()
			now := nowString()
			if _, err := tx.Exec(`INSERT INTO group_members(group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`, a.GroupID, a.UserID, now); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(`INSERT OR IGNORE INTO conversation_members(conversation_id, user_id, last_read_message_id, muted, joined_at) VALUES (?, ?, 0, 0, ?)`, convID, a.UserID, now); err != nil {
				return nil, err
			}
			if err := tx.Commit(); err != nil {
				return nil, err
			}
			s.broadcastConversationCreated(base, convID, []int64{a.UserID})
			if ids, err := s.conversationParticipantIDs(convID); err == nil && s.hub != nil {
				s.hub.broadcastToUsers(ids, "group.updated", map[string]any{"groupId": a.GroupID})
			}
		}
		return map[string]any{"groupId": a.GroupID, "userId": a.UserID}, nil
	case "list_projects":
		rows, err := s.db.Query(`SELECT project_id FROM project_members WHERE user_id = ? ORDER BY project_id DESC`, p.User.ID)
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
		rows.Close()
		items := make([]Project, 0, len(ids))
		for _, id := range ids {
			proj, err := s.projectForViewer(id, p.User.ID)
			if err != nil {
				return nil, err
			}
			items = append(items, proj)
		}
		return map[string]any{"items": items}, nil
	case "get_project":
		var a struct {
			ProjectID int64 `json:"projectId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ProjectID <= 0 {
			return nil, badRequest("invalid_params", "projectId 必填")
		}
		return s.projectDetail(a.ProjectID, p.User.ID, p.isAdmin())
	case "list_project_tasks":
		var a struct {
			ProjectID int64 `json:"projectId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ProjectID <= 0 {
			return nil, badRequest("invalid_params", "projectId 必填")
		}
		if _, _, err := s.requireProjectMember(a.ProjectID, p.User.ID); err != nil {
			return nil, err
		}
		rows, err := s.db.Query(`SELECT id FROM tasks WHERE project_id = ? ORDER BY id`, a.ProjectID)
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
		rows.Close()
		items := make([]Task, 0, len(ids))
		for _, id := range ids {
			t, err := s.taskByID(base, id)
			if err != nil {
				return nil, err
			}
			items = append(items, *t)
		}
		return map[string]any{"items": items}, nil
	case "create_project":
		var a struct {
			Name        string `json:"name"`
			Key         string `json:"key"`
			Description string `json:"description"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		return s.createProject(p, projectCreateRequest{Name: a.Name, Key: a.Key, Description: a.Description})
	case "create_task":
		var a struct {
			ProjectID int64 `json:"projectId"`
			taskCreateRequest
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ProjectID <= 0 {
			return nil, badRequest("invalid_params", "projectId 必填")
		}
		return s.createTask(a.ProjectID, p, a.taskCreateRequest)
	case "update_task":
		var a struct {
			TaskID int64 `json:"taskId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.TaskID <= 0 {
			return nil, badRequest("invalid_params", "taskId 必填")
		}
		var raw map[string]json.RawMessage
		if err := decodeArgs(args, &raw); err != nil {
			return nil, err
		}
		delete(raw, "taskId")
		patchBytes, _ := json.Marshal(raw)
		var patch taskPatchRequest
		if err := decodeArgs(patchBytes, &patch); err != nil {
			return nil, err
		}
		return s.applyTaskPatch(a.TaskID, p, patch, base)
	case "list_feedback":
		var a struct {
			Status string `json:"status"`
			Type   string `json:"type"`
			Limit  int    `json:"limit"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.Limit <= 0 {
			a.Limit = 50
		}
		if a.Limit > 200 {
			a.Limit = 200
		}
		items, total, err := s.listFeedback(base, p.User.ID, feedbackFilter{Status: a.Status, Type: a.Type, Limit: a.Limit})
		if err != nil {
			return nil, err
		}
		return map[string]any{"items": items, "total": total}, nil
	case "get_feedback":
		var a struct {
			FeedbackID int64 `json:"feedbackId"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.FeedbackID <= 0 {
			return nil, badRequest("invalid_params", "feedbackId 必填")
		}
		return s.feedbackDetail(base, a.FeedbackID, p.User.ID)
	case "create_feedback":
		var a struct {
			Type  string `json:"type"`
			Title string `json:"title"`
			Body  string `json:"body"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		title := strings.TrimSpace(a.Title)
		if !feedbackTypes[a.Type] {
			return nil, badRequest("invalid_params", "type 必须是 bug、suggestion 或 question")
		}
		if title == "" || len([]rune(title)) > 200 {
			return nil, badRequest("invalid_params", "标题需为 1-200 个字符")
		}
		if strings.TrimSpace(a.Body) == "" || len([]rune(a.Body)) > 20000 {
			return nil, badRequest("invalid_params", "正文需为 1-20000 个字符")
		}
		now := nowString()
		res, err := s.db.Exec(`INSERT INTO feedback(type, title, body, status, reporter_id, created_at, updated_at) VALUES (?, ?, ?, 'open', ?, ?, ?)`,
			a.Type, title, a.Body, p.User.ID, now, now)
		if err != nil {
			return nil, err
		}
		id, _ := res.LastInsertId()
		return s.feedbackForViewer(base, id, p.User.ID)
	case "comment_feedback":
		var a struct {
			FeedbackID int64  `json:"feedbackId"`
			Body       string `json:"body"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.FeedbackID <= 0 || strings.TrimSpace(a.Body) == "" || len([]rune(a.Body)) > 5000 {
			return nil, badRequest("invalid_params", "feedbackId 与 body 必填")
		}
		var exists int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE id = ?`, a.FeedbackID).Scan(&exists); err != nil {
			return nil, err
		}
		if exists == 0 {
			return nil, notFound("feedback_not_found", "反馈不存在")
		}
		now := nowString()
		res, err := s.db.Exec(`INSERT INTO feedback_comments(feedback_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, a.FeedbackID, p.User.ID, a.Body, now)
		if err != nil {
			return nil, err
		}
		_, _ = s.db.Exec(`UPDATE feedback SET updated_at = ? WHERE id = ?`, now, a.FeedbackID)
		id, _ := res.LastInsertId()
		author, err := s.userByID(p.User.ID)
		if err != nil {
			return nil, err
		}
		return FeedbackComment{ID: id, Author: author, Body: a.Body, CreatedAt: now}, nil
	case "create_thread":
		var a struct {
			Title    string `json:"title"`
			Body     string `json:"body"`
			Category string `json:"category"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		a.Title = strings.TrimSpace(a.Title)
		if a.Category == "" {
			a.Category = "general"
		}
		if !forumCategories[a.Category] {
			return nil, badRequest("invalid_params", "category 必须是 general、help 或 showcase")
		}
		if a.Title == "" || len([]rune(a.Title)) > 200 || strings.TrimSpace(a.Body) == "" || len([]rune(a.Body)) > 20000 {
			return nil, badRequest("invalid_params", "标题或正文无效")
		}
		tx, err := s.db.Begin()
		if err != nil {
			return nil, err
		}
		defer tx.Rollback()
		now := nowString()
		res, err := tx.Exec(`INSERT INTO forum_threads(title, category, author_id, pinned, locked, created_at) VALUES (?, ?, ?, 0, 0, ?)`, a.Title, a.Category, p.User.ID, now)
		if err != nil {
			return nil, err
		}
		id, _ := res.LastInsertId()
		if _, err := tx.Exec(`INSERT INTO forum_posts(thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, id, p.User.ID, a.Body, now); err != nil {
			return nil, err
		}
		if err := tx.Commit(); err != nil {
			return nil, err
		}
		return s.threadByID(id)
	case "reply_thread":
		var a struct {
			ThreadID int64  `json:"threadId"`
			Body     string `json:"body"`
		}
		if err := decodeArgs(args, &a); err != nil {
			return nil, err
		}
		if a.ThreadID <= 0 || strings.TrimSpace(a.Body) == "" || len([]rune(a.Body)) > 20000 {
			return nil, badRequest("invalid_params", "threadId 与 body 必填")
		}
		var locked int
		err := s.db.QueryRow(`SELECT locked FROM forum_threads WHERE id = ?`, a.ThreadID).Scan(&locked)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, notFound("thread_not_found", "帖子不存在")
		}
		if err != nil {
			return nil, err
		}
		if locked != 0 {
			return nil, forbidden("thread_locked", "帖子已锁定，不能回复")
		}
		now := nowString()
		res, err := s.db.Exec(`INSERT INTO forum_posts(thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, a.ThreadID, p.User.ID, a.Body, now)
		if err != nil {
			return nil, err
		}
		_, _ = s.db.Exec(`UPDATE forum_threads SET last_reply_at = ? WHERE id = ?`, now, a.ThreadID)
		id, _ := res.LastInsertId()
		author, err := s.userByID(p.User.ID)
		if err != nil {
			return nil, err
		}
		return ForumPost{ID: id, Author: author, Body: a.Body, CreatedAt: now}, nil
	case "get_server_settings":
		if !p.isAdmin() {
			return nil, forbidden("forbidden", "需要管理员权限")
		}
		return s.loadInstance(base)
	case "update_server_settings":
		if !p.isAdmin() || (p.Kind != "human" && p.Kind != "delegated") {
			return nil, forbidden("forbidden", "仅 delegated admin 可以修改站点设置")
		}
		if p.Kind != "human" && !p.hasScope("settings:write") {
			return nil, forbidden("missing_scope", "forbidden: missing scope settings:write")
		}
		var patch settingsPatch
		if err := decodeArgs(args, &patch); err != nil {
			return nil, err
		}
		return s.applySettingsPatch(p, patch)
	}
	return nil, notFound("unknown_tool", "未知工具")
}

var (
	_ = sort.Strings
	_ = strconv.Itoa
	_ = time.Now
)
