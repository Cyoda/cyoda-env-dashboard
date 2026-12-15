import { useQuery } from '@tanstack/react-query';
import { fetchSession, SESSION_QUERY_KEY, type SessionInfo } from './session';

/**
 * `fresh` is for the login page: a cached answer may be stale (the session may
 * have ended since), so it asks again and reports loading until it has heard.
 */
export function useSession(options: { fresh?: boolean } = {}): {
  session?: SessionInfo;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
} {
  const fresh = options.fresh === true;
  const query = useQuery({
    queryKey: SESSION_QUERY_KEY,
    queryFn: fetchSession,
    staleTime: fresh ? 0 : 60_000,
    refetchOnMount: fresh ? 'always' : true,
    retry: false,
  });
  return {
    session: query.data,
    isLoading: fresh ? query.isFetching : query.isLoading,
    isError: query.isError,
    refetch: () => {
      void query.refetch();
    },
  };
}
