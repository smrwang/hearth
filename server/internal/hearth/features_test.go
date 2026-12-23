package hearth

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func listHasID(body map[string]any, id int64) bool {
	items, _ := body["items"].([]any)
	for _, raw := range items {
		item, _ := raw.(map[string]any)
		if idOf(item["id"]) == id {
			return true
		}
	}
	return false
}

func TestProjectMemberTaskRestrictions(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)

	memberID, memberTok := api.register("task-member", "task-pass-123")
	api.expect("PATCH", fmt.Sprintf("/api/v1/admin/users/%d", memberID), map[string]any{"role": "moderator"}, adminTok, http.StatusOK)
	project := api.expect("POST", "/api/v1/projects", map[string]any{"key": "TASKS", "name": "Task Project"}, adminTok, http.StatusCreated)
	projectID := idOf(project["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/members", projectID), map[string]any{"userId": memberID, "role": "member"}, adminTok, http.StatusNoContent)
	task := api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/tasks", projectID), map[string]any{"title": "member task"}, adminTok, http.StatusCreated)
	taskID := idOf(task["id"])

	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", taskID), map[string]any{"priority": "high"}, memberTok, http.StatusForbidden)
	claimed := api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", taskID), map[string]any{"assigneeId": memberID}, memberTok, http.StatusOK)
	assignee, _ := claimed["assignee"].(map[string]any)
	if idOf(assignee["id"]) != memberID {
		t.Fatalf("member claim failed: %v", claimed)
	}
	done := api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", taskID), map[string]any{"status": "done"}, memberTok, http.StatusOK)
	if str(done["status"]) != "done" {
		t.Fatalf("member done failed: %v", done)
	}
	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", taskID), map[string]any{"title": "hijack"}, memberTok, http.StatusForbidden)
	api.expect("DELETE", fmt.Sprintf("/api/v1/tasks/%d", taskID), nil, memberTok, http.StatusForbidden)

	// Platform admin may delete tasks of a project they do not belong to.
	ownerID, ownerTok := api.register("mod-owner", "owner-pass-123")
	api.expect("PATCH", fmt.Sprintf("/api/v1/admin/users/%d", ownerID), map[string]any{"role": "moderator"}, adminTok, http.StatusOK)
	project2 := api.expect("POST", "/api/v1/projects", map[string]any{"key": "MODOWN", "name": "Moderator Project"}, ownerTok, http.StatusCreated)
	project2ID := idOf(project2["id"])
	foreignTask := api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/tasks", project2ID), map[string]any{"title": "foreign task"}, ownerTok, http.StatusCreated)
	api.expect("DELETE", fmt.Sprintf("/api/v1/tasks/%d", idOf(foreignTask["id"])), nil, adminTok, http.StatusNoContent)

	// Feedback management remains limited to platform admins + linked project owner/admin.
	fb := api.expect("POST", "/api/v1/feedback", map[string]any{"type": "bug", "title": "feedback member guard", "body": "body"}, memberTok, http.StatusCreated)
	fbID := idOf(fb["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/feedback/%d/convert", fbID), map[string]any{"projectId": projectID}, adminTok, http.StatusCreated)
	api.expect("PATCH", fmt.Sprintf("/api/v1/feedback/%d", fbID), map[string]any{"status": "resolved"}, memberTok, http.StatusForbidden)
}

func TestConversationHideAndUnhideOnMessage(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	aliceID, aliceTok := api.register("hide-alice", "hide-pass-123")
	group := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Hide Group"}, adminTok, http.StatusCreated)
	groupID := idOf(group["id"])
	convID := idOf(group["conversationId"])
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": aliceID}, adminTok, http.StatusNoContent)
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/hide", convID), nil, aliceTok, http.StatusNoContent)
	listed := api.expect("GET", "/api/v1/conversations", nil, aliceTok, http.StatusOK)
	if listHasID(listed, convID) {
		t.Fatalf("hidden conversation still listed: %v", listed)
	}
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "bring it back"}, adminTok, http.StatusCreated)
	listed = api.expect("GET", "/api/v1/conversations", nil, aliceTok, http.StatusOK)
	if !listHasID(listed, convID) {
		t.Fatalf("new message did not unhide conversation: %v", listed)
	}
}

func TestAdminUserCreateForcePasswordAndSoftDelete(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	adminID := idOf(api.admin["user"].(map[string]any)["id"])

	created := api.expect("POST", "/api/v1/admin/users", map[string]any{"username": "created-user", "displayName": "Created User", "password": "initial-pass-1"}, adminTok, http.StatusCreated)
	userID := idOf(created["id"])
	if created["mustChangePassword"] != true {
		t.Fatalf("created user must require password change: %v", created)
	}
	login := api.expect("POST", "/api/v1/auth/login", map[string]any{"login": "created-user", "password": "initial-pass-1"}, "", http.StatusOK)
	userPayload := login["user"].(map[string]any)
	if userPayload["mustChangePassword"] != true {
		t.Fatalf("login must expose mustChangePassword: %v", login)
	}
	userTok := api.token(login)
	me := api.expect("GET", "/api/v1/auth/me", nil, userTok, http.StatusOK)
	if me["mustChangePassword"] != true {
		t.Fatalf("me must expose mustChangePassword: %v", me)
	}
	api.expect("POST", "/api/v1/auth/change-password", map[string]any{"oldPassword": "initial-pass-1", "newPassword": "new-pass-123"}, userTok, http.StatusNoContent)
	login2 := api.expect("POST", "/api/v1/auth/login", map[string]any{"login": "created-user", "password": "new-pass-123"}, "", http.StatusOK)
	if login2["user"].(map[string]any)["mustChangePassword"] == true {
		t.Fatalf("password change should clear flag: %v", login2)
	}
	userTok = api.token(login2)
	conv := api.expect("POST", "/api/v1/conversations/dm", map[string]any{"userId": adminID}, userTok, http.StatusOK)
	convID := idOf(conv["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "message before account deletion"}, userTok, http.StatusCreated)

	api.expect("DELETE", fmt.Sprintf("/api/v1/admin/users/%d", userID), nil, adminTok, http.StatusNoContent)
	messages := api.expect("GET", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), nil, adminTok, http.StatusOK)
	foundMasked := false
	for _, raw := range messages["items"].([]any) {
		item := raw.(map[string]any)
		sender, _ := item["sender"].(map[string]any)
		if str(sender["displayName"]) == "已注销用户" {
			foundMasked = true
		}
	}
	if !foundMasked {
		t.Fatalf("soft-deleted sender not masked in history: %v", messages)
	}
	api.expect("POST", "/api/v1/auth/login", map[string]any{"login": "created-user", "password": "new-pass-123"}, "", http.StatusForbidden)
}

func TestFeedbackDeletePermissions(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	reporterID, reporterTok := api.register("fb-reporter", "fb-pass-123")
	_ = reporterID
	managerID, managerTok := api.register("fb-manager", "fb-pass-123")
	api.expect("PATCH", fmt.Sprintf("/api/v1/admin/users/%d", managerID), map[string]any{"role": "moderator"}, adminTok, http.StatusOK)
	_, unrelatedTok := api.register("fb-other", "fb-pass-123")
	project := api.expect("POST", "/api/v1/projects", map[string]any{"key": "FBDEL", "name": "Feedback Delete"}, adminTok, http.StatusCreated)
	projectID := idOf(project["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/members", projectID), map[string]any{"userId": managerID, "role": "admin"}, adminTok, http.StatusNoContent)

	// Reporter may withdraw their own feedback.
	fb1 := api.expect("POST", "/api/v1/feedback", map[string]any{"type": "bug", "title": "own feedback", "body": "b"}, reporterTok, http.StatusCreated)
	fb1ID := idOf(fb1["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/feedback/%d/convert", fb1ID), map[string]any{"projectId": projectID}, managerTok, http.StatusCreated)
	api.expect("DELETE", fmt.Sprintf("/api/v1/feedback/%d", fb1ID), nil, reporterTok, http.StatusNoContent)
	api.expect("GET", fmt.Sprintf("/api/v1/feedback/%d", fb1ID), nil, adminTok, http.StatusNotFound)

	// Linked project admin may delete another user's feedback.
	fb2 := api.expect("POST", "/api/v1/feedback", map[string]any{"type": "suggestion", "title": "managed feedback", "body": "b"}, reporterTok, http.StatusCreated)
	fb2ID := idOf(fb2["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/feedback/%d/convert", fb2ID), map[string]any{"projectId": projectID}, managerTok, http.StatusCreated)
	api.expect("DELETE", fmt.Sprintf("/api/v1/feedback/%d", fb2ID), nil, managerTok, http.StatusNoContent)

	// Unrelated users get 403.
	fb3 := api.expect("POST", "/api/v1/feedback", map[string]any{"type": "question", "title": "private feedback", "body": "b"}, reporterTok, http.StatusCreated)
	api.expect("DELETE", fmt.Sprintf("/api/v1/feedback/%d", idOf(fb3["id"])), nil, unrelatedTok, http.StatusForbidden)
}

func TestForumDeletePermissions(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	_, authorTok := api.register("forum-author", "forum-pass-123")
	_, otherTok := api.register("forum-other", "forum-pass-123")

	thread := api.expect("POST", "/api/v1/forum/threads", map[string]any{"title": "deletable thread", "body": "body", "category": "general"}, authorTok, http.StatusCreated)
	threadID := idOf(thread["id"])
	api.expect("DELETE", fmt.Sprintf("/api/v1/forum/threads/%d", threadID), nil, otherTok, http.StatusForbidden)
	api.expect("DELETE", fmt.Sprintf("/api/v1/forum/threads/%d", threadID), nil, authorTok, http.StatusNoContent)
	list := api.expect("GET", "/api/v1/forum/threads", nil, otherTok, http.StatusOK)
	if listHasID(list, threadID) {
		t.Fatalf("soft-deleted thread still listed: %v", list)
	}

	thread2 := api.expect("POST", "/api/v1/forum/threads", map[string]any{"title": "reply thread", "body": "body", "category": "general"}, authorTok, http.StatusCreated)
	thread2ID := idOf(thread2["id"])
	reply := api.expect("POST", fmt.Sprintf("/api/v1/forum/threads/%d/posts", thread2ID), map[string]any{"body": "other reply"}, otherTok, http.StatusCreated)
	replyID := idOf(reply["id"])
	api.expect("DELETE", fmt.Sprintf("/api/v1/forum/posts/%d", replyID), nil, authorTok, http.StatusForbidden)
	api.expect("DELETE", fmt.Sprintf("/api/v1/forum/posts/%d", replyID), nil, otherTok, http.StatusNoContent)
	detail := api.expect("GET", fmt.Sprintf("/api/v1/forum/threads/%d", thread2ID), nil, authorTok, http.StatusOK)
	if posts, _ := detail["posts"].([]any); len(posts) != 1 {
		t.Fatalf("deleted reply still returned: %v", detail)
	}
	// Platform admins may remove any thread.
	api.expect("DELETE", fmt.Sprintf("/api/v1/forum/threads/%d", thread2ID), nil, adminTok, http.StatusNoContent)
}

func TestAgentsOpenToUsersAndLimit(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	ownerID, ownerTok := api.register("agent-owner", "agent-pass-123")
	_, otherTok := api.register("agent-other", "agent-pass-123")

	firstID := int64(0)
	for i := 0; i < 10; i++ {
		agent := api.expect("POST", "/api/v1/agents", map[string]any{"displayName": fmt.Sprintf("User Bot %d", i)}, ownerTok, http.StatusCreated)
		if i == 0 {
			firstID = idOf(agent["id"])
		}
	}
	api.expect("POST", "/api/v1/agents", map[string]any{"displayName": "Over Limit Bot"}, ownerTok, http.StatusTooManyRequests)

	listed := api.expect("GET", "/api/v1/agents", nil, ownerTok, http.StatusOK)
	if items, _ := listed["items"].([]any); len(items) != 10 {
		t.Fatalf("owner should see 10 agents, got %v", listed)
	}
	adminListed := api.expect("GET", "/api/v1/agents", nil, adminTok, http.StatusOK)
	if !listHasID(adminListed, firstID) {
		t.Fatalf("platform admin should see all agents: %v", adminListed)
	}
	api.expect("PATCH", fmt.Sprintf("/api/v1/agents/%d", firstID), map[string]any{"displayName": "Renamed Own"}, ownerTok, http.StatusOK)
	api.expect("PATCH", fmt.Sprintf("/api/v1/agents/%d", firstID), map[string]any{"displayName": "Other Rename"}, otherTok, http.StatusForbidden)
	api.expect("PATCH", fmt.Sprintf("/api/v1/agents/%d", firstID), map[string]any{"displayName": "Admin Rename"}, adminTok, http.StatusOK)
	api.expect("DELETE", fmt.Sprintf("/api/v1/agents/%d", firstID), nil, otherTok, http.StatusForbidden)

	// Owners can issue tokens for their own bot; unrelated users cannot.
	api.expect("POST", fmt.Sprintf("/api/v1/agents/%d/tokens", firstID), map[string]any{"name": "owner token", "scopes": []string{"chat:read"}}, ownerTok, http.StatusCreated)
	api.expect("POST", fmt.Sprintf("/api/v1/agents/%d/tokens", firstID), map[string]any{"name": "other token"}, otherTok, http.StatusForbidden)
	api.expect("POST", fmt.Sprintf("/api/v1/agents/%d/tokens", firstID), map[string]any{"name": "admin token"}, adminTok, http.StatusCreated)
	tokens := api.expect("GET", "/api/v1/tokens", nil, ownerTok, http.StatusOK)
	if items, _ := tokens["items"].([]any); len(items) != 2 {
		t.Fatalf("owner should see tokens issued for their agent, got %v", tokens)
	}
	api.expect("DELETE", fmt.Sprintf("/api/v1/agents/%d", firstID), nil, ownerTok, http.StatusNoContent)
	after := api.expect("GET", "/api/v1/agents", nil, ownerTok, http.StatusOK)
	if items, _ := after["items"].([]any); len(items) != 9 {
		t.Fatalf("deleted agent should disappear from list, got %v", after)
	}
	_ = ownerID
}

func TestAnnouncementBannerAndReleaseNotifications(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	_, userTok := api.register("release-reader", "release-pass-123")
	announcement := api.expect("POST", "/api/v1/admin/announcements", map[string]any{"title": "Banner Announcement", "body": "banner body", "showBanner": true}, adminTok, http.StatusCreated)
	if announcement["showBanner"] != true {
		t.Fatalf("announcement showBanner not returned: %v", announcement)
	}
	announcements := api.expect("GET", "/api/v1/announcements", nil, userTok, http.StatusOK)
	if items, _ := announcements["items"].([]any); len(items) == 0 || items[0].(map[string]any)["showBanner"] != true {
		t.Fatalf("announcement banner flag not listed: %v", announcements)
	}
	api.expect("POST", "/api/v1/admin/releases", map[string]any{"version": "v-feature-test", "notes": "release notes"}, adminTok, http.StatusCreated)
	notifications := api.expect("GET", "/api/v1/notifications?limit=50", nil, userTok, http.StatusOK)
	found := false
	for _, raw := range notifications["items"].([]any) {
		item := raw.(map[string]any)
		if str(item["type"]) == "release" && str(item["link"]) == "/notifications?tab=releases" {
			found = true
		}
	}
	if !found {
		t.Fatalf("release notification missing: %v", notifications)
	}
}

func findGroup(body map[string]any, id int64) (map[string]any, bool) {
	items, _ := body["items"].([]any)
	for _, raw := range items {
		item, _ := raw.(map[string]any)
		if idOf(item["id"]) == id {
			return item, true
		}
	}
	return nil, false
}

func TestGroupDirectoryJoinAndApproval(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)

	openGroup := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Open Directory Group"}, adminTok, http.StatusCreated)
	openID := idOf(openGroup["id"])
	openGroup = api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", openID), map[string]any{
		"description": "needle open description", "discoverable": true, "joinPolicy": "open",
	}, adminTok, http.StatusOK)
	if openGroup["joinPolicy"] != "open" || openGroup["description"] != "needle open description" {
		t.Fatalf("group settings not returned: %v", openGroup)
	}
	closedGroup := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Closed Group"}, adminTok, http.StatusCreated)
	closedID := idOf(closedGroup["id"])
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", closedID), map[string]any{"description": "needle closed description", "joinPolicy": "closed"}, adminTok, http.StatusOK)
	hiddenGroup := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Hidden Group"}, adminTok, http.StatusCreated)
	hiddenID := idOf(hiddenGroup["id"])
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", hiddenID), map[string]any{"description": "needle hidden description", "discoverable": false}, adminTok, http.StatusOK)
	approvalGroup := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Approval Group"}, adminTok, http.StatusCreated)
	approvalID := idOf(approvalGroup["id"])
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", approvalID), map[string]any{"description": "needle approval description", "joinPolicy": "approval"}, adminTok, http.StatusOK)

	applicantID, applicantTok := api.register("dir-applicant", "dir-pass-123")
	secondID, secondTok := api.register("dir-second", "dir-pass-123")

	found := api.expect("GET", "/api/v1/groups/discover?search=needle", nil, applicantTok, http.StatusOK)
	if _, ok := findGroup(found, openID); !ok {
		t.Fatalf("open group missing from discovery: %v", found)
	}
	if item, ok := findGroup(found, closedID); !ok || item["joinPolicy"] != "closed" {
		t.Fatalf("closed group should be listed with closed policy: %v", found)
	}
	if _, ok := findGroup(found, hiddenID); ok {
		t.Fatalf("hidden group leaked into discovery: %v", found)
	}
	// Owner settings are the only way to change directory visibility.
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", openID), map[string]any{"discoverable": false}, applicantTok, http.StatusForbidden)

	joined := api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join", openID), nil, applicantTok, http.StatusOK)
	if joined["status"] != "joined" {
		t.Fatalf("open join status = %v", joined)
	}
	api.expect("GET", fmt.Sprintf("/api/v1/groups/%d", openID), nil, applicantTok, http.StatusOK)

	pending := api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join", approvalID), nil, applicantTok, http.StatusOK)
	if pending["status"] != "pending" {
		t.Fatalf("approval join status = %v", pending)
	}
	api.expect("GET", fmt.Sprintf("/api/v1/groups/%d/join-requests", approvalID), nil, applicantTok, http.StatusForbidden)
	requests := api.expect("GET", fmt.Sprintf("/api/v1/groups/%d/join-requests", approvalID), nil, adminTok, http.StatusOK)
	if items, _ := requests["items"].([]any); len(items) != 1 || idOf(items[0].(map[string]any)["userId"]) != applicantID {
		t.Fatalf("pending join request missing: %v", requests)
	}
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join-requests/%d/approve", approvalID, applicantID), nil, adminTok, http.StatusOK)
	api.expect("GET", fmt.Sprintf("/api/v1/groups/%d", approvalID), nil, applicantTok, http.StatusOK)
	notifications := api.expect("GET", "/api/v1/notifications?limit=50", nil, applicantTok, http.StatusOK)
	if !notificationsContainType(notifications, "group_join") {
		t.Fatalf("approval notification missing: %v", notifications)
	}

	// A rejected applicant stays outside the group.
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join", approvalID), nil, secondTok, http.StatusOK)
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join-requests/%d/reject", approvalID, secondID), nil, adminTok, http.StatusOK)
	api.expect("GET", fmt.Sprintf("/api/v1/groups/%d", approvalID), nil, secondTok, http.StatusForbidden)
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join", closedID), nil, secondTok, http.StatusForbidden)
}

func notificationsContainType(body map[string]any, typ string) bool {
	items, _ := body["items"].([]any)
	for _, raw := range items {
		item, _ := raw.(map[string]any)
		if str(item["type"]) == typ {
			return true
		}
	}
	return false
}

func TestInviteFastRegistration(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	api.expect("PATCH", "/api/v1/admin/settings", map[string]any{"registration": "invite"}, adminTok, http.StatusOK)
	if _, err := api.srv.db.Exec(`UPDATE instance_settings SET email_required = 1 WHERE id = 1`); err != nil {
		t.Fatalf("enable email_required: %v", err)
	}
	invite := api.expect("POST", "/api/v1/admin/invites", map[string]any{"maxUses": 2, "expiresInHours": 24}, adminTok, http.StatusCreated)
	code := str(invite["code"])

	first := api.expect("POST", "/api/v1/auth/register", map[string]any{
		"displayName": "Fast User One", "password": "fast-pass-123", "inviteCode": code,
	}, "", http.StatusCreated)
	firstUser := first["user"].(map[string]any)
	firstUsername := str(firstUser["username"])
	if len(firstUsername) < 6 || firstUsername[:5] != "user_" {
		t.Fatalf("generated username = %q", firstUsername)
	}
	second := api.expect("POST", "/api/v1/auth/register", map[string]any{
		"displayName": "Fast User Two", "password": "fast-pass-123", "inviteCode": code,
	}, "", http.StatusCreated)
	secondUser := second["user"].(map[string]any)
	if firstUsername == str(secondUser["username"]) {
		t.Fatalf("generated usernames collided: %q", firstUsername)
	}

	// Invite mode still requires a code.
	api.expect("POST", "/api/v1/auth/register", map[string]any{
		"username": "no-invite-user", "displayName": "No Invite", "password": "no-pass-123",
	}, "", http.StatusForbidden)
}

func TestGroupMuteWelcomeAndBlacklist(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	memberID, memberTok := api.register("mute-member", "mute-pass-123")
	group := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Mute Group"}, adminTok, http.StatusCreated)
	groupID := idOf(group["id"])
	convID := idOf(group["conversationId"])
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": memberID}, adminTok, http.StatusNoContent)

	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", groupID), map[string]any{"allMuted": true}, adminTok, http.StatusOK)
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "muted"}, memberTok, http.StatusForbidden)
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "owner speaks"}, adminTok, http.StatusCreated)
	api.expect("PATCH", fmt.Sprintf("/api/v1/groups/%d", groupID), map[string]any{"allMuted": false}, adminTok, http.StatusOK)

	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members/%d/mute", groupID, memberID), map[string]any{"minutes": 10}, adminTok, http.StatusOK)
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "still muted"}, memberTok, http.StatusForbidden)
	// Simulate expiry without waiting ten minutes.
	if _, err := api.srv.db.Exec(`UPDATE group_members SET muted_until = ? WHERE group_id = ? AND user_id = ?`, "2000-01-01T00:00:00Z", groupID, memberID); err != nil {
		t.Fatalf("expire mute: %v", err)
	}
	api.expect("POST", fmt.Sprintf("/api/v1/conversations/%d/messages", convID), map[string]any{"content": "expired mute"}, memberTok, http.StatusCreated)

	api.expect("DELETE", fmt.Sprintf("/api/v1/groups/%d/members/%d?ban=1", groupID, memberID), nil, adminTok, http.StatusNoContent)
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/join", groupID), nil, memberTok, http.StatusForbidden)
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": memberID}, adminTok, http.StatusForbidden)
}

func TestTaskDependencyCycle(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	project := api.expect("POST", "/api/v1/projects", map[string]any{"key": "FLOW", "name": "Flow Project"}, adminTok, http.StatusCreated)
	projectID := idOf(project["id"])
	createTask := func(title string) int64 {
		task := api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/tasks", projectID), map[string]any{"title": title}, adminTok, http.StatusCreated)
		return idOf(task["id"])
	}
	a, b, c := createTask("A"), createTask("B"), createTask("C")
	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", a), map[string]any{"dependsOnIds": []int64{b}}, adminTok, http.StatusOK)
	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", b), map[string]any{"dependsOnIds": []int64{c}}, adminTok, http.StatusOK)
	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", c), map[string]any{"dependsOnIds": []int64{a}}, adminTok, http.StatusBadRequest)
	deps := api.expect("GET", fmt.Sprintf("/api/v1/projects/%d/dependencies", projectID), nil, adminTok, http.StatusOK)
	if edges, _ := deps["edges"].([]any); len(edges) != 2 {
		t.Fatalf("dependencies edges = %v", deps["edges"])
	}
	api.expect("PATCH", fmt.Sprintf("/api/v1/tasks/%d", c), map[string]any{"dependsOnIds": []int64{}}, adminTok, http.StatusOK)
}

func TestFeedbackEditAndWatch(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	authorID, authorTok := api.register("fb-author", "fb-pass-123")
	_, otherTok := api.register("fb-other", "fb-pass-123")
	_ = authorID
	fb := api.expect("POST", "/api/v1/feedback", map[string]any{"type": "bug", "title": "editable feedback", "body": "original body"}, authorTok, http.StatusCreated)
	fbID := idOf(fb["id"])
	api.expect("PATCH", fmt.Sprintf("/api/v1/feedback/%d", fbID), map[string]any{"title": "edited title"}, authorTok, http.StatusOK)
	api.expect("PATCH", fmt.Sprintf("/api/v1/feedback/%d", fbID), map[string]any{"title": "hijack"}, otherTok, http.StatusForbidden)
	api.expect("PATCH", fmt.Sprintf("/api/v1/feedback/%d", fbID), map[string]any{"body": "edited body"}, authorTok, http.StatusOK)

	api.expect("POST", fmt.Sprintf("/api/v1/feedback/%d/comments", fbID), map[string]any{"body": "progress note"}, otherTok, http.StatusCreated)
	notifications := api.expect("GET", "/api/v1/notifications?limit=50", nil, authorTok, http.StatusOK)
	found := false
	for _, raw := range notifications["items"].([]any) {
		item, _ := raw.(map[string]any)
		if str(item["type"]) == "feedback_comment" && str(item["title"]) == "反馈有新评论" {
			found = true
		}
	}
	if !found {
		t.Fatalf("watcher comment notification missing: %v", notifications)
	}
	_ = adminTok
}

func TestAdminBackupPermissionAndFile(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	_, userTok := api.register("backup-user", "backup-pass-123")
	api.expect("GET", "/api/v1/admin/backup", nil, userTok, http.StatusForbidden)
	req, err := http.NewRequest("GET", api.base+"/api/v1/admin/backup", nil)
	if err != nil {
		t.Fatalf("backup request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+adminTok)
	resp, err := api.http.Do(req)
	if err != nil {
		t.Fatalf("backup request: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("backup status = %d", resp.StatusCode)
	}
	head := make([]byte, 16)
	if _, err := resp.Body.Read(head); err != nil {
		t.Fatalf("backup body read: %v", err)
	}
	if string(head) != "SQLite format 3\x00" {
		t.Fatalf("backup is not sqlite: %q", head)
	}
}

func TestSecurityHeaders(t *testing.T) {
	api := newTestAPI(t)
	req, err := http.NewRequest("GET", api.base+"/api/v1/healthz", nil)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	resp, err := api.http.Do(req)
	if err != nil {
		t.Fatalf("request: %v", err)
	}
	defer resp.Body.Close()
	if got := resp.Header.Get("X-Content-Type-Options"); got != "nosniff" {
		t.Fatalf("X-Content-Type-Options = %q", got)
	}
	if got := resp.Header.Get("Referrer-Policy"); got != "strict-origin-when-cross-origin" {
		t.Fatalf("Referrer-Policy = %q", got)
	}
	if got := resp.Header.Get("Server"); got != "" {
		t.Fatalf("Server header leaked: %q", got)
	}
}

func TestLoginRateLimitByIPAndUsername(t *testing.T) {
	api := newTestAPI(t)
	for i := 0; i < 5; i++ {
		api.expect("POST", "/api/v1/auth/login", map[string]any{"login": "rate-limit-user", "password": "wrong"}, "", http.StatusUnauthorized)
	}
	api.expect("POST", "/api/v1/auth/login", map[string]any{"login": "rate-limit-user", "password": "wrong"}, "", http.StatusTooManyRequests)
}

func TestDeletedUserHiddenFromLists(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	userID, _ := api.register("vanish-user", "vanish-pass-123")
	group := api.expect("POST", "/api/v1/groups", map[string]any{"name": "Vanish Group"}, adminTok, http.StatusCreated)
	groupID := idOf(group["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/groups/%d/members", groupID), map[string]any{"userId": userID}, adminTok, http.StatusNoContent)
	api.expect("PATCH", fmt.Sprintf("/api/v1/admin/users/%d", userID), map[string]any{"role": "moderator"}, adminTok, http.StatusOK)
	project := api.expect("POST", "/api/v1/projects", map[string]any{"key": "VANISH", "name": "Vanish Project"}, adminTok, http.StatusCreated)
	projectID := idOf(project["id"])
	api.expect("POST", fmt.Sprintf("/api/v1/projects/%d/members", projectID), map[string]any{"userId": userID, "role": "member"}, adminTok, http.StatusNoContent)

	api.expect("DELETE", fmt.Sprintf("/api/v1/admin/users/%d", userID), nil, adminTok, http.StatusNoContent)
	users := api.expect("GET", "/api/v1/admin/users?q=vanish-user", nil, adminTok, http.StatusOK)
	if listHasID(users, userID) {
		t.Fatalf("deleted user still in admin list: %v", users)
	}
	search := api.expect("GET", "/api/v1/users?q=vanish-user", nil, adminTok, http.StatusOK)
	if listHasID(search, userID) {
		t.Fatalf("deleted user still in user search: %v", search)
	}
	groupDetail := api.expect("GET", fmt.Sprintf("/api/v1/groups/%d", groupID), nil, adminTok, http.StatusOK)
	for _, raw := range groupDetail["members"].([]any) {
		member := raw.(map[string]any)
		if idOf(member["user"].(map[string]any)["id"]) == userID {
			t.Fatalf("deleted user still in group members: %v", groupDetail)
		}
	}
	projectDetail := api.expect("GET", fmt.Sprintf("/api/v1/projects/%d", projectID), nil, adminTok, http.StatusOK)
	for _, raw := range projectDetail["members"].([]any) {
		member := raw.(map[string]any)
		if idOf(member["user"].(map[string]any)["id"]) == userID {
			t.Fatalf("deleted user still in project members: %v", projectDetail)
		}
	}
}

func TestInviteDeleteAndExpiryCleanup(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	created := api.expect("POST", "/api/v1/admin/invites", map[string]any{"maxUses": 1, "expiresInHours": 24, "note": "delete me"}, adminTok, http.StatusCreated)
	inviteID := idOf(created["id"])
	api.expect("DELETE", fmt.Sprintf("/api/v1/admin/invites/%d", inviteID), nil, adminTok, http.StatusNoContent)
	listed := api.expect("GET", "/api/v1/admin/invites", nil, adminTok, http.StatusOK)
	if listHasID(listed, inviteID) {
		t.Fatalf("deleted invite still listed: %v", listed)
	}
	expired := api.expect("POST", "/api/v1/admin/invites", map[string]any{"maxUses": 1, "expiresInHours": 24}, adminTok, http.StatusCreated)
	expiredID := idOf(expired["id"])
	if _, err := api.srv.db.Exec(`UPDATE invites SET expires_at = ? WHERE id = ?`, "2000-01-01T00:00:00Z", expiredID); err != nil {
		t.Fatalf("expire invite: %v", err)
	}
	listed = api.expect("GET", "/api/v1/admin/invites", nil, adminTok, http.StatusOK)
	if listHasID(listed, expiredID) {
		t.Fatalf("expired invite still listed: %v", listed)
	}
	var remaining int
	if err := api.srv.db.QueryRow(`SELECT COUNT(*) FROM invites WHERE id = ?`, expiredID).Scan(&remaining); err != nil {
		t.Fatalf("check expired invite: %v", err)
	}
	if remaining != 0 {
		t.Fatalf("expired invite was not removed")
	}
}

func TestPublicEmbedQRHasNoInvite(t *testing.T) {
	api := newTestAPI(t)
	info := api.expect("GET", "/api/v1/embed/info?invite=1", nil, "", http.StatusOK)
	if _, ok := info["inviteCode"]; ok {
		t.Fatalf("embed info still exposes invite code: %v", info)
	}
	connectURL := str(info["connectUrl"])
	if !strings.HasPrefix(connectURL, "hearth://connect?u=") || strings.Contains(connectURL, "&i=") {
		t.Fatalf("unexpected connect URL: %q", connectURL)
	}
	if str(info["webUrl"]) == "" {
		t.Fatalf("missing web URL: %v", info)
	}
	api.expect("GET", "/api/v1/embed/qr.png", nil, "", http.StatusOK)
}

func TestAgentDeletionRemovesAccountAndAdminCanDelete(t *testing.T) {
	api := newTestAPI(t)
	adminTok := api.token(api.admin)
	_, ownerTok := api.register("agent-owner", "agent-pass-123")
	// Owner deletes its bot through the normal Agent endpoint.
	agent := api.expect("POST", "/api/v1/agents", map[string]any{"displayName": "Delete Me Bot"}, ownerTok, http.StatusCreated)
	agentID := idOf(agent["id"])
	api.expect("DELETE", fmt.Sprintf("/api/v1/agents/%d", agentID), nil, ownerTok, http.StatusNoContent)
	var status string
	var tokens, profiles int
	if err := api.srv.db.QueryRow(`SELECT status FROM users WHERE id = ?`, agentID).Scan(&status); err != nil {
		t.Fatalf("read deleted agent user: %v", err)
	}
	_ = api.srv.db.QueryRow(`SELECT COUNT(*) FROM agent_tokens WHERE agent_id = ?`, agentID).Scan(&tokens)
	_ = api.srv.db.QueryRow(`SELECT COUNT(*) FROM agent_profiles WHERE user_id = ?`, agentID).Scan(&profiles)
	if status != "deleted" || tokens != 0 || profiles != 0 {
		t.Fatalf("agent cleanup failed: status=%q tokens=%d profiles=%d", status, tokens, profiles)
	}
	// Admin can delete a bot account from the admin user list as well.
	agent2 := api.expect("POST", "/api/v1/agents", map[string]any{"displayName": "Admin Delete Bot"}, ownerTok, http.StatusCreated)
	agent2ID := idOf(agent2["id"])
	api.expect("DELETE", fmt.Sprintf("/api/v1/admin/users/%d", agent2ID), nil, adminTok, http.StatusNoContent)
	_ = api.srv.db.QueryRow(`SELECT status FROM users WHERE id = ?`, agent2ID).Scan(&status)
	if status != "deleted" {
		t.Fatalf("admin agent delete status = %q", status)
	}
	listed := api.expect("GET", "/api/v1/admin/users?q="+str(agent2["username"]), nil, adminTok, http.StatusOK)
	if listHasID(listed, agent2ID) {
		t.Fatalf("deleted bot still listed: %v", listed)
	}
}
