#!/usr/bin/env python3
"""Hearth 演示数据播种（幂等，重复运行不会重复造明显重复内容）。
用法: HEARTH_URL=http://localhost:18081 HEARTH_ADMIN_PASSWORD=admin12345 python3 scripts/seed_demo.py
"""
import json, os, sys, urllib.request, urllib.error, uuid

BASE = os.environ.get("HEARTH_URL", "http://localhost:18081").rstrip("/")
ADMIN_USER = os.environ.get("HEARTH_ADMIN_USER", "admin")
ADMIN_PW = os.environ.get("HEARTH_ADMIN_PASSWORD", "admin12345")
DEMO_PW = os.environ.get("HEARTH_DEMO_PASSWORD", "hearth-demo-123")
API = BASE + "/api/v1"


def call(method, path, body=None, token=None, expect=None):
    url = API + path if path.startswith("/api") else API + path
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return (json.loads(raw) if raw else None), r.status
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            err = json.loads(raw)
        except Exception:
            err = raw.decode(errors="replace")
        if expect and e.code in expect:
            return err, e.code
        print(f"[ERR] {method} {path} -> {e.code}: {err}", file=sys.stderr)
        raise


def main():
    # ---- admin login ----
    r, _ = call("POST", "/auth/login", {"login": ADMIN_USER, "password": ADMIN_PW})
    admin = r["accessToken"]
    admin_id = r["user"]["id"]
    # ---- settings: open registration for demo ----
    call("PATCH", "/admin/settings", {"registration": "open", "inviteRequired": False,
                                      "name": "Hearth 社区", "description": "自托管的团队即时通讯、反馈与研发协作平台"}, admin)

    # ---- users ----
    users = {}
    for username, display in [("alice", "Alice"), ("bob", "Bob"), ("carol", "Carol")]:
        body = {"username": username, "email": f"{username}@hearth.local", "password": DEMO_PW, "displayName": display}
        r, st = call("POST", "/auth/register", body, expect={409, 403})
        if st == 201:
            users[username] = r["user"]
            token = r["accessToken"]
        else:
            r, _ = call("POST", "/auth/login", {"login": username, "password": DEMO_PW})
            users[username] = r["user"]
            token = r["accessToken"]
        users[username]["_token"] = token
    alice, bob, carol = users["alice"], users["bob"], users["carol"]

    # ---- group ----
    groups, _ = call("GET", "/groups", token=admin)
    g = next((x for x in groups["items"] if x["name"] == "产品研发"), None)
    if not g:
        g, _ = call("POST", "/groups", {"name": "产品研发"}, admin)
    gid = g["id"]
    detail, _ = call("GET", f"/groups/{gid}", token=admin)
    member_ids = {m["user"]["id"] for m in detail["members"]} if "members" in detail and detail["members"] and isinstance(detail["members"][0], dict) and "user" in detail["members"][0] else {m.get("id") for m in detail.get("members", []) if isinstance(m, dict)}
    for u in (alice, bob, carol):
        if u["id"] not in member_ids:
            call("POST", f"/groups/{gid}/members", {"userId": u["id"]}, admin)
    conv_id = (detail.get("group") or {}).get("conversationId") or detail.get("conversationId") or g.get("conversationId")
    if conv_id:
        msgs, _ = call("GET", f"/conversations/{conv_id}/messages?limit=5", token=admin)
        if not msgs.get("items"):
            call("POST", f"/conversations/{conv_id}/messages", {"content": "欢迎大家来到 Hearth 产品研发群 👋 这里同步项目进展与反馈。", "clientId": str(uuid.uuid4())}, alice["_token"])
            call("POST", f"/conversations/{conv_id}/messages", {"content": "收到！我已经把任务看板建好了，绑定群之后任务变动会自动播报。", "clientId": str(uuid.uuid4())}, bob["_token"])
            call("POST", f"/conversations/{conv_id}/messages", {"content": "不错。晚上 8 点我们视频过一下移动端适配？", "clientId": str(uuid.uuid4())}, admin)

    # ---- DM admin <-> alice ----
    dm, _ = call("POST", "/conversations/dm", {"userId": alice["id"]}, admin)
    dm_msgs, _ = call("GET", f"/conversations/{dm['id']}/messages?limit=5", token=admin)
    if not dm_msgs.get("items"):
        call("POST", f"/conversations/{dm['id']}/messages", {"content": "Alice，反馈列表里的「移动端消息通知」我看到了，排进本周迭代。", "clientId": str(uuid.uuid4())}, admin)
        call("POST", f"/conversations/{dm['id']}/messages", {"content": "好的，我把复现步骤补充到反馈里。", "clientId": str(uuid.uuid4())}, alice["_token"])

    # ---- project ----
    projects, _ = call("GET", "/projects", token=admin)
    p = next((x for x in projects["items"] if x["name"] == "Hearth 协作平台"), None)
    if not p:
        p, _ = call("POST", "/projects", {"name": "Hearth 协作平台", "key": "HEARTH", "description": "Hearth 0.1 开发：IM、反馈、论坛与项目协作"}, admin)
    pid = p["id"]
    pd, _ = call("GET", f"/projects/{pid}", token=admin)
    have = {m["user"]["id"] for m in pd.get("members", [])}
    for u in (alice, bob, carol):
        if u["id"] not in have:
            call("POST", f"/projects/{pid}/members", {"userId": u["id"], "role": "member"}, admin)
    # bind group (admin is owner of both)
    links = pd.get("groupLinks", [])
    if not any(l["groupId"] == gid for l in links):
        call("POST", f"/projects/{pid}/groups", {"groupId": gid, "isPrimary": True, "events": ["task.created", "task.assigned", "task.completed"]}, admin)
    tasks, _ = call("GET", f"/projects/{pid}/tasks", token=admin)
    titles = {t["title"] for t in tasks.get("items", [])}
    for title, typ, prio, status, who in [
        ("完成 MCP 与 OpenAPI 接入", "feature", "high", "in_progress", alice),
        ("移动端 WebView 适配与通知桥", "task", "high", "in_progress", bob),
        ("修复嵌入二维码在暗色主题下的对比度", "bug", "medium", "todo", carol),
        ("编写部署文档与一键脚本", "task", "medium", "done", admin_id),
    ]:
        if title not in titles:
            body = {"title": title, "type": typ, "priority": prio, "status": status}
            if isinstance(who, dict):
                body["assigneeId"] = who["id"]
            call("POST", f"/projects/{pid}/tasks", body, admin)

    # ---- feedback ----
    fbs, _ = call("GET", "/feedback?limit=100", token=admin)
    have_fb = {f["title"] for f in fbs.get("items", [])}
    if "移动端消息通知收不到" not in have_fb:
        fb, _ = call("POST", "/feedback", {"type": "bug", "title": "移动端消息通知收不到", "body": "在 HarmonyOS 客户端后台时收不到 mention 通知。\n复现：切到后台 → 群里被 @ → 无通知。"}, alice["_token"])
        call("POST", f"/feedback/{fb['id']}/comments", {"body": "已确认：v1 只保证前台本地通知，后台需要推送通道（Push Kit/中继）。"}, admin)
        call("POST", f"/feedback/{fb['id']}/vote", {}, bob["_token"])
        call("PATCH", f"/feedback/{fb['id']}", {"status": "accepted"}, admin)
    if "希望支持 Markdown 消息与代码高亮" not in have_fb:
        fb, _ = call("POST", "/feedback", {"type": "suggestion", "title": "希望支持 Markdown 消息与代码高亮", "body": "研发同事发代码片段时纯文本可读性差。"}, bob["_token"])
        call("POST", f"/feedback/{fb['id']}/vote", {}, alice["_token"])
    if "MCP 工具调用缺少示例" not in have_fb:
        fb, _ = call("POST", "/feedback", {"type": "suggestion", "title": "MCP 工具调用缺少示例", "body": "文档里最好给 Claude/Cline 的完整配置示例。"}, carol["_token"])
        call("PATCH", f"/feedback/{fb['id']}", {"status": "resolved"}, admin)

    # ---- forum ----
    th, _ = call("GET", "/forum/threads?limit=50", token=admin)
    have_t = {t["title"] for t in th.get("items", [])}
    if "欢迎来到 Hearth 论坛" not in have_t:
        t, _ = call("POST", "/forum/threads", {"title": "欢迎来到 Hearth 论坛", "body": "这里是 Hearth 用户的公开交流区。产品建议请走「社区反馈」，使用问题与经验分享欢迎发帖。", "category": "general"}, admin)
        call("POST", f"/forum/threads/{t['id']}/posts", {"body": "沙发！期待看到更多自托管部署经验。"}, alice["_token"])

    # ---- announcement ----
    anns, _ = call("GET", "/announcements?limit=50", token=admin)
    if not any(a["title"] == "Hearth 0.1 上线" for a in anns.get("items", [])):
        call("POST", "/admin/announcements", {"title": "Hearth 0.1 上线", "body": "即时通讯、社区反馈、论坛、项目任务看板与 Agent 接入（MCP / OpenAPI）已全部可用。", "pinned": True}, admin)

    print(f"OK  demo seeded at {BASE}")
    print(f"    admin={ADMIN_USER} / {ADMIN_PW}")
    print(f"    demo users: alice/bob/carol / {DEMO_PW}")
    print(f"    group=产品研发 project=Hearth 协作平台")


if __name__ == "__main__":
    main()
