package hearth

const schemaMigration1 = `
CREATE TABLE instance_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  logo TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  version TEXT NOT NULL DEFAULT '0.1.0',
  registration TEXT NOT NULL DEFAULT 'open',
  invite_required INTEGER NOT NULL DEFAULT 0,
  embed_invite_enabled INTEGER NOT NULL DEFAULT 0,
  embed_allow_origins TEXT NOT NULL DEFAULT '*',
  min_client_version TEXT NOT NULL DEFAULT '0.1.0',
  features TEXT NOT NULL DEFAULT '["chat","projects","feedback","forum"]',
  announcement TEXT NOT NULL DEFAULT ''
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'user',
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'active',
  email TEXT,
  bio TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_users_email ON users(email) WHERE email IS NOT NULL AND email <> '';

CREATE TABLE agent_profiles (
  user_id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT ''
);
CREATE INDEX idx_agent_profiles_owner ON agent_profiles(owner_id);

CREATE TABLE access_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_access_user ON access_tokens(user_id);

CREATE TABLE refresh_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_refresh_user ON refresh_tokens(user_id);

CREATE TABLE invites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER,
  auto_embed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE registration_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  email TEXT,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  invite_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  group_id INTEGER,
  dm_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX idx_conv_group ON conversations(group_id) WHERE group_id IS NOT NULL;

CREATE TABLE conversation_members (
  conversation_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  last_read_message_id INTEGER NOT NULL DEFAULT 0,
  muted INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX idx_conv_members_user ON conversation_members(user_id);

CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL,
  sender_id INTEGER NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT 'text',
  reply_to_id INTEGER,
  client_id TEXT,
  on_behalf_of_id INTEGER,
  created_at TEXT NOT NULL,
  edited_at TEXT,
  deleted_at TEXT
);
CREATE INDEX idx_messages_conv_id ON messages(conversation_id, id);
CREATE UNIQUE INDEX idx_messages_sender_client ON messages(sender_id, client_id) WHERE client_id IS NOT NULL AND client_id <> '';

CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  announcement TEXT NOT NULL DEFAULT '',
  conversation_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE group_members (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);

CREATE TABLE attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  uploader_id INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE message_attachments (
  message_id INTEGER NOT NULL,
  attachment_id INTEGER NOT NULL,
  PRIMARY KEY (message_id, attachment_id)
);
CREATE INDEX idx_message_attachments_attachment ON message_attachments(attachment_id);

CREATE TABLE feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  reporter_id INTEGER NOT NULL,
  task_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_feedback_created ON feedback(created_at);

CREATE TABLE feedback_votes (
  feedback_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (feedback_id, user_id)
);

CREATE TABLE feedback_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feedback_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE feedback_attachments (
  feedback_id INTEGER NOT NULL,
  attachment_id INTEGER NOT NULL,
  PRIMARY KEY (feedback_id, attachment_id)
);

CREATE TABLE forum_threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  author_id INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  locked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  last_reply_at TEXT
);

CREATE TABLE forum_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_forum_posts_thread ON forum_posts(thread_id, id);

CREATE TABLE announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  author_id INTEGER NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE releases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  version TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  assets TEXT NOT NULL DEFAULT '[]',
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id INTEGER NOT NULL,
  statuses TEXT NOT NULL DEFAULT '["todo","in_progress","review","done"]',
  next_task_no INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE project_members (
  project_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE project_groups (
  project_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  events TEXT NOT NULL DEFAULT '["task.created","task.assigned","task.completed"]',
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, group_id)
);

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'task',
  status TEXT NOT NULL DEFAULT 'todo',
  priority TEXT NOT NULL DEFAULT 'medium',
  assignee_id INTEGER,
  due_date TEXT,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  feedback_id INTEGER
);
CREATE INDEX idx_tasks_project ON tasks(project_id, id);
CREATE INDEX idx_tasks_assignee ON tasks(assignee_id);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  actor_id INTEGER,
  link TEXT NOT NULL DEFAULT '',
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read, id);

CREATE TABLE notification_prefs (
  user_id INTEGER PRIMARY KEY,
  mentions INTEGER NOT NULL DEFAULT 1,
  direct_messages INTEGER NOT NULL DEFAULT 1,
  group_messages INTEGER NOT NULL DEFAULT 1,
  tasks INTEGER NOT NULL DEFAULT 1,
  feedback INTEGER NOT NULL DEFAULT 1,
  announcements INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE push_subscriptions (
  user_id INTEGER NOT NULL,
  platform TEXT NOT NULL,
  token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, platform, token)
);

CREATE TABLE agent_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  scopes TEXT NOT NULL DEFAULT '[]',
  kind TEXT NOT NULL DEFAULT 'delegated',
  last_used_at TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_agent_tokens_owner ON agent_tokens(owner_id);
CREATE INDEX idx_agent_tokens_agent ON agent_tokens(agent_id);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);
`

const schemaMigration2 = `
ALTER TABLE agent_profiles ADD COLUMN created_at TEXT NOT NULL DEFAULT '';
`

const schemaMigration3 = `
ALTER TABLE users ADD COLUMN onboarded_at TEXT NOT NULL DEFAULT '';
`

const schemaMigration4 = `
CREATE TABLE email_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_email_codes_lookup ON email_codes(email, purpose, id);
`

const schemaMigration5 = `
ALTER TABLE instance_settings ADD COLUMN email_required INTEGER NOT NULL DEFAULT 0;
ALTER TABLE instance_settings ADD COLUMN smtp_host TEXT NOT NULL DEFAULT '';
ALTER TABLE instance_settings ADD COLUMN smtp_port TEXT NOT NULL DEFAULT '465';
ALTER TABLE instance_settings ADD COLUMN smtp_tls TEXT NOT NULL DEFAULT 'ssl';
ALTER TABLE instance_settings ADD COLUMN smtp_user TEXT NOT NULL DEFAULT '';
ALTER TABLE instance_settings ADD COLUMN smtp_password TEXT NOT NULL DEFAULT '';
ALTER TABLE instance_settings ADD COLUMN smtp_from TEXT NOT NULL DEFAULT '';
`

const schemaMigration6 = `
ALTER TABLE instance_settings ADD COLUMN setup_completed_at TEXT NOT NULL DEFAULT '';
UPDATE instance_settings
SET setup_completed_at = COALESCE(
  (SELECT MAX(onboarded_at) FROM users WHERE role = 'admin' AND onboarded_at <> ''),
  ''
)
WHERE id = 1 AND setup_completed_at = '';
`

const schemaMigration7 = `
ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;
ALTER TABLE conversation_members ADD COLUMN hidden_at TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN show_banner INTEGER NOT NULL DEFAULT 0;
ALTER TABLE forum_threads ADD COLUMN deleted_at TEXT;
ALTER TABLE forum_posts ADD COLUMN deleted_at TEXT;
ALTER TABLE feedback ADD COLUMN deleted_at TEXT;
CREATE INDEX idx_conv_members_hidden ON conversation_members(user_id, hidden_at);
CREATE INDEX idx_forum_threads_deleted ON forum_threads(deleted_at);
CREATE INDEX idx_forum_posts_deleted ON forum_posts(thread_id, deleted_at);
CREATE INDEX idx_feedback_deleted ON feedback(deleted_at);
`

const schemaMigration8 = `
ALTER TABLE groups ADD COLUMN discoverable INTEGER NOT NULL DEFAULT 1;
ALTER TABLE groups ADD COLUMN join_policy TEXT NOT NULL DEFAULT 'approval';
ALTER TABLE groups ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE groups ADD COLUMN avatar TEXT NOT NULL DEFAULT '';
CREATE TABLE group_join_requests (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_group_join_requests_status ON group_join_requests(group_id, status);
`

const schemaMigration9 = `
ALTER TABLE group_members ADD COLUMN muted_until TEXT NOT NULL DEFAULT '';
ALTER TABLE group_members ADD COLUMN banned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN all_muted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE groups ADD COLUMN welcome_message TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE attachments ADD COLUMN thumb TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN external_url TEXT NOT NULL DEFAULT '';
ALTER TABLE instance_settings ADD COLUMN feedback_template TEXT NOT NULL DEFAULT '[]';
ALTER TABLE invites ADD COLUMN note TEXT NOT NULL DEFAULT '';
CREATE TABLE task_dependencies (
  task_id INTEGER NOT NULL,
  depends_on_id INTEGER NOT NULL,
  PRIMARY KEY (task_id, depends_on_id)
);
CREATE INDEX idx_task_dependencies_depends_on ON task_dependencies(depends_on_id);
CREATE TABLE project_docs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  updated_by INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_project_docs_project ON project_docs(project_id, id);
CREATE TABLE feedback_watchers (
  feedback_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (feedback_id, user_id)
);
CREATE INDEX idx_feedback_watchers_user ON feedback_watchers(user_id);
`

var migrations = []string{schemaMigration1, schemaMigration2, schemaMigration3, schemaMigration4, schemaMigration5, schemaMigration6, schemaMigration7, schemaMigration8, schemaMigration9}
