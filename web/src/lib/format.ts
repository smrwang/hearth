import type {
  FeedbackStatus,
  FeedbackType,
  ForumCategory,
  ProjectRole,
  TaskPriority,
  TaskType,
  UserRole,
} from '../types';

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

export function initials(name: string | undefined | null) {
  const value = (name || '').trim();
  if (!value) return 'H';
  const chars = Array.from(value);
  if (/^[a-zA-Z]/.test(value)) {
    return chars.slice(0, 2).join('').toUpperCase();
  }
  return chars.slice(0, 2).join('');
}

export function avatarHue(name: string | undefined | null) {
  const value = name || 'H';
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = value.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % 360;
}

function parseDate(value?: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad = (value: number) => String(value).padStart(2, '0');

export function formatDateTime(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatShortDateTime(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  const now = new Date();
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  if (sameDay) return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (now.getFullYear() === date.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function relativeTime(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return formatShortDateTime(value);
}

export function dayLabel(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  const now = new Date();
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  if (sameDay) return `今天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    yesterday.getFullYear() === date.getFullYear() &&
    yesterday.getMonth() === date.getMonth() &&
    yesterday.getDate() === date.getDate()
  ) {
    return `昨天 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return formatShortDateTime(value);
}

export function formatClock(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDueDate(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function toDateInputValue(value?: string | null) {
  const date = parseDate(value);
  if (!date) return '';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 把 <input type="date"> 的本地日期转成当天 23:59:59 的 RFC3339 时间。 */
export function dateInputToRfc3339(value: string) {
  if (!value) return undefined;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return undefined;
  return new Date(year, month - 1, day, 23, 59, 59).toISOString();
}

export function isOverdue(value?: string | null) {
  const date = parseDate(value);
  if (!date) return false;
  return date.getTime() < Date.now();
}

export function formatBytes(bytes?: number) {
  if (bytes === undefined || bytes === null) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

export function formatDuration(totalSeconds: number) {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  if (minutes >= 60) {
    return `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export const feedbackTypeLabels: Record<string, string> = {
  bug: '缺陷',
  suggestion: '建议',
  question: '问题',
};

export const feedbackStatusLabels: Record<string, string> = {
  open: '待受理',
  accepted: '已确认',
  in_progress: '处理中',
  resolved: '已完成',
  closed: '已关闭',
  rejected: '不处理',
};

export const feedbackTypes: FeedbackType[] = ['bug', 'suggestion', 'question'];
export const feedbackStatuses: FeedbackStatus[] = [
  'open',
  'accepted',
  'in_progress',
  'resolved',
  'closed',
  'rejected',
];

export const forumCategoryLabels: Record<string, string> = {
  general: '综合讨论',
  help: '求助问答',
  showcase: '作品展示',
};

export const forumCategories: ForumCategory[] = ['general', 'help', 'showcase'];

export const priorityLabels: Record<string, string> = {
  low: '低',
  medium: '中',
  high: '高',
  urgent: '紧急',
};

export const taskTypeLabels: Record<string, string> = {
  task: '任务',
  feature: '功能',
  bug: '缺陷',
  test: '测试',
};

export const taskTypeList: TaskType[] = ['task', 'feature', 'bug', 'test'];
export const priorityList: TaskPriority[] = ['low', 'medium', 'high', 'urgent'];

export const projectRoleLabels: Record<string, string> = {
  owner: '负责人',
  admin: '管理员',
  member: '成员',
};

export const userRoleLabels: Record<string, string> = {
  admin: '平台管理员',
  moderator: '普通管理员',
  user: '用户',
  guest: '访客',
};

export function isStaffRole(role?: string | null) {
  return role === 'admin' || role === 'moderator';
}

export const groupRoleLabels: Record<string, string> = {
  owner: '群主',
  admin: '管理员',
  member: '成员',
};

export const platformLabels: Record<string, string> = {
  web: 'Web',
  windows: 'Windows',
  linux: 'Linux',
  android: 'Android',
  harmonyos: 'HarmonyOS',
  server: '服务端',
  source: '源码',
};

export function statusLabel(status: string, statuses?: string[]) {
  const defaultLabels: Record<string, string> = {
    todo: '待办',
    in_progress: '进行中',
    review: '评审中',
    done: '已完成',
  };
  if (defaultLabels[status]) return defaultLabels[status];
  return statuses?.includes(status) ? status : status;
}

export function notificationTypeLabel(type: string) {
  const labels: Record<string, string> = {
    mention: '提及',
    dm: '私信',
    message: '消息',
    task_assigned: '任务指派',
    task_updated: '任务更新',
    task_due: '任务到期',
    feedback_status: '反馈状态',
    feedback: '反馈',
    announcement: '公告',
    release: '版本发布',
    project: '项目',
  };
  return labels[type] || '通知';
}

export function registrationModeLabel(mode: string) {
  return (
    {
      open: '开放注册',
      invite: '邀请码注册',
      approval: '申请审核',
      closed: '关闭注册',
    }[mode] || mode
  );
}

export function canManageProjectRole(role?: ProjectRole | null) {
  return role === 'owner' || role === 'admin';
}

export function roleLabelUser(role: UserRole) {
  return userRoleLabels[role] || role;
}

export function truncate(value: string, max = 100) {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

export function extractReplyPreviewText(preview: unknown): string {
  if (!preview) return '';
  if (typeof preview === 'string') return preview;
  if (typeof preview === 'object') {
    const record = preview as Record<string, unknown>;
    if (typeof record.content === 'string') return record.content;
    if (typeof record.text === 'string') return record.text;
    const sender = record.sender as Record<string, unknown> | undefined;
    if (sender && typeof sender.displayName === 'string' && typeof record.content === 'string') {
      return `${sender.displayName}: ${record.content}`;
    }
  }
  return '';
}

export function lastMessagePreview(conversation: { lastMessage?: { content: string; deletedAt?: string; attachments?: { name: string; mime: string }[] } }) {
  const message = conversation.lastMessage;
  if (!message) return '还没有消息';
  if (message.deletedAt) return '消息已撤回';
  if (message.content?.trim()) return message.content.replace(/\s+/g, ' ').trim();
  const attachments = message.attachments || [];
  if (attachments.length > 0) {
    const first = attachments[0];
    if (first.mime?.startsWith('image/')) return '[图片]';
    return `[附件] ${first.name}`;
  }
  return '还没有消息';
}
