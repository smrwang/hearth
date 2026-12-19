import { useDeferredValue, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Group, ListResponse } from '../types';
import { api, ApiError, queryString } from '../lib/api';
import { toast } from '../lib/toast';
import { isStaffRole } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { Avatar } from '../components/Avatar';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { EmptyState, ErrorState, LoadingState } from '../components/States';
import { GroupCreateModal } from './chat/NewChatModals';

const JOIN_POLICY_LABELS: Record<string, string> = {
  open: '直接加入',
  approval: '申请审批',
  closed: '仅限邀请',
};

export function GroupDirectoryPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isStaff = isStaffRole(user?.role);
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const [joiningId, setJoiningId] = useState<number | null>(null);

  const groupsQuery = useQuery<ListResponse<Group>>({
    queryKey: ['groups', 'discover', deferredSearch],
    queryFn: () =>
      api.get<ListResponse<Group>>(
        `/groups/discover${queryString({ search: deferredSearch || undefined })}`,
        { silent: true },
      ),
    staleTime: 15 * 1000,
  });
  const groups = groupsQuery.data?.items || [];

  async function joinGroup(group: Group) {
    setJoiningId(group.id);
    try {
      const result = await api.post<{ status: 'joined' | 'pending'; conversationId?: number }>(`/groups/${group.id}/join`);
      if (result.status === 'joined') {
        toast('已加入群聊', 'success');
        void queryClient.invalidateQueries({ queryKey: ['groups'] });
        void queryClient.invalidateQueries({ queryKey: ['conversations'] });
        if (result.conversationId) navigate(`/chat?c=${result.conversationId}`);
      } else {
        toast('入群申请已提交，等待群主或管理员审批', 'success');
        void queryClient.invalidateQueries({ queryKey: ['groups', 'discover'] });
      }
    } catch (error) {
      toast(error instanceof ApiError ? error.message : '申请入群失败，请稍后重试。', 'error');
    } finally {
      setJoiningId(null);
    }
  }

  return (
    <div className="page group-directory-page">
      <div className="page-heading">
        <div>
          <h1>群目录</h1>
          <p>发现公开群聊，按加入方式直接加入或提交入群申请。</p>
        </div>
        <div className="admin-search-box group-directory-search">
          <Icon name="search" size={15} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索群名称或简介"
            aria-label="搜索群目录"
            className="input input-with-icon"
          />
        </div>
      </div>

      {groupsQuery.isLoading ? (
        <LoadingState label="正在加载群目录…" />
      ) : groupsQuery.isError ? (
        <ErrorState error={groupsQuery.error} onRetry={() => void groupsQuery.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon="globe"
          title={search.trim() ? '没有匹配的群' : '群目录还是空的'}
          description={
            search.trim()
              ? '换一个关键词试试。'
              : isStaff
                ? '创建第一个群，并在群设置中配置加入方式与目录可见性。'
                : '你的账号暂无建群权限，如需创建群聊请联系管理员为你开通。'
          }
          action={
            !search.trim() && isStaff ? (
              <Button variant="primary" icon={<Icon name="plus" size={16} />} onClick={() => setCreateOpen(true)}>
                创建第一个群
              </Button>
            ) : undefined
          }
        />
      ) : (
        <section className="group-directory-grid">
          {groups.map((group) => {
            const joined = Boolean(group.joined);
            const pending = Boolean(group.pending);
            const policy = group.joinPolicy || 'approval';
            const busy = joiningId === group.id;
            return (
              <article className="panel group-directory-card" key={group.id}>
                <div className="group-directory-head">
                  <Avatar name={group.name} src={group.avatar} size={46} square />
                  <div className="group-directory-title">
                    <h2>{group.name}</h2>
                    <span>{group.memberCount} 位成员</span>
                  </div>
                  <span className={`tag join-policy-${policy}`}>{JOIN_POLICY_LABELS[policy] || policy}</span>
                </div>
                <p className="group-directory-description">{group.description?.trim() || '这个群还没有填写简介。'}</p>
                <div className="group-directory-actions">
                  {joined ? (
                    <Button variant="secondary" size="sm" onClick={() => navigate(`/chat?c=${group.conversationId}`)}>
                      进入群聊
                    </Button>
                  ) : pending ? (
                    <Button variant="ghost" size="sm" disabled>
                      待审批
                    </Button>
                  ) : policy === 'closed' ? (
                    <Button variant="ghost" size="sm" disabled>
                      仅限邀请
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      loading={busy}
                      onClick={() => void joinGroup(group)}
                    >
                      {policy === 'open' ? '加入群聊' : '申请加入'}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
      <GroupCreateModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}
