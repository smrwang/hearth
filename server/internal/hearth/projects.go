package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type projectRecord struct {
	ID           int64
	Key          string
	Name         string
	Description  string
	OwnerID      int64
	Statuses     []string
	StatusesJSON string
	NextTaskNo   int
	CreatedAt    string
}

func (s *Server) projectRecordByID(id int64) (*projectRecord, error) {
	var p projectRecord
	err := s.db.QueryRow(`SELECT id, key, name, description, owner_id, statuses, next_task_no, created_at FROM projects WHERE id = ?`, id).
		Scan(&p.ID, &p.Key, &p.Name, &p.Description, &p.OwnerID, &p.StatusesJSON, &p.NextTaskNo, &p.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("project_not_found", "项目不存在")
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal([]byte(p.StatusesJSON), &p.Statuses); err != nil || len(p.Statuses) == 0 {
		p.Statuses = []string{"todo", "in_progress", "review", "done"}
	}
	return &p, nil
}

func (s *Server) projectRole(projectID, userID int64) (string, error) {
	var role string
	err := s.db.QueryRow(`SELECT role FROM project_members WHERE project_id = ? AND user_id = ?`, projectID, userID).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return role, err
}

func (s *Server) projectMemberIDs(projectID int64) []int64 {
	rows, err := s.db.Query(`SELECT user_id FROM project_members WHERE project_id = ? ORDER BY user_id`, projectID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	ids := []int64{}
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	return ids
}

func (s *Server) projectForViewer(projectID, viewerID int64) (Project, error) {
	var p Project
	var statusesJSON string
	err := s.db.QueryRow(`SELECT id, key, name, description, owner_id, statuses, created_at FROM projects WHERE id = ?`, projectID).
		Scan(&p.ID, &p.Key, &p.Name, &p.Description, &p.OwnerID, &statusesJSON, &p.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return p, notFound("project_not_found", "项目不存在")
	}
	if err != nil {
		return p, err
	}
	role, err := s.projectRole(projectID, viewerID)
	if err != nil {
		return p, err
	}
	if role != "" {
		roleCopy := role
		p.Role = &roleCopy
	}
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM project_members WHERE project_id = ?`, projectID).Scan(&p.MemberCount)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM tasks WHERE project_id = ? AND status <> 'done'`, projectID).Scan(&p.OpenTasks)
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM tasks WHERE project_id = ? AND status = 'done'`, projectID).Scan(&p.DoneTasks)
	return p, nil
}

func (s *Server) projectDetail(projectID, viewerID int64, viewerIsAdmin bool) (ProjectDetail, error) {
	role, err := s.projectRole(projectID, viewerID)
	if err != nil {
		return ProjectDetail{}, err
	}
	if role == "" && !viewerIsAdmin {
		// Distinguish missing projects from ones the viewer cannot see.
		if _, err := s.projectRecordByID(projectID); err != nil {
			return ProjectDetail{}, err
		}
		return ProjectDetail{}, forbidden("forbidden", "你不是该项目成员")
	}
	proj, err := s.projectForViewer(projectID, viewerID)
	if err != nil {
		return ProjectDetail{}, err
	}
	rec, err := s.projectRecordByID(projectID)
	if err != nil {
		return ProjectDetail{}, err
	}
	var myRole *string
	if role != "" {
		r := role
		myRole = &r
	}
	detail := ProjectDetail{Project: proj, Members: []ProjectMember{}, Statuses: rec.Statuses, GroupLinks: []ProjectGroupLink{}, MyRole: myRole}
	rows, err := s.db.Query(`SELECT u.id, u.username, u.display_name, u.avatar, u.kind, u.role, u.status, COALESCE(u.email, ''), u.bio, u.created_at, pm.role
		FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ?
		ORDER BY CASE pm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.id`, projectID)
	if err != nil {
		return ProjectDetail{}, err
	}
	for rows.Next() {
		var m ProjectMember
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Avatar, &u.Kind, &u.Role, &u.Status, &u.Email, &u.Bio, &u.CreatedAt, &m.Role); err != nil {
			rows.Close()
			return ProjectDetail{}, err
		}
		m.User = u
		detail.Members = append(detail.Members, m)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return ProjectDetail{}, err
	}
	rows.Close()
	links, err := s.db.Query(`SELECT pg.group_id, g.name, pg.is_primary, pg.events FROM project_groups pg
		JOIN groups g ON g.id = pg.group_id WHERE pg.project_id = ? ORDER BY pg.group_id`, projectID)
	if err != nil {
		return ProjectDetail{}, err
	}
	for links.Next() {
		var l ProjectGroupLink
		var primary int
		var eventsJSON string
		if err := links.Scan(&l.GroupID, &l.GroupName, &primary, &eventsJSON); err != nil {
			links.Close()
			return ProjectDetail{}, err
		}
		l.IsPrimary = primary != 0
		_ = json.Unmarshal([]byte(eventsJSON), &l.Events)
		if l.Events == nil {
			l.Events = []string{}
		}
		detail.GroupLinks = append(detail.GroupLinks, l)
	}
	if err := links.Err(); err != nil {
		links.Close()
		return ProjectDetail{}, err
	}
	links.Close()
	return detail, nil
}

func (s *Server) handleListProjects(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	rows, err := s.db.Query(`SELECT project_id FROM project_members WHERE user_id = ? ORDER BY project_id DESC`, p.User.ID)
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
	items := make([]Project, 0, len(ids))
	for _, id := range ids {
		proj, err := s.projectForViewer(id, p.User.ID)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, proj)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

var projectKeyRE = regexp.MustCompile(`^[A-Z][A-Z0-9]{1,9}$`)

func normalizeProjectStatuses(in []string) (string, []string, error) {
	if len(in) == 0 {
		return "", nil, badRequest("invalid_statuses", "statuses 不能为空")
	}
	if len(in) > 30 {
		return "", nil, badRequest("invalid_statuses", "statuses 过多")
	}
	seen := map[string]bool{}
	out := make([]string, 0, len(in))
	for _, raw := range in {
		v := strings.TrimSpace(raw)
		if v == "" || len([]rune(v)) > 50 {
			return "", nil, badRequest("invalid_statuses", "每个状态需为 1-50 个字符")
		}
		if seen[v] {
			return "", nil, badRequest("invalid_statuses", "statuses 不能重复")
		}
		seen[v] = true
		out = append(out, v)
	}
	b, _ := json.Marshal(out)
	return string(b), out, nil
}

func projectKeyBase(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	base := b.String()
	if len(base) < 2 {
		return "PRJ"
	}
	if len(base) > 4 {
		base = base[:4]
	}
	return base
}

func projectKeyAvailableTx(tx *sql.Tx, key string) (bool, error) {
	var n int
	err := tx.QueryRow(`SELECT COUNT(*) FROM projects WHERE key = ?`, key).Scan(&n)
	return n == 0, err
}

func (s *Server) generateProjectKeyTx(tx *sql.Tx, name string) (string, error) {
	base := projectKeyBase(name)
	for i := 1; i < 10000; i++ {
		key := base
		if i > 1 {
			suffix := strconv.Itoa(i)
			cut := len(base)
			if cut+len(suffix) > 10 {
				cut = 10 - len(suffix)
			}
			if cut < 1 {
				cut = 1
			}
			key = base[:cut] + suffix
		}
		ok, err := projectKeyAvailableTx(tx, key)
		if err != nil {
			return "", err
		}
		if ok {
			return key, nil
		}
	}
	return "", errors.New("could not generate a unique project key")
}

func (s *Server) handleCreateProject(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req projectCreateRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	proj, err := s.createProject(p, req)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, proj)
}

type projectCreateRequest struct {
	Key         string   `json:"key"`
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Statuses    []string `json:"statuses"`
}

func (s *Server) createProject(p *principal, req projectCreateRequest) (Project, error) {
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len([]rune(req.Name)) > 120 {
		return Project{}, badRequest("invalid_name", "项目名称需为 1-120 个字符")
	}
	if len([]rune(req.Description)) > 5000 {
		return Project{}, badRequest("invalid_description", "项目描述过长")
	}
	statusesJSON := defaultProjectStatusesJSON
	if req.Statuses != nil {
		v, _, err := normalizeProjectStatuses(req.Statuses)
		if err != nil {
			return Project{}, err
		}
		statusesJSON = v
	}
	req.Key = strings.ToUpper(strings.TrimSpace(req.Key))
	if req.Key != "" && !projectKeyRE.MatchString(req.Key) {
		return Project{}, badRequest("invalid_key", "项目 key 需为 2-10 位字母数字且以字母开头")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Project{}, err
	}
	defer tx.Rollback()
	if req.Key == "" {
		req.Key, err = s.generateProjectKeyTx(tx, req.Name)
		if err != nil {
			return Project{}, err
		}
	} else {
		ok, err := projectKeyAvailableTx(tx, req.Key)
		if err != nil {
			return Project{}, err
		}
		if !ok {
			return Project{}, conflict("key_taken", "项目 key 已被使用")
		}
	}
	now := nowString()
	res, err := tx.Exec(`INSERT INTO projects(key, name, description, owner_id, statuses, next_task_no, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)`,
		req.Key, req.Name, req.Description, p.User.ID, statusesJSON, now)
	if err != nil {
		return Project{}, err
	}
	id, _ := res.LastInsertId()
	if _, err := tx.Exec(`INSERT INTO project_members(project_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)`, id, p.User.ID, now); err != nil {
		return Project{}, err
	}
	if err := tx.Commit(); err != nil {
		return Project{}, err
	}
	return s.projectForViewer(id, p.User.ID)
}

func (s *Server) handleGetProject(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	detail, err := s.projectDetail(id, p.User.ID, p.isAdmin())
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleUpdateProject(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.projectRole(id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role != "owner" && role != "admin" {
		if _, err := s.projectRecordByID(id); err != nil {
			s.fail(w, r, err)
			return
		}
		s.fail(w, r, forbidden("forbidden", "只有项目 owner/admin 可以修改项目"))
		return
	}
	var req struct {
		Name        *string   `json:"name"`
		Description *string   `json:"description"`
		Statuses    *[]string `json:"statuses"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	sets := []string{}
	args := []any{}
	if req.Name != nil {
		v := strings.TrimSpace(*req.Name)
		if v == "" || len([]rune(v)) > 120 {
			s.fail(w, r, badRequest("invalid_name", "项目名称需为 1-120 个字符"))
			return
		}
		sets = append(sets, "name = ?")
		args = append(args, v)
	}
	if req.Description != nil {
		if len([]rune(*req.Description)) > 5000 {
			s.fail(w, r, badRequest("invalid_description", "项目描述过长"))
			return
		}
		sets = append(sets, "description = ?")
		args = append(args, *req.Description)
	}
	if req.Statuses != nil {
		v, _, err := normalizeProjectStatuses(*req.Statuses)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		sets = append(sets, "statuses = ?")
		args = append(args, v)
	}
	if len(sets) > 0 {
		args = append(args, id)
		if _, err := s.db.Exec(`UPDATE projects SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	proj, err := s.projectForViewer(id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, proj)
}

func (s *Server) handleDeleteProject(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	role, err := s.projectRole(id, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if role == "" {
		if _, err := s.projectRecordByID(id); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if role != "owner" {
		s.fail(w, r, forbidden("forbidden", "只有项目 owner 可以删除项目"))
		return
	}
	rows, err := s.db.Query(`SELECT id FROM tasks WHERE project_id = ?`, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	taskIDs := []int64{}
	for rows.Next() {
		var tid int64
		if rows.Scan(&tid) == nil {
			taskIDs = append(taskIDs, tid)
		}
	}
	rows.Close()
	memberIDs := s.projectMemberIDs(id)
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	for _, q := range []string{
		`UPDATE feedback SET task_id = NULL WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?)`,
		`DELETE FROM project_groups WHERE project_id = ?`,
		`DELETE FROM tasks WHERE project_id = ?`,
		`DELETE FROM project_members WHERE project_id = ?`,
		`DELETE FROM projects WHERE id = ?`,
	} {
		if _, err := tx.Exec(q, id); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub != nil {
		for _, tid := range taskIDs {
			s.hub.broadcastToUsers(memberIDs, "task.deleted", map[string]any{"id": tid, "projectId": id})
		}
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAddProjectMember(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	callerRole, err := s.projectRole(projectID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if callerRole == "" {
		if _, err := s.projectRecordByID(projectID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if callerRole != "owner" && callerRole != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有项目 owner/admin 可以管理成员"))
		return
	}
	var req struct {
		UserID int64   `json:"userId"`
		Role   *string `json:"role"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.UserID <= 0 {
		s.fail(w, r, badRequest("invalid_user", "无效的 userId"))
		return
	}
	target, err := s.userByID(req.UserID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if target.Status != "active" || target.Kind == "system" {
		s.fail(w, r, badRequest("invalid_user", "该账号不能被加入项目"))
		return
	}
	if target.Kind == "user" && target.Role != "admin" && target.Role != "moderator" {
		s.fail(w, r, badRequest("invalid_user", "普通用户不能使用项目，请先将对方设为普通管理员"))
		return
	}
	if req.Role != nil && *req.Role != "member" && *req.Role != "admin" && *req.Role != "owner" {
		s.fail(w, r, badRequest("invalid_role", "role 必须是 member、admin 或 owner"))
		return
	}
	rec, err := s.projectRecordByID(projectID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	existingRole, err := s.projectRole(projectID, req.UserID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	newRole := existingRole
	if req.Role != nil {
		newRole = *req.Role
	} else if newRole == "" {
		newRole = "member"
	}
	if req.Role == nil && existingRole != "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if existingRole == "owner" && newRole != "owner" {
		var owners int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM project_members WHERE project_id = ? AND role = 'owner'`, projectID).Scan(&owners); err != nil {
			s.fail(w, r, err)
			return
		}
		if owners <= 1 {
			s.fail(w, r, forbidden("last_owner", "项目至少需要保留一名 owner"))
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
	if newRole == "owner" && existingRole != "owner" {
		// Transfer ownership: the previous owner becomes admin.
		if rec.OwnerID != req.UserID {
			if _, err := tx.Exec(`UPDATE project_members SET role = 'admin' WHERE project_id = ? AND user_id = ? AND role = 'owner'`, projectID, rec.OwnerID); err != nil {
				s.fail(w, r, err)
				return
			}
			if _, err := tx.Exec(`UPDATE projects SET owner_id = ? WHERE id = ?`, req.UserID, projectID); err != nil {
				s.fail(w, r, err)
				return
			}
		}
	}
	if existingRole == "" {
		if _, err := tx.Exec(`INSERT INTO project_members(project_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)`, projectID, req.UserID, newRole, now); err != nil {
			s.fail(w, r, err)
			return
		}
	} else if existingRole != newRole {
		if _, err := tx.Exec(`UPDATE project_members SET role = ? WHERE project_id = ? AND user_id = ?`, newRole, projectID, req.UserID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleRemoveProjectMember(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	targetID, err := pathID(r, "userId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	callerRole, err := s.projectRole(projectID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if callerRole == "" {
		if _, err := s.projectRecordByID(projectID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if callerRole != "owner" && callerRole != "admin" && p.User.ID != targetID {
		s.fail(w, r, forbidden("forbidden", "只有项目 owner/admin 可以管理成员"))
		return
	}
	targetRole, err := s.projectRole(projectID, targetID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if targetRole == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if targetRole == "owner" {
		var owners int
		if err := s.db.QueryRow(`SELECT COUNT(*) FROM project_members WHERE project_id = ? AND role = 'owner'`, projectID).Scan(&owners); err != nil {
			s.fail(w, r, err)
			return
		}
		if owners <= 1 {
			s.fail(w, r, forbidden("last_owner", "项目至少需要保留一名 owner"))
			return
		}
	}
	if _, err := s.db.Exec(`DELETE FROM project_members WHERE project_id = ? AND user_id = ?`, projectID, targetID); err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validDueDate(s string) bool {
	if s == "" {
		return true
	}
	if len(s) > 64 {
		return false
	}
	for _, layout := range []string{time.RFC3339, time.RFC3339Nano, "2006-01-02", "2006-01-02T15:04"} {
		if _, err := time.Parse(layout, s); err == nil {
			return true
		}
	}
	return false
}

func (s *Server) taskByID(base string, id int64) (*Task, error) {
	var t Task
	var assignee, feedback sql.NullInt64
	var due sql.NullString
	var createdBy int64
	err := s.db.QueryRow(`SELECT id, project_id, key, title, description, type, status, priority, assignee_id, due_date, created_by, created_at, updated_at, feedback_id
		FROM tasks WHERE id = ?`, id).Scan(&t.ID, &t.ProjectID, &t.Key, &t.Title, &t.Description, &t.Type, &t.Status, &t.Priority, &assignee, &due, &createdBy, &t.CreatedAt, &t.UpdatedAt, &feedback)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("task_not_found", "任务不存在")
	}
	if err != nil {
		return nil, err
	}
	if assignee.Valid {
		u, err := s.userByID(assignee.Int64)
		if err != nil {
			return nil, err
		}
		t.Assignee = &u
	}
	if due.Valid {
		v := due.String
		t.DueDate = &v
	}
	if feedback.Valid {
		v := feedback.Int64
		t.FeedbackID = &v
	}
	t.CreatedBy, err = s.userByID(createdBy)
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (s *Server) requireProjectMember(projectID, userID int64) (*projectRecord, string, error) {
	rec, err := s.projectRecordByID(projectID)
	if err != nil {
		return nil, "", err
	}
	role, err := s.projectRole(projectID, userID)
	if err != nil {
		return nil, "", err
	}
	if role == "" {
		return nil, "", forbidden("forbidden", "你不是该项目成员")
	}
	return rec, role, nil
}

// taskAccess returns the caller's project role for task mutations. Platform
// admins may manage tasks in any project even without a membership row.
func (s *Server) taskAccess(projectID int64, p *principal) (*projectRecord, string, error) {
	rec, role, err := s.requireProjectMember(projectID, p.User.ID)
	if err == nil {
		return rec, role, nil
	}
	if !p.isAdmin() {
		return nil, "", err
	}
	rec, err = s.projectRecordByID(projectID)
	if err != nil {
		return nil, "", err
	}
	return rec, "admin", nil
}

func (s *Server) resolveTaskStatus(rec *projectRecord, status string) (string, error) {
	if status != "" {
		if !containsString(rec.Statuses, status) {
			return "", badRequest("invalid_status", "status 不在项目工作流中")
		}
		return status, nil
	}
	if containsString(rec.Statuses, "todo") {
		return "todo", nil
	}
	if len(rec.Statuses) > 0 {
		return rec.Statuses[0], nil
	}
	return "todo", nil
}

func (s *Server) createTask(projectID int64, p *principal, req taskCreateRequest) (*Task, error) {
	rec, _, err := s.requireProjectMember(projectID, p.User.ID)
	if err != nil {
		return nil, err
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Title == "" || len([]rune(req.Title)) > 300 {
		return nil, badRequest("invalid_title", "任务标题需为 1-300 个字符")
	}
	if len([]rune(req.Description)) > 20000 {
		return nil, badRequest("invalid_description", "任务描述过长")
	}
	if req.Type == "" {
		req.Type = "task"
	}
	if req.Type != "task" && req.Type != "feature" && req.Type != "bug" && req.Type != "test" {
		return nil, badRequest("invalid_type", "type 必须是 task、feature、bug 或 test")
	}
	status, err := s.resolveTaskStatus(rec, req.Status)
	if err != nil {
		return nil, err
	}
	if req.Priority == "" {
		req.Priority = "medium"
	}
	if req.Priority != "low" && req.Priority != "medium" && req.Priority != "high" && req.Priority != "urgent" {
		return nil, badRequest("invalid_priority", "priority 必须是 low、medium、high 或 urgent")
	}
	if req.DueDate != nil && !validDueDate(*req.DueDate) {
		return nil, badRequest("invalid_due_date", "dueDate 格式无效")
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if req.AssigneeID != nil {
		if err := s.validateProjectAssignee(tx, projectID, *req.AssigneeID); err != nil {
			return nil, err
		}
	}
	task, err := s.insertTaskTx(tx, rec, projectID, p.User.ID, req.Title, req.Description, req.Type, status, req.Priority, req.AssigneeID, req.DueDate, nil)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	base := "" // caller fills message attachments only; Task has no absolute URLs
	out, err := s.taskByID(base, task)
	if err != nil {
		return nil, err
	}
	s.afterTaskCreated(out, p.senderID())
	return out, nil
}

type taskCreateRequest struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Type        string  `json:"type"`
	Status      string  `json:"status"`
	Priority    string  `json:"priority"`
	AssigneeID  *int64  `json:"assigneeId"`
	DueDate     *string `json:"dueDate"`
}

type queryRower interface {
	QueryRow(query string, args ...any) *sql.Row
}

func (s *Server) validateProjectAssignee(q queryRower, projectID, userID int64) error {
	if userID == 0 {
		return nil
	}
	var n int
	if err := q.QueryRow(`SELECT COUNT(*) FROM project_members pm JOIN users u ON u.id = pm.user_id WHERE pm.project_id = ? AND pm.user_id = ? AND u.status = 'active' AND u.kind <> 'system' AND (u.kind <> 'user' OR u.role IN ('admin', 'moderator'))`, projectID, userID).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return badRequest("invalid_assignee", "负责人必须是项目成员")
	}
	return nil
}

func (s *Server) insertTaskTx(tx *sql.Tx, rec *projectRecord, projectID, createdBy int64, title, description, typ, status, priority string, assigneeID *int64, dueDate *string, feedbackID *int64) (int64, error) {
	nextNo := rec.NextTaskNo
	if _, err := tx.Exec(`UPDATE projects SET next_task_no = next_task_no + 1 WHERE id = ?`, projectID); err != nil {
		return 0, err
	}
	if err := tx.QueryRow(`SELECT next_task_no FROM projects WHERE id = ?`, projectID).Scan(&nextNo); err != nil {
		return 0, err
	}
	// next_task_no has already been incremented; the key uses the new value minus one.
	sequence := nextNo - 1
	key := rec.Key + "-" + strconv.Itoa(sequence)
	now := nowString()
	var assignee, due, feedback any
	if assigneeID != nil && *assigneeID != 0 {
		assignee = *assigneeID
	}
	if dueDate != nil && *dueDate != "" {
		due = *dueDate
	}
	if feedbackID != nil {
		feedback = *feedbackID
	}
	res, err := tx.Exec(`INSERT INTO tasks(project_id, key, title, description, type, status, priority, assignee_id, due_date, created_by, created_at, updated_at, feedback_id)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, projectID, key, title, description, typ, status, priority, assignee, due, createdBy, now, now, feedback)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func (s *Server) handleListTasks(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, err := s.requireProjectMember(projectID, p.User.ID); err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT id FROM tasks WHERE project_id = ? ORDER BY id`, projectID)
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
	items := make([]Task, 0, len(ids))
	for _, id := range ids {
		t, err := s.taskByID(s.baseURL(r), id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, *t)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) handleCreateTask(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req taskCreateRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	task, err := s.createTask(projectID, p, req)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, task)
}

func (s *Server) handleUpdateTask(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	old, err := s.taskByID(s.baseURL(r), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, _, err := s.taskAccess(old.ProjectID, p); err != nil {
		s.fail(w, r, err)
		return
	}
	var req taskPatchRequest
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	task, err := s.applyTaskPatch(id, p, req, s.baseURL(r))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, task)
}

type taskPatchRequest struct {
	Title       *string         `json:"title"`
	Description *string         `json:"description"`
	Type        *string         `json:"type"`
	Status      *string         `json:"status"`
	Priority    *string         `json:"priority"`
	AssigneeID  json.RawMessage `json:"assigneeId"`
	DueDate     json.RawMessage `json:"dueDate"`
}

func decodeInt64Nullable(raw json.RawMessage) (*int64, bool, error) {
	if len(raw) == 0 {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var n int64
	if err := json.Unmarshal(raw, &n); err != nil {
		return nil, false, badRequest("invalid_assignee", "assigneeId 无效")
	}
	if n < 0 {
		return nil, false, badRequest("invalid_assignee", "assigneeId 无效")
	}
	if n == 0 {
		return nil, true, nil
	}
	return &n, true, nil
}

func decodeStringNullable(raw json.RawMessage) (*string, bool, error) {
	if len(raw) == 0 {
		return nil, false, nil
	}
	if string(raw) == "null" {
		return nil, true, nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return nil, false, badRequest("invalid_due_date", "dueDate 无效")
	}
	if s == "" {
		return nil, true, nil
	}
	return &s, true, nil
}

func (s *Server) applyTaskPatch(id int64, p *principal, req taskPatchRequest, base string) (*Task, error) {
	old, err := s.taskByID(base, id)
	if err != nil {
		return nil, err
	}
	rec, role, err := s.taskAccess(old.ProjectID, p)
	if err != nil {
		return nil, err
	}
	sets := []string{}
	args := []any{}
	oldAssignee := int64(0)
	if old.Assignee != nil {
		oldAssignee = old.Assignee.ID
	}
	newAssignee := oldAssignee
	assigneeSpecified := false
	if role == "member" {
		if req.Title != nil || req.Description != nil || req.Type != nil || req.Priority != nil || len(req.DueDate) > 0 {
			return nil, forbidden("forbidden", "项目普通成员只能领取任务或标记完成")
		}
		if req.Status != nil && *req.Status != "done" {
			return nil, forbidden("forbidden", "项目普通成员只能把任务标记为已完成")
		}
		if len(req.AssigneeID) > 0 {
			n, specified, decErr := decodeInt64Nullable(req.AssigneeID)
			if decErr != nil {
				return nil, decErr
			}
			if !specified || n == nil || *n != p.User.ID {
				return nil, forbidden("forbidden", "项目普通成员只能领取任务给自己")
			}
			if oldAssignee != 0 && oldAssignee != p.User.ID {
				return nil, forbidden("task_already_assigned", "任务已分配给其他成员")
			}
		}
		if req.Status != nil {
			// 可以完成未分配的任务，或已经属于自己的任务；他人的任务一律拒绝。
			assignedToSelf := oldAssignee == 0 || oldAssignee == p.User.ID
			if len(req.AssigneeID) > 0 {
				n, _, _ := decodeInt64Nullable(req.AssigneeID)
				if n != nil && *n == p.User.ID {
					assignedToSelf = true
				}
			}
			if !assignedToSelf {
				return nil, forbidden("task_not_assigned", "只能完成分配给自己的任务")
			}
		}
	}
	if req.Title != nil {
		v := strings.TrimSpace(*req.Title)
		if v == "" || len([]rune(v)) > 300 {
			return nil, badRequest("invalid_title", "任务标题需为 1-300 个字符")
		}
		sets = append(sets, "title = ?")
		args = append(args, v)
	}
	if req.Description != nil {
		if len([]rune(*req.Description)) > 20000 {
			return nil, badRequest("invalid_description", "任务描述过长")
		}
		sets = append(sets, "description = ?")
		args = append(args, *req.Description)
	}
	if req.Type != nil {
		if *req.Type != "task" && *req.Type != "feature" && *req.Type != "bug" && *req.Type != "test" {
			return nil, badRequest("invalid_type", "type 必须是 task、feature、bug 或 test")
		}
		sets = append(sets, "type = ?")
		args = append(args, *req.Type)
	}
	if req.Status != nil {
		if !containsString(rec.Statuses, *req.Status) {
			return nil, badRequest("invalid_status", "status 不在项目工作流中")
		}
		sets = append(sets, "status = ?")
		args = append(args, *req.Status)
	}
	if req.Priority != nil {
		if *req.Priority != "low" && *req.Priority != "medium" && *req.Priority != "high" && *req.Priority != "urgent" {
			return nil, badRequest("invalid_priority", "priority 必须是 low、medium、high 或 urgent")
		}
		sets = append(sets, "priority = ?")
		args = append(args, *req.Priority)
	}
	if n, specified, err := decodeInt64Nullable(req.AssigneeID); err != nil {
		return nil, err
	} else if specified {
		assigneeSpecified = true
		if n != nil {
			if err := s.validateProjectAssignee(s.db, old.ProjectID, *n); err != nil {
				return nil, err
			}
			newAssignee = *n
			sets = append(sets, "assignee_id = ?")
			args = append(args, *n)
		} else {
			newAssignee = 0
			sets = append(sets, "assignee_id = NULL")
		}
	}
	if due, specified, err := decodeStringNullable(req.DueDate); err != nil {
		return nil, err
	} else if specified {
		if due == nil {
			sets = append(sets, "due_date = NULL")
		} else {
			if !validDueDate(*due) {
				return nil, badRequest("invalid_due_date", "dueDate 格式无效")
			}
			sets = append(sets, "due_date = ?")
			args = append(args, *due)
		}
	}
	if len(sets) == 0 {
		return old, nil
	}
	now := nowString()
	sets = append(sets, "updated_at = ?")
	args = append(args, now, id)
	if _, err := s.db.Exec(`UPDATE tasks SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
		return nil, err
	}
	updated, err := s.taskByID(base, id)
	if err != nil {
		return nil, err
	}
	s.afterTaskUpdated(old, updated, p.senderID(), assigneeSpecified && newAssignee != 0 && newAssignee != oldAssignee, base)
	return updated, nil
}

func (s *Server) handleDeleteTask(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	old, err := s.taskByID(s.baseURL(r), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, role, err := s.taskAccess(old.ProjectID, p); err != nil {
		s.fail(w, r, err)
		return
	} else if role != "owner" && role != "admin" {
		s.fail(w, r, forbidden("forbidden", "只有项目 owner/admin 或平台管理员可以删除任务"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`UPDATE feedback SET task_id = NULL WHERE task_id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`DELETE FROM tasks WHERE id = ?`, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	if s.hub != nil {
		s.hub.broadcastToUsers(s.projectMemberIDs(old.ProjectID), "task.deleted", map[string]any{"id": id, "projectId": old.ProjectID})
	}
	w.WriteHeader(http.StatusNoContent)
}

var projectEventNames = map[string]bool{"task.created": true, "task.assigned": true, "task.completed": true, "task.updated": true}

func (s *Server) handleBindProjectGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		GroupID   int64    `json:"groupId"`
		IsPrimary bool     `json:"isPrimary"`
		Events    []string `json:"events"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.GroupID <= 0 {
		s.fail(w, r, badRequest("invalid_group", "groupId 无效"))
		return
	}
	projRole, err := s.projectRole(projectID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if projRole != "owner" && projRole != "admin" {
		if _, err := s.projectRecordByID(projectID); err != nil {
			s.fail(w, r, err)
			return
		}
		s.fail(w, r, forbidden("forbidden", "需要同时是项目 owner/admin 和群 owner/admin"))
		return
	}
	groupRole, err := s.groupMemberRole(req.GroupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if groupRole != "owner" && groupRole != "admin" {
		s.fail(w, r, forbidden("forbidden", "需要同时是项目 owner/admin 和群 owner/admin"))
		return
	}
	if len(req.Events) == 0 {
		req.Events = []string{"task.created", "task.assigned", "task.completed"}
	}
	if len(req.Events) > 10 {
		s.fail(w, r, badRequest("invalid_events", "事件订阅过多"))
		return
	}
	for _, ev := range req.Events {
		if !projectEventNames[ev] {
			s.fail(w, r, badRequest("invalid_events", "不支持的事件: "+ev))
			return
		}
	}
	req.Events = dedupeStrings(req.Events)
	eventsJSON, _ := json.Marshal(req.Events)
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	if req.IsPrimary {
		if _, err := tx.Exec(`UPDATE project_groups SET is_primary = 0 WHERE project_id = ?`, projectID); err != nil {
			s.fail(w, r, err)
			return
		}
	}
	if _, err := tx.Exec(`INSERT INTO project_groups(project_id, group_id, is_primary, events, created_at) VALUES (?, ?, ?, ?, ?)
		ON CONFLICT(project_id, group_id) DO UPDATE SET is_primary = excluded.is_primary, events = excluded.events`,
		projectID, req.GroupID, boolInt(req.IsPrimary), string(eventsJSON), nowString()); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "project_group.bind", strconv.FormatInt(projectID, 10)+":"+strconv.FormatInt(req.GroupID, 10), "primary="+strconv.FormatBool(req.IsPrimary))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleUnbindProjectGroup(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	projectID, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	groupID, err := pathID(r, "groupId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	projRole, err := s.projectRole(projectID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if projRole != "owner" && projRole != "admin" {
		if _, err := s.projectRecordByID(projectID); err != nil {
			s.fail(w, r, err)
			return
		}
		s.fail(w, r, forbidden("forbidden", "需要同时是项目 owner/admin 和群 owner/admin"))
		return
	}
	groupRole, err := s.groupMemberRole(groupID, p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if groupRole != "owner" && groupRole != "admin" {
		s.fail(w, r, forbidden("forbidden", "需要同时是项目 owner/admin 和群 owner/admin"))
		return
	}
	if _, err := s.db.Exec(`DELETE FROM project_groups WHERE project_id = ? AND group_id = ?`, projectID, groupID); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "project_group.unbind", strconv.FormatInt(projectID, 10)+":"+strconv.FormatInt(groupID, 10), "")
	w.WriteHeader(http.StatusNoContent)
}

// ---------- task side effects ----------

func (s *Server) afterTaskCreated(task *Task, actorID int64) {
	s.broadcastTaskEvent(task.ProjectID, "task.created", task)
	s.dispatchProjectGroupEvent(task.ProjectID, "task.created", task)
	if task.Assignee != nil {
		if task.Assignee.ID != actorID {
			s.notifyTaskAssigned(task, actorID)
		}
		s.dispatchProjectGroupEvent(task.ProjectID, "task.assigned", task)
	}
}

func (s *Server) afterTaskUpdated(old, updated *Task, actorID int64, assigneeChanged bool, base string) {
	s.broadcastTaskEvent(updated.ProjectID, "task.updated", updated)
	s.dispatchProjectGroupEvent(updated.ProjectID, "task.updated", updated)
	if assigneeChanged && updated.Assignee != nil {
		s.notifyTaskAssigned(updated, actorID)
		s.dispatchProjectGroupEvent(updated.ProjectID, "task.assigned", updated)
	}
	if old.Status != "done" && updated.Status == "done" {
		s.dispatchProjectGroupEvent(updated.ProjectID, "task.completed", updated)
		s.resolveFeedbackForCompletedTask(updated, base)
	}
}

// A completed task closes the loop for the feedback it was created from.
func (s *Server) resolveFeedbackForCompletedTask(task *Task, base string) {
	if task.FeedbackID == nil {
		return
	}
	res, err := s.db.Exec(`UPDATE feedback SET status = 'resolved', updated_at = ? WHERE id = ? AND status IN ('open', 'accepted', 'in_progress')`, nowString(), *task.FeedbackID)
	if err != nil {
		s.logger.Printf("feedback resolve after task completion failed: %v", err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.broadcastFeedbackUpdated(base, *task.FeedbackID)
	}
}

func (s *Server) notifyTaskAssigned(task *Task, actorID int64) {
	if task.Assignee == nil || task.Assignee.ID == actorID || !s.prefAllows(task.Assignee.ID, "task_assigned") {
		return
	}
	link := "/projects/" + strconv.FormatInt(task.ProjectID, 10) + "?task=" + strconv.FormatInt(task.ID, 10)
	if _, err := s.notifyUser(task.Assignee.ID, "task_assigned", "你被分配了任务", truncateRunes(task.Key+" "+task.Title, 180), &actorID, link); err != nil {
		s.logger.Printf("task notification failed: %v", err)
	}
}

func (s *Server) broadcastTaskEvent(projectID int64, event string, payload any) {
	if s.hub == nil {
		return
	}
	s.hub.broadcastToUsers(s.projectMemberIDs(projectID), event, payload)
}

func (s *Server) dispatchProjectGroupEvent(projectID int64, event string, task *Task) {
	if s.hub == nil && s.db == nil {
		return
	}
	rows, err := s.db.Query(`SELECT group_id, events FROM project_groups WHERE project_id = ?`, projectID)
	if err != nil {
		s.logger.Printf("project event query failed: %v", err)
		return
	}
	type link struct {
		groupID int64
		events  []string
	}
	links := []link{}
	for rows.Next() {
		var gid int64
		var evJSON string
		if err := rows.Scan(&gid, &evJSON); err != nil {
			continue
		}
		var evs []string
		_ = json.Unmarshal([]byte(evJSON), &evs)
		links = append(links, link{gid, evs})
	}
	rows.Close()
	var content string
	switch event {
	case "task.created":
		content = "[Hearth] 新任务 " + task.Key + "：" + task.Title
	case "task.assigned":
		name := "未分配"
		if task.Assignee != nil {
			name = task.Assignee.DisplayName
		}
		content = "[Hearth] 任务 " + task.Key + " 已分配给 " + name
	case "task.completed":
		content = "[Hearth] 任务 " + task.Key + " 已完成：" + task.Title
	case "task.updated":
		content = "[Hearth] 任务 " + task.Key + " 已更新：" + task.Title
	default:
		return
	}
	for _, l := range links {
		if !containsString(l.events, event) {
			continue
		}
		var convID int64
		if err := s.db.QueryRow(`SELECT conversation_id FROM groups WHERE id = ?`, l.groupID).Scan(&convID); err != nil {
			continue
		}
		if err := s.sendSystemMessage(convID, content); err != nil {
			s.logger.Printf("project group event message failed: %v", err)
		}
	}
}

func (s *Server) sendSystemMessage(convID int64, content string) error {
	var systemID int64
	if err := s.db.QueryRow(`SELECT id FROM users WHERE kind = 'system' LIMIT 1`).Scan(&systemID); err != nil {
		return err
	}
	now := nowString()
	res, err := s.db.Exec(`INSERT INTO messages(conversation_id, sender_id, content, content_type, created_at) VALUES (?, ?, ?, 'text', ?)`,
		convID, systemID, content, now)
	if err != nil {
		return err
	}
	if _, err := s.db.Exec(`UPDATE conversations SET updated_at = ? WHERE id = ?`, now, convID); err != nil {
		return err
	}
	id, _ := res.LastInsertId()
	msg, err := s.messageByID(s.publicURL, id)
	if err == nil && s.hub != nil {
		if ids, err := s.conversationParticipantIDs(convID); err == nil {
			s.hub.broadcastToUsers(ids, "message.created", msg)
		}
	}
	return nil
}
