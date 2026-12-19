package hearth

import (
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

type wsOutgoing struct {
	Type string `json:"type"`
	Data any    `json:"data,omitempty"`
}

type wsClient struct {
	userID int64
	conn   *websocket.Conn
	send   chan []byte
	closed chan struct{}
	hub    *hub
}

type callState struct {
	ID             string
	CallerID       int64
	CalleeID       int64
	ConversationID int64
	Media          string
	State          string
	CreatedAt      time.Time
	Timer          *time.Timer
}

type hub struct {
	mu        sync.Mutex
	clients   map[int64]map[*wsClient]struct{}
	calls     map[string]*callState
	done      chan struct{}
	closeOnce sync.Once
}

func newHub() *hub {
	return &hub{
		clients: make(map[int64]map[*wsClient]struct{}),
		calls:   make(map[string]*callState),
		done:    make(chan struct{}),
	}
}

func (h *hub) Close() {
	if h == nil {
		return
	}
	h.closeOnce.Do(func() {
		h.mu.Lock()
		var clients []*wsClient
		for _, set := range h.clients {
			for c := range set {
				clients = append(clients, c)
			}
		}
		h.clients = make(map[int64]map[*wsClient]struct{})
		for id, c := range h.calls {
			if c.Timer != nil {
				c.Timer.Stop()
			}
			delete(h.calls, id)
		}
		h.mu.Unlock()
		close(h.done)
		for _, c := range clients {
			close(c.closed)
			_ = c.conn.Close()
		}
	})
}

func (h *hub) addClient(c *wsClient) {
	h.mu.Lock()
	if h.clients[c.userID] == nil {
		h.clients[c.userID] = make(map[*wsClient]struct{})
	}
	h.clients[c.userID][c] = struct{}{}
	h.mu.Unlock()
}

// removeClient returns true only for the call that actually removed the client.
func (h *hub) removeClient(c *wsClient) bool {
	h.mu.Lock()
	set := h.clients[c.userID]
	_, ok := set[c]
	if ok {
		delete(set, c)
		if len(set) == 0 {
			delete(h.clients, c.userID)
		}
	}
	h.mu.Unlock()
	if ok {
		close(c.closed)
		_ = c.conn.Close()
	}
	return ok
}

func (h *hub) onlineCount() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.clients)
}

func (h *hub) onlineUserIDs() []int64 {
	h.mu.Lock()
	defer h.mu.Unlock()
	ids := make([]int64, 0, len(h.clients))
	for id := range h.clients {
		ids = append(ids, id)
	}
	return ids
}

func marshalWSEvent(typ string, data any) []byte {
	b, err := json.Marshal(wsOutgoing{Type: typ, Data: data})
	if err != nil {
		return nil
	}
	return b
}

func (h *hub) broadcastToUsers(ids []int64, typ string, data any) {
	if h == nil {
		return
	}
	payload := marshalWSEvent(typ, data)
	if payload == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, uid := range dedupeInt64(ids) {
		for c := range h.clients[uid] {
			select {
			case c.send <- payload:
			default:
			}
		}
	}
}

func (h *hub) sendToUser(userID int64, typ string, data any) {
	h.broadcastToUsers([]int64{userID}, typ, data)
}

func (c *wsClient) enqueue(typ string, data any) {
	payload := marshalWSEvent(typ, data)
	if payload == nil {
		return
	}
	select {
	case <-c.closed:
	case c.send <- payload:
	default:
	}
}

// closeUser closes every active socket for a user (logout/password change).
func (h *hub) closeUser(userID int64) {
	h.mu.Lock()
	set := h.clients[userID]
	delete(h.clients, userID)
	clients := make([]*wsClient, 0, len(set))
	for c := range set {
		clients = append(clients, c)
	}
	h.mu.Unlock()
	for _, c := range clients {
		close(c.closed)
		_ = c.conn.Close()
	}
	if len(clients) > 0 {
		h.disconnectCallsForUser(userID)
	}
}

// disconnectCallsForUser ends active calls when a user has no WebSocket left.
func (h *hub) disconnectCallsForUser(userID int64) {
	type aside struct {
		other int64
		id    string
	}
	var ended []aside
	h.mu.Lock()
	if len(h.clients[userID]) > 0 {
		h.mu.Unlock()
		return
	}
	for id, c := range h.calls {
		if c.CallerID != userID && c.CalleeID != userID {
			continue
		}
		other := c.CallerID
		if other == userID {
			other = c.CalleeID
		}
		if c.Timer != nil {
			c.Timer.Stop()
		}
		delete(h.calls, id)
		ended = append(ended, aside{other: other, id: id})
	}
	h.mu.Unlock()
	for _, e := range ended {
		h.sendToUser(e.other, "call.ended", map[string]any{"callId": e.id, "reason": "disconnect"})
	}
}

func (h *hub) timeoutCall(id string) {
	h.mu.Lock()
	c := h.calls[id]
	if c == nil || c.State != "ringing" {
		h.mu.Unlock()
		return
	}
	delete(h.calls, id)
	caller, callee := c.CallerID, c.CalleeID
	h.mu.Unlock()
	h.sendToUser(caller, "call.ended", map[string]any{"callId": id, "reason": "timeout"})
	h.sendToUser(callee, "call.ended", map[string]any{"callId": id, "reason": "timeout"})
}

var wsUpgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin:     func(*http.Request) bool { return true },
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	// Legacy clients may still pass ?token=...; current clients upgrade first
	// and send the token in the first "auth" frame, keeping it out of URLs.
	token := strings.TrimSpace(r.URL.Query().Get("token"))
	var p *principal
	if token != "" {
		var err error
		p, err = s.authenticateToken(token)
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if p.Kind != "human" {
			s.fail(w, r, forbidden("human_token_required", "WebSocket 仅接受人类账号访问令牌"))
			return
		}
	}
	conn, err := wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	if p == nil {
		conn.SetReadDeadline(time.Now().Add(10 * time.Second))
		_, raw, readErr := conn.ReadMessage()
		if readErr != nil {
			conn.Close()
			return
		}
		var env struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(raw, &env); err != nil || env.Type != "auth" {
			_ = conn.WriteJSON(map[string]any{"type": "error", "data": map[string]any{"code": "unauthorized", "message": "WebSocket 需要首帧鉴权"}})
			conn.Close()
			return
		}
		var authData struct {
			Token string `json:"token"`
		}
		if err := json.Unmarshal(env.Data, &authData); err != nil || strings.TrimSpace(authData.Token) == "" {
			_ = conn.WriteJSON(map[string]any{"type": "error", "data": map[string]any{"code": "unauthorized", "message": "缺少访问令牌"}})
			conn.Close()
			return
		}
		p, err = s.authenticateToken(strings.TrimSpace(authData.Token))
		if err != nil {
			_ = conn.WriteJSON(map[string]any{"type": "error", "data": map[string]any{"code": "unauthorized", "message": "访问令牌无效"}})
			conn.Close()
			return
		}
		if p.Kind != "human" {
			_ = conn.WriteJSON(map[string]any{"type": "error", "data": map[string]any{"code": "human_token_required", "message": "WebSocket 仅接受人类账号访问令牌"}})
			conn.Close()
			return
		}
	}
	c := &wsClient{userID: p.User.ID, conn: conn, send: make(chan []byte, 128), closed: make(chan struct{}), hub: s.hub}
	conn.SetReadLimit(1 << 20)
	conn.SetReadDeadline(time.Now().Add(75 * time.Second))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(75 * time.Second))
	})
	s.hub.addClient(c)
	c.enqueue("hello", map[string]any{"user": p.User})
	go s.wsWriteLoop(c)
	defer func() {
		if s.hub.removeClient(c) {
			s.hub.disconnectCallsForUser(c.userID)
		}
	}()
	for {
		_, raw, err := conn.ReadMessage()
		if err != nil {
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(75 * time.Second))
		var env struct {
			Type string          `json:"type"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(raw, &env); err != nil {
			continue
		}
		switch env.Type {
		case "ping":
			c.enqueue("pong", nil)
		case "call.invite":
			s.handleCallInvite(c, p, env.Data)
		case "call.accept":
			s.handleCallAccept(c, env.Data)
		case "call.reject":
			s.handleCallReject(c, env.Data)
		case "call.end":
			s.handleCallEnd(c, env.Data)
		case "call.signal":
			s.handleCallSignal(c, env.Data)
		}
	}
}

func (s *Server) wsWriteLoop(c *wsClient) {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-c.closed:
			return
		case <-c.hub.done:
			return
		case msg := <-c.send:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.TextMessage, msg); err != nil {
				_ = c.conn.Close()
				return
			}
		case <-ticker.C:
			_ = c.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			if err := c.conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				_ = c.conn.Close()
				return
			}
		}
	}
}

func decodeCallEnvelope(raw json.RawMessage, dst any) bool {
	if len(raw) == 0 || string(raw) == "null" {
		return false
	}
	return json.Unmarshal(raw, dst) == nil
}

func validCallID(id string) bool {
	id = strings.TrimSpace(id)
	if id == "" || len(id) > 128 {
		return false
	}
	for _, r := range id {
		if r < 0x20 || r == 0x7f {
			return false
		}
	}
	return true
}

func (s *Server) handleCallInvite(c *wsClient, p *principal, raw json.RawMessage) {
	var req struct {
		CallID         string `json:"callId"`
		ToUserID       int64  `json:"toUserId"`
		ConversationID int64  `json:"conversationId"`
		Media          string `json:"media"`
	}
	if !decodeCallEnvelope(raw, &req) {
		return
	}
	req.CallID = strings.TrimSpace(req.CallID)
	reject := func(reason string) {
		s.hub.sendToUser(c.userID, "call.rejected", map[string]any{"callId": req.CallID, "reason": reason})
	}
	if !validCallID(req.CallID) || req.ToUserID <= 0 || req.ConversationID <= 0 || (req.Media != "audio" && req.Media != "video") || req.ToUserID == c.userID {
		reject("error")
		return
	}
	conv, err := s.convByID(req.ConversationID)
	if err != nil || conv.Kind != "dm" {
		reject("error")
		return
	}
	if _, _, _, err := s.requireConversationMember(req.ConversationID, c.userID); err != nil {
		reject("error")
		return
	}
	if _, _, _, err := s.requireConversationMember(req.ConversationID, req.ToUserID); err != nil {
		reject("error")
		return
	}
	// The callee must be the other DM participant.
	ids, err := s.conversationParticipantIDs(req.ConversationID)
	if err != nil || len(ids) != 2 {
		reject("error")
		return
	}
	other := int64(0)
	for _, id := range ids {
		if id != c.userID {
			other = id
		}
	}
	if other != req.ToUserID {
		reject("error")
		return
	}
	h := s.hub
	h.mu.Lock()
	// A caller may be in at most one active call (either side).
	for _, call := range h.calls {
		if call.CallerID == c.userID || call.CalleeID == c.userID {
			h.mu.Unlock()
			h.sendToUser(c.userID, "call.ended", map[string]any{"callId": req.CallID, "reason": "busy"})
			return
		}
	}
	for _, call := range h.calls {
		if call.CallerID == req.ToUserID || call.CalleeID == req.ToUserID {
			h.mu.Unlock()
			reject("busy")
			return
		}
	}
	if _, exists := h.calls[req.CallID]; exists {
		h.mu.Unlock()
		h.sendToUser(c.userID, "call.ended", map[string]any{"callId": req.CallID, "reason": "busy"})
		return
	}
	call := &callState{ID: req.CallID, CallerID: c.userID, CalleeID: req.ToUserID, ConversationID: req.ConversationID, Media: req.Media, State: "ringing", CreatedAt: time.Now()}
	call.Timer = time.AfterFunc(45*time.Second, func() { h.timeoutCall(req.CallID) })
	h.calls[req.CallID] = call
	h.mu.Unlock()
	h.sendToUser(req.ToUserID, "call.incoming", map[string]any{
		"callId": req.CallID, "fromUser": p.User, "conversationId": req.ConversationID, "media": req.Media,
	})
}

func (s *Server) handleCallAccept(c *wsClient, raw json.RawMessage) {
	var req struct {
		CallID string `json:"callId"`
	}
	if !decodeCallEnvelope(raw, &req) {
		return
	}
	h := s.hub
	h.mu.Lock()
	call := h.calls[req.CallID]
	if call == nil || call.CalleeID != c.userID || call.State != "ringing" {
		h.mu.Unlock()
		return
	}
	call.State = "accepted"
	if call.Timer != nil {
		call.Timer.Stop()
	}
	caller := call.CallerID
	h.mu.Unlock()
	h.sendToUser(caller, "call.accepted", map[string]any{"callId": req.CallID})
}

func (s *Server) handleCallReject(c *wsClient, raw json.RawMessage) {
	var req struct {
		CallID string `json:"callId"`
		Reason string `json:"reason"`
	}
	if !decodeCallEnvelope(raw, &req) {
		return
	}
	h := s.hub
	h.mu.Lock()
	call := h.calls[req.CallID]
	if call == nil || call.CalleeID != c.userID {
		h.mu.Unlock()
		return
	}
	if call.Timer != nil {
		call.Timer.Stop()
	}
	delete(h.calls, req.CallID)
	caller := call.CallerID
	h.mu.Unlock()
	data := map[string]any{"callId": req.CallID}
	if req.Reason != "" {
		data["reason"] = req.Reason
	}
	h.sendToUser(caller, "call.rejected", data)
}

func (s *Server) handleCallEnd(c *wsClient, raw json.RawMessage) {
	var req struct {
		CallID string `json:"callId"`
	}
	if !decodeCallEnvelope(raw, &req) {
		return
	}
	h := s.hub
	h.mu.Lock()
	call := h.calls[req.CallID]
	if call == nil || (call.CallerID != c.userID && call.CalleeID != c.userID) {
		h.mu.Unlock()
		return
	}
	if call.Timer != nil {
		call.Timer.Stop()
	}
	delete(h.calls, req.CallID)
	other := call.CallerID
	if other == c.userID {
		other = call.CalleeID
	}
	h.mu.Unlock()
	h.sendToUser(other, "call.ended", map[string]any{"callId": req.CallID, "reason": "hangup"})
}

func (s *Server) handleCallSignal(c *wsClient, raw json.RawMessage) {
	var req struct {
		CallID string          `json:"callId"`
		Signal json.RawMessage `json:"signal"`
	}
	if !decodeCallEnvelope(raw, &req) {
		return
	}
	var sig struct {
		Type      string          `json:"type"`
		SDP       string          `json:"sdp"`
		Candidate json.RawMessage `json:"candidate"`
	}
	if len(req.Signal) == 0 || json.Unmarshal(req.Signal, &sig) != nil {
		return
	}
	switch sig.Type {
	case "offer", "answer":
		if strings.TrimSpace(sig.SDP) == "" {
			return
		}
	case "candidate":
		if len(sig.Candidate) == 0 || string(sig.Candidate) == "null" {
			return
		}
	default:
		return
	}
	h := s.hub
	h.mu.Lock()
	call := h.calls[req.CallID]
	if call == nil || (call.CallerID != c.userID && call.CalleeID != c.userID) {
		h.mu.Unlock()
		return
	}
	other := call.CallerID
	if other == c.userID {
		other = call.CalleeID
	}
	h.mu.Unlock()
	h.sendToUser(other, "call.signal", map[string]any{"callId": req.CallID, "fromUserId": c.userID, "signal": req.Signal})
}
