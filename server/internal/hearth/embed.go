package hearth

import (
	"html/template"
	"net/http"
	"net/url"
	"strings"
	"time"

	qrcode "github.com/skip2/go-qrcode"
)

func connectSchemeURL(base, code string) string {
	u := "hearth://connect?u=" + url.QueryEscape(base)
	if code != "" {
		u += "&i=" + url.QueryEscape(code)
	}
	return u
}

type embedInfoResponse struct {
	Instance   Instance `json:"instance"`
	ConnectURL string   `json:"connectUrl"`
	WebURL     string   `json:"webUrl"`
}

func (s *Server) embedInfo(base string) (embedInfoResponse, error) {
	inst, err := s.loadInstance(base)
	if err != nil {
		return embedInfoResponse{}, err
	}
	return embedInfoResponse{Instance: inst, ConnectURL: connectSchemeURL(base, ""), WebURL: strings.TrimRight(base, "/") + "/"}, nil
}

func (s *Server) handleEmbedInfo(w http.ResponseWriter, r *http.Request) {
	resp, err := s.embedInfo(s.baseURL(r))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleEmbedQR(w http.ResponseWriter, r *http.Request) {
	resp, err := s.embedInfo(s.baseURL(r))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	png, err := qrcode.Encode(resp.ConnectURL, qrcode.Medium, 512)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "no-store, max-age=0")
	w.Header().Set("Content-Length", strconvItoa(len(png)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(png)
}

func strconvItoa(n int) string {
	// small local helper to avoid another formatting import at the call site
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	buf := [24]byte{}
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

func (s *Server) handleEmbedPage(w http.ResponseWriter, r *http.Request) {
	base := s.baseURL(r)
	inst, err := s.loadInstance(base)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	lang := strings.ToLower(r.URL.Query().Get("lang"))
	if lang != "en" {
		lang = "zh"
	}
	theme := strings.ToLower(r.URL.Query().Get("theme"))
	if theme != "light" && theme != "dark" {
		theme = "auto"
	}
	resp, err := s.embedInfo(base)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	qrBase := "../api/v1/embed/qr.png"
	qrSrc := qrBase + "?v=" + strconvItoa(int(time.Now().UnixNano()%1000000000))
	siteName := inst.Name
	if siteName == "" {
		siteName = "Hearth"
	}
	desc := inst.Description
	button := "在 Hearth 中打开"
	hint := "使用 Hearth App 扫描二维码，直接连接到当前服务器。"
	if lang == "en" {
		button = "Open in Hearth"
		hint = "Scan with the Hearth app to connect directly to this server."
	}
	if desc == "" {
		if lang == "en" {
			desc = "A warm place to collaborate."
		} else {
			desc = "一个温暖的协作社区"
		}
	}
	data := map[string]any{
		"Lang": lang, "Theme": theme, "SiteName": siteName, "Description": desc, "QRSrc": qrSrc,
		"QRBase": qrBase, "ConnectURL": resp.ConnectURL, "WebURL": resp.WebURL, "Button": button, "Hint": hint,
	}
	// frame-ancestors comes from the admin-controlled allow-list.
	origins := strings.TrimSpace(inst.EmbedAllowOrigins)
	if origins == "" {
		origins = "*"
	}
	origins = strings.ReplaceAll(origins, ",", " ")
	w.Header().Set("Content-Security-Policy", "frame-ancestors "+origins)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	tmpl, err := template.New("embed").Parse(embedPageTemplateString)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	// Inject the explicit theme attribute into the html element by rendering a tiny wrapper variable.
	data["ThemeAttr"] = template.HTMLAttr(`data-theme="` + theme + `"`)
	if err := tmpl.Execute(w, data); err != nil {
		s.logger.Printf("embed page render: %v", err)
	}
}

const embedPageTemplateString = `<!doctype html>
<html lang="{{.Lang}}" {{.ThemeAttr}}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{.SiteName}} · Hearth</title>
<style>
:root{color-scheme:light dark;--accent:#E8453C;--accent2:#FF8A5C;--bg:#fff;--fg:#1d1d1f;--muted:#6e6e73;--card:#fff;--line:#ececef}
@media (prefers-color-scheme:dark){:root{--bg:#111113;--fg:#f5f5f7;--muted:#a1a1a6;--card:#1c1c1e;--line:#2c2c2e}}
html[data-theme="light"]{color-scheme:light;--bg:#fff;--fg:#1d1d1f;--muted:#6e6e73;--card:#fff;--line:#ececef}
html[data-theme="dark"]{color-scheme:dark;--bg:#111113;--fg:#f5f5f7;--muted:#a1a1a6;--card:#1c1c1e;--line:#2c2c2e}
*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:var(--fg);display:flex;justify-content:center;align-items:center;min-height:100vh;padding:20px}
.card{width:100%;max-width:380px;background:var(--card);border:1px solid var(--line);border-radius:22px;padding:28px 22px;text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.10)}
.logo{width:64px;height:64px;border-radius:18px;background:linear-gradient(135deg,var(--accent),var(--accent2));margin:0 auto 14px;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:800;font-size:28px}
h1{font-size:22px;margin:0 0 6px}p{color:var(--muted);font-size:14px;line-height:1.6;margin:6px 0}
.qr{width:208px;height:208px;margin:16px auto 12px;padding:8px;background:#fff;border-radius:16px;border:1px solid var(--line)}
.qr img{display:block;width:100%;height:100%;image-rendering:pixelated}
.btn{display:inline-block;margin-top:10px;padding:11px 22px;border-radius:12px;background:linear-gradient(135deg,var(--accent),var(--accent2));color:#fff;text-decoration:none;font-weight:700;font-size:14px}
.hint{font-size:12px;margin-top:14px;word-break:break-word}
</style>
</head>
<body data-lang="{{.Lang}}">
<main class="card">
<div class="logo">H</div>
<h1>{{.SiteName}}</h1>
<p>{{.Description}}</p>
<div class="qr"><img id="qr" alt="Hearth connect QR code" src="{{.QRSrc}}"></div>
<a class="btn" href="{{.ConnectURL}}">{{.Button}}</a>
<p class="hint">{{.Hint}}</p>
</main>
<script>
const img=document.getElementById('qr');
setInterval(()=>{img.src='{{.QRBase}}?v='+Date.now();},30000);
</script>
</body>
</html>`

func (s *Server) handleEmbedSnippet(w http.ResponseWriter, r *http.Request) {
	base := s.baseURL(r)
	pageURL := base + "/embed/connect"
	snippet := `<iframe src="` + htmlEscapeAttr(pageURL) + `" title="Hearth" width="420" height="640" style="border:0;max-width:100%" loading="lazy"></iframe>`
	writeJSON(w, http.StatusOK, map[string]any{"url": pageURL, "snippet": snippet})
}

func htmlEscapeAttr(s string) string {
	r := strings.NewReplacer("&", "&amp;", `"`, "&quot;", "<", "&lt;", ">", "&gt;")
	return r.Replace(s)
}
