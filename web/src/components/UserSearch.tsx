import { useDeferredValue, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ListResponse, User } from '../types';
import { api, queryString } from '../lib/api';
import { Avatar } from './Avatar';
import { Button } from './Button';
import { EmptyState, ErrorState, LoadingState } from './States';
import { Icon } from './Icon';

interface UserSearchProps {
  onPick: (user: User) => void;
  excludeIds?: number[];
  actionLabel?: string;
  busy?: boolean;
  emptyHint?: string;
  autoFocus?: boolean;
}

export function UserSearch({
  onPick,
  excludeIds = [],
  actionLabel = '选择',
  busy = false,
  emptyHint = '输入用户名或显示名称开始搜索',
  autoFocus = false,
}: UserSearchProps) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query.trim());
  const excluded = new Set(excludeIds);

  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<ListResponse<User>>({
    queryKey: ['users', 'search', deferredQuery],
    queryFn: () => api.get<ListResponse<User>>(`/users${queryString({ q: deferredQuery })}`, { silent: true }),
    enabled: deferredQuery.length > 0,
    staleTime: 30 * 1000,
    retry: 1,
  });

  const results = (data?.items || []).filter(
    (item) => item.kind !== 'system' && !excluded.has(item.id),
  );

  return (
    <div className="user-search">
      <div className="user-search-box">
        <Icon name="search" size={17} />
        <input
          className="input user-search-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索用户名或显示名称"
          autoFocus={autoFocus}
          autoComplete="off"
          aria-label="搜索用户"
        />
        {query && (
          <button type="button" className="icon-btn" onClick={() => setQuery('')} aria-label="清空搜索">
            <Icon name="close" size={15} />
          </button>
        )}
      </div>

      {!deferredQuery ? (
        <p className="user-search-hint">{emptyHint}</p>
      ) : isError ? (
        <ErrorState error={error} compact onRetry={() => void refetch()} />
      ) : isLoading ? (
        <LoadingState compact label="正在搜索…" />
      ) : results.length === 0 ? (
        <EmptyState compact icon="users" title="没有找到可选择的用户" description="换一个关键词试试。" />
      ) : (
        <ul className="user-result-list">
          {results.map((item) => (
            <li key={item.id}>
              <div className="user-result">
                <Avatar name={item.displayName || item.username} src={item.avatar} size={38} />
                <div className="user-result-copy">
                  <strong>
                    {item.displayName || item.username}
                    {item.kind === 'agent' && <span className="tag tag-agent">Agent</span>}
                  </strong>
                  <span>@{item.username}{item.bio ? ` · ${item.bio}` : ''}</span>
                </div>
                <Button variant="secondary" size="sm" disabled={busy} onClick={() => onPick(item)}>
                  {actionLabel}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
