/* Hearth API v1 共享类型。契约：docs/API_CONTRACT.md */

export type UserKind = 'user' | 'agent' | 'system';
export type UserRole = 'admin' | 'moderator' | 'user' | 'guest';
export type RegistrationMode = 'open' | 'invite' | 'approval' | 'closed';

export interface User {
  id: number;
  username: string;
  displayName: string;
  avatar?: string;
  kind: UserKind;
  role: UserRole;
  status: 'active' | 'disabled' | 'deleted';
  email?: string;
  bio?: string;
  createdAt: string;
  mustChangePassword?: boolean;
}

export interface Instance {
  name: string;
  description?: string;
  logo?: string;
  url: string;
  version: string;
  registration: RegistrationMode;
  inviteRequired?: boolean;
  embedInviteEnabled?: boolean;
  /** 管理端字段。契约未限定标量类型，保留后端原形（字符串或数组）。 */
  embedAllowOrigins?: string | string[];
  minClientVersion?: string;
  features?: string[];
  announcement?: string;
  emailEnabled?: boolean;
  emailRequired?: boolean;
  setupCompleted?: boolean;
  feedbackTemplate?: string[];
}

export interface SMTPInfo {
  host: string;
  port: string;
  tls: string;
  user: string;
  from: string;
  passwordSet: boolean;
}

export interface AdminEmailSettings {
  emailRequired: boolean;
  ready: boolean;
  smtp: SMTPInfo;
}

export interface OnboardingState {
  completed: boolean;
  completedAt?: string;
}

export interface Attachment {
  id: number;
  key: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  width?: number;
  height?: number;
  thumb?: string;
}

export interface Message {
  id: number;
  conversationId: number;
  sender: User;
  content: string;
  contentType: 'text' | 'markdown' | string;
  replyToId?: number;
  replyPreview?: unknown;
  attachments: Attachment[];
  onBehalfOf?: User;
  createdAt: string;
  editedAt?: string;
  deletedAt?: string;
  pinned?: boolean;
}

export type ConversationKind = 'dm' | 'group';

export interface Conversation {
  id: number;
  kind: ConversationKind;
  title: string;
  avatar?: string;
  groupId?: number;
  lastMessage?: Message;
  lastReadMessageId: number;
  unread: number;
  memberCount?: number;
  muted?: boolean;
}

export type GroupRole = 'owner' | 'admin' | 'member';

export interface Group {
  id: number;
  name: string;
  ownerId: number;
  announcement: string;
  description?: string;
  avatar?: string;
  discoverable?: boolean;
  joinPolicy?: 'open' | 'approval' | 'closed' | string;
  allMuted?: boolean;
  welcomeMessage?: string;
  memberCount: number;
  role: GroupRole | string;
  conversationId: number;
  joined?: boolean;
  pending?: boolean;
  createdAt: string;
}

export interface GroupJoinRequest {
  groupId: number;
  userId: number;
  user: User;
  status: string;
  createdAt: string;
}

export interface GroupMember {
  user: User;
  role: GroupRole | string;
  mutedUntil?: string;
}

export interface GroupDetail {
  group: Group;
  members: GroupMember[];
}

export interface ConversationDetail {
  conversation: Conversation;
  participants: User[];
  group?: Group;
}

export type FeedbackType = 'bug' | 'suggestion' | 'question';
export type FeedbackStatus = 'open' | 'accepted' | 'in_progress' | 'resolved' | 'closed' | 'rejected';

export interface Feedback {
  id: number;
  type: FeedbackType;
  title: string;
  body: string;
  status: FeedbackStatus;
  votes: number;
  voted: boolean;
  reporter: User;
  attachments: Attachment[];
  taskId?: number;
  canDelete?: boolean;
  canEdit?: boolean;
  watching?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface FeedbackComment {
  id: number;
  author: User;
  body: string;
  createdAt: string;
}

export interface FeedbackDetail {
  feedback: Feedback;
  comments: FeedbackComment[];
}

export type ForumCategory = 'general' | 'help' | 'showcase';

export interface ForumThread {
  id: number;
  title: string;
  category: ForumCategory | string;
  author: User;
  pinned: boolean;
  locked: boolean;
  replies: number;
  lastReplyAt?: string;
  createdAt: string;
  snippet?: string;
}

export interface ForumPost {
  id: number;
  author: User;
  body: string;
  createdAt: string;
}

export interface ThreadDetail {
  thread: ForumThread;
  posts: ForumPost[];
}

export interface Announcement {
  id: number;
  title: string;
  body: string;
  author: User;
  pinned: boolean;
  showBanner?: boolean;
  createdAt: string;
}

export type ReleasePlatform = 'web' | 'windows' | 'linux' | 'android' | 'harmonyos' | 'server' | 'source';

export interface ReleaseAsset {
  platform: ReleasePlatform | string;
  url: string;
  size?: number;
  sha256?: string;
}

export interface Release {
  id: number;
  version: string;
  notes: string;
  assets: ReleaseAsset[];
  createdBy: User;
  createdAt: string;
}

export type ProjectRole = 'owner' | 'admin' | 'member';

export interface Project {
  id: number;
  key: string;
  name: string;
  description: string;
  ownerId: number;
  role: ProjectRole | null;
  memberCount: number;
  openTasks: number;
  doneTasks: number;
  totalTasks?: number;
  inProgressTasks?: number;
  overdueTasks?: number;
  createdAt: string;
}

export interface ProjectMember {
  user: User;
  role: ProjectRole;
}

export interface ProjectGroupLink {
  groupId: number;
  groupName: string;
  isPrimary: boolean;
  events: string[];
}

export interface ProjectDetail {
  project: Project;
  members: ProjectMember[];
  statuses: string[];
  groupLinks: ProjectGroupLink[];
  myRole: ProjectRole | null;
}

export type TaskType = 'task' | 'feature' | 'bug' | 'test';
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent';

export interface Task {
  id: number;
  projectId: number;
  key: string;
  title: string;
  description: string;
  type: TaskType | string;
  status: string;
  priority: TaskPriority | string;
  assignee?: User;
  dueDate?: string | null;
  createdBy: User;
  createdAt: string;
  updatedAt: string;
  feedbackId?: number;
  externalUrl?: string;
  dependsOn?: number[];
}

export interface ProjectDoc {
  id: number;
  projectId: number;
  title: string;
  body: string;
  updatedBy: User;
  createdAt: string;
  updatedAt: string;
}

export interface TaskDependency {
  taskId: number;
  dependsOnId: number;
}

export interface ProjectDependencies {
  tasks: Task[];
  edges: TaskDependency[];
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string;
  actor?: User;
  link?: string;
  read: boolean;
  createdAt: string;
}

export interface AuditEntry {
  id: number;
  actor?: User;
  action: string;
  target: string;
  detail?: unknown;
  createdAt: string;
}

export interface TokenInfo {
  id: number;
  name: string;
  agentId: number;
  agentName: string;
  scopes: string[];
  kind: 'standalone' | 'delegated';
  lastUsedAt?: string;
  expiresAt?: string;
  createdAt: string;
}

export interface AdminStats {
  users: number;
  agents: number;
  groups: number;
  projects: number;
  feedback: number;
  messages: number;
  online: number;
  pendingRegistrations?: number;
  weekFeedback?: number;
  unreadAnnouncements?: number;
}

export interface NotificationPrefs {
  mentions: boolean;
  directMessages: boolean;
  groupMessages: boolean;
  tasks: boolean;
  feedback: boolean;
  announcements: boolean;
}

export interface AgentAccount extends User {
  description?: string;
  ownerId: number;
  ownerName?: string;
  ownerUsername?: string;
  tokenCount: number;
}

export interface AgentScope {
  scope: string;
  description: string;
}

export interface AgentTool {
  name: string;
  scope: string;
  description: string;
}

export interface AgentCatalog {
  name: string;
  version: string;
  scopes: AgentScope[];
  mcpUrl: string;
  openapiUrl: string;
  tools: AgentTool[];
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface AuthResponse extends AuthTokens {
  user: User;
}

export interface EmailCodeResponse {
  sent: boolean;
  expiresInSeconds: number;
  resendAfterSeconds: number;
}

export interface PendingRegistration {
  pending: true;
  message: string;
  user?: undefined;
}

export type RegisterResponse = AuthResponse | PendingRegistration;

export interface AdminInvite {
  id: number;
  code: string;
  maxUses?: number;
  usedCount: number;
  expiresAt?: string;
  createdAt: string;
  active: boolean;
  note?: string;
  createdBy?: User;
}

export interface RegistrationRequest {
  id: number;
  username: string;
  email?: string;
  displayName: string;
  status: string;
  createdAt: string;
}

export interface EmbedSnippet {
  url: string;
  snippet: string;
}

export interface EmbedInfo {
  instance: Instance;
  connectUrl: string;
  webUrl: string;
  inviteCode?: string;
  inviteExpiresAt?: string;
}

export interface RtcIceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface RtcConfig {
  iceServers: RtcIceServer[];
  ttlSeconds?: number;
}

export type CallMedia = 'audio' | 'video';

export type CallPhase = 'preparing' | 'calling' | 'incoming' | 'connecting' | 'active';

export interface CallSession {
  callId: string;
  conversationId: number;
  peer: User;
  media: CallMedia;
  direction: 'outgoing' | 'incoming';
  phase: CallPhase;
  connectedAt?: number;
}

export interface WsMessage<T = unknown> {
  type: string;
  data?: T;
}

export type ListResponse<T> = { items: T[]; total?: number };
