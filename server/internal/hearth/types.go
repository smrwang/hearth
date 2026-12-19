package hearth

// Shared JSON models. Field names mirror docs/API_CONTRACT.md exactly.

type User struct {
	ID                 int64  `json:"id"`
	Username           string `json:"username"`
	DisplayName        string `json:"displayName"`
	Avatar             string `json:"avatar"`
	Kind               string `json:"kind"`
	Role               string `json:"role"`
	Status             string `json:"status"`
	Email              string `json:"email,omitempty"`
	Bio                string `json:"bio,omitempty"`
	CreatedAt          string `json:"createdAt"`
	MustChangePassword bool   `json:"mustChangePassword,omitempty"`
}

type AgentAccount struct {
	User
	Description   string `json:"description"`
	OwnerID       int64  `json:"ownerId"`
	OwnerName     string `json:"ownerName,omitempty"`
	OwnerUsername string `json:"ownerUsername,omitempty"`
	TokenCount    int    `json:"tokenCount"`
}

type Instance struct {
	Name               string   `json:"name"`
	Description        string   `json:"description"`
	Logo               string   `json:"logo"`
	URL                string   `json:"url"`
	Version            string   `json:"version"`
	Registration       string   `json:"registration"`
	InviteRequired     bool     `json:"inviteRequired"`
	EmbedInviteEnabled bool     `json:"embedInviteEnabled"`
	EmbedAllowOrigins  string   `json:"embedAllowOrigins"`
	MinClientVersion   string   `json:"minClientVersion"`
	Features           []string `json:"features"`
	Announcement       string   `json:"announcement,omitempty"`
	EmailEnabled       bool     `json:"emailEnabled"`
	EmailRequired      bool     `json:"emailRequired"`
	SetupCompleted     bool     `json:"setupCompleted"`
	FeedbackTemplate   []string `json:"feedbackTemplate,omitempty"`
}

type SMTPInfo struct {
	Host        string `json:"host"`
	Port        string `json:"port"`
	TLS         string `json:"tls"`
	User        string `json:"user"`
	From        string `json:"from"`
	PasswordSet bool   `json:"passwordSet"`
}

// AdminEmailSettings is the admin-only email configuration response. The
// SMTP password is write-only and is never serialized here.
type AdminEmailSettings struct {
	EmailRequired bool     `json:"emailRequired"`
	Ready         bool     `json:"ready"`
	SMTP          SMTPInfo `json:"smtp"`
}

type Attachment struct {
	ID     int64  `json:"id"`
	Key    string `json:"key"`
	Name   string `json:"name"`
	Mime   string `json:"mime"`
	Size   int64  `json:"size"`
	URL    string `json:"url"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
	Thumb  string `json:"thumb,omitempty"`
}

type Message struct {
	ID             int64        `json:"id"`
	ConversationID int64        `json:"conversationId"`
	Sender         User         `json:"sender"`
	Content        string       `json:"content"`
	ContentType    string       `json:"contentType"`
	ReplyToID      *int64       `json:"replyToId,omitempty"`
	ReplyPreview   string       `json:"replyPreview,omitempty"`
	Attachments    []Attachment `json:"attachments"`
	OnBehalfOf     *User        `json:"onBehalfOf,omitempty"`
	CreatedAt      string       `json:"createdAt"`
	EditedAt       *string      `json:"editedAt,omitempty"`
	DeletedAt      *string      `json:"deletedAt,omitempty"`
	Pinned         bool         `json:"pinned,omitempty"`
}

type Conversation struct {
	ID                int64    `json:"id"`
	Kind              string   `json:"kind"`
	Title             string   `json:"title"`
	Avatar            string   `json:"avatar,omitempty"`
	GroupID           *int64   `json:"groupId,omitempty"`
	LastMessage       *Message `json:"lastMessage,omitempty"`
	LastReadMessageID int64    `json:"lastReadMessageId"`
	Unread            int      `json:"unread"`
	MemberCount       int      `json:"memberCount,omitempty"`
	Muted             bool     `json:"muted"`
}

type ConversationDetail struct {
	Conversation Conversation `json:"conversation"`
	Participants []User       `json:"participants"`
	Group        *Group       `json:"group,omitempty"`
}

type Group struct {
	ID             int64  `json:"id"`
	Name           string `json:"name"`
	OwnerID        int64  `json:"ownerId"`
	Announcement   string `json:"announcement"`
	Description    string `json:"description"`
	Avatar         string `json:"avatar"`
	Discoverable   bool   `json:"discoverable"`
	JoinPolicy     string `json:"joinPolicy"`
	AllMuted       bool   `json:"allMuted"`
	WelcomeMessage string `json:"welcomeMessage"`
	MemberCount    int    `json:"memberCount"`
	Role           string `json:"role"`
	ConversationID int64  `json:"conversationId"`
	Joined         bool   `json:"joined,omitempty"`
	Pending        bool   `json:"pending,omitempty"`
	CreatedAt      string `json:"createdAt"`
}

type GroupJoinRequest struct {
	GroupID   int64  `json:"groupId"`
	UserID    int64  `json:"userId"`
	User      User   `json:"user"`
	Status    string `json:"status"`
	CreatedAt string `json:"createdAt"`
}

type GroupMember struct {
	User       User    `json:"user"`
	Role       string  `json:"role"`
	MutedUntil *string `json:"mutedUntil,omitempty"`
}

type GroupDetail struct {
	Group   Group         `json:"group"`
	Members []GroupMember `json:"members"`
}

type Feedback struct {
	ID          int64        `json:"id"`
	Type        string       `json:"type"`
	Title       string       `json:"title"`
	Body        string       `json:"body"`
	Status      string       `json:"status"`
	Votes       int          `json:"votes"`
	Voted       bool         `json:"voted"`
	Reporter    User         `json:"reporter"`
	Attachments []Attachment `json:"attachments"`
	TaskID      *int64       `json:"taskId,omitempty"`
	CanDelete   bool         `json:"canDelete,omitempty"`
	CanEdit     bool         `json:"canEdit,omitempty"`
	Watching    bool         `json:"watching,omitempty"`
	CreatedAt   string       `json:"createdAt"`
	UpdatedAt   string       `json:"updatedAt"`
}

type FeedbackComment struct {
	ID        int64  `json:"id"`
	Author    User   `json:"author"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
}

type FeedbackDetail struct {
	Feedback Feedback          `json:"feedback"`
	Comments []FeedbackComment `json:"comments"`
}

type ForumThread struct {
	ID          int64   `json:"id"`
	Title       string  `json:"title"`
	Category    string  `json:"category"`
	Author      User    `json:"author"`
	Pinned      bool    `json:"pinned"`
	Locked      bool    `json:"locked"`
	Replies     int     `json:"replies"`
	LastReplyAt *string `json:"lastReplyAt,omitempty"`
	CreatedAt   string  `json:"createdAt"`
	Snippet     string  `json:"snippet"`
}

type ForumPost struct {
	ID        int64  `json:"id"`
	Author    User   `json:"author"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
}

type ThreadDetail struct {
	Thread ForumThread `json:"thread"`
	Posts  []ForumPost `json:"posts"`
}

type Announcement struct {
	ID         int64  `json:"id"`
	Title      string `json:"title"`
	Body       string `json:"body"`
	Author     User   `json:"author"`
	Pinned     bool   `json:"pinned"`
	ShowBanner bool   `json:"showBanner"`
	CreatedAt  string `json:"createdAt"`
}

type ReleaseAsset struct {
	Platform string `json:"platform"`
	URL      string `json:"url"`
	Size     *int64 `json:"size,omitempty"`
	SHA256   string `json:"sha256,omitempty"`
}

type Release struct {
	ID        int64          `json:"id"`
	Version   string         `json:"version"`
	Notes     string         `json:"notes"`
	Assets    []ReleaseAsset `json:"assets"`
	CreatedBy User           `json:"createdBy"`
	CreatedAt string         `json:"createdAt"`
}

type Project struct {
	ID              int64   `json:"id"`
	Key             string  `json:"key"`
	Name            string  `json:"name"`
	Description     string  `json:"description"`
	OwnerID         int64   `json:"ownerId"`
	Role            *string `json:"role"`
	MemberCount     int     `json:"memberCount"`
	OpenTasks       int     `json:"openTasks"`
	DoneTasks       int     `json:"doneTasks"`
	TotalTasks      int     `json:"totalTasks"`
	InProgressTasks int     `json:"inProgressTasks"`
	OverdueTasks    int     `json:"overdueTasks"`
	CreatedAt       string  `json:"createdAt"`
}

type ProjectMember struct {
	User User   `json:"user"`
	Role string `json:"role"`
}

type ProjectGroupLink struct {
	GroupID   int64    `json:"groupId"`
	GroupName string   `json:"groupName"`
	IsPrimary bool     `json:"isPrimary"`
	Events    []string `json:"events"`
}

type ProjectDetail struct {
	Project    Project            `json:"project"`
	Members    []ProjectMember    `json:"members"`
	Statuses   []string           `json:"statuses"`
	GroupLinks []ProjectGroupLink `json:"groupLinks"`
	MyRole     *string            `json:"myRole"`
}

type Task struct {
	ID          int64   `json:"id"`
	ProjectID   int64   `json:"projectId"`
	Key         string  `json:"key"`
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Type        string  `json:"type"`
	Status      string  `json:"status"`
	Priority    string  `json:"priority"`
	Assignee    *User   `json:"assignee,omitempty"`
	DueDate     *string `json:"dueDate,omitempty"`
	CreatedBy   User    `json:"createdBy"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
	FeedbackID  *int64  `json:"feedbackId,omitempty"`
	ExternalURL string  `json:"externalUrl,omitempty"`
	DependsOn   []int64 `json:"dependsOn,omitempty"`
}

type ProjectDoc struct {
	ID        int64  `json:"id"`
	ProjectID int64  `json:"projectId"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	UpdatedBy User   `json:"updatedBy"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type TaskDependency struct {
	TaskID      int64 `json:"taskId"`
	DependsOnID int64 `json:"dependsOnId"`
}

type ProjectDependencies struct {
	Tasks []Task           `json:"tasks"`
	Edges []TaskDependency `json:"edges"`
}

type Notification struct {
	ID        int64  `json:"id"`
	Type      string `json:"type"`
	Title     string `json:"title"`
	Body      string `json:"body"`
	Actor     *User  `json:"actor,omitempty"`
	Link      string `json:"link,omitempty"`
	Read      bool   `json:"read"`
	CreatedAt string `json:"createdAt"`
}

type AuditEntry struct {
	ID        int64  `json:"id"`
	Actor     *User  `json:"actor,omitempty"`
	Action    string `json:"action"`
	Target    string `json:"target"`
	Detail    string `json:"detail"`
	CreatedAt string `json:"createdAt"`
}

type TokenInfo struct {
	ID         int64    `json:"id"`
	Name       string   `json:"name"`
	AgentID    int64    `json:"agentId"`
	AgentName  string   `json:"agentName"`
	Scopes     []string `json:"scopes"`
	Kind       string   `json:"kind"`
	LastUsedAt *string  `json:"lastUsedAt,omitempty"`
	ExpiresAt  *string  `json:"expiresAt,omitempty"`
	CreatedAt  string   `json:"createdAt"`
}

type AdminStats struct {
	Users                int `json:"users"`
	Agents               int `json:"agents"`
	Groups               int `json:"groups"`
	Projects             int `json:"projects"`
	Feedback             int `json:"feedback"`
	Messages             int `json:"messages"`
	Online               int `json:"online"`
	PendingRegistrations int `json:"pendingRegistrations"`
	WeekFeedback         int `json:"weekFeedback"`
	UnreadAnnouncements  int `json:"unreadAnnouncements"`
}

type NotificationPrefs struct {
	Mentions       bool `json:"mentions"`
	DirectMessages bool `json:"directMessages"`
	GroupMessages  bool `json:"groupMessages"`
	Tasks          bool `json:"tasks"`
	Feedback       bool `json:"feedback"`
	Announcements  bool `json:"announcements"`
}

type Invite struct {
	ID        int64   `json:"id"`
	Code      string  `json:"code"`
	MaxUses   int     `json:"maxUses"`
	UsedCount int     `json:"usedCount"`
	ExpiresAt *string `json:"expiresAt,omitempty"`
	CreatedAt string  `json:"createdAt"`
	Active    bool    `json:"active"`
	Note      string  `json:"note,omitempty"`
	CreatedBy *User   `json:"createdBy,omitempty"`
}

type RegistrationRequest struct {
	ID          int64  `json:"id"`
	Username    string `json:"username"`
	Email       string `json:"email,omitempty"`
	DisplayName string `json:"displayName"`
	Status      string `json:"status"`
	CreatedAt   string `json:"createdAt"`
}

type ScopeInfo struct {
	Scope       string `json:"scope"`
	Description string `json:"description"`
}

type ToolCatalogItem struct {
	Name        string `json:"name"`
	Scope       string `json:"scope"`
	Description string `json:"description"`
}
