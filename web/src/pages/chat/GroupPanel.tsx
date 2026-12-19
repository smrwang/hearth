import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GroupDetail, GroupJoinRequest, GroupMember, ListResponse, User } from '../../types';
import { api, ApiError } from '../../lib/api';
import { cx, groupRoleLabels } from '../../lib/format';
import { toast } from '../../lib/toast';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { Drawer } from '../../components/Drawer';
import { FormField, Switch } from '../../components/FormField';
import { Icon } from '../../components/Icon';
import { Modal } from '../../components/Modal';
import { ErrorState, LoadingState } from '../../components/States';
import { UserSearch } from '../../components/UserSearch';
import { useConfirm } from '../../components/ConfirmProvider';


function GroupJoinRequests({ groupId, onChanged }: { groupId: number; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [busyId, setBusyId] = useState<number | null>(null);
  const requestsQuery = useQuery<ListResponse<GroupJoinRequest>>({
    queryKey: ['group', 'join-requests', groupId],
    queryFn: () => api.get<ListResponse<GroupJoinRequest>>(`/groups/${groupId}/join-requests`, { silent: true }),
    staleTime: 5 * 1000,
  });
  const requests = requestsQuery.data?.items || [];

  async function resolve(request: GroupJoinRequest, approve: boolean) {
    const name = request.user.displayName || request.user.username;
    const ok = await confirm({
      title: approve ? '批准入群申请' : '拒绝入群申请',
      message: approve ? `确认批准 ${name} 加入群聊？` : `确认拒绝 ${name} 的入群申请？`,
      confirmText: approve ? '批准' : '拒绝',
      danger: !approve,
    });
    if (!ok) return;
    setBusyId(request.userId);
    try {
      await api.post(`/groups/${groupId}/join-requests/${request.userId}/${approve ? 'approve' : 'reject'}`);
      toast(approve ? '已批准入群申请' : '已拒绝入群申请', 'success');
      void queryClient.invalidateQueries({ queryKey: ['group', 'join-requests', groupId] });
      onChanged();
    } catch (error) {
      toast(error instanceof ApiError ? error.message : '处理申请失败，请稍后重试。', 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="group-section group-join-requests">
      <div className="section-heading">
        <h3>
          入群申请 <span className="count-chip">{requests.length}</span>
        </h3>
      </div>
      {requests.length === 0 ? (
        <p className="muted-text">暂时没有待审批的入群申请。</p>
      ) : (
        <ul className="group-join-list">
          {requests.map((request) => (
            <li key={request.userId} className="group-join-row">
              <div className="group-member-main">
                <Avatar name={request.user.displayName || request.user.username} src={request.user.avatar} size={34} />
                <div className="group-member-copy">
                  <strong>{request.user.displayName || request.user.username}</strong>
                  <span>@{request.user.username}</span>
                </div>
              </div>
              <div className="group-member-actions">
                <Button variant="secondary" size="sm" loading={busyId === request.userId} onClick={() => void resolve(request, true)}>
                  批准
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger"
                  disabled={busyId === request.userId}
                  onClick={() => void resolve(request, false)}
                >
                  拒绝
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface GroupPanelProps {
  open: boolean;
  onClose: () => void;
  groupId?: number;
  currentUser: User;
  onExited: () => void;
}

export function GroupPanel({ open, onClose, groupId, currentUser, onExited }: GroupPanelProps) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [description, setDescription] = useState('');
  const [discoverable, setDiscoverable] = useState(true);
  const [joinPolicy, setJoinPolicy] = useState<'open' | 'approval' | 'closed'>('approval');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [updatingSetting, setUpdatingSetting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState('');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const [busyMemberId, setBusyMemberId] = useState<number | null>(null);

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<GroupDetail>({
    queryKey: ['group', groupId],
    queryFn: () => api.get<GroupDetail>(`/groups/${groupId}`, { silent: true }),
    enabled: open && typeof groupId === 'number',
    staleTime: 10 * 1000,
  });

  useEffect(() => {
    if (open) {
      setEditOpen(false);
      setAddOpen(false);
      setEditError('');
      setAddError('');
    }
  }, [open, groupId]);

  useEffect(() => {
    if (!open) return;
    setEditOpen(false);
    setAddOpen(false);
  }, [open]);

  const filteredMembers = useMemo(() => {
    const needle = memberSearch.trim().toLowerCase();
    const source = data?.members || [];
    if (!needle) return source;
    return source.filter((member) => {
      const name = (member.user.displayName || '').toLowerCase();
      const username = (member.user.username || '').toLowerCase();
      return name.includes(needle) || username.includes(needle);
    });
  }, [data?.members, memberSearch]);

  if (!data) {
    return (
      <Drawer open={open} onClose={onClose} title="群聊信息" width={500}>
        {isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : isLoading ? (
          <LoadingState label="正在读取群聊信息…" />
        ) : (
          <ErrorState message="群聊信息暂不可用。" />
        )}
      </Drawer>
    );
  }

  const { group, members } = data;
  const role = group.role;
  const isOwner = role === 'owner';
  const canManage = role === 'owner' || role === 'admin';

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['group', groupId] });
    void queryClient.invalidateQueries({ queryKey: ['conversation'] });
    void queryClient.invalidateQueries({ queryKey: ['conversations'] });
    void queryClient.invalidateQueries({ queryKey: ['groups'] });
  };

  function openEdit() {
    setName(group.name);
    setAnnouncement(group.announcement || '');
    setDescription(group.description || '');
    setDiscoverable(group.discoverable !== false);
    setJoinPolicy((group.joinPolicy as 'open' | 'approval' | 'closed') || 'approval');
    setWelcomeMessage(group.welcomeMessage || '');
    setEditError('');
    setEditOpen(true);
  }

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setEditError('请输入群聊名称。');
      return;
    }
    setSaving(true);
    setEditError('');
    try {
      await api.patch(`/groups/${groupId}`, { name: name.trim(), announcement: announcement.trim(), description: description.trim(), discoverable, joinPolicy, welcomeMessage: welcomeMessage.trim() });
      toast('群聊资料已更新', 'success');
      setEditOpen(false);
      invalidate();
    } catch (saveError) {
      setEditError(saveError instanceof ApiError ? saveError.message : '保存失败，请稍后重试。');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddMember(user: User) {
    setAddBusy(true);
    setAddError('');
    try {
      await api.post(`/groups/${groupId}/members`, { userId: user.id });
      toast(`已将 ${user.displayName || user.username} 加入群聊`, 'success');
      setAddOpen(false);
      invalidate();
    } catch (addMemberError) {
      setAddError(addMemberError instanceof ApiError ? addMemberError.message : '添加成员失败，请稍后重试。');
    } finally {
      setAddBusy(false);
    }
  }

  async function changeRole(member: GroupMember, nextRole: 'admin' | 'member' | 'owner') {
    const displayName = member.user.displayName || member.user.username;
    const action =
      nextRole === 'admin' ? '设为管理员' : nextRole === 'owner' ? '转让群主' : '撤销管理员';
    const ok = await confirm({
      title: action,
      message:
        nextRole === 'owner'
          ? `确认将群主转让给 ${displayName}？转让后你将成为管理员。`
          : `确认将 ${displayName} ${action}？`,
      confirmText: '确认',
      danger: nextRole === 'member',
    });
    if (!ok) return;
    setBusyMemberId(member.user.id);
    try {
      await api.patch(`/groups/${groupId}/members/${member.user.id}`, { role: nextRole });
      toast(nextRole === 'owner' ? '已转让群主' : nextRole === 'admin' ? '已设为管理员' : '已撤销管理员', 'success');
      invalidate();
    } catch (roleError) {
      toast(roleError instanceof ApiError ? roleError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function removeMember(member: GroupMember, ban = false) {
    const displayName = member.user.displayName || member.user.username;
    const ok = await confirm({
      title: ban ? '移出并禁止再次加入' : '移出群聊',
      message: ban ? `确认将 ${displayName} 移出并禁止其再次加入？` : `确认将 ${displayName} 移出这个群聊？`,
      confirmText: ban ? '移出并禁止' : '移出',
      danger: true,
    });
    if (!ok) return;
    setBusyMemberId(member.user.id);
    try {
      await api.delete(`/groups/${groupId}/members/${member.user.id}${ban ? '?ban=1' : ''}`);
      toast(ban ? '已移出并加入黑名单' : '已移出群聊', 'success');
      invalidate();
    } catch (removeError) {
      toast(removeError instanceof ApiError ? removeError.message : '操作失败，请稍后重试。', 'error');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function updateGroupSetting(patch: Record<string, unknown>) {
    if (updatingSetting) return;
    setUpdatingSetting(true);
    try {
      await api.patch(`/groups/${groupId}`, patch);
      toast('群设置已更新', 'success');
      invalidate();
    } catch (settingError) {
      toast(settingError instanceof ApiError ? settingError.message : '群设置更新失败，请稍后重试。', 'error');
    } finally {
      setUpdatingSetting(false);
    }
  }

  async function muteMember(member: GroupMember, minutes: number) {
    if (!Number.isInteger(minutes) || minutes < 1) {
      toast('请输入大于 0 的整数分钟数', 'error');
      return;
    }
    setBusyMemberId(member.user.id);
    try {
      await api.post(`/groups/${groupId}/members/${member.user.id}/mute`, { minutes });
      toast('已设置禁言', 'success');
      invalidate();
    } catch (muteError) {
      toast(muteError instanceof ApiError ? muteError.message : '禁言失败，请稍后重试。', 'error');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function unmuteMember(member: GroupMember) {
    setBusyMemberId(member.user.id);
    try {
      await api.delete(`/groups/${groupId}/members/${member.user.id}/mute`);
      toast('已解除禁言', 'success');
      invalidate();
    } catch (muteError) {
      toast(muteError instanceof ApiError ? muteError.message : '解除禁言失败，请稍后重试。', 'error');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function leaveGroup() {
    const ok = await confirm({
      title: '退出群聊',
      message: '确认退出这个群聊？退出后将不再接收群消息。',
      confirmText: '退出',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/groups/${groupId}/members/${currentUser.id}`);
      invalidate();
      onClose();
      onExited();
    } catch (leaveError) {
      toast(leaveError instanceof ApiError ? leaveError.message : '退出群聊失败，请稍后重试。', 'error');
    }
  }

  async function dissolveGroup() {
    const ok = await confirm({
      title: '解散群聊',
      message: '解散后所有成员都将无法再访问这个群聊及其消息，此操作不可撤销。',
      confirmText: '确认解散',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/groups/${groupId}`);
      invalidate();
      toast('群聊已解散', 'success');
      onClose();
      onExited();
    } catch (dissolveError) {
      toast(dissolveError instanceof ApiError ? dissolveError.message : '解散群聊失败，请稍后重试。', 'error');
    }
  }

  const footer = (
    <div className="group-footer-actions">
      {isOwner ? (
        <Button variant="danger" icon={<Icon name="trash" size={16} />} onClick={() => void dissolveGroup()}>
          解散群聊
        </Button>
      ) : (
        <Button variant="secondary" icon={<Icon name="logout" size={16} />} onClick={() => void leaveGroup()}>
          退出群聊
        </Button>
      )}
      <Button variant="ghost" onClick={onClose}>
        关闭
      </Button>
    </div>
  );

  return (
    <>
      <Drawer open={open} onClose={onClose} title="群聊信息" width={520} footer={footer}>
        <section className="group-profile">
          <Avatar name={group.name} size={58} square />
          <div className="group-profile-copy">
            <h3>{group.name}</h3>
            <p>
              {group.memberCount ?? members.length} 位成员
              <span className={cx('tag', `tag-role-${role}`)}>{groupRoleLabels[role] || role}</span>
            </p>
          </div>
          {canManage && (
            <Button variant="secondary" size="sm" icon={<Icon name="edit" size={15} />} onClick={openEdit}>
              编辑资料
            </Button>
          )}
        </section>

        {canManage && (
          <section className="group-section group-settings-inline">
            <div className="section-heading">
              <h3>群设置</h3>
            </div>
            <FormField label="加入方式" htmlFor="group-inline-join-policy" hint="修改后立即生效。">
              <select
                id="group-inline-join-policy"
                className="select"
                value={group.joinPolicy || 'approval'}
                onChange={(event) => void updateGroupSetting({ joinPolicy: event.target.value })}
                disabled={updatingSetting}
              >
                <option value="open">所有人可直接加入</option>
                <option value="approval">需要管理员审批</option>
                <option value="closed">仅限邀请（不可加入）</option>
              </select>
            </FormField>
            <Switch
              checked={group.discoverable !== false}
              onChange={(checked) => void updateGroupSetting({ discoverable: checked })}
              label="群目录可见性"
              description="关闭后不出现在群目录。"
              disabled={updatingSetting}
            />
            <Switch
              checked={Boolean(group.allMuted)}
              onChange={(checked) => void updateGroupSetting({ allMuted: checked })}
              label="全员禁言"
              description="开启后仅群主与管理员可以发言。"
              disabled={updatingSetting}
            />
          </section>
        )}

        <section className="group-section">
          <div className="section-heading">
            <h3>群公告</h3>
          </div>
          {group.announcement?.trim() ? (
            <p className="group-announcement">{group.announcement}</p>
          ) : (
            <p className="muted-text">还没有群公告。</p>
          )}
        </section>

        {canManage && <GroupJoinRequests groupId={groupId as number} onChanged={invalidate} />}

        <section className="group-section">
          <div className="section-heading">
            <h3>
              群成员 <span className="count-chip">{members.length}</span>
            </h3>
            {canManage && (
              <Button
                variant="secondary"
                size="sm"
                icon={<Icon name="plus" size={15} />}
                onClick={() => {
                  setAddError('');
                  setAddOpen(true);
                }}
              >
                添加成员
              </Button>
            )}
          </div>

          <div className="group-member-search">
            <Icon name="search" size={15} />
            <input
              className="input"
              value={memberSearch}
              onChange={(event) => setMemberSearch(event.target.value)}
              placeholder="搜索群成员"
              aria-label="搜索群成员"
            />
          </div>
          <ul className="group-member-list">
            {filteredMembers.map((member) => {
              const memberName = member.user.displayName || member.user.username;
              const memberRole = member.role;
              const isSelf = member.user.id === currentUser.id;
              const busy = busyMemberId === member.user.id;
              const canRemove = canManage && memberRole !== 'owner' && !isSelf;
              const canMute = canManage && memberRole !== 'owner' && !isSelf && !(role === 'admin' && memberRole === 'admin');
              const canPromote = isOwner && memberRole === 'member' && !isSelf;
              const canDemote = isOwner && memberRole === 'admin' && !isSelf;
              const canTransfer = isOwner && memberRole !== 'owner' && !isSelf;
              return (
                <li className="group-member-row" key={member.user.id}>
                  <div className="group-member-main">
                    <Avatar name={memberName} src={member.user.avatar} size={36} />
                    <div className="group-member-copy">
                      <strong>
                        {memberName}
                        {isSelf && <span className="self-mark">我</span>}
                      </strong>
                      <span>
                        @{member.user.username}
                        {member.user.kind === 'agent' ? ' · Agent' : ''}
                      </span>
                    </div>
                    <span className={cx('tag', `tag-role-${memberRole}`)}>
                      {memberRole === 'owner' && <Icon name="crown" size={12} />}
                      {groupRoleLabels[memberRole] || memberRole}
                    </span>
                    {member.mutedUntil && new Date(member.mutedUntil).getTime() > Date.now() && (
                      <span className="tag tag-muted">已禁言</span>
                    )}
                  </div>
                  {(canPromote || canDemote || canTransfer || canRemove || canMute) && (
                    <div className="group-member-actions">
                      {canPromote && (
                        <Button variant="ghost" size="sm" disabled={busy} icon={<Icon name="shield" size={14} />} onClick={() => void changeRole(member, 'admin')}>
                          设为管理员
                        </Button>
                      )}
                      {canDemote && (
                        <Button variant="ghost" size="sm" disabled={busy} icon={<Icon name="shield" size={14} />} onClick={() => void changeRole(member, 'member')}>
                          撤销管理员
                        </Button>
                      )}
                      {canTransfer && (
                        <Button variant="ghost" size="sm" disabled={busy} icon={<Icon name="crown" size={14} />} onClick={() => void changeRole(member, 'owner')}>
                          转让群主
                        </Button>
                      )}
                      {canMute && (
                        <details className="member-manage-menu">
                          <summary className="btn btn-ghost btn-sm">禁言</summary>
                          <div className="member-manage-popover">
                            <button type="button" onClick={() => void muteMember(member, 10)}>10 分钟</button>
                            <button type="button" onClick={() => void muteMember(member, 60)}>1 小时</button>
                            <button type="button" onClick={() => void muteMember(member, 1440)}>1 天</button>
                            <button
                              type="button"
                              onClick={() => {
                                const raw = window.prompt('禁言时长（分钟）', '60');
                                if (raw !== null) void muteMember(member, Number(raw));
                              }}
                            >
                              自定义时长
                            </button>
                            {member.mutedUntil && new Date(member.mutedUntil).getTime() > Date.now() && (
                              <button type="button" onClick={() => void unmuteMember(member)}>解除禁言</button>
                            )}
                          </div>
                        </details>
                      )}
                      {canRemove && (
                        <>
                          <Button variant="ghost" size="sm" disabled={busy} className="text-danger" icon={<Icon name="trash" size={14} />} onClick={() => void removeMember(member)}>
                            移出
                          </Button>
                          <Button variant="ghost" size="sm" disabled={busy} className="text-danger" onClick={() => void removeMember(member, true)}>
                            移出并禁止
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </Drawer>

      <Modal
        open={editOpen}
        onClose={() => {
          if (!saving) setEditOpen(false);
        }}
        title="编辑群聊资料"
        size="sm"
        footer={
          <>
            <Button variant="ghost" disabled={saving} onClick={() => setEditOpen(false)}>
              取消
            </Button>
            <Button variant="primary" type="submit" form="group-edit-form" loading={saving}>
              保存修改
            </Button>
          </>
        }
      >
        <form id="group-edit-form" className="form-stack" onSubmit={handleSave} noValidate>
          {editError && (
            <div className="form-error-banner" role="alert">
              <Icon name="alert" size={17} />
              <span>{editError}</span>
            </div>
          )}
          <FormField label="群聊名称" htmlFor="group-edit-name" required>
            <input
              id="group-edit-name"
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={64}
              disabled={saving}
              autoFocus
            />
          </FormField>
          <FormField label="群公告" htmlFor="group-edit-announcement" hint="所有群成员都可以看到群公告，最多 2000 字。">
            <textarea
              id="group-edit-announcement"
              className="textarea"
              rows={5}
              value={announcement}
              onChange={(event) => setAnnouncement(event.target.value)}
              maxLength={2000}
              placeholder="写下群规、近期目标或重要通知…"
              disabled={saving}
            />
          </FormField>
          <FormField label="群简介" htmlFor="group-edit-description" hint="显示在群目录卡片上，最多 1000 字。">
            <textarea
              id="group-edit-description"
              className="textarea"
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={1000}
              placeholder="介绍一下这个群聊…"
              disabled={saving}
            />
          </FormField>
          <FormField label="入群欢迎语" htmlFor="group-edit-welcome" hint="新成员加入后由系统发送，留空则不发送。">
            <textarea
              id="group-edit-welcome"
              className="textarea"
              rows={3}
              value={welcomeMessage}
              onChange={(event) => setWelcomeMessage(event.target.value)}
              maxLength={2000}
              placeholder="欢迎加入本群！"
              disabled={saving}
            />
          </FormField>
          <FormField label="加入方式" htmlFor="group-edit-join-policy" hint="仅群主与群管理员可以修改。">
            <select
              id="group-edit-join-policy"
              className="select"
              value={joinPolicy}
              onChange={(event) => setJoinPolicy(event.target.value as 'open' | 'approval' | 'closed')}
              disabled={saving}
            >
              <option value="open">所有人可直接加入</option>
              <option value="approval">需要群主或管理员审批</option>
              <option value="closed">仅限邀请（不可加入）</option>
            </select>
          </FormField>
          <Switch
            checked={discoverable}
            onChange={setDiscoverable}
            label="在群目录中展示"
            description="关闭后不出现在群目录；成员仍可通过邀请或已有会话进入。"
            disabled={saving}
          />
        </form>
      </Modal>

      <Modal
        open={addOpen}
        onClose={() => {
          if (!addBusy) setAddOpen(false);
        }}
        title="添加群成员"
        size="sm"
        footer={
          <Button variant="ghost" onClick={() => setAddOpen(false)} disabled={addBusy}>
            关闭
          </Button>
        }
      >
        {addError && (
          <div className="form-error-banner" role="alert">
            <Icon name="alert" size={17} />
            <span>{addError}</span>
          </div>
        )}
        <UserSearch
          onPick={(user) => void handleAddMember(user)}
          excludeIds={members.map((member) => member.user.id)}
          actionLabel="添加"
          busy={addBusy}
          emptyHint="搜索要邀请进群的用户。"
          autoFocus
        />
      </Modal>
    </>
  );
}
