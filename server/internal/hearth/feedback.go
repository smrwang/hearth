package hearth

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"
)

var feedbackTypes = map[string]bool{"bug": true, "suggestion": true, "question": true}
var feedbackStatuses = map[string]bool{"open": true, "accepted": true, "in_progress": true, "resolved": true, "closed": true, "rejected": true}

func (s *Server) feedbackForViewer(base string, id, viewerID int64) (Feedback, error) {
	var f Feedback
	var reporterID int64
	var taskID sql.NullInt64
	err := s.db.QueryRow(`SELECT id, type, title, body, status, reporter_id, task_id, created_at, updated_at FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).
		Scan(&f.ID, &f.Type, &f.Title, &f.Body, &f.Status, &reporterID, &taskID, &f.CreatedAt, &f.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return f, notFound("feedback_not_found", "反馈不存在")
	}
	if err != nil {
		return f, err
	}
	if taskID.Valid {
		v := taskID.Int64
		f.TaskID = &v
	}
	f.Reporter, err = s.userByID(reporterID)
	if err != nil {
		return f, err
	}
	f.CanDelete = s.viewerCanDeleteFeedback(viewerID, id, reporterID)
	f.CanEdit = viewerID == reporterID && timeNow().Sub(parseTime(f.CreatedAt)) <= 24*time.Hour
	var watching int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM feedback_watchers WHERE feedback_id = ? AND user_id = ?`, id, viewerID).Scan(&watching)
	f.Watching = watching > 0
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM feedback_votes WHERE feedback_id = ?`, id).Scan(&f.Votes)
	var voted int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM feedback_votes WHERE feedback_id = ? AND user_id = ?`, id, viewerID).Scan(&voted)
	f.Voted = voted > 0
	f.Attachments, err = s.attachmentsForFeedback(base, id)
	if err != nil {
		return f, err
	}
	return f, nil
}

func (s *Server) feedbackDetail(base string, id, viewerID int64) (FeedbackDetail, error) {
	f, err := s.feedbackForViewer(base, id, viewerID)
	if err != nil {
		return FeedbackDetail{}, err
	}
	rows, err := s.db.Query(`SELECT c.id, c.author_id, c.body, c.created_at FROM feedback_comments c WHERE c.feedback_id = ? ORDER BY c.id`, id)
	if err != nil {
		return FeedbackDetail{}, err
	}
	defer rows.Close()
	comments := []FeedbackComment{}
	authorIDs := []int64{}
	for rows.Next() {
		var c FeedbackComment
		var authorID int64
		if err := rows.Scan(&c.ID, &authorID, &c.Body, &c.CreatedAt); err != nil {
			return FeedbackDetail{}, err
		}
		comments = append(comments, c)
		authorIDs = append(authorIDs, authorID)
	}
	if err := rows.Err(); err != nil {
		return FeedbackDetail{}, err
	}
	if err := rows.Close(); err != nil {
		return FeedbackDetail{}, err
	}
	for i := range comments {
		comments[i].Author, err = s.userByID(authorIDs[i])
		if err != nil {
			return FeedbackDetail{}, err
		}
	}
	return FeedbackDetail{Feedback: f, Comments: comments}, nil
}

type feedbackFilter struct {
	Status string
	Type   string
	Mine   bool
	Limit  int
	Offset int
}

func (s *Server) listFeedback(base string, viewerID int64, filter feedbackFilter) ([]Feedback, int, error) {
	where := []string{"deleted_at IS NULL"}
	args := []any{}
	if filter.Status != "" {
		if !feedbackStatuses[filter.Status] {
			return nil, 0, badRequest("invalid_status", "无效的反馈状态")
		}
		where = append(where, "status = ?")
		args = append(args, filter.Status)
	}
	if filter.Type != "" {
		if !feedbackTypes[filter.Type] {
			return nil, 0, badRequest("invalid_type", "无效的反馈类型")
		}
		where = append(where, "type = ?")
		args = append(args, filter.Type)
	}
	if filter.Mine {
		where = append(where, "reporter_id = ?")
		args = append(args, viewerID)
	}
	clause := strings.Join(where, " AND ")
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE `+clause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	limit := filter.Limit
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	rows, err := s.db.Query(`SELECT id FROM feedback WHERE `+clause+` ORDER BY id DESC LIMIT ? OFFSET ?`, append(args, limit, filter.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, 0, err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, 0, err
	}
	rows.Close()
	items := make([]Feedback, 0, len(ids))
	for _, id := range ids {
		f, err := s.feedbackForViewer(base, id, viewerID)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, f)
	}
	return items, total, nil
}

func (s *Server) handleListFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	limit, offset, err := queryLimitOffset(r, 50, 200)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	items, total, err := s.listFeedback(s.baseURL(r), p.User.ID, feedbackFilter{
		Status: strings.TrimSpace(r.URL.Query().Get("status")), Type: strings.TrimSpace(r.URL.Query().Get("type")),
		Mine: queryFlag(r, "mine"), Limit: limit, Offset: offset,
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) validateOwnedAttachmentsTx(tx *sql.Tx, ids []int64, senderID, effectiveID int64, existingTable, existingColumn string) ([]int64, error) {
	ids = dedupeInt64(ids)
	if len(ids) > 20 {
		return nil, badRequest("too_many_attachments", "附件过多")
	}
	for _, id := range ids {
		var uploader int64
		err := tx.QueryRow(`SELECT uploader_id FROM attachments WHERE id = ?`, id).Scan(&uploader)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, badRequest("attachment_not_found", "附件不存在")
		}
		if err != nil {
			return nil, err
		}
		if uploader != senderID && uploader != effectiveID {
			return nil, forbidden("attachment_forbidden", "不能使用他人上传的附件")
		}
		for _, table := range []struct{ name, col string }{{"message_attachments", "attachment_id"}, {"feedback_attachments", "attachment_id"}} {
			if table.name == existingTable {
				continue
			}
			var used int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM `+table.name+` WHERE `+table.col+` = ?`, id).Scan(&used); err != nil {
				return nil, err
			}
			if used > 0 {
				return nil, badRequest("attachment_in_use", "附件已被使用")
			}
		}
	}
	return ids, nil
}

func (s *Server) handleCreateFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Type          string  `json:"type"`
		Title         string  `json:"title"`
		Body          string  `json:"body"`
		AttachmentIDs []int64 `json:"attachmentIds"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if !feedbackTypes[req.Type] {
		s.fail(w, r, badRequest("invalid_type", "type 必须是 bug、suggestion 或 question"))
		return
	}
	if req.Title == "" || len([]rune(req.Title)) > 200 {
		s.fail(w, r, badRequest("invalid_title", "标题需为 1-200 个字符"))
		return
	}
	if strings.TrimSpace(req.Body) == "" || len([]rune(req.Body)) > 20000 {
		s.fail(w, r, badRequest("invalid_body", "正文需为 1-20000 个字符"))
		return
	}
	ids := dedupeInt64(req.AttachmentIDs)
	if len(ids) > 10 {
		s.fail(w, r, badRequest("too_many_attachments", "反馈最多 10 个附件"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	ids, err = s.validateOwnedAttachmentsTx(tx, ids, p.senderID(), p.User.ID, "feedback_attachments", "feedback_id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	now := nowString()
	res, err := tx.Exec(`INSERT INTO feedback(type, title, body, status, reporter_id, created_at, updated_at) VALUES (?, ?, ?, 'open', ?, ?, ?)`,
		req.Type, req.Title, req.Body, p.User.ID, now, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	for _, aid := range ids {
		if _, err := tx.Exec(`INSERT INTO feedback_attachments(feedback_id, attachment_id) VALUES (?, ?)`, id, aid); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if _, err := tx.Exec(`INSERT OR IGNORE INTO feedback_watchers(feedback_id, user_id, created_at) VALUES (?, ?, ?)`, id, p.User.ID, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	f, err := s.feedbackForViewer(s.baseURL(r), id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, f)
}

func (s *Server) handleGetFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	detail, err := s.feedbackDetail(s.baseURL(r), id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleCommentFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Body string `json:"body"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if strings.TrimSpace(req.Body) == "" || len([]rune(req.Body)) > 5000 {
		s.fail(w, r, badRequest("invalid_body", "评论需为 1-5000 个字符"))
		return
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).Scan(&exists); err != nil {
		s.fail(w, r, err)
		return
	}
	if exists == 0 {
		s.fail(w, r, notFound("feedback_not_found", "反馈不存在"))
		return
	}
	now := nowString()
	res, err := s.db.Exec(`INSERT INTO feedback_comments(feedback_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, id, p.User.ID, req.Body, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	_, _ = s.db.Exec(`UPDATE feedback SET updated_at = ? WHERE id = ?`, now, id)
	cid, _ := res.LastInsertId()
	s.notifyFeedbackWatchers(id, "feedback_comment", "反馈有新评论", truncateRunes(req.Body, 180), p.User.ID, "/feedback/"+strconv.FormatInt(id, 10))
	author, err := s.userByID(p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, FeedbackComment{ID: cid, Author: author, Body: req.Body, CreatedAt: now})
}

func (s *Server) handleVoteFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).Scan(&exists); err != nil {
		s.fail(w, r, err)
		return
	}
	if exists == 0 {
		s.fail(w, r, notFound("feedback_not_found", "反馈不存在"))
		return
	}
	now := nowString()
	var voted int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback_votes WHERE feedback_id = ? AND user_id = ?`, id, p.User.ID).Scan(&voted); err != nil {
		s.fail(w, r, err)
		return
	}
	if voted > 0 {
		if _, err := s.db.Exec(`DELETE FROM feedback_votes WHERE feedback_id = ? AND user_id = ?`, id, p.User.ID); err != nil {
			s.fail(w, r, err)
			return
		}
	} else {
		if _, err := s.db.Exec(`INSERT INTO feedback_votes(feedback_id, user_id, created_at) VALUES (?, ?, ?)`, id, p.User.ID, now); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	var votes int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback_votes WHERE feedback_id = ?`, id).Scan(&votes); err != nil {
		s.fail(w, r, err)
		return
	}
	s.broadcastFeedbackUpdated(s.baseURL(r), id)
	writeJSON(w, http.StatusOK, map[string]any{"votes": votes, "voted": voted == 0})
}

func (s *Server) canDeleteFeedback(p *principal, feedbackID int64) (bool, error) {
	var reporterID int64
	err := s.db.QueryRow(`SELECT reporter_id FROM feedback WHERE id = ? AND deleted_at IS NULL`, feedbackID).Scan(&reporterID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if p != nil && reporterID == p.User.ID {
		return true, nil
	}
	return s.canManageFeedback(p, feedbackID)
}

// viewerCanDeleteFeedback mirrors canDeleteFeedback for the per-viewer JSON
// payload (there is no principal object while building responses for others).
func (s *Server) viewerCanDeleteFeedback(viewerID, feedbackID, reporterID int64) bool {
	if viewerID == reporterID {
		return true
	}
	var admins int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE id = ? AND role = 'admin' AND status = 'active'`, viewerID).Scan(&admins); err == nil && admins > 0 {
		return true
	}
	var managers int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback f
		JOIN tasks t ON t.id = f.task_id
		JOIN project_members pm ON pm.project_id = t.project_id
		WHERE f.id = ? AND f.deleted_at IS NULL AND pm.user_id = ? AND pm.role IN ('owner', 'admin')`, feedbackID, viewerID).Scan(&managers)
	return err == nil && managers > 0
}

func (s *Server) canManageFeedback(p *principal, feedbackID int64) (bool, error) {
	if p.isAdmin() {
		return true, nil
	}
	var projectID, taskID int64
	err := s.db.QueryRow(`SELECT t.project_id, t.id FROM feedback f JOIN tasks t ON t.id = f.task_id WHERE f.id = ? AND f.deleted_at IS NULL`, feedbackID).Scan(&projectID, &taskID)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		// A feedback without a linked task simply has no project managers.
		if strings.Contains(strings.ToLower(err.Error()), "no rows") {
			return false, nil
		}
		return false, err
	}
	var role string
	err = s.db.QueryRow(`SELECT role FROM project_members WHERE project_id = ? AND user_id = ?`, projectID, p.User.ID).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return role == "owner" || role == "admin", nil
}

func (s *Server) handleDeleteFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	allowed, err := s.canDeleteFeedback(p, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if !allowed {
		if _, err := s.feedbackForViewer(s.baseURL(r), id, p.User.ID); err != nil {
			s.fail(w, r, err)
			return
		}
		s.fail(w, r, forbidden("forbidden", "只有提交人、管理员或关联项目负责人可以删除反馈"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	if _, err := tx.Exec(`UPDATE feedback SET deleted_at = ?, updated_at = ? WHERE id = ?`, now, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	// A task keeps working after its originating feedback is withdrawn.
	if _, err := tx.Exec(`UPDATE tasks SET feedback_id = NULL WHERE feedback_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.senderID(), "feedback.delete", strconv.FormatInt(id, 10), "soft-delete")
	if s.hub != nil {
		s.hub.broadcastToUsers(s.hub.onlineUserIDs(), "feedback.updated", map[string]any{"id": id})
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleUpdateFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Title  *string `json:"title"`
		Body   *string `json:"body"`
		Status *string `json:"status"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Status != nil && !feedbackStatuses[*req.Status] {
		s.fail(w, r, badRequest("invalid_status", "无效的反馈状态"))
		return
	}
	var oldStatus, oldTitle, oldBody, createdAt string
	var reporterID int64
	err = s.db.QueryRow(`SELECT status, reporter_id, title, body, created_at FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).Scan(&oldStatus, &reporterID, &oldTitle, &oldBody, &createdAt)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("feedback_not_found", "反馈不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Editing content is restricted to the reporter for 24 hours.
	if req.Title != nil || req.Body != nil {
		if p.User.ID != reporterID {
			s.fail(w, r, forbidden("forbidden", "只有提交人可以编辑反馈内容"))
			return
		}
		if timeNow().Sub(parseTime(createdAt)) > 24*time.Hour {
			s.fail(w, r, forbidden("feedback_edit_expired", "反馈提交超过 24 小时，不能再编辑"))
			return
		}
	}
	if req.Title != nil {
		v := strings.TrimSpace(*req.Title)
		if v == "" || len([]rune(v)) > 200 {
			s.fail(w, r, badRequest("invalid_title", "标题需为 1-200 个字符"))
			return
		}
	}
	if req.Body != nil && len([]rune(*req.Body)) > 20000 {
		s.fail(w, r, badRequest("invalid_body", "正文过长"))
		return
	}
	// Status updates keep the existing manager permission.
	if req.Status != nil {
		allowed, err := s.canManageFeedback(p, id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if !allowed {
			s.fail(w, r, forbidden("forbidden", "只有管理员或关联项目的负责人可以修改反馈状态"))
			return
		}
	}
	newStatus := oldStatus
	if req.Status != nil {
		newStatus = *req.Status
	}
	if req.Title == nil && req.Body == nil && newStatus == oldStatus {
		f, err := s.feedbackForViewer(s.baseURL(r), id, p.User.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		writeJSON(w, http.StatusOK, f)
		return
	}
	sets := []string{}
	args := []any{}
	if req.Title != nil {
		sets = append(sets, "title = ?")
		args = append(args, strings.TrimSpace(*req.Title))
	}
	if req.Body != nil {
		sets = append(sets, "body = ?")
		args = append(args, *req.Body)
	}
	if newStatus != oldStatus {
		sets = append(sets, "status = ?")
		args = append(args, newStatus)
	}
	sets = append(sets, "updated_at = ?")
	args = append(args, nowString(), id)
	if _, err := s.db.Exec(`UPDATE feedback SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
		s.fail(w, r, err)
		return
	}
	if newStatus != oldStatus {
		title := oldTitle
		if req.Title != nil {
			title = strings.TrimSpace(*req.Title)
		}
		s.notifyFeedbackWatchers(id, "feedback_status", "反馈状态更新", truncateRunes("「"+title+"」状态已更新为 "+newStatus, 180), p.User.ID, "/feedback/"+strconv.FormatInt(id, 10))
		s.broadcastFeedbackUpdated(s.baseURL(r), id)
	}
	f, err := s.feedbackForViewer(s.baseURL(r), id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (s *Server) handleConvertFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		ProjectID  int64  `json:"projectId"`
		Title      string `json:"title"`
		AssigneeID *int64 `json:"assigneeId"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.ProjectID <= 0 {
		s.fail(w, r, badRequest("invalid_project", "请选择项目"))
		return
	}
	var projectKey string
	if err := s.db.QueryRow(`SELECT key FROM projects WHERE id = ?`, req.ProjectID).Scan(&projectKey); errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("project_not_found", "项目不存在"))
		return
	} else if err != nil {
		s.fail(w, r, err)
		return
	}
	allowed := p.isAdmin()
	if !allowed {
		var role string
		err := s.db.QueryRow(`SELECT role FROM project_members WHERE project_id = ? AND user_id = ?`, req.ProjectID, p.User.ID).Scan(&role)
		if err == nil {
			allowed = true
		} else if !errors.Is(err, sql.ErrNoRows) {
			s.fail(w, r, err)
			return
		}
	}
	if !allowed {
		s.fail(w, r, forbidden("forbidden", "只有项目成员或管理员可以转换反馈"))
		return
	}

	title := req.Title
	if req.AssigneeID != nil && *req.AssigneeID == 0 {
		req.AssigneeID = nil
	}
	if req.AssigneeID != nil {
		if err := s.validateProjectAssignee(s.db, req.ProjectID, *req.AssigneeID); err != nil {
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
	var fbTitle, fbBody, fbStatus string
	var reporterID int64
	var existingTask sql.NullInt64
	err = tx.QueryRow(`SELECT title, body, status, reporter_id, task_id FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).Scan(&fbTitle, &fbBody, &fbStatus, &reporterID, &existingTask)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("feedback_not_found", "反馈不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if existingTask.Valid {
		s.fail(w, r, conflict("already_converted", "该反馈已转换为任务"))
		return
	}
	if strings.TrimSpace(title) == "" {
		title = "[反馈] " + fbTitle
	}
	title = strings.TrimSpace(title)
	if len([]rune(title)) > 300 {
		s.fail(w, r, badRequest("invalid_title", "任务标题不能超过 300 个字符"))
		return
	}
	var nextNo int
	if err := tx.QueryRow(`SELECT next_task_no FROM projects WHERE id = ?`, req.ProjectID).Scan(&nextNo); err != nil {
		s.fail(w, r, err)
		return
	}
	taskKey := projectKey + "-" + strconv.Itoa(nextNo)
	if _, err := tx.Exec(`UPDATE projects SET next_task_no = next_task_no + 1 WHERE id = ?`, req.ProjectID); err != nil {
		s.fail(w, r, err)
		return
	}
	now := nowString()
	var assignee any
	if req.AssigneeID != nil {
		assignee = *req.AssigneeID
	}
	res, err := tx.Exec(`INSERT INTO tasks(project_id, key, title, description, type, status, priority, assignee_id, created_by, created_at, updated_at, feedback_id)
		VALUES (?, ?, ?, ?, 'bug', 'todo', 'medium', ?, ?, ?, ?, ?)`, req.ProjectID, taskKey, title, fbBody, assignee, p.User.ID, now, now, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	taskID, _ := res.LastInsertId()
	if _, err := tx.Exec(`UPDATE feedback SET task_id = ?, status = 'accepted', updated_at = ? WHERE id = ?`, taskID, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	base := s.baseURL(r)
	f, err := s.feedbackForViewer(base, id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	task, err := s.taskByID(base, taskID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if reporterID != p.User.ID && s.prefAllows(reporterID, "feedback") {
		actorID := p.senderID()
		if _, err := s.notifyUser(reporterID, "feedback_status", "反馈已转为任务", truncateRunes("「"+fbTitle+"」已转换为任务", 180), &actorID, "/feedback/"+strconv.FormatInt(id, 10)); err != nil {
			s.logger.Printf("feedback notification failed: %v", err)
		}
	}
	s.broadcastFeedbackUpdated(base, id)
	s.afterTaskCreated(task, p.senderID())
	writeJSON(w, http.StatusCreated, map[string]any{"feedback": f, "task": task})
}

func (s *Server) broadcastFeedbackUpdated(base string, feedbackID int64) {
	if s.hub == nil {
		return
	}
	for _, uid := range s.hub.onlineUserIDs() {
		f, err := s.feedbackForViewer(base, feedbackID, uid)
		if err != nil {
			continue
		}
		s.hub.broadcastToUsers([]int64{uid}, "feedback.updated", f)
	}
}

func (s *Server) notifyFeedbackWatchers(feedbackID int64, typ, title, body string, actorID int64, link string) {
	rows, err := s.db.Query(`SELECT user_id FROM feedback_watchers WHERE feedback_id = ? ORDER BY user_id`, feedbackID)
	if err != nil {
		return
	}
	ids := []int64{}
	for rows.Next() {
		var uid int64
		if rows.Scan(&uid) == nil {
			ids = append(ids, uid)
		}
	}
	_ = rows.Close()
	for _, uid := range ids {
		if uid == actorID {
			continue
		}
		if !s.prefAllows(uid, "feedback") {
			continue
		}
		if _, err := s.notifyUser(uid, typ, title, body, &actorID, link); err != nil {
			s.logger.Printf("feedback watcher notification failed: %v", err)
		}
	}
}

func (s *Server) handleWatchFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var exists int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM feedback WHERE id = ? AND deleted_at IS NULL`, id).Scan(&exists); err != nil {
		s.fail(w, r, err)
		return
	}
	if exists == 0 {
		s.fail(w, r, notFound("feedback_not_found", "反馈不存在"))
		return
	}
	if _, err := s.db.Exec(`INSERT OR IGNORE INTO feedback_watchers(feedback_id, user_id, created_at) VALUES (?, ?, ?)`, id, p.User.ID, nowString()); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"watching": true})
}

func (s *Server) handleUnwatchFeedback(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`DELETE FROM feedback_watchers WHERE feedback_id = ? AND user_id = ?`, id, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"watching": false})
}
