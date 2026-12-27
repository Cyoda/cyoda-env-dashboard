import React, { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { Button, Card, Alert, Spin } from 'antd';
import { safeReturnTo, startLogin } from '../auth/session';
import { MODELS } from '../addresses';
import { useSession } from '../auth/useSession';
import './Login.scss';

const REASON_NOTICES: Record<string, { type: 'info' | 'warning'; text: string }> = {
  'not-authorized': {
    type: 'warning',
    text: "You're signed in, but you don't have access to this dashboard.",
  },
  'provider-unavailable': {
    type: 'warning',
    text: "The sign-in service can't be reached. Try again in a few minutes.",
  },
  'sign-in-failed': { type: 'warning', text: "Sign-in didn't complete. Please try again." },
  expired: { type: 'info', text: 'Your session has ended. Please sign in again.' },
};

const Login: React.FC = () => {
  const [searchParams] = useSearchParams();
  const [starting, setStarting] = useState(false);
  // The session may have ended since it was cached, so ask again on opening.
  const { session, isLoading, isError, refetch } = useSession({ fresh: true });

  const reason = searchParams.get('reason') ?? '';
  const notice = Object.prototype.hasOwnProperty.call(REASON_NOTICES, reason) ? REASON_NOTICES[reason] : undefined;
  const returnTo = safeReturnTo(searchParams.get('returnTo'));

  if (!isLoading && session?.person) {
    return <Navigate to={returnTo ?? MODELS} replace />;
  }

  // A refused person is still signed in at the provider, so the same button
  // would be refused again; ask the provider for a new sign-in instead.
  const asSomeoneElse = reason === 'not-authorized';

  const handleLogin = () => {
    setStarting(true);
    if (asSomeoneElse) startLogin(returnTo, true);
    else startLogin(returnTo);
  };

  return (
    <div className="login-page">
      <div className="login-container">
        <div className="login-header">
          <div className="logo-container">
            <img
              src="/assets/images/cyoda-logo-green.svg"
              alt="CYODA"
              className="logo"
            />
          </div>
        </div>

        <Card className="login-card" variant="borderless">
          {isLoading && (
            <div style={{ textAlign: 'center' }}>
              <Spin />
            </div>
          )}

          {!isLoading && isError && (
            <>
              <Alert
                type="error"
                showIcon
                message="The dashboard can't be reached."
                style={{ marginBottom: 24 }}
              />
              <Button type="default" size="large" block onClick={refetch}>
                Try again
              </Button>
            </>
          )}

          {!isLoading && !isError && session && (
            <>
              {notice && (
                <Alert type={notice.type} message={notice.text} showIcon style={{ marginBottom: 24 }} />
              )}
              <p className="login-environment">{session.environmentName}</p>
              <Button
                type="default"
                size="large"
                block
                loading={starting}
                onClick={handleLogin}
              >
                {asSomeoneElse ? 'Sign in as someone else' : `Login with ${session.provider.displayName}`}
              </Button>
            </>
          )}
        </Card>

        <div className="login-footer">
          <p>&copy; {new Date().getFullYear()} Cyoda. All rights reserved.</p>
        </div>
      </div>
    </div>
  );
};

export default Login;
