package hearth

import (
	"database/sql"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/HugoSmits86/nativewebp"
	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

const maxAttachmentSize = 50 * 1024 * 1024

var allowedAttachmentExt = map[string]bool{
	".jpg": true, ".jpeg": true, ".png": true, ".gif": true, ".webp": true, ".bmp": true,
	".mp4": true, ".webm": true, ".mov": true, ".m4v": true, ".avi": true, ".mkv": true,
	".mp3": true, ".wav": true, ".ogg": true, ".m4a": true, ".aac": true, ".flac": true,
	".pdf": true, ".txt": true, ".md": true, ".csv": true, ".json": true, ".yaml": true, ".yml": true, ".log": true,
	".zip": true, ".rar": true, ".7z": true, ".rtf": true,
	".doc": true, ".docx": true, ".xls": true, ".xlsx": true, ".ppt": true, ".pptx": true,
}

var fileKeyRE = regexp.MustCompile(`^[0-9a-f]{64}$`)

func attachmentURL(base, key string) string {
	return strings.TrimRight(base, "/") + "/api/v1/files/" + key
}

func attachmentThumbURL(base, key string) string {
	return strings.TrimRight(base, "/") + "/api/v1/files/" + key + "/thumb"
}

func attachmentFromScanner(sc rowScanner, base string) (Attachment, error) {
	var a Attachment
	var key, thumb string
	err := sc.Scan(&a.ID, &key, &a.Name, &a.Mime, &a.Size, &thumb)
	if err != nil {
		return a, err
	}
	a.Key = key
	a.URL = attachmentURL(base, key)
	if thumb != "" {
		a.Thumb = attachmentThumbURL(base, key)
	}
	return a, nil
}

func (s *Server) attachmentsByMessageID(base string, messageID int64) ([]Attachment, error) {
	rows, err := s.db.Query(`SELECT a.id, a.key, a.name, a.mime, a.size, a.thumb FROM message_attachments ma
		JOIN attachments a ON a.id = ma.attachment_id WHERE ma.message_id = ? ORDER BY a.id`, messageID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Attachment{}
	for rows.Next() {
		a, err := attachmentFromScanner(rows, base)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Server) attachmentByID(base string, id int64) (Attachment, error) {
	a, err := attachmentFromScanner(s.db.QueryRow(`SELECT id, key, name, mime, size, thumb FROM attachments WHERE id = ?`, id), base)
	if errors.Is(err, sql.ErrNoRows) {
		return a, notFound("attachment_not_found", "附件不存在")
	}
	return a, err
}

func (s *Server) attachmentsForFeedback(base string, feedbackID int64) ([]Attachment, error) {
	rows, err := s.db.Query(`SELECT a.id, a.key, a.name, a.mime, a.size, a.thumb FROM feedback_attachments fa
		JOIN attachments a ON a.id = fa.attachment_id WHERE fa.feedback_id = ? ORDER BY a.id`, feedbackID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Attachment{}
	for rows.Next() {
		a, err := attachmentFromScanner(rows, base)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = path.Base(name)
	name = strings.Map(func(r rune) rune {
		if r == 0 || r == '\r' || r == '\n' || r == '\t' || r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == "/" {
		name = "file"
	}
	runes := []rune(name)
	if len(runes) > 180 {
		ext := filepath.Ext(name)
		base := []rune(strings.TrimSuffix(name, ext))
		maxBase := 180 - len([]rune(ext))
		if maxBase < 1 {
			maxBase = 1
		}
		if len(base) > maxBase {
			base = base[:maxBase]
		}
		name = string(base) + ext
	}
	return name
}

func allowedSniffedMime(m string) bool {
	m = strings.ToLower(strings.Split(m, ";")[0])
	if m == "image/svg+xml" || m == "text/html" || m == "application/xhtml+xml" || m == "application/xml" || m == "text/xml" || strings.Contains(m, "javascript") {
		return false
	}
	return strings.HasPrefix(m, "image/") || strings.HasPrefix(m, "video/") || strings.HasPrefix(m, "audio/") ||
		m == "application/pdf" || m == "application/zip" || m == "text/plain" || m == "application/json" || m == "text/markdown"
}

func (s *Server) handleUploadAttachment(w http.ResponseWriter, r *http.Request) {
	p := contextPrincipal(r.Context())
	if r.ContentLength > maxAttachmentSize+(4<<20) {
		s.fail(w, r, apiError(http.StatusRequestEntityTooLarge, "file_too_large", "附件最大 50MB"))
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAttachmentSize+(4<<20))
	mr, err := r.MultipartReader()
	if err != nil {
		s.fail(w, r, badRequest("invalid_multipart", "请使用 multipart/form-data 上传文件"))
		return
	}
	var filePart *multipart.Part
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			var maxErr *http.MaxBytesError
			if errors.As(err, &maxErr) {
				s.fail(w, r, apiError(http.StatusRequestEntityTooLarge, "file_too_large", "附件最大 50MB"))
				return
			}
			s.fail(w, r, badRequest("invalid_multipart", "上传数据格式不正确"))
			return
		}
		if part.FormName() == "file" && part.FileName() != "" {
			filePart = part
			break
		}
		_ = part.Close()
	}
	if filePart == nil {
		s.fail(w, r, badRequest("file_required", "缺少 file 文件字段"))
		return
	}
	defer filePart.Close()

	originalName := sanitizeFilename(filePart.FileName())
	ext := strings.ToLower(filepath.Ext(originalName))
	// If there is an extension it must be on the allowlist; this blocks SVG/HTML and executables outright.
	if ext != "" && !allowedAttachmentExt[ext] {
		s.fail(w, r, badRequest("unsupported_file_type", "不支持该文件类型"))
		return
	}

	key, err := randomHex(32)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	dir := filepath.Join(s.cfg.DataDir, "attachments")
	tmp, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	head := make([]byte, 512)
	headN := 0
	var total int64
	buf := make([]byte, 64*1024)
	for {
		n, readErr := filePart.Read(buf)
		if n > 0 {
			total += int64(n)
			if total > maxAttachmentSize {
				_ = tmp.Close()
				s.fail(w, r, apiError(http.StatusRequestEntityTooLarge, "file_too_large", "附件最大 50MB"))
				return
			}
			if headN < len(head) {
				c := copy(head[headN:], buf[:n])
				headN += c
			}
			if _, err := tmp.Write(buf[:n]); err != nil {
				_ = tmp.Close()
				s.fail(w, r, err)
				return
			}
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			_ = tmp.Close()
			var maxErr *http.MaxBytesError
			if errors.As(readErr, &maxErr) {
				s.fail(w, r, apiError(http.StatusRequestEntityTooLarge, "file_too_large", "附件最大 50MB"))
			} else {
				s.fail(w, r, badRequest("upload_read_failed", "读取上传内容失败"))
			}
			return
		}
	}
	if err := tmp.Close(); err != nil {
		s.fail(w, r, err)
		return
	}
	if total == 0 {
		s.fail(w, r, badRequest("empty_file", "文件内容为空"))
		return
	}
	sniffed := http.DetectContentType(head[:headN])
	mediaType := ""
	if ext != "" {
		mediaType = strings.ToLower(strings.Split(mime.TypeByExtension(ext), ";")[0])
		if mediaType == "" {
			mediaType = sniffed
		}
	} else {
		mediaType = sniffed
	}
	if !allowedSniffedMime(mediaType) {
		s.fail(w, r, badRequest("unsupported_file_type", "不支持该文件类型"))
		return
	}
	mediaType = strings.Split(mediaType, ";")[0]
	if _, _, err := mime.ParseMediaType(mediaType); err != nil {
		s.fail(w, r, badRequest("unsupported_file_type", "不支持该文件类型"))
		return
	}
	finalPath := filepath.Join(dir, key)
	if err := os.Chmod(tmpName, 0o640); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := os.Rename(tmpName, finalPath); err != nil {
		s.fail(w, r, err)
		return
	}
	cleanup = false
	thumbName := ""
	if strings.HasPrefix(mediaType, "image/") {
		candidate := key + ".thumb.webp"
		if err := createImageThumbnail(finalPath, filepath.Join(dir, candidate), 800); err == nil {
			thumbName = candidate
		} else {
			s.logger.Printf("image thumbnail failed: %v", err)
		}
	}
	now := nowString()
	res, err := s.db.Exec(`INSERT INTO attachments(key, name, mime, size, thumb, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		key, originalName, mediaType, total, thumbName, p.senderID(), now)
	if err != nil {
		_ = os.Remove(finalPath)
		if thumbName != "" {
			_ = os.Remove(filepath.Join(dir, thumbName))
		}
		s.fail(w, r, err)
		return
	}
	id, _ := res.LastInsertId()
	a, err := s.attachmentByID(s.baseURL(r), id)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, a)
}

func createImageThumbnail(src, dst string, maxSide int) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	img, _, err := image.Decode(in)
	if err != nil {
		return fmt.Errorf("decode image: %w", err)
	}
	b := img.Bounds()
	w, h := b.Dx(), b.Dy()
	if w <= 0 || h <= 0 {
		return fmt.Errorf("empty image")
	}
	nw, nh := w, h
	if w > maxSide || h > maxSide {
		if w >= h {
			nw = maxSide
			nh = h * maxSide / w
		} else {
			nh = maxSide
			nw = w * maxSide / h
		}
	}
	canvas := image.NewRGBA(image.Rect(0, 0, nw, nh))
	if nw == w && nh == h {
		xdraw.Draw(canvas, canvas.Bounds(), img, b.Min, xdraw.Src)
	} else {
		xdraw.CatmullRom.Scale(canvas, canvas.Bounds(), img, b, xdraw.Src, nil)
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o640)
	if err != nil {
		return err
	}
	if err := nativewebp.Encode(out, canvas, &nativewebp.Options{CompressionLevel: nativewebp.DefaultCompression}); err != nil {
		out.Close()
		_ = os.Remove(dst)
		return err
	}
	return out.Close()
}

func (s *Server) handleThumbnail(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !fileKeyRE.MatchString(key) {
		s.fail(w, r, notFound("file_not_found", "文件不存在"))
		return
	}
	var thumb string
	err := s.db.QueryRow(`SELECT thumb FROM attachments WHERE key = ?`, key).Scan(&thumb)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && thumb == "") {
		s.fail(w, r, notFound("thumbnail_not_found", "缩略图不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	f, err := os.Open(filepath.Join(s.cfg.DataDir, "attachments", thumb))
	if err != nil {
		s.fail(w, r, notFound("thumbnail_not_found", "缩略图不存在"))
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "image/webp")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeContent(w, r, "", time.Time{}, f)
}

func contentDisposition(kind, filename string) string {
	v := mime.FormatMediaType(kind, map[string]string{"filename": filename})
	if v == "" {
		fallback := strings.Map(func(r rune) rune {
			if r < 0x20 || r > 0x7e || r == '"' || r == '\\' {
				return '_'
			}
			return r
		}, filename)
		v = kind + "; filename=\"" + fallback + "\""
	}
	return v
}

func (s *Server) handleFile(w http.ResponseWriter, r *http.Request) {
	key := r.PathValue("key")
	if !fileKeyRE.MatchString(key) {
		s.fail(w, r, notFound("file_not_found", "文件不存在"))
		return
	}
	var name, mediaType string
	err := s.db.QueryRow(`SELECT name, mime FROM attachments WHERE key = ?`, key).Scan(&name, &mediaType)
	if errors.Is(err, sql.ErrNoRows) {
		s.fail(w, r, notFound("file_not_found", "文件不存在"))
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	f, err := os.Open(filepath.Join(s.cfg.DataDir, "attachments", key))
	if err != nil {
		if os.IsNotExist(err) {
			s.fail(w, r, notFound("file_not_found", "文件不存在"))
			return
		}
		s.fail(w, r, err)
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		s.fail(w, r, err)
		return
	}
	disposition := "attachment"
	if strings.HasPrefix(mediaType, "image/") || strings.HasPrefix(mediaType, "video/") {
		disposition = "inline"
	}
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Content-Disposition", contentDisposition(disposition, name))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	w.Header().Set("Content-Length", strconv.FormatInt(info.Size(), 10))
	http.ServeContent(w, r, "", time.Time{}, f)
}
