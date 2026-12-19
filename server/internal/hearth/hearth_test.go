package hearth

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"
)

type testAPI struct {
	t     *testing.T
	base  string
	http  *http.Client
	admin map[string]any
	srv   *Server
}

func newTestAPI(t *testing.T) *testAPI {
	t.Helper()
	dir := t.TempDir()
	srv, err := New(Config{
		Addr:          "localhost:0",
		DBPath:        filepath.Join(dir, "hearth-test.db"),
		DataDir:       filepath.Join(dir, "data"),
		AdminUser:     "admin",
		AdminPassword: "admin12345",
	})
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(func() {
		ts.Close()
		srv.Close()
	})
	api := &testAPI{t: t, base: ts.URL, http: &http.Client{Timeout: 10 * time.Second}, srv: srv}
	status, body := api.do("POST", "/api/v1/auth/login", map[string]any{"login": "admin", "password": "admin12345"}, "")
	if status != http.StatusOK {
		t.Fatalf("admin login = %d %v", status, body)
	}
	api.admin = body
	return api
}

func (a *testAPI) do(method, path string, payload any, token string) (int, map[string]any) {
	a.t.Helper()
	var reader io.Reader
	if payload != nil {
		b, err := json.Marshal(payload)
		if err != nil {
			a.t.Fatalf("marshal payload: %v", err)
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, a.base+path, reader)
	if err != nil {
		a.t.Fatalf("new request: %v", err)
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := a.http.Do(req)
	if err != nil {
		a.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	body := map[string]any{}
	if len(bytes.TrimSpace(raw)) > 0 {
		_ = json.Unmarshal(raw, &body)
	}
	return resp.StatusCode, body
}

func (a *testAPI) expect(method, path string, payload any, token string, want int) map[string]any {
	a.t.Helper()
	got, body := a.do(method, path, payload, token)
	if got != want {
		a.t.Fatalf("%s %s status = %d, want %d, body=%v", method, path, got, want, body)
	}
	return body
}

func str(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	return ""
}

func idOf(v any) int64 {
	if f, ok := v.(float64); ok {
		return int64(f)
	}
	return 0
}

func (a *testAPI) token(body map[string]any) string {
	a.t.Helper()
	tok := str(body["accessToken"])
	if tok == "" {
		a.t.Fatalf("missing accessToken in %v", body)
	}
	return tok
}

func (a *testAPI) register(username, password string) (int64, string) {
	a.t.Helper()
	body := a.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": username, "password": password, "displayName": username,
	}, "", http.StatusCreated)
	return idOf(body["user"].(map[string]any)["id"]), a.token(body)
}

func TestRoleBasedAccess(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	userID, userTok := api.register("role-user", "role-password")

	// Regular users can chat but cannot create groups or use projects.
	api.expect("GET", "/api/v1/projects", nil, userTok, http.StatusForbidden)
	api.expect("POST", "/api/v1/groups", map[string]any{"name": "user group"}, userTok, http.StatusForbidden)
	api.expect("GET", "/api/v1/agents", nil, userTok, http.StatusOK)

	// A platform admin can promote a user to moderator.
	api.expect("PATCH", fmt.Sprintf("/api/v1/admin/users/%d", userID), map[string]any{"role": "moderator"}, adminTok, http.StatusOK)
	api.expect("GET", "/api/v1/projects", nil, userTok, http.StatusOK)
	api.expect("GET", "/api/v1/agents", nil, userTok, http.StatusOK)
	api.expect("POST", "/api/v1/groups", map[string]any{"name": "moderator group"}, userTok, http.StatusCreated)
	api.expect("POST", "/api/v1/projects", map[string]any{"key": "MOD", "name": "Moderator Project"}, userTok, http.StatusCreated)

	// Moderators still cannot read or change platform settings.
	api.expect("GET", "/api/v1/admin/settings", nil, userTok, http.StatusForbidden)
	api.expect("PATCH", "/api/v1/admin/settings", map[string]any{"name": "Hacked"}, userTok, http.StatusForbidden)
}

func TestMessagingUnreadAndPermissions(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)

	aliceID, aliceTok := api.register("alice", "alice-password")
	bobID, bobTok := api.register("bob", "bob-password")
	_, charlieTok := api.register("charlie", "charlie-password")

	// Non-admin cannot read admin settings.
	api.expect("GET", "/api/v1/admin/settings", nil, aliceTok, http.StatusForbidden)

	group := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Test Group"}, adminTok, http.StatusCreated)
	groupID := idOf(group["id"])
	convID := idOf(group["conversationId"])
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": aliceID}, adminTok, http.StatusNoContent)
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": bobID}, adminTok, http.StatusNoContent)

	// Non-members cannot read messages or the conversation.
	api.expect("GET", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), nil, charlieTok, http.StatusForbidden)
	api.expect("GET", fmt.Sprintf("/api/v1/conversations/%d", convID), nil, charlieTok, http.StatusForbidden)

	// A regular member cannot manage the group.
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", groupID), map[string]any{"name": "Hijack"}, aliceTok, http.StatusForbidden)
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d/members/%d", groupID, bobID), map[string]any{"role": "admin"}, aliceTok, http.StatusForbidden)

	// Idempotent send via clientId.
	first := api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "hello"}, adminTok, http.StatusCreated)
	dup := api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "hello", "clientId": "same-client-id"}, adminTok, http.StatusCreated)
	dup2 := api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "hello", "clientId": "same-client-id"}, adminTok, http.StatusCreated)
	if idOf(dup["id"]) != idOf(dup2["id"]) {
		t.Fatalf("clientId idempotency failed: %v vs %v", dup["id"], dup2["id"])
	}
	firstID := idOf(first["id"])

	// Alice is a member but not the sender: cannot edit admin's message.
	api.expect("PATCH", fmt.Sprintf("/api/v1/messages/%d", firstID), map[string]any{"content": "changed"}, aliceTok, http.StatusForbidden)

	// Unread count starts at one for Alice, then reading advances it to zero.
	convs := api.expect("GET", "/api/v1/conversations", nil, aliceTok, http.StatusOK)
	items := convs["items"].([]any)
	var unread int
	for _, it := range items {
		c := it.(map[string]any)
		if idOf(c["id"]) == convID {
			unread = int(idOf(c["unread"]))
		}
	}
	if unread != 2 {
		t.Fatalf("alice unread = %d, want 2 messages", unread)
	}
	read := api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/read", convID), map[string]any{"messageId": idOf(dup2["id"])}, aliceTok, http.StatusOK)
	if idOf(read["lastReadMessageId"]) != idOf(dup2["id"]) {
		t.Fatalf("read result = %v", read)
	}
	convs = api.expect("GET", "/api/v1/conversations", nil, aliceTok, http.StatusOK)
	for _, it := range convs["items"].([]any) {
		c := it.(map[string]any)
		if idOf(c["id"]) == convID && int(idOf(c["unread"])) != 0 {
			t.Fatalf("alice unread after read = %v", c["unread"])
		}
	}

	// Mention creates a notification for Alice.
	mention := api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "hi @alice"}, adminTok, http.StatusCreated)
	_ = mention
	notifs := api.expect("GET", "/api/v1/notifications", nil, aliceTok, http.StatusOK)
	foundMention := false
	for _, it := range notifs["items"].([]any) {
		n := it.(map[string]any)
		if str(n["type"]) == "mention" {
			foundMention = true
		}
	}
	if !foundMention {
		t.Fatalf("expected mention notification, got %v", notifs)
	}

	// Sender cannot read another user's conversation after being removed.
	api.expect("DELETE", fmt.Sprintf("/api/v1/groups/%d/members/%d", groupID, bobID), nil, adminTok, http.StatusNoContent)
	api.expect("GET", fmt.Sprintf("/api/v1/conversations/%d", convID), nil, bobTok, http.StatusForbidden)
}

func TestAgentMCPScopesAndDelegation(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	adminID := idOf(api.admin["user"].(map[string]any)["id"])

	group := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Agent Group"}, adminTok, http.StatusCreated)
	convID := idOf(group["conversationId"])

	agent := api.expect("POST", "/api/v1/agents", map[string]any{"displayName": "Scoped Helper", "description": "test"}, adminTok, http.StatusCreated)
	agentID := idOf(agent["id"])

	// Delegated token with chat read/write and profile reads.
	tokBody := api.expect("POST", fmt.Sprintf("/api/v1/agents/%d/tokens", agentID), map[string]any{
		"name": "mcp test", "scopes": []string{"chat:read", "chat:write", "settings:read"},
	}, adminTok, http.StatusCreated)
	token := str(tokBody["token"])
	if token == "" {
		t.Fatal("missing agent token")
	}

	// Human-only REST endpoints reject agent tokens.
	api.expect("GET", "/api/v1/agents", nil, token, http.StatusForbidden)

	// MCP initialize.
	initRes := mcpCall(t, api, token, "initialize", map[string]any{})
	result := initRes["result"].(map[string]any)
	if str(result["protocolVersion"]) != "2025-03-26" {
		t.Fatalf("initialize result = %v", result)
	}
	if str(result["serverInfo"].(map[string]any)["name"]) != "hearth" {
		t.Fatalf("serverInfo = %v", result["serverInfo"])
	}

	// tools/list filters out tools whose scopes the token lacks.
	listRes := mcpCall(t, api, token, "tools/list", map[string]any{})
	toolNames := map[string]bool{}
	for _, tRaw := range listRes["result"].(map[string]any)["tools"].([]any) {
		toolNames[str(tRaw.(map[string]any)["name"])] = true
	}
	if !toolNames["send_message"] || !toolNames["get_messages"] || !toolNames["get_server_settings"] {
		t.Fatalf("missing expected tools: %v", toolNames)
	}
	if toolNames["create_project"] {
		t.Fatalf("tools/list leaked projects:write tool: %v", toolNames)
	}

	who := mcpToolCall(t, api, token, "whoami", map[string]any{})
	whoData := decodeToolJSON(t, who)
	if str(whoData["kind"]) != "delegated" {
		t.Fatalf("whoami kind = %v", whoData["kind"])
	}
	if idOf(whoData["agent"].(map[string]any)["id"]) != agentID {
		t.Fatalf("whoami agent = %v", whoData["agent"])
	}
	if idOf(whoData["onBehalfOf"].(map[string]any)["id"]) != adminID {
		t.Fatalf("whoami onBehalfOf = %v", whoData["onBehalfOf"])
	}

	// Delegated send uses the agent as sender and the owner as onBehalfOf.
	sent := mcpToolCall(t, api, token, "send_message", map[string]any{"conversationId": convID, "content": "from agent"})
	sentData := decodeToolJSON(t, sent)
	if idOf(sentData["sender"].(map[string]any)["id"]) != agentID {
		t.Fatalf("sender = %v", sentData["sender"])
	}
	if idOf(sentData["onBehalfOf"].(map[string]any)["id"]) != adminID {
		t.Fatalf("onBehalfOf = %v", sentData["onBehalfOf"])
	}

	// Scope check is enforced on tools/call and returns JSON-RPC -32003.
	denied := mcpRaw(t, api, token, "tools/call", map[string]any{"name": "create_project", "arguments": map[string]any{"name": "Nope"}})
	errObj := denied["error"].(map[string]any)
	if int(errObj["code"].(float64)) != -32003 {
		t.Fatalf("scope error = %v", errObj)
	}

	// Unknown tool is -32601.
	unknown := mcpRaw(t, api, token, "tools/call", map[string]any{"name": "not_a_tool", "arguments": map[string]any{}})
	if int(unknown["error"].(map[string]any)["code"].(float64)) != -32601 {
		t.Fatalf("unknown tool response = %v", unknown)
	}

	// Non-delegated (standalone) tokens use the agent as effective user and cannot send to a group it has not joined.
	standaloneBody := api.expect("POST", fmt.Sprintf("/api/v1/agents/%d/tokens", agentID), map[string]any{
		"name": "standalone", "scopes": []string{"chat:read", "chat:write"}, "kind": "standalone",
	}, adminTok, http.StatusCreated)
	standalone := str(standaloneBody["token"])
	standaloneWho := decodeToolJSON(t, mcpToolCall(t, api, standalone, "whoami", map[string]any{}))
	if str(standaloneWho["kind"]) != "standalone" || standaloneWho["onBehalfOf"] != nil {
		t.Fatalf("standalone whoami = %v", standaloneWho)
	}
	deniedSend := mcpRaw(t, api, standalone, "tools/call", map[string]any{"name": "send_message", "arguments": map[string]any{"conversationId": convID, "content": "x"}})
	if deniedSend["error"] == nil {
		t.Fatalf("standalone send should be permission-denied: %v", deniedSend)
	}
	if int(deniedSend["error"].(map[string]any)["code"].(float64)) != -32003 {
		t.Fatalf("standalone send error = %v", deniedSend)
	}
}

func mcpRaw(t *testing.T, api *testAPI, token, method string, params any) map[string]any {
	t.Helper()
	status, body := api.do("POST", "/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": method, "params": params}, token)
	if status != http.StatusOK {
		t.Fatalf("MCP %s status = %d, body=%v", method, status, body)
	}
	return body
}

func mcpCall(t *testing.T, api *testAPI, token, method string, params any) map[string]any {
	t.Helper()
	body := mcpRaw(t, api, token, method, params)
	if body["error"] != nil {
		t.Fatalf("MCP %s error = %v", method, body["error"])
	}
	return body
}

func mcpToolCall(t *testing.T, api *testAPI, token, name string, args map[string]any) map[string]any {
	t.Helper()
	body := mcpCall(t, api, token, "tools/call", map[string]any{"name": name, "arguments": args})
	result := body["result"].(map[string]any)
	if result["isError"] == true {
		t.Fatalf("tool %s returned error: %v", name, result)
	}
	return result
}

func decodeToolJSON(t *testing.T, result map[string]any) map[string]any {
	t.Helper()
	contents := result["content"].([]any)
	if len(contents) == 0 {
		t.Fatalf("tool result has no content: %v", result)
	}
	text := str(contents[0].(map[string]any)["text"])
	out := map[string]any{}
	if err := json.Unmarshal([]byte(text), &out); err != nil {
		t.Fatalf("tool text is not JSON object: %q (%v)", text, err)
	}
	return out
}

// Regression test: detail endpoints must close the post/comment rows before
// resolving each author. The SQLite pool allows one open connection, so a
// nested query while rows are open used to deadlock the whole server.
func TestForumFeedbackDetailAuthors(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	_, aliceTok := api.register("detail-alice", "alice-password")

	thread := api.expect("POST", "/api/v1/forum/threads", map[string]any{
		"title": "Detail deadlock regression", "body": "opening post", "category": "general",
	}, adminTok, http.StatusCreated)
	threadID := idOf(thread["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/forum/threads/%d/posts", threadID), map[string]any{"body": "reply from alice"}, aliceTok, http.StatusCreated)
	detail := api.expect("GET", fmt.Sprintf("/api/v1/forum/threads/%d", threadID), nil, adminTok, http.StatusOK)
	posts, _ := detail["posts"].([]any)
	if len(posts) == 0 {
		t.Fatalf("expected at least one forum post, got %v", detail)
	}
	foundAliceReply := false
	for _, raw := range posts {
		post := raw.(map[string]any)
		author, _ := post["author"].(map[string]any)
		if str(author["username"]) == "detail-alice" {
			foundAliceReply = true
		}
	}
	if !foundAliceReply {
		t.Fatalf("forum reply by detail-alice was not enriched with its author: %v", posts)
	}

	fb := api.expect("POST", "/api/v1/feedback", map[string]any{
		"type": "suggestion", "title": "Detail deadlock regression feedback", "body": "feedback body",
	}, adminTok, http.StatusCreated)
	fbID := idOf(fb["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/feedback/%d/comments", fbID), map[string]any{"body": "comment from alice"}, aliceTok, http.StatusCreated)
	fbDetail := api.expect("GET", fmt.Sprintf("/api/v1/feedback/%d", fbID), nil, adminTok, http.StatusOK)
	comments, _ := fbDetail["comments"].([]any)
	if len(comments) == 0 {
		t.Fatalf("expected at least one feedback comment, got %v", fbDetail)
	}
	author, _ := comments[len(comments)-1].(map[string]any)["author"].(map[string]any)
	if str(author["username"]) != "detail-alice" {
		t.Fatalf("feedback comment author = %v, want detail-alice", author)
	}
}

// Onboarding is a one-time, instance-level setup owned by the platform admin.
// It must persist across devices, stay hidden from other accounts, and never
// be re-openable once completed.
func TestOnboardingStateIsInstanceLevel(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)

	state := api.expect("GET", "/api/v1/me/onboarding", nil, adminTok, http.StatusOK)
	if state["completed"] != false {
		t.Fatalf("fresh onboarding should be incomplete, got %v", state)
	}
	done := api.expect("PATCH", "/api/v1/me/onboarding", map[string]any{"completed": true}, adminTok, http.StatusOK)
	if done["completed"] != true || str(done["completedAt"]) == "" {
		t.Fatalf("onboarding completion was not recorded: %v", done)
	}
	again := api.expect("GET", "/api/v1/me/onboarding", nil, adminTok, http.StatusOK)
	if again["completed"] != true || str(again["completedAt"]) != str(done["completedAt"]) {
		t.Fatalf("onboarding completion did not persist: %v", again)
	}

	_, aliceTok := api.register("onboarding-alice", "alice-password")
	api.expect("GET", "/api/v1/me/onboarding", nil, aliceTok, http.StatusForbidden)
	api.expect("PATCH", "/api/v1/me/onboarding", map[string]any{"completed": true}, aliceTok, http.StatusForbidden)

	api.expect("PATCH", "/api/v1/me/onboarding", map[string]any{"completed": false}, adminTok, http.StatusBadRequest)
	api.expect("PATCH", "/api/v1/me/onboarding", map[string]any{}, adminTok, http.StatusBadRequest)
}

func TestMissingHashedAssetReturns404ButClientRouteFallsBack(t *testing.T) {
	api := newTestAPI(t)
	status, _ := api.do("GET", "/assets/index-missing.js", nil, "")
	if status != http.StatusNotFound {
		t.Fatalf("missing hashed asset status = %d, want 404", status)
	}
	status, _ = api.do("GET", "/some/client/route", nil, "")
	if status != http.StatusOK {
		t.Fatalf("client route status = %d, want 200", status)
	}
}
