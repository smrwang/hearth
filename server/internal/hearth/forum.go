package hearth

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
)

var forumCategories = map[string]bool{"general": true, "help": true, "showcase": true}

func (s *Server) threadByID(id int64) (ForumThread, error) {
	var t ForumThread
	var authorID int64
	var pinned, locked int
	var lastReply sql.NullString
	err := s.db.QueryRow(`SELECT t.id, t.title, t.category, t.author_id, t.pinned, t.locked, t.created_at, t.last_reply_at,
		(SELECT COUNT(*) FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL
			AND p.id <> (SELECT q.id FROM forum_posts q WHERE q.thread_id = t.id ORDER BY q.id LIMIT 1)),
		COALESCE((SELECT p.body FROM forum_posts p WHERE p.thread_id = t.id AND p.deleted_at IS NULL ORDER BY p.id LIMIT 1), '')
		FROM forum_threads t WHERE t.id = ? AND t.deleted_at IS NULL`, id).
		Scan(&t.ID, &t.Title, &t.Category, &authorID, &pinned, &locked, &t.CreatedAt, &lastReply, &t.Replies, &t.Snippet)
	if errors.Is(err, sql.ErrNoRows) {
		return t, notFound("thread_not_found", "帖子不存在")
	}
	if err != nil {
		return t, err
	}
	t.Pinned = pinned != 0
	t.Locked = locked != 0
	if lastReply.Valid {
		v := lastReply.String
		t.LastReplyAt = &v
	}
	t.Snippet = truncateRunes(strings.TrimSpace(t.Snippet), 200)
	t.Author, err = s.userByID(authorID)
	if err != nil {
		return t, err
	}
	return t, nil
}

func (s *Server) handleListThreads(w http.ResponseWriter, r *http.Request) {
	limit, offset, err := queryLimitOffset(r, 50, 200)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	category := strings.TrimSpace(r.URL.Query().Get("category"))
	where := "deleted_at IS NULL"
	args := []any{}
	if category != "" {
		if !forumCategories[category] {
			s.fail(w, r, badRequest("invalid_category", "无效的帖子分类"))
			return
		}
		where += " AND category = ?"
		args = append(args, category)
	}
	var total int
	if err := s.db.QueryRow(`SELECT COUNT(*) FROM forum_threads WHERE `+where, args...).Scan(&total); err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT id FROM forum_threads WHERE `+where+` ORDER BY pinned DESC, COALESCE(last_reply_at, created_at) DESC, id DESC LIMIT ? OFFSET ?`, append(args, limit, offset)...)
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
	items := make([]ForumThread, 0, len(ids))
	for _, id := range ids {
		t, err := s.threadByID(id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, t)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total})
}

func (s *Server) handleCreateThread(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	var req struct {
		Title    string `json:"title"`
		Body     string `json:"body"`
		Category string `json:"category"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	req.Title = strings.TrimSpace(req.Title)
	if req.Category == "" {
		req.Category = "general"
	}
	if !forumCategories[req.Category] {
		s.fail(w, r, badRequest("invalid_category", "category 必须是 general、help 或 showcase"))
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
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	res, err := tx.Exec(`INSERT INTO forum_threads(title, category, author_id, pinned, locked, created_at) VALUES (?, ?, ?, 0, 0, ?)`, req.Title, req.Category, p.User.ID, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	if _, err := tx.Exec(`INSERT INTO forum_posts(thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, id, p.User.ID, req.Body, now); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	t, err := s.threadByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, t)
}

func (s *Server) handleGetThread(w http.ResponseWriter, r *http.Request) {
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	t, err := s.threadByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	rows, err := s.db.Query(`SELECT p.id, p.author_id, p.body, p.created_at FROM forum_posts p WHERE p.thread_id = ? AND p.deleted_at IS NULL ORDER BY p.id`, id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer rows.Close()
	posts := []ForumPost{}
	authorIDs := []int64{}
	for rows.Next() {
		var p ForumPost
		var authorID int64
		if err := rows.Scan(&p.ID, &authorID, &p.Body, &p.CreatedAt); err != nil {
			s.fail(w, r, err)
			return
		}
		posts = append(posts, p)
		authorIDs = append(authorIDs, authorID)
	}
	if err := rows.Err(); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := rows.Close(); err != nil {
		s.fail(w, r, err)
		return
	}
	for i := range posts {
		posts[i].Author, err = s.userByID(authorIDs[i])
		if err != nil {
			s.fail(w, r, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, ThreadDetail{Thread: t, Posts: posts})
}

func (s *Server) handleReplyThread(w http.ResponseWriter, r *http.Request) {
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
	if strings.TrimSpace(req.Body) == "" || len([]rune(req.Body)) > 20000 {
		s.fail(w, r, badRequest("invalid_body", "回复需为 1-20000 个字符"))
		return
	}
	var locked int
	err = s.db.QueryRow(`SELECT locked FROM forum_threads WHERE id = ? AND deleted_at IS NULL`, id).Scan(&locked)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("thread_not_found", "帖子不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if locked != 0 {
		s.fail(w, r, forbidden("thread_locked", "帖子已锁定，不能回复"))
		return
	}
	now := nowString()
	res, err := s.db.Exec(`INSERT INTO forum_posts(thread_id, author_id, body, created_at) VALUES (?, ?, ?, ?)`, id, p.User.ID, req.Body, now)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := s.db.Exec(`UPDATE forum_threads SET last_reply_at = ? WHERE id = ?`, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	pid, _ := res.LastInsertId()
	author, err := s.userByID(p.User.ID)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, ForumPost{ID: pid, Author: author, Body: req.Body, CreatedAt: now})
}

func (s *Server) handleDeleteThread(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var authorID int64
	err = s.db.QueryRow(`SELECT author_id FROM forum_threads WHERE id = ? AND deleted_at IS NULL`, id).Scan(&authorID)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("thread_not_found", "帖子不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if authorID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有作者或管理员可以删除帖子"))
		return
	}
	tx, err := s.db.Begin()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	defer tx.Rollback()
	now := nowString()
	if _, err := tx.Exec(`UPDATE forum_threads SET deleted_at = ? WHERE id = ?`, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if _, err := tx.Exec(`UPDATE forum_posts SET deleted_at = ? WHERE thread_id = ? AND deleted_at IS NULL`, now, id); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := tx.Commit(); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "forum.thread.delete", strconv.FormatInt(id, 10), "soft-delete")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleDeletePost(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var authorID, threadID int64
	err = s.db.QueryRow(`SELECT p.author_id, p.thread_id FROM forum_posts p JOIN forum_threads t ON t.id = p.thread_id
		WHERE p.id = ? AND p.deleted_at IS NULL AND t.deleted_at IS NULL`, id).Scan(&authorID, &threadID)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("post_not_found", "回复不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if authorID != p.User.ID && !p.isAdmin() {
		s.fail(w, r, forbidden("forbidden", "只有作者或管理员可以删除回复"))
		return
	}
	if _, err := s.db.Exec(`UPDATE forum_posts SET deleted_at = ? WHERE id = ?`, nowString(), id); err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "forum.post.delete", strconv.FormatInt(id, 10), "thread="+strconv.FormatInt(threadID, 10))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminUpdateThread(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	id, err := pathID(r, "id")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var req struct {
		Pinned *bool `json:"pinned"`
		Locked *bool `json:"locked"`
	}
	if err := decodeJSONBody(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if req.Pinned == nil && req.Locked == nil {
		s.fail(w, r, badRequest("invalid_request", "至少提供 pinned 或 locked"))
		return
	}
	if _, err := s.threadByID(id); err != nil {
		s.fail(w, r, err)
		return
	}
	sets := []string{}
	args := []any{}
	if req.Pinned != nil {
		sets = append(sets, "pinned = ?")
		args = append(args, boolInt(*req.Pinned))
	}
	if req.Locked != nil {
		sets = append(sets, "locked = ?")
		args = append(args, boolInt(*req.Locked))
	}
	args = append(args, id)
	if _, err := s.db.Exec(`UPDATE forum_threads SET `+strings.Join(sets, ", ")+` WHERE id = ?`, args...); err != nil {
		s.fail(w, r, err)
		return
	}
	t, err := s.threadByID(id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.addAudit(p.User.ID, "forum.update_thread", strconv.FormatInt(id, 10), strings.Join(sets, ","))
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) announcementByID(id int64) (Announcement, error) {
	var a Announcement
	var authorID int64
	var pinned, showBanner int
	err := s.db.QueryRow(`SELECT id, title, body, author_id, pinned, show_banner, created_at FROM announcements WHERE id = ?`, id).
		Scan(&a.ID, &a.Title, &a.Body, &authorID, &pinned, &showBanner, &a.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return a, notFound("announcement_not_found", "公告不存在")
	}
	if err != nil {
		return a, err
	}
	a.Pinned = pinned != 0
	a.ShowBanner = showBanner != 0
	a.Author, err = s.userByID(authorID)
	return a, err
}

func (s *Server) handleListAnnouncements(w http.ResponseWriter, r *http.Request) {
	limit, err := queryInt(r, "limit", 50)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id FROM announcements ORDER BY pinned DESC, created_at DESC, id DESC LIMIT ?`, limit)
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
	items := make([]Announcement, 0, len(ids))
	for _, id := range ids {
		a, err := s.announcementByID(id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, a)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) releaseByID(id int64) (Release, error) {
	var rel Release
	var createdBy int64
	var assetsJSON string
	err := s.db.QueryRow(`SELECT id, version, notes, assets, created_by, created_at FROM releases WHERE id = ?`, id).
		Scan(&rel.ID, &rel.Version, &rel.Notes, &assetsJSON, &createdBy, &rel.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return rel, notFound("release_not_found", "版本不存在")
	}
	if err != nil {
		return rel, err
	}
	rel.Assets = []ReleaseAsset{}
	_ = json.Unmarshal([]byte(assetsJSON), &rel.Assets)
	if rel.Assets == nil {
		rel.Assets = []ReleaseAsset{}
	}
	rel.CreatedBy, err = s.userByID(createdBy)
	return rel, err
}

func (s *Server) handleListReleases(w http.ResponseWriter, r *http.Request) {
	limit, err := queryInt(r, "limit", 50)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if limit < 1 || limit > 200 {
		limit = 50
	}
	rows, err := s.db.Query(`SELECT id FROM releases ORDER BY created_at DESC, id DESC LIMIT ?`, limit)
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
	items := make([]Release, 0, len(ids))
	for _, id := range ids {
		rel, err := s.releaseByID(id)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		items = append(items, rel)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}
