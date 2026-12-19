import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type {
  Attachment,
  Conversation,
  ConversationDetail,
  ListResponse,
  Message,
  User,
} from '../types';
import { api, ApiError, queryString } from '../lib/api';
import {
  cx,
  dayLabel,
  extractReplyPreviewText,
  formatBytes,
  formatClock,
  groupRoleLabels,
  isStaffRole,
  lastMessagePreview,
  relativeTime,
} from '../lib/format';
import { toast } from '../lib/toast';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useAuth } from '../context/AuthContext';
import { useCall } from '../context/CallContext';
import { useSocket } from '../context/SocketContext';
import { AttachmentPicker } from '../components/AttachmentPicker';
import { Avatar } from '../components/Avatar';
import { Button, IconButton } from '../components/Button';
import { useConfirm } from '../components/ConfirmProvider';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { Icon } from '../components/Icon';
import { ImageLightbox } from '../components/ImageLightbox';
import { MessageText } from '../components/MessageText';
import { GroupPanel } from './chat/GroupPanel';
import { DmModal, GroupCreateModal } from './chat/NewChatModals';

const PAGE_SIZE = 50;

function createClientId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function badgeText(count: number) {
  return count > 99 ? '99+' : String(count);
}

function messageTimeGap(a: Message, b: Message) {
  return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
}

interface MessageItemProps {
  message: Message;
  previous?: Message;
  isOwn: boolean;
  isGroup: boolean;
  canModerate: boolean;
  readReceipt: string;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message) => void;
  onPin: (message: Message) => void;
  onImage: (attachment: Attachment) => void;
}

function MessageItem({
  message,
  previous,
  isOwn,
  isGroup,
  canModerate,
  readReceipt,
  onReply,
  onEdit,
  onDelete,
  onPin,
  onImage,
}: MessageItemProps) {
  const deleted = Boolean(message.deletedAt);

  if (message.sender.kind === 'system') {
    return (
      <div className="message-system">
        <div className="message-system-bubble">
          <MessageText content={message.content} contentType={message.contentType} idPrefix={`sys-${message.id}`} />
          <span className="message-system-time">{formatClock(message.createdAt)}</span>
        </div>
      </div>
    );
  }

  const senderName = message.sender.displayName || message.sender.username;
  const continuation =
    !deleted &&
    Boolean(previous) &&
    previous?.sender.id === message.sender.id &&
    messageTimeGap(previous as Message, message) < 5 * 60 * 1000;
  const showSenderName =
    isGroup &&
    !isOwn &&
    !deleted &&
    (!previous || previous.sender.id !== message.sender.id || previous.sender.kind === 'system');

  const replyText = extractReplyPreviewText(message.replyPreview);
  const images = message.attachments?.filter((item) => item.mime?.startsWith('image/')) || [];
  const files = message.attachments?.filter((item) => !item.mime?.startsWith('image/')) || [];

  return (
    <div
      id={`message-${message.id}`}
      className={cx(
        'message-row',
        isOwn && 'is-own',
        deleted && 'is-deleted',
        continuation && 'is-continuation',
      )}
    >
      {!isOwn && <Avatar className="message-avatar" name={senderName} src={message.sender.avatar} size={32} />}
      <div className="message-col">
        {showSenderName && (
          <div className="message-sender">
            <strong>{senderName}</strong>
            {message.sender.kind === 'agent' && <span className="agent-mark">Agent</span>}
            {message.onBehalfOf && (
              <span className="on-behalf">代表 {message.onBehalfOf.displayName || message.onBehalfOf.username}</span>
            )}
          </div>
        )}
        <div className="message-bubble-wrap">
          <div className="message-bubble">
            {!deleted && message.replyToId !== undefined && (
              <div className="message-quote">
                <span className="message-quote-label">
                  <Icon name="reply" size={12} />
                  回复
                </span>
                <span>{replyText || '原消息'}</span>
              </div>
            )}

            {deleted ? (
              <p className="message-deleted-text">消息已撤回</p>
            ) : (
              message.content && (
                <MessageText
                  content={message.content}
                  contentType={message.contentType}
                  idPrefix={`msg-${message.id}`}
                />
              )
            )}

            {!deleted && images.length > 0 && (
              <div className={cx('message-images', images.length > 1 && 'is-grid')}>
                {images.map((attachment) => (
                  <div className="message-image-wrap" key={attachment.id}>
                    <button
                      type="button"
                      className="message-image-btn"
                      onClick={() => onImage(attachment)}
                      aria-label={`预览图片 ${attachment.name}`}
                    >
                      <img src={attachment.thumb || attachment.url} alt={attachment.name} loading="lazy" />
                    </button>
                    <a
                      className="message-image-download"
                      href={attachment.url}
                      download={attachment.name}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="下载图片"
                      aria-label={`下载图片 ${attachment.name}`}
                    >
                      <Icon name="download" size={14} />
                    </a>
                  </div>
                ))}
              </div>
            )}

            {!deleted && files.length > 0 && (
              <div className="message-files">
                {files.map((attachment) => (
                  <a
                    className="attachment-chip"
                    href={attachment.url}
                    download={attachment.name}
                    target="_blank"
                    rel="noopener noreferrer"
                    key={attachment.id}
                  >
                    <span className="attachment-chip-icon">
                      <Icon name="file" size={17} />
                    </span>
                    <span className="attachment-chip-copy">
                      <strong>{attachment.name}</strong>
                      <small>{formatBytes(attachment.size)}</small>
                    </span>
                    <Icon name="download" size={15} />
                  </a>
                ))}
              </div>
            )}

            <div className="message-meta">
              <span>{formatClock(message.createdAt)}</span>
              {message.editedAt && !deleted && <span>已编辑</span>}
              {isOwn && !deleted && readReceipt && (
                <span className={cx('msg-receipt', readReceipt === '已读' && 'is-read')} title="实时已读回执">
                  {readReceipt}
                </span>
              )}
            </div>
          </div>

          {!deleted && (
            <div className="message-actions">
              <button
                type="button"
                className="msg-action"
                onClick={() => onReply(message)}
                title="引用回复"
                aria-label="引用回复"
              >
                <Icon name="reply" size={14} />
              </button>
              {isOwn && (
                <button
                  type="button"
                  className="msg-action"
                  onClick={() => onEdit(message)}
                  title="编辑消息"
                  aria-label="编辑消息"
                >
                  <Icon name="edit" size={14} />
                </button>
              )}
              {isGroup && canModerate && (
                <button
                  type="button"
                  className={cx('msg-action', message.pinned && 'is-pinned')}
                  onClick={() => onPin(message)}
                  title={message.pinned ? '取消精华' : '设为精华'}
                  aria-label={message.pinned ? '取消精华' : '设为精华'}
                >
                  <Icon name="pin" size={14} />
                </button>
              )}
              {(isOwn || canModerate) && (
                <button
                  type="button"
                  className="msg-action is-danger"
                  onClick={() => onDelete(message)}
                  title={isOwn ? '撤回消息' : '删除消息'}
                  aria-label={isOwn ? '撤回消息' : '删除消息'}
                >
                  <Icon name="trash" size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ChatPage() {
  const { user } = useAuth();
  const currentUser = user as User;
  const isStaff = isStaffRole(currentUser.role);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const isMobile = useMediaQuery('(max-width: 980px)');
  const { subscribe, status: socketStatus } = useSocket();
  const { startCall, session: callSession } = useCall();
  const confirm = useConfirm();

  const [listSearch, setListSearch] = useState('');
  const [dmOpen, setDmOpen] = useState(false);
  const [groupCreateOpen, setGroupCreateOpen] = useState(false);
  const [groupPanelOpen, setGroupPanelOpen] = useState(false);
  const [openGroupPanelAfterCreate, setOpenGroupPanelAfterCreate] = useState(false);
  const [pinnedExpanded, setPinnedExpanded] = useState(false);
  const [announcementDismissed, setAnnouncementDismissed] = useState(false);
  const [lightbox, setLightbox] = useState<Attachment | null>(null);
  const [composerContent, setComposerContent] = useState('');
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<{ id: number; content: string } | null>(null);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState('');
  const [markdown, setMarkdown] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [readPositions, setReadPositions] = useState<Record<number, number>>({});
  const [visibilityTick, setVisibilityTick] = useState(0);
  const [messageWindow, setMessageWindow] = useState(150);
  const [pendingMessages, setPendingMessages] = useState<Message[]>([]);
  const optimisticSeqRef = useRef(0);

  const activeId = useMemo(() => {
    const raw = searchParams.get('c');
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }, [searchParams]);

  const activeIdRef = useRef<number | null>(activeId);
  activeIdRef.current = activeId;
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const nearBottomRef = useRef(true);
  const scrollStateRef = useRef<{ conversationId: number | null; lastId: number | null }>({
    conversationId: null,
    lastId: null,
  });
  const markReadRef = useRef<{ conversationId: number | null; messageId: number | null }>({
    conversationId: null,
    messageId: null,
  });

  const conversationsQuery = useQuery<ListResponse<Conversation>>({
    queryKey: ['conversations'],
    queryFn: () => api.get<ListResponse<Conversation>>('/conversations', { silent: true }),
    staleTime: 15 * 1000,
    refetchOnWindowFocus: true,
  });

  const conversationQuery = useQuery<ConversationDetail>({
    queryKey: ['conversation', activeId],
    queryFn: () => api.get<ConversationDetail>(`/conversations/${activeId}`, { silent: true }),
    enabled: activeId !== null,
    staleTime: 15 * 1000,
  });

  const messagesQuery = useInfiniteQuery({
    queryKey: ['messages', activeId, 'history'],
    queryFn: ({ pageParam }) =>
      api.get<ListResponse<Message>>(
        `/conversations/${activeId}/messages${queryString({ beforeId: pageParam, limit: PAGE_SIZE })}`,
        { silent: true },
      ),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (lastPage) => {
      if (lastPage.items.length < PAGE_SIZE) return undefined;
      return lastPage.items[0]?.id;
    },
    enabled: activeId !== null,
    staleTime: 0,
    refetchInterval: activeId !== null ? (socketStatus === 'open' ? 15 * 1000 : 8 * 1000) : false,
    refetchOnWindowFocus: true,
  });

  const conversations = conversationsQuery.data?.items || [];
  const filteredConversations = useMemo(() => {
    const needle = listSearch.trim().toLowerCase();
    if (!needle) return conversations;
    return conversations.filter((item) => {
      const title = (item.title || '').toLowerCase();
      const lastContent = (item.lastMessage?.content || '').toLowerCase();
      return title.includes(needle) || lastContent.includes(needle);
    });
  }, [conversations, listSearch]);

  const listConversation = activeId !== null ? conversations.find((item) => item.id === activeId) : undefined;
  const conversation = conversationQuery.data?.conversation || listConversation;
  const detail = conversationQuery.data;
  const isGroup = conversation?.kind === 'group';
  const missingConversation = conversationQuery.isError && conversationQuery.error instanceof ApiError && conversationQuery.error.status === 404;
  const groupId = detail?.group?.id ?? conversation?.groupId;
  const peer = isGroup ? undefined : detail?.participants.find((item) => item.id !== currentUser.id);
  const canModerate =
    currentUser.role === 'admin' ||
    detail?.group?.role === 'owner' ||
    detail?.group?.role === 'admin';

  const pinnedQuery = useQuery<ListResponse<Message>>({
    queryKey: ['pinned', activeId],
    queryFn: () => api.get<ListResponse<Message>>(`/conversations/${activeId}/pinned`, { silent: true }),
    enabled: activeId !== null && isGroup,
    staleTime: 10 * 1000,
  });
  const pinnedMessages = pinnedQuery.data?.items || [];
  const groupAnnouncement = detail?.group?.announcement?.trim() || '';

  useEffect(() => {
    if (!isGroup || !groupId || !groupAnnouncement) {
      setAnnouncementDismissed(false);
      return;
    }
    const key = `hearth:group-announcement:${currentUser.id}:${groupId}:${groupAnnouncement}`;
    setAnnouncementDismissed(window.localStorage.getItem(key) === '1');
  }, [isGroup, groupId, groupAnnouncement, currentUser.id]);

  useEffect(() => {
    if (openGroupPanelAfterCreate && groupId) {
      setGroupPanelOpen(true);
      setOpenGroupPanelAfterCreate(false);
    }
  }, [openGroupPanelAfterCreate, groupId]);

  async function togglePin(message: Message) {
    try {
      if (message.pinned) {
        await api.delete(`/messages/${message.id}/pin`);
        toast('已取消精华', 'success');
      } else {
        await api.post(`/messages/${message.id}/pin`);
        toast('已设为精华', 'success');
      }
      void queryClient.invalidateQueries({ queryKey: ['pinned', activeId] });
      void queryClient.invalidateQueries({ queryKey: ['messages', activeId] });
    } catch (pinError) {
      toast(pinError instanceof ApiError ? pinError.message : '精华消息更新失败，请稍后重试。', 'error');
    }
  }

  function jumpToMessage(id: number) {
    const el = document.getElementById(`message-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      toast('该消息不在当前窗口中，请向上加载更早消息。');
    }
  }

  function dismissGroupAnnouncement() {
    if (!groupId || !groupAnnouncement) return;
    const key = `hearth:group-announcement:${currentUser.id}:${groupId}:${groupAnnouncement}`;
    window.localStorage.setItem(key, '1');
    setAnnouncementDismissed(true);
  }

  const mentionCandidates = useMemo(() => {
    if (mentionQuery === null || !isGroup || !detail) return [];
    const needle = mentionQuery.toLowerCase();
    return detail.participants
      .filter((member) => member.id !== currentUser.id)
      .filter(
        (member) =>
          member.username.toLowerCase().includes(needle) ||
          (member.displayName || '').toLowerCase().includes(needle),
      )
      .slice(0, 8);
  }, [currentUser.id, detail, isGroup, mentionQuery]);
  const mentionOpen = mentionQuery !== null && mentionCandidates.length > 0;

  const messages = useMemo(() => {
    const pages = messagesQuery.data?.pages || [];
    const seen = new Set<number>();
    const list: Message[] = [];
    for (const page of [...pages].reverse()) {
      for (const message of page.items || []) {
        if (!seen.has(message.id)) {
          seen.add(message.id);
          list.push(message);
        }
      }
    }
    list.sort((a, b) => a.id - b.id);
    return list;
  }, [messagesQuery.data]);

  const displayMessages = useMemo(() => {
    if (pendingMessages.length === 0) return messages;
    return [...messages, ...pendingMessages].sort((a, b) => a.id - b.id);
  }, [messages, pendingMessages]);

  const latestMessage = messages.length > 0 ? messages[messages.length - 1] : undefined;

  // 桌面端没有指定会话时，自动打开列表中的第一个会话；移动端保持会话列表。
  useEffect(() => {
    if (activeId === null && !isMobile && conversations.length > 0) {
      navigate(`/chat?c=${conversations[0].id}`, { replace: true });
    }
  }, [activeId, isMobile, conversations, navigate]);

  // 切换会话时清理草稿、引用、编辑、附件与实时回执状态。
  useEffect(() => {
    setComposerContent('');
    setReplyTo(null);
    setEditing(null);
    setAttachments([]);
    setComposerError('');
    setMarkdown(false);
    setMentionQuery(null);
    setMentionIndex(0);
    setMessageWindow(150);
    setPendingMessages([]);
    setGroupPanelOpen(false);
    setLightbox(null);
    setReadPositions({});
    nearBottomRef.current = true;
    markReadRef.current = { conversationId: null, messageId: null };
    scrollStateRef.current = { conversationId: null, lastId: null };
  }, [activeId]);

  // 返回页面且可见时，补发当前会话的已读游标。
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') setVisibilityTick((tick) => tick + 1);
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 回到前台时立刻补拉会话与消息，不等下一次轮询或 WebSocket 重连。
  useEffect(() => {
    if (visibilityTick === 0) return;
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    void queryClient.invalidateQueries({ queryKey: ['messages', activeId, 'history'] });
    if (activeId) void queryClient.invalidateQueries({ queryKey: ['conversation', activeId] });
  }, [activeId, queryClient, visibilityTick]);

  // 标记当前查看的会话为已读。
  useEffect(() => {
    if (!activeId || !latestMessage || document.visibilityState !== 'visible') return;
    const lastRead = conversation?.lastReadMessageId ?? 0;
    if (latestMessage.id <= lastRead) return;
    if (
      markReadRef.current.conversationId === activeId &&
      markReadRef.current.messageId === latestMessage.id
    ) {
      return;
    }
    markReadRef.current = { conversationId: activeId, messageId: latestMessage.id };
    api
      .post(`/conversations/${activeId}/read`, { messageId: latestMessage.id }, { silent: true })
      .then(() => {
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['conversation', activeId] });
      })
      .catch(() => {
        if (
          markReadRef.current.conversationId === activeId &&
          markReadRef.current.messageId === latestMessage.id
        ) {
          markReadRef.current = { conversationId: null, messageId: null };
        }
      });
    // visibilityTick 触发页面重新可见时的补发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, latestMessage?.id, conversation?.lastReadMessageId, visibilityTick, queryClient]);

  // 实时记录其他成员的已读游标，用于展示在线回执。
  useEffect(() => {
    return subscribe((event) => {
      if (event.type !== 'conversation.read') return;
      const data = event.data as
        | { conversationId?: number; userId?: number; messageId?: number }
        | undefined;
      if (
        data?.conversationId !== activeIdRef.current ||
        typeof data.userId !== 'number' ||
        typeof data.messageId !== 'number'
      ) {
        return;
      }
      setReadPositions((previous) => {
        if ((previous[data.userId as number] || 0) >= (data.messageId as number)) return previous;
        return { ...previous, [data.userId as number]: data.messageId as number };
      });
    });
  }, [subscribe]);

  // 保持消息列表在底部，除非用户正在向上翻阅。
  useEffect(() => {
    const element = messageListRef.current;
    if (!element || !activeId || messages.length === 0) return;
    const last = messages[messages.length - 1];
    const previous = scrollStateRef.current;
    if (previous.conversationId !== activeId) {
      element.scrollTop = element.scrollHeight;
      nearBottomRef.current = true;
    } else if (
      previous.lastId !== last.id &&
      (nearBottomRef.current || last.sender.id === currentUser.id)
    ) {
      element.scrollTop = element.scrollHeight;
      nearBottomRef.current = true;
    }
    scrollStateRef.current = { conversationId: activeId, lastId: last.id };
  }, [messages, activeId, currentUser.id]);

  // 正在编辑的消息被撤回或删除时退出编辑状态。
  useEffect(() => {
    if (!editing) return;
    const target = messages.find((message) => message.id === editing.id);
    if (!target || target.deletedAt) {
      setEditing(null);
      setComposerContent((content) => (content === editing.content ? '' : content));
      setComposerError('');
    }
  }, [messages, editing]);

  // 引用的消息被撤回或删除时取消引用。
  useEffect(() => {
    if (!replyTo) return;
    const target = messages.find((message) => message.id === replyTo.id);
    if (target?.deletedAt) setReplyTo(null);
  }, [messages, replyTo]);

  const handleMessageScroll = () => {
    const element = messageListRef.current;
    if (!element) return;
    nearBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
  };

  async function loadOlder() {
    const element = messageListRef.current;
    const previousHeight = element?.scrollHeight || 0;
    const previousTop = element?.scrollTop || 0;
    try {
      await messagesQuery.fetchNextPage();
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const current = messageListRef.current;
          if (current) current.scrollTop = previousTop + (current.scrollHeight - previousHeight);
        });
      });
    } catch {
      /* 错误状态由 API 层提示。 */
    }
  }

  function appendMessageToCache(message: Message, conversationId: number) {
    queryClient.setQueryData<InfiniteData<ListResponse<Message>, number | undefined>>(
      ['messages', conversationId, 'history'],
      (current) => {
        if (!current) return current;
        if (current.pages.some((page) => page.items.some((item) => item.id === message.id))) return current;
        const pages = current.pages.map((page, index) =>
          index === 0 ? { ...page, items: [...page.items, message] } : page,
        );
        return { ...current, pages };
      },
    );
  }

  async function handleSend() {
    if (!activeId || sending || uploading) return;
    setComposerError('');
    if (editing) {
      if (!composerContent.trim()) {
        setComposerError('消息内容不能为空。');
        return;
      }
    } else if (!composerContent.trim() && attachments.length === 0) {
      setComposerError('请输入消息内容，或添加附件。');
      return;
    }

    const sentConversationId = activeId;
    const draft = { content: composerContent, replyTo, attachments, markdown };
    setSending(true);
    let optimisticId: number | null = null;
    if (!editing) {
      optimisticId = Number.MAX_SAFE_INTEGER - optimisticSeqRef.current;
      optimisticSeqRef.current += 1;
      const optimisticMessage: Message = {
        id: optimisticId,
        conversationId: sentConversationId,
        sender: currentUser,
        content: composerContent,
        contentType: markdown ? 'markdown' : 'text',
        replyToId: replyTo?.id,
        replyPreview: replyTo ? replyTo.content : undefined,
        attachments,
        createdAt: new Date().toISOString(),
      };
      setPendingMessages((list) => [...list, optimisticMessage]);
      setComposerContent('');
      setReplyTo(null);
      setAttachments([]);
      setMarkdown(false);
      setMentionQuery(null);
      setMentionIndex(0);
      nearBottomRef.current = true;
      window.setTimeout(() => {
        const element = messageListRef.current;
        if (element) element.scrollTop = element.scrollHeight;
      }, 60);
    }
    try {
      if (editing) {
        await api.patch<Message>(`/messages/${editing.id}`, { content: composerContent });
      } else {
        const sentMessage = await api.post<Message>(`/conversations/${activeId}/messages`, {
          content: composerContent,
          contentType: markdown ? 'markdown' : 'text',
          replyToId: replyTo?.id,
          attachmentIds: attachments.map((attachment) => attachment.id),
          clientId: createClientId(),
        });
        setPendingMessages((list) => list.filter((message) => message.id !== optimisticId));
        appendMessageToCache(sentMessage, sentConversationId);
        // 真实消息已写入缓存后无需再整体重拉当前会话。
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
        void queryClient.invalidateQueries({ queryKey: ['conversation', sentConversationId] });
      }
      if (activeIdRef.current === sentConversationId) {
        setComposerContent('');
        setReplyTo(null);
        setEditing(null);
        setAttachments([]);
        setComposerError('');
        setMarkdown(false);
        setMentionQuery(null);
        setMentionIndex(0);
        nearBottomRef.current = true;
        window.setTimeout(() => {
          const element = messageListRef.current;
          if (element) element.scrollTop = element.scrollHeight;
        }, 120);
      }
      window.setTimeout(() => composerRef.current?.focus(), 0);
    } catch (sendError) {
      if (activeIdRef.current === sentConversationId) {
        if (optimisticId !== null) {
          setPendingMessages((list) => list.filter((message) => message.id !== optimisticId));
          setComposerContent(draft.content);
          setReplyTo(draft.replyTo);
          setAttachments(draft.attachments);
          setMarkdown(draft.markdown);
        }
        setComposerError(
          sendError instanceof ApiError
            ? sendError.message
            : sendError instanceof Error
              ? sendError.message
              : '发送失败，请稍后重试。',
        );
      }
    } finally {
      setSending(false);
    }
  }

  function syncMention(value: string, caret: number) {
    if (!isGroup) {
      setMentionQuery(null);
      return;
    }
    const before = value.slice(0, caret);
    const match = before.match(/(^|\s)@([a-zA-Z0-9_.-]*)$/);
    setMentionQuery(match ? match[2] : null);
    setMentionIndex(0);
  }

  function insertMention(member: User) {
    const element = composerRef.current;
    const caret = element?.selectionStart ?? composerContent.length;
    const before = composerContent.slice(0, caret);
    const after = composerContent.slice(caret);
    const match = before.match(/(^|\s)@([a-zA-Z0-9_.-]*)$/);
    let head = before;
    if (match && match.index !== undefined) {
      head = before.slice(0, match.index) + match[1];
    }
    const next = `${head}@${member.username} ${after}`;
    const nextCaret = head.length + member.username.length + 2;
    setComposerContent(next);
    setMentionQuery(null);
    setMentionIndex(0);
    window.setTimeout(() => {
      const target = composerRef.current;
      if (target) {
        target.focus();
        target.setSelectionRange(nextCaret, nextCaret);
      }
    }, 0);
  }

  function openMentionPicker() {
    const element = composerRef.current;
    if (!isGroup) return;
    if (element) {
      const start = element.selectionStart ?? composerContent.length;
      const end = element.selectionEnd ?? start;
      const before = composerContent.slice(0, start);
      const after = composerContent.slice(end);
      const needsSpace = before.length > 0 && !/\s$/.test(before);
      const inserted = `${before}${needsSpace ? ' ' : ''}@${after}`;
      setComposerContent(inserted);
      setMentionQuery('');
      setMentionIndex(0);
      window.setTimeout(() => {
        const target = composerRef.current;
        if (target) {
          const caret = before.length + (needsSpace ? 1 : 0) + 1;
          target.focus();
          target.setSelectionRange(caret, caret);
        }
      }, 0);
    } else {
      setMentionQuery('');
    }
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    const native = event.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number };
    if (native.isComposing || native.keyCode === 229) return;
    if (mentionOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setMentionIndex((index) => (index + 1) % mentionCandidates.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setMentionIndex((index) => (index - 1 + mentionCandidates.length) % mentionCandidates.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        insertMention(mentionCandidates[Math.min(mentionIndex, mentionCandidates.length - 1)]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionQuery(null);
        return;
      }
    }
    if (event.key !== 'Enter' || event.shiftKey) return;
    event.preventDefault();
    void handleSend();
  }

  function handleReply(message: Message) {
    setEditing(null);
    setComposerError('');
    setReplyTo(message);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  }

  function handleEdit(message: Message) {
    setReplyTo(null);
    setComposerError('');
    setEditing({ id: message.id, content: message.content });
    setAttachments([]);
    setComposerContent(message.content);
    window.setTimeout(() => {
      const element = composerRef.current;
      if (element) {
        element.focus();
        element.setSelectionRange(element.value.length, element.value.length);
      }
    }, 0);
  }

  async function handleDelete(message: Message) {
    const own = message.sender.id === currentUser.id;
    const confirmed = await confirm({
      title: own ? '撤回消息' : '删除消息',
      message: own
        ? '撤回后，其他成员将看不到这条消息的内容。'
        : '删除后，所有成员都将看不到这条消息的内容。',
      confirmText: own ? '撤回' : '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.delete(`/messages/${message.id}`);
      if (editing?.id === message.id) {
        setEditing(null);
        setComposerContent('');
      }
      toast(own ? '消息已撤回' : '消息已删除', 'success');
      void queryClient.invalidateQueries({ queryKey: ['messages'] });
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
      void queryClient.invalidateQueries({ queryKey: ['conversation', activeId] });
    } catch {
      /* API 层已经提示错误。 */
    }
  }

  async function handleHideConversation(item: Conversation) {
    const confirmed = await confirm({
      title: '删除会话',
      message: '会话会从你的列表中隐藏，消息记录不会删除；对方发来新消息时会自动重新出现。',
      confirmText: '删除',
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api.post(`/conversations/${item.id}/hide`);
      toast('会话已从列表删除', 'success');
      if (activeIdRef.current === item.id) navigate('/chat');
      void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    } catch {
      /* API 层已经提示错误。 */
    }
  }

  function handleStartCall(media: 'audio' | 'video') {
    if (!activeId || !peer) {
      toast('暂时无法识别私聊对象，请稍后再试。', 'error');
      return;
    }
    void startCall({ conversationId: activeId, peer, media });
  }

  function readReceiptFor(message: Message) {
    if (message.sender.id !== currentUser.id) return '';
    if (conversation?.kind === 'dm') {
      const other = detail?.participants.find((item) => item.id !== currentUser.id);
      if (other && (readPositions[other.id] || 0) >= message.id) return '已读';
      return '已送达';
    }
    const count = Object.entries(readPositions).filter(
      ([userId, position]) => Number(userId) !== currentUser.id && position >= message.id,
    ).length;
    return count > 0 ? `已读 ${count}` : '已送达';
  }

  const resolveConversation = (conversationId: number) => {
    navigate(`/chat?c=${conversationId}`);
  };

  const activeConversationTitle = conversation?.title || peer?.displayName || '对话';

  return (
    <div className={cx('chat-page', isMobile && activeId !== null && 'is-mobile-thread')}>
      <aside className={cx('chat-list-pane', isMobile && activeId !== null && 'is-hidden')}>
        <div className="chat-list-header">
          <div>
            <h2>对话</h2>
            <p>{chatUnreadHint(conversations)}</p>
          </div>
          <div className="chat-list-actions">
            <IconButton label="发起私聊" onClick={() => setDmOpen(true)}>
              <Icon name="message" size={18} />
            </IconButton>
            {isStaff && (
              <IconButton label="创建群聊" onClick={() => setGroupCreateOpen(true)}>
                <Icon name="users" size={18} />
              </IconButton>
            )}
          </div>
        </div>

        <div className="chat-list-search">
          <Icon name="search" size={16} />
          <input
            className="input"
            value={listSearch}
            onChange={(event) => setListSearch(event.target.value)}
            placeholder="搜索会话或消息"
            aria-label="搜索会话"
          />
          {listSearch && (
            <button type="button" className="icon-btn" onClick={() => setListSearch('')} aria-label="清空搜索">
              <Icon name="close" size={14} />
            </button>
          )}
        </div>

        <div className="chat-list-scroll">
          {conversationsQuery.isLoading ? (
            <LoadingState label="正在加载会话…" />
          ) : conversationsQuery.isError ? (
            <ErrorState error={conversationsQuery.error} compact onRetry={() => void conversationsQuery.refetch()} />
          ) : conversations.length === 0 ? (
            <EmptyState
              compact
              icon="chat"
              title="还没有对话"
              description="发起私聊或创建一个群聊，开始与伙伴沟通。"
              action={
                <div className="chat-empty-actions">
                  <Button variant="primary" size="sm" icon={<Icon name="message" size={15} />} onClick={() => setDmOpen(true)}>
                    发起私聊
                  </Button>
                  {isStaff && (
                    <Button variant="secondary" size="sm" icon={<Icon name="users" size={15} />} onClick={() => setGroupCreateOpen(true)}>
                      创建群聊
                    </Button>
                  )}
                </div>
              }
            />
          ) : filteredConversations.length === 0 ? (
            <EmptyState compact icon="search" title="没有匹配的会话" description="换一个关键词试试。" />
          ) : (
            <div className="conversation-list">
              {filteredConversations.map((item) => {
                const itemTitle = item.title || '未命名会话';
                const lastMessage = item.lastMessage;
                return (
                  <div className="conversation-row" key={item.id}>
                    <button
                      type="button"
                      className={cx(
                        'conversation-item',
                        activeId === item.id && 'is-active',
                        (item.unread || 0) > 0 && 'has-unread',
                      )}
                      onClick={() => resolveConversation(item.id)}
                    >
                      <Avatar name={itemTitle} src={item.avatar} size={44} className="conversation-avatar" />
                      <span className="conversation-copy">
                        <span className="conversation-top">
                          <strong>
                            {itemTitle}
                            {item.kind === 'group' && <span className="conversation-kind">群</span>}
                          </strong>
                          {lastMessage && <small>{relativeTime(lastMessage.createdAt)}</small>}
                        </span>
                        <span className="conversation-bottom">
                          <span className="conversation-preview">{lastMessagePreview(item)}</span>
                          {(item.unread || 0) > 0 && <span className="unread-badge">{badgeText(item.unread)}</span>}
                        </span>
                      </span>
                    </button>
                    <IconButton
                      label="删除会话"
                      className="conversation-hide-btn"
                      tone="danger"
                      onClick={() => void handleHideConversation(item)}
                    >
                      <Icon name="trash" size={15} />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </aside>

      <section className={cx('chat-thread-pane', isMobile && activeId === null && 'is-hidden')}>
        {activeId === null || missingConversation || (!conversation && conversationQuery.isLoading) ? (
          <div className="chat-empty-panel">
            <EmptyState
              icon="chat"
              title={activeId === null ? '选择一个对话开始聊天' : missingConversation ? '会话已不存在' : '正在打开对话…'}
              description={
                activeId === null
                  ? '在左侧选择会话，或发起新的私聊与群聊。'
                  : missingConversation
                    ? '这个群聊可能已被解散，或者你已经不再是成员。'
                    : '正在读取会话信息，请稍候。'
              }
              action={
                activeId === null ? (
                  <div className="chat-empty-actions">
                    <Button variant="primary" size="sm" icon={<Icon name="message" size={15} />} onClick={() => setDmOpen(true)}>
                      发起私聊
                    </Button>
                    {isStaff && (
                      <Button variant="secondary" size="sm" icon={<Icon name="users" size={15} />} onClick={() => setGroupCreateOpen(true)}>
                        创建群聊
                      </Button>
                    )}
                  </div>
                ) : missingConversation ? (
                  <Button variant="primary" onClick={() => navigate('/chat', { replace: true })}>
                    返回消息列表
                  </Button>
                ) : undefined
              }
            />
          </div>
        ) : !conversation ? (
          <div className="chat-thread-state">
            {conversationQuery.isError && conversationQuery.error instanceof ApiError && conversationQuery.error.status === 404 ? (
              <EmptyState
                icon="chat"
                title="会话已不存在"
                description="这个群聊可能已被解散，或者你已经不再是成员。"
                action={
                  <Button variant="primary" onClick={() => navigate('/chat', { replace: true })}>
                    返回消息列表
                  </Button>
                }
              />
            ) : conversationQuery.isError ? (
              <ErrorState
                error={conversationQuery.error}
                onRetry={() => void conversationQuery.refetch()}
              />
            ) : (
              <LoadingState label="正在打开对话…" />
            )}
          </div>
        ) : (
          <>
            <header className="chat-thread-header">
              <div className="chat-thread-heading">
                {isMobile && (
                  <IconButton label="返回会话列表" onClick={() => navigate('/chat')} className="chat-back-btn">
                    <Icon name="arrow-left" size={19} />
                  </IconButton>
                )}
                <Avatar name={activeConversationTitle} src={conversation.avatar} size={40} square={isGroup} />
                <div className="chat-thread-title">
                  <h2>{activeConversationTitle}</h2>
                  <p>
                    {isGroup
                      ? `${detail?.participants.length ?? conversation.memberCount ?? 0} 位成员${detail?.group?.role ? ` · ${groupRoleLabels[detail.group.role] || detail.group.role}` : ''}`
                      : peer
                        ? `@${peer.username} · 私聊`
                        : '私聊'}
                  </p>
                </div>
              </div>

              <div className="chat-thread-actions">
                {!isGroup && (
                  <>
                    <IconButton
                      label="语音通话"
                      onClick={() => handleStartCall('audio')}
                      disabled={!peer || Boolean(callSession)}
                    >
                      <Icon name="phone" size={18} />
                    </IconButton>
                    <IconButton
                      label="视频通话"
                      onClick={() => handleStartCall('video')}
                      disabled={!peer || Boolean(callSession)}
                    >
                      <Icon name="video" size={19} />
                    </IconButton>
                  </>
                )}
                {isGroup && (
                  <IconButton
                    label="群聊信息"
                    onClick={() => setGroupPanelOpen(true)}
                    disabled={!groupId}
                    className="chat-group-info-btn"
                  >
                    <Icon name="users" size={19} />
                    <span className="chat-group-settings-label">群设置</span>
                  </IconButton>
                )}
              </div>
            </header>

            {isGroup && groupAnnouncement && !announcementDismissed && (
              <div className="announcement-banner group-announcement-banner" role="region" aria-label="群公告">
                <div className="announcement-banner-content">
                  <Icon name="bell" size={15} />
                  <strong>群公告</strong>
                  <span className="announcement-banner-body">{groupAnnouncement}</span>
                </div>
                <button type="button" className="announcement-banner-close" aria-label="关闭群公告横幅" onClick={dismissGroupAnnouncement}>
                  <Icon name="close" size={14} />
                </button>
              </div>
            )}

            {isGroup && pinnedMessages.length > 0 && (
              <div className="pinned-messages-bar" role="region" aria-label="精华消息">
                <div className="pinned-messages-head">
                  <span><Icon name="pin" size={14} /> 精华消息 <span className="count-chip">{pinnedMessages.length}</span></span>
                  <button type="button" className="pinned-messages-toggle" onClick={() => setPinnedExpanded((value) => !value)}>
                    {pinnedExpanded ? '收起' : '展开'}
                  </button>
                </div>
                <div className="pinned-messages-list">
                  {(pinnedExpanded ? pinnedMessages : pinnedMessages.slice(0, 1)).map((pinned) => (
                    <button type="button" className="pinned-message-item" key={pinned.id} onClick={() => jumpToMessage(pinned.id)}>
                      <strong>{pinned.sender.displayName || pinned.sender.username}</strong>
                      <span>{pinned.content || '[附件]'}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div
              className="message-list"
              ref={messageListRef}
              onScroll={handleMessageScroll}
            >
              {messagesQuery.isLoading ? (
                <LoadingState label="正在加载消息…" />
              ) : messagesQuery.isError ? (
                <ErrorState
                  error={messagesQuery.error}
                  message="消息加载失败，请检查网络后重试。"
                  onRetry={() => void messagesQuery.refetch()}
                />
              ) : (
                <>
                  {messagesQuery.hasNextPage && (
                    <div className="load-older-wrap">
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={messagesQuery.isFetchingNextPage}
                        onClick={() => void loadOlder()}
                      >
                        {messagesQuery.isFetchingNextPage ? '正在加载…' : '加载更早消息'}
                      </Button>
                    </div>
                  )}
                  {messages.length > messageWindow && (
                    <div className="load-older-wrap">
                      <Button variant="ghost" size="sm" onClick={() => setMessageWindow((count) => count + 150)}>
                        显示更早的已加载消息（还有 {messages.length - messageWindow} 条）
                      </Button>
                    </div>
                  )}
                  {messages.length === 0 && pendingMessages.length === 0 ? (
                    <div className="chat-messages-empty">
                      <EmptyState
                        compact
                        icon={isGroup ? 'users' : 'chat'}
                        title="还没有消息"
                        description="发送第一条消息，开始这段对话吧。"
                      />
                    </div>
                  ) : (
                    renderMessageList()
                  )}
                </>
              )}
            </div>

            <div className="chat-composer">
              {editing ? (
                <div className="composer-banner is-edit">
                  <span>
                    <Icon name="edit" size={14} />
                    正在编辑消息
                  </span>
                  <button
                    type="button"
                    className="composer-banner-close"
                    onClick={() => {
                      setEditing(null);
                      setComposerContent('');
                      setComposerError('');
                    }}
                    disabled={sending}
                    aria-label="取消编辑"
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ) : replyTo ? (
                <div className="composer-banner">
                  <span className="composer-reply-text">
                    <Icon name="reply" size={14} />
                    回复 {replyTo.sender.displayName || replyTo.sender.username}：
                    {extractReplyPreviewText(replyTo.replyPreview) || (replyTo.content ? replyTo.content : '原消息')}
                  </span>
                  <button
                    type="button"
                    className="composer-banner-close"
                    onClick={() => setReplyTo(null)}
                    disabled={sending}
                    aria-label="取消回复"
                  >
                    <Icon name="close" size={14} />
                  </button>
                </div>
              ) : null}

              {composerError && (
                <div className="composer-error" role="alert">
                  <Icon name="alert" size={15} />
                  <span>{composerError}</span>
                </div>
              )}

              {mentionOpen && (
                <div className="mention-picker" role="listbox" aria-label="提及成员">
                  {mentionCandidates.map((member, index) => (
                    <button
                      key={member.id}
                      type="button"
                      role="option"
                      aria-selected={index === Math.min(mentionIndex, mentionCandidates.length - 1)}
                      className={cx('mention-option', index === Math.min(mentionIndex, mentionCandidates.length - 1) && 'is-active')}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setMentionIndex(index)}
                      onClick={() => insertMention(member)}
                    >
                      <Avatar name={member.displayName || member.username} src={member.avatar} size={26} />
                      <span className="mention-option-name">{member.displayName || member.username}</span>
                      <span className="mention-option-handle">@{member.username}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="composer-input-row">
                <textarea
                  ref={composerRef}
                  className="composer-input"
                  value={composerContent}
                  onChange={(event) => {
                    const value = event.target.value;
                    setComposerContent(value);
                    syncMention(value, event.target.selectionStart ?? value.length);
                  }}
                  onKeyDown={handleComposerKeyDown}
                  onBlur={() => setMentionQuery(null)}
                  placeholder={editing ? '编辑消息内容…' : '输入消息，Enter 发送，Shift+Enter 换行'}
                  rows={1}
                  maxLength={20000}
                  disabled={sending}
                  aria-label="消息内容"
                />
                <Button
                  variant="primary"
                  size="md"
                  className="composer-send"
                  loading={sending}
                  disabled={uploading || (!composerContent.trim() && attachments.length === 0)}
                  icon={<Icon name="send" size={16} />}
                  onClick={() => void handleSend()}
                >
                  发送
                </Button>
              </div>

              <div className="composer-toolbar">
                {!editing && (
                  <AttachmentPicker
                    key={activeId}
                    attachments={attachments}
                    onChange={setAttachments}
                    onUploadingChange={setUploading}
                    disabled={sending}
                    compact
                    label="添加附件"
                    hint="单个文件不超过 50MB"
                  />
                )}
                <div className="composer-toolbar-right">
                  {!editing && isGroup && (
                    <button
                      type="button"
                      className={cx('composer-format-toggle', mentionOpen && 'is-active')}
                      onClick={openMentionPicker}
                      disabled={sending}
                      title="提及群成员"
                      aria-label="提及群成员"
                    >
                      <Icon name="at" size={15} />
                      @
                    </button>
                  )}
                  {!editing && (
                    <button
                      type="button"
                      className={cx('composer-format-toggle', markdown && 'is-active')}
                      onClick={() => setMarkdown((current) => !current)}
                      disabled={sending}
                      title="切换为 Markdown 格式发送"
                      aria-pressed={markdown}
                    >
                      <Icon name="code" size={15} />
                      Markdown
                    </button>
                  )}
                  {editing && <span className="composer-format-note">保留原消息格式</span>}
                  <span className="composer-hint">Enter 发送 · Shift+Enter 换行</span>
                </div>
              </div>
            </div>
          </>
        )}
      </section>

      <DmModal open={dmOpen} onClose={() => setDmOpen(false)} />
      <GroupCreateModal
        open={groupCreateOpen}
        onClose={() => setGroupCreateOpen(false)}
        onCreated={() => setOpenGroupPanelAfterCreate(true)}
      />
      {groupId && (
        <GroupPanel
          open={groupPanelOpen}
          groupId={groupId}
          currentUser={currentUser}
          onClose={() => setGroupPanelOpen(false)}
          onExited={() => navigate('/chat')}
        />
      )}
      <ImageLightbox image={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );

  function renderMessageList() {
    let previousDay = '';
    const visibleMessages =
      displayMessages.length > messageWindow
        ? displayMessages.slice(displayMessages.length - messageWindow)
        : displayMessages;
    return (
      <div className="message-list-inner">
        {visibleMessages.map((message, index) => {
          const day = dayLabel(message.createdAt);
          const showDay = day !== previousDay;
          previousDay = day;
          const previous = index > 0 ? visibleMessages[index - 1] : undefined;
          return (
            <Fragment key={message.id}>
              {showDay && (
                <div className="day-divider">
                  <span>{day}</span>
                </div>
              )}
              <MessageItem
                message={message}
                previous={previous}
                isOwn={message.sender.id === currentUser.id}
                isGroup={Boolean(isGroup)}
                canModerate={Boolean(canModerate)}
                readReceipt={readReceiptFor(message)}
                onReply={handleReply}
                onEdit={handleEdit}
                onDelete={(target) => void handleDelete(target)}
                onPin={(target) => void togglePin(target)}
                onImage={setLightbox}
              />
            </Fragment>
          );
        })}
      </div>
    );
  }
}

function chatUnreadHint(conversations: Conversation[]) {
  const total = conversations.reduce((sum, item) => sum + (item.unread || 0), 0);
  return total > 0 ? `${total} 条未读消息` : '所有消息都已读完';
}
