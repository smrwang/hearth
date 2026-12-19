#!/usr/bin/env bash
# End-to-end smoke test for the Hearth Go backend.
# Always listens on localhost:18080, uses a temporary SQLite database, leaves
# scripts/smoke.log, and stops the server on exit (success or failure).
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/hearth-smoke.XXXXXX")"
LOG="$SCRIPT_DIR/smoke.log"
: > "$LOG"
exec > >(tee -a "$LOG") 2>&1

export PATH="$HOME/.local/go/bin:$PATH"
SERVER_PID=""
cleanup() {
  if [[ -n "${SERVER_PID}" ]] && kill -0 "${SERVER_PID}" 2>/dev/null; then
    kill "${SERVER_PID}" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "${SERVER_PID}" 2>/dev/null || break
      sleep 0.1
    done
    kill -9 "${SERVER_PID}" 2>/dev/null || true
  fi
  if [[ -f "$TMP/server.log" ]]; then
    echo "--- server log (tail) ---"
    tail -30 "$TMP/server.log"
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

cd "$ROOT"
echo "== Hearth smoke on localhost:18080 =="
if ! go build -o "$TMP/hearth" ./cmd/hearth; then
  echo "FAIL go build"
  exit 1
fi
HEARTH_ADDR="localhost:18080" \
HEARTH_DB="$TMP/hearth.db" \
HEARTH_DATA="$TMP/data" \
HEARTH_URL="http://localhost:18080" \
HEARTH_ADMIN_USER="admin" \
HEARTH_ADMIN_PASSWORD="admin12345" \
HEARTH_SMTP_HOST="" \
HEARTH_SMTP_USER="" \
HEARTH_SMTP_PASSWORD="" \
HEARTH_SMTP_FROM="" \
HEARTH_SMTP_TLS="" \
HEARTH_ICE_SERVERS='[{"urls":["stun:stun.l.google.com:19302"]},{"urls":["stun:stun.cloudflare.com:3478"]}]' \
"$TMP/hearth" >"$TMP/server.log" 2>&1 &
SERVER_PID=$!
for _ in $(seq 1 100); do
  if curl -fsS http://localhost:18080/api/v1/healthz >/dev/null 2>&1; then
    break
  fi
  sleep 0.1
done
if ! curl -fsS http://localhost:18080/api/v1/healthz >/dev/null 2>&1; then
  echo "FAIL server did not become healthy"
  exit 1
fi

go run ./scripts/validate_openapi.go http://localhost:18080 || exit 1
python3 - "$TMP" <<'PY'
import base64, json, os, socket, struct, sys, urllib.error, urllib.request

PORT = 18080
BASE = f"http://localhost:{PORT}"
failures = 0

def check(name, cond, detail=""):
    global failures
    if cond:
        print(f"PASS {name}")
    else:
        failures += 1
        print(f"FAIL {name} {detail}")

def call(method, path, payload=None, token=None, expect=None, binary=False):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            status = resp.status
            raw = resp.read()
            ctype = resp.headers.get("Content-Type", "")
            hdrs = dict(resp.headers)
    except urllib.error.HTTPError as e:
        status = e.code
        raw = e.read()
        ctype = e.headers.get("Content-Type", "")
        hdrs = dict(e.headers)
    if binary:
        body = raw
    elif raw:
        try:
            body = json.loads(raw)
        except Exception:
            body = raw.decode(errors="replace")
    else:
        body = {}
    if expect is not None and status != expect:
        check(f"{method} {path} -> {expect}", False, f"got {status} body={str(body)[:300]}")
        raise SystemExit(1)
    return status, body, hdrs

def ok(method, path, payload=None, token=None, expect=200):
    status, body, _ = call(method, path, payload, token, expect)
    print(f"PASS {method} {path} -> {status}")
    return body

def login(name, password):
    return ok("POST", "/api/v1/auth/login", {"login": name, "password": password}, expect=200)

def ws_connect(token):
    s = socket.create_connection(("localhost", PORT), timeout=5)
    key = base64.b64encode(os.urandom(16)).decode()
    req = (f"GET /api/v1/ws?token={token} HTTP/1.1\r\nHost: localhost:{PORT}\r\n"
           "Upgrade: websocket\r\nConnection: Upgrade\r\n"
           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode()
    s.sendall(req)
    buf = b""
    while b"\r\n\r\n" not in buf:
        chunk = s.recv(4096)
        if not chunk:
            raise RuntimeError("websocket handshake closed")
        buf += chunk
    head, rest = buf.split(b"\r\n\r\n", 1)
    if b" 101 " not in head.split(b"\r\n", 1)[0]:
        raise RuntimeError("websocket handshake failed: " + head.decode(errors="replace"))
    return s, rest

def recv_exact(s, n, buf):
    while len(buf) < n:
        chunk = s.recv(4096)
        if not chunk:
            raise RuntimeError("websocket closed")
        buf += chunk
    return buf[:n], buf[n:]

def read_ws_frame(s, buf):
    hdr, buf = recv_exact(s, 2, buf)
    b1, b2 = hdr[0], hdr[1]
    opcode = b1 & 0x0f
    masked = b2 & 0x80
    length = b2 & 0x7f
    if length == 126:
        x, buf = recv_exact(s, 2, buf); length = struct.unpack("!H", x)[0]
    elif length == 127:
        x, buf = recv_exact(s, 8, buf); length = struct.unpack("!Q", x)[0]
    mask = b""
    if masked:
        mask, buf = recv_exact(s, 4, buf)
    payload, buf = recv_exact(s, length, buf)
    if masked:
        payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    return opcode, payload, buf

def send_ws_text(s, text):
    payload = text.encode()
    mask = os.urandom(4)
    head = bytes([0x81])
    n = len(payload)
    if n < 126:
        head += bytes([0x80 | n])
    elif n < 65536:
        head += bytes([0x80 | 126]) + struct.pack("!H", n)
    else:
        head += bytes([0x80 | 127]) + struct.pack("!Q", n)
    masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
    s.sendall(head + mask + masked)

def read_ws_json(s, buf, want_type=None):
    for _ in range(20):
        opcode, payload, buf = read_ws_frame(s, buf)
        if opcode == 0x1:
            msg = json.loads(payload.decode())
            if want_type is None or msg.get("type") == want_type:
                return msg, buf
        if opcode == 0x8:
            raise RuntimeError("websocket closed by server")
    raise RuntimeError("websocket message not received")

# Public endpoints.
ok("GET", "/api/v1/healthz", expect=200)
status, instance, _ = call("GET", "/api/v1/instance", expect=200)
check("instance URL uses HEARTH_URL", instance.get("url") == BASE, str(instance.get("url")))
check("instance reports email disabled without SMTP", instance.get("emailEnabled") is False, str(instance.get("emailEnabled")))
status, email_off, _ = call("POST", "/api/v1/auth/email-code", {"email": "off@example.test", "purpose": "register"}, expect=503)
check("email code unavailable without SMTP", isinstance(email_off, dict) and email_off.get("error", {}).get("code") == "email_unavailable", str(email_off))
status, reset_off, _ = call("POST", "/api/v1/auth/password/reset", {"email": "off@example.test", "code": "123456", "password": "some-password"}, expect=503)
check("password reset unavailable without SMTP", isinstance(reset_off, dict) and reset_off.get("error", {}).get("code") == "email_unavailable", str(reset_off))

# Authentication, invites and registration.
admin = ok("POST", "/api/v1/auth/login", {"login": "admin", "password": "admin12345"}, expect=200)
admin_token = admin["accessToken"]
admin_id = admin["user"]["id"]
email_settings = ok("GET", "/api/v1/admin/email-settings", token=admin_token)
check("admin email settings report not ready", email_settings.get("ready") is False and email_settings.get("emailRequired") is False, str(email_settings))
status, email_policy_error, _ = call("PATCH", "/api/v1/admin/email-settings", {"emailRequired": True}, admin_token, expect=400)
check("email requirement requires SMTP", isinstance(email_policy_error, dict) and email_policy_error.get("error", {}).get("code") == "email_not_configured", str(email_policy_error))
onboarding = ok("GET", "/api/v1/me/onboarding", token=admin_token)
check("onboarding starts incomplete", onboarding.get("completed") is False, str(onboarding))
onboarding = ok("PATCH", "/api/v1/me/onboarding", {"completed": True}, admin_token)
check("onboarding records completion", onboarding.get("completed") is True and bool(onboarding.get("completedAt")), str(onboarding))
onboarding = ok("GET", "/api/v1/me/onboarding", token=admin_token)
check("onboarding completion persists", onboarding.get("completed") is True, str(onboarding))
status, onboarding_locked, _ = call("PATCH", "/api/v1/me/onboarding", {"completed": False}, admin_token, expect=400)
check("onboarding cannot be reset after setup", isinstance(onboarding_locked, dict) and onboarding_locked.get("error", {}).get("code") == "setup_locked", str(onboarding_locked))
invite = ok("POST", "/api/v1/admin/invites", {"maxUses": 5, "expiresInHours": 24}, admin_token, 201)
ok("PATCH", "/api/v1/admin/settings", {"registration": "invite"}, admin_token, 200)
alice_reg = ok("POST", "/api/v1/auth/register", {"username": "alice", "email": "alice@example.test", "password": "alice-password", "displayName": "Alice", "inviteCode": invite["code"]}, expect=201)
bob_reg = ok("POST", "/api/v1/auth/register", {"username": "bob", "password": "bob-password", "displayName": "Bob", "inviteCode": invite["code"]}, expect=201)
alice_token, alice_id = alice_reg["accessToken"], alice_reg["user"]["id"]
bob_token, bob_id = bob_reg["accessToken"], bob_reg["user"]["id"]
invite_bad = call("POST", "/api/v1/auth/register", {"username": "nobody", "password": "nobody-password", "displayName": "Nobody"}, expect=403)
check("registration requires invite in invite mode", True)
ok("GET", "/api/v1/admin/settings", token=alice_token, expect=403)

# Approval queue.
ok("PATCH", "/api/v1/admin/settings", {"registration": "approval"}, admin_token, 200)
pending = ok("POST", "/api/v1/auth/register", {"username": "dave", "password": "dave-password", "displayName": "Dave"}, expect=202)
reqs = ok("GET", "/api/v1/admin/registration-requests", token=admin_token)
dave_req = next((x for x in reqs["items"] if x["username"] == "dave"), None)
check("approval request listed", dave_req is not None)
if dave_req:
    approved = ok("POST", f"/api/v1/admin/registration-requests/{dave_req['id']}/approve", {"role": "user"}, admin_token, 201)
    check("approved user active", approved["user"]["username"] == "dave" and approved["user"]["status"] == "active")
dave = login("dave", "dave-password")
dave_token, dave_id = dave["accessToken"], dave["user"]["id"]
ok("POST", "/api/v1/auth/register", {"username": "eve", "password": "eve-password", "displayName": "Eve"}, expect=202)
reqs = ok("GET", "/api/v1/admin/registration-requests", token=admin_token)
eve_req = next((x for x in reqs["items"] if x["username"] == "eve"), None)
if eve_req:
    ok("POST", f"/api/v1/admin/registration-requests/{eve_req['id']}/reject", token=admin_token, expect=204)
ok("PATCH", "/api/v1/admin/settings", {"registration": "invite"}, admin_token, 200)

# Groups, membership and owner/admin permissions.
group = ok("POST", "/api/v1/groups", {"name": "Smoke Group"}, admin_token, 201)
gid, gconv = group["id"], group["conversationId"]
ok("POST", f"/api/v1/groups/{gid}/members", {"userId": alice_id}, admin_token, 204)
ok("POST", f"/api/v1/groups/{gid}/members", {"userId": bob_id}, admin_token, 204)
ok("PATCH", f"/api/v1/groups/{gid}/members/{alice_id}", {"role": "admin"}, admin_token, 204)
ok("PATCH", f"/api/v1/groups/{gid}/members/{bob_id}", {"role": "owner"}, alice_token, 403)
ok("PATCH", f"/api/v1/groups/{gid}", {"name": "bad"}, bob_token, 403)
ok("GET", f"/api/v1/groups/{gid}", token=dave_token, expect=403)
group2 = ok("POST", "/api/v1/groups", {"name": "Smoke Group 2"}, admin_token, 201)
gid2, gconv2 = group2["id"], group2["conversationId"]
ok("POST", f"/api/v1/groups/{gid2}/members", {"userId": alice_id}, admin_token, 204)

# Messages, mentions, unread/read state and notifications.
first_msg = ok("POST", f"/api/v1/conversations/{gconv}/messages", {"content": "hello smoke"}, admin_token, 201)
mention_msg = ok("POST", f"/api/v1/conversations/{gconv}/messages", {"content": "hi @alice"}, admin_token, 201)
alice_msgs = ok("GET", f"/api/v1/conversations/{gconv}/messages", token=alice_token)
check("message list is ascending and contains content", [m["id"] for m in alice_msgs["items"]] == sorted(m["id"] for m in alice_msgs["items"]) and any(m["content"] == "hi @alice" for m in alice_msgs["items"]))
alice_convs = ok("GET", "/api/v1/conversations", token=alice_token)
ac = next(c for c in alice_convs["items"] if c["id"] == gconv)
check("unread count before read", ac["unread"] == 2, str(ac["unread"]))
ok("POST", f"/api/v1/conversations/{gconv}/read", {"messageId": mention_msg["id"]}, alice_token, 200)
alice_convs = ok("GET", "/api/v1/conversations", token=alice_token)
ac = next(c for c in alice_convs["items"] if c["id"] == gconv)
check("unread count after read", ac["unread"] == 0, str(ac["unread"]))
ok("PATCH", f"/api/v1/messages/{first_msg['id']}", {"content": "modified"}, alice_token, 403)
ok("GET", f"/api/v1/conversations/{gconv}/messages", token=dave_token, expect=403)
notifs = ok("GET", "/api/v1/notifications", token=alice_token)
check("mention notification created", any(n.get("type") == "mention" for n in notifs["items"]))
ok("GET", "/api/v1/notifications/unread-count", token=alice_token)
prefs = ok("PATCH", "/api/v1/me/preferences", {"mentions": True}, alice_token)
check("notification prefs patched", prefs.get("mentions") is True)
ok("POST", "/api/v1/push/subscriptions", {"platform": "web", "token": "smoke-push-token"}, alice_token, 204)
ok("DELETE", "/api/v1/push/subscriptions?platform=web&token=smoke-push-token", token=alice_token, expect=204)

# Feedback and conversion to task.
feedback = ok("POST", "/api/v1/feedback", {"type": "bug", "title": "Smoke feedback", "body": "Testing feedback conversion"}, alice_token, 201)
fid = feedback["id"]
ok("POST", f"/api/v1/feedback/{fid}/comments", {"body": "first comment"}, alice_token, 201)
ok("POST", f"/api/v1/feedback/{fid}/vote", token=bob_token, expect=200)
ok("PATCH", f"/api/v1/feedback/{fid}", {"status": "in_progress"}, admin_token, 200)
fb_detail = ok("GET", f"/api/v1/feedback/{fid}", token=alice_token)
check("feedback detail resolves comment author", any(c.get("author", {}).get("username") == "alice" for c in fb_detail.get("comments", [])), str(fb_detail)[:200])

# Forum thread + reply + detail (regression: detail must not deadlock).
fthread = ok("POST", "/api/v1/forum/threads", {"title": "Smoke forum thread", "body": "opening post", "category": "general"}, alice_token, 201)
fthread_id = fthread["id"]
ok("POST", f"/api/v1/forum/threads/{fthread_id}/posts", {"body": "reply from admin"}, admin_token, 201)
fthread_detail = ok("GET", f"/api/v1/forum/threads/{fthread_id}", token=alice_token)
check("forum detail resolves post authors", len(fthread_detail.get("posts", [])) >= 2 and all(p.get("author") for p in fthread_detail.get("posts", [])), str(fthread_detail)[:200])

# Regular users cannot create groups; promote alice to moderator for projects.
ok("POST", "/api/v1/groups", {"name": "Regular user group"}, alice_token, 403)
ok("PATCH", f"/api/v1/admin/users/{alice_id}", {"role": "moderator"}, admin_token, 200)

# Projects, tasks, feedback conversion.
project = ok("POST", "/api/v1/projects", {"name": "Smoke Project", "key": "SMK", "description": "smoke"}, admin_token, 201)
pid = project["id"]
ok("POST", f"/api/v1/projects/{pid}/members", {"userId": alice_id, "role": "member"}, admin_token, 204)
task = ok("POST", f"/api/v1/projects/{pid}/tasks", {"title": "Smoke task", "type": "feature", "priority": "high"}, admin_token, 201)
tid = task["id"]
conv_res = ok("POST", f"/api/v1/feedback/{fid}/convert", {"projectId": pid}, alice_token, 201)
check("feedback conversion returns task", conv_res.get("task", {}).get("feedbackId") == fid, str(conv_res)[:200])
ok("GET", f"/api/v1/projects/{pid}/tasks", token=alice_token)
ok("PATCH", f"/api/v1/tasks/{tid}", {"status": "done"}, admin_token, 200)

# Project <-> group binding permissions.
ok("POST", f"/api/v1/projects/{pid}/groups", {"groupId": gid, "isPrimary": True}, admin_token, 204)
ok("POST", f"/api/v1/projects/{pid}/groups", {"groupId": gid}, alice_token, 403)
ok("POST", f"/api/v1/projects/{pid}/members", {"userId": alice_id, "role": "admin"}, admin_token, 204)
ok("POST", f"/api/v1/projects/{pid}/groups", {"groupId": gid2}, alice_token, 403)
ok("POST", f"/api/v1/projects/{pid}/groups", {"groupId": gid2}, admin_token, 204)
# A task event should reach the primary bound group as the Hearth system account.
task_for_event = ok("POST", f"/api/v1/projects/{pid}/tasks", {"title": "Group event task"}, admin_token, 201)
ok("PATCH", f"/api/v1/tasks/{task_for_event['id']}", {"status": "done"}, admin_token, 200)
gmsgs = ok("GET", f"/api/v1/conversations/{gconv}/messages", token=admin_token)
check("bound group receives project task event message", any("[Hearth]" in m.get("content", "") for m in gmsgs["items"]))

# Agents, REST sender and MCP.
agent = ok("POST", "/api/v1/agents", {"displayName": "Smoke Helper", "description": "smoke agent"}, admin_token, 201)
aid = agent["id"]
tok_res = ok("POST", f"/api/v1/agents/{aid}/tokens", {"name": "smoke-delegated", "scopes": ["chat:read", "chat:write", "projects:read", "projects:write", "feedback:read", "feedback:write", "forum:write", "settings:read"], "kind": "delegated", "expiresInDays": 1}, admin_token, 201)
agent_token = tok_res["token"]
agent_msg = ok("POST", f"/api/v1/conversations/{gconv}/messages", {"content": "from agent REST"}, agent_token, 201)
check("agent REST sender", agent_msg["sender"]["id"] == aid, str(agent_msg["sender"]))
check("agent REST onBehalfOf", (agent_msg.get("onBehalfOf") or {}).get("id") == admin_id)
ok("GET", "/api/v1/conversations", token=agent_token)
ok("GET", "/api/v1/rtc/config", token=agent_token)
read_tok = ok("POST", f"/api/v1/agents/{aid}/tokens", {"name": "smoke-read", "scopes": ["chat:read"], "kind": "delegated"}, admin_token, 201)["token"]

def mcp(token, method, params):
    payload = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
    req = urllib.request.Request(BASE + "/mcp", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json", "Authorization": "Bearer " + token}, method="POST")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, json.loads(resp.read())

st, init = mcp(agent_token, "initialize", {})
check("MCP initialize", st == 200 and init.get("result", {}).get("protocolVersion") == "2025-03-26", str(init))
st, tools = mcp(agent_token, "tools/list", {})
names = {t["name"] for t in tools.get("result", {}).get("tools", [])}
check("MCP tools/list", {"whoami", "send_message", "get_server_settings"}.issubset(names), str(names))
st, who = mcp(agent_token, "tools/call", {"name": "whoami", "arguments": {}})
who_data = json.loads(who["result"]["content"][0]["text"])
check("MCP whoami", who_data.get("kind") == "delegated" and who_data.get("onBehalfOf", {}).get("id") == admin_id, str(who_data))
st, sent = mcp(agent_token, "tools/call", {"name": "send_message", "arguments": {"conversationId": gconv, "content": "from agent MCP"}})
sent_data = json.loads(sent["result"]["content"][0]["text"])
check("MCP send_message sender", sent_data["sender"]["id"] == aid and sent_data.get("onBehalfOf", {}).get("id") == admin_id, str(sent_data)[:300])
st, tool_denied = mcp(read_tok, "tools/call", {"name": "send_message", "arguments": {"conversationId": gconv, "content": "denied"}})
check("MCP missing scope -32003", tool_denied.get("error", {}).get("code") == -32003 and "missing scope chat:write" in tool_denied.get("error", {}).get("message", ""), str(tool_denied))
st, unknown = mcp(agent_token, "tools/call", {"name": "not_a_tool", "arguments": {}})
check("MCP unknown tool -32601", unknown.get("error", {}).get("code") == -32601, str(unknown))
st, reqs = mcp(agent_token, "tools/list", {})
read_names = {t["name"] for t in mcp(read_tok, "tools/list", {})[1].get("result", {}).get("tools", [])}
check("MCP tools filtered by scope", "send_message" not in read_names and "get_messages" in read_names, str(read_names))

# Embed info, QR, page, snippet.
ok("PATCH", "/api/v1/admin/settings", {"embedInviteEnabled": True, "embedAllowOrigins": "*"}, admin_token, 200)
info0 = ok("GET", "/api/v1/embed/info?invite=0", expect=200)
check("embed connectUrl scheme", info0.get("connectUrl", "").startswith("hearth://connect?u=http%3A%2F%2Flocalhost%3A18080"), str(info0)[:200])
info1 = ok("GET", "/api/v1/embed/info?invite=1", expect=200)
info2 = ok("GET", "/api/v1/embed/info?invite=1", expect=200)
check("embed invite code rotates/reuses current code", bool(info1.get("inviteCode")) and info1.get("inviteCode") == info2.get("inviteCode"), f"{info1.get('inviteCode')} vs {info2.get('inviteCode')}")
check("embed QR code content includes invite", "&i=" in info1.get("connectUrl", ""), str(info1.get("connectUrl")))
status, png, hdrs = call("GET", "/api/v1/embed/qr.png?invite=1&v=1", binary=True, expect=200)
check("embed QR returns PNG", png[:8] == b"\x89PNG\r\n\x1a\n" and hdrs.get("Content-Type", "").startswith("image/png"), str(hdrs))
status, page, hdrs = call("GET", "/embed/connect?theme=dark&lang=en&invite=1", binary=True, expect=200)
html = page.decode(errors="replace")
check("embed page branded/theme", "#E8453C" in html and 'data-theme="dark"' in html and "Open in Hearth" in html, html[:200])
check("embed frame-ancestors CSP", hdrs.get("Content-Security-Policy", "").startswith("frame-ancestors "), str(hdrs.get("Content-Security-Policy")))
snippet = ok("GET", "/api/v1/admin/embed/snippet", token=admin_token)
check("embed snippet has iframe and url", snippet.get("url", "").endswith("/embed/connect") and snippet.get("snippet", "").startswith("<iframe "), str(snippet))

# RTC config.
rtc = ok("GET", "/api/v1/rtc/config", token=admin_token)
check("RTC ICE servers default/configured", isinstance(rtc.get("iceServers"), list) and len(rtc["iceServers"]) >= 1, str(rtc))

# WebSocket hello and ping/pong.
try:
    sock, rest = ws_connect(admin_token)
    hello, rest = read_ws_json(sock, rest, "hello")
    check("WS hello contains user", hello.get("data", {}).get("user", {}).get("id") == admin_id, str(hello)[:200])
    send_ws_text(sock, json.dumps({"type": "ping"}))
    pong, rest = read_ws_json(sock, rest, "pong")
    check("WS ping -> pong", pong.get("type") == "pong", str(pong))
    # 1:1 RTC signaling over the existing WS, plus DM creation.
    dm = ok("POST", "/api/v1/conversations/dm", {"userId": alice_id}, admin_token, expect=200)
    dm_id = dm["id"]
    alice_sock, alice_rest = ws_connect(alice_token)
    hello2, alice_rest = read_ws_json(alice_sock, alice_rest, "hello")
    check("WS second participant hello", hello2.get("data", {}).get("user", {}).get("id") == alice_id)
    call_id = "smoke-call-1"
    send_ws_text(sock, json.dumps({"type": "call.invite", "data": {"callId": call_id, "toUserId": alice_id, "conversationId": dm_id, "media": "audio"}}))
    incoming, alice_rest = read_ws_json(alice_sock, alice_rest, "call.incoming")
    check("RTC call.incoming", incoming.get("data", {}).get("callId") == call_id and incoming.get("data", {}).get("fromUser", {}).get("id") == admin_id, str(incoming)[:200])
    send_ws_text(alice_sock, json.dumps({"type": "call.accept", "data": {"callId": call_id}}))
    accepted, rest = read_ws_json(sock, rest, "call.accepted")
    check("RTC call.accepted", accepted.get("data", {}).get("callId") == call_id)
    send_ws_text(sock, json.dumps({"type": "call.signal", "data": {"callId": call_id, "signal": {"type": "offer", "sdp": "v=0-smoke"}}}))
    signal, alice_rest = read_ws_json(alice_sock, alice_rest, "call.signal")
    check("RTC call.signal forwarded", signal.get("data", {}).get("fromUserId") == admin_id and signal.get("data", {}).get("signal", {}).get("sdp") == "v=0-smoke")
    send_ws_text(alice_sock, json.dumps({"type": "call.end", "data": {"callId": call_id}}))
    ended, rest = read_ws_json(sock, rest, "call.ended")
    check("RTC hangup ends call", ended.get("data", {}).get("callId") == call_id and ended.get("data", {}).get("reason") == "hangup", str(ended))
    alice_sock.close()
    sock.close()
except Exception as exc:
    check("WS hello, ping/pong and RTC signaling", False, str(exc))

# OpenAPI access (deep validation was done by validate_openapi.go above).
status, oas, _ = call("GET", "/api/openapi.json", expect=200)
check("OpenAPI JSON includes all core paths", all(p in oas.get("paths", {}) for p in ["/api/v1/instance", "/api/v1/rtc/config", "/api/v1/auth/email-code", "/api/v1/auth/password/reset", "/api/v1/admin/email-settings", "/mcp"]))

if failures:
    print(f"SMOKE FAILED: {failures} check(s) failed")
    sys.exit(1)
print("SMOKE PASSED: all checks passed")
PY
SMOKE_RC=$?
if [[ $SMOKE_RC -ne 0 ]]; then
  echo "SMOKE FAILED (python exit $SMOKE_RC)"
  exit $SMOKE_RC
fi
echo "== smoke complete =="
exit 0
