// The console's consent page: a chat app asks the server to connect, and the browser lands here
// with the app's authorization request in the address. The page names the app, the domain it
// comes from and the fleet, lets the person choose read only or read and change, and then sends
// the browser on to the redirect the server answered with: the app's URI carrying a code, or the
// refusal. Outside the console frame, like the sign-in page and the terminal's door.
import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  ApiError,
  api,
  type Me,
  type OAuthAccess,
  type OAuthConsentRequest,
  type OAuthRedirect,
  useSend,
} from '@/api';
import { useBrand } from '@/app/brand';
import { Link2, MessageSquare, ShieldCheck } from '@/components/icons';
import { DoorBrand, DoorFoot } from '@/components/layout/Door';
import { Button } from '@/components/ui/button';
import { FailedState, Skeleton } from '@/components/ui/feedback';
import { Problem } from '@/components/ui/notice';
import { RowGroup, SegmentRow, ValueRow } from '@/components/ui/setting-rows';
import type { Segment } from '@/components/ui/tabs';
import { m } from '@/paraglide/messages.js';
import { SignIn } from './SignIn';

/** Where the browser goes when the server has an answer: the app's redirect URI. */
const goTo = (to: string) => window.location.assign(to);

export function OAuthConsentPage() {
  const brand = useBrand();
  const [me, setMe] = useState<Me | null>(null);
  const [asked, setAsked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api.get<Me>('/auth/me').then(
      (user) => {
        setMe(user);
        setProblem(null);
        setAsked(true);
      },
      (failed: Error) => {
        // Only a 401 says nobody is signed in; anything else says nothing about the session.
        if (failed instanceof ApiError && failed.status === 401) {
          setMe(null);
          setProblem(null);
        } else setProblem(failed.message);
        setAsked(true);
      },
    );
  }, []);
  useEffect(() => refresh(), [refresh]);
  /// A session that ended under the request drops back to the door, leaving the address as it is.
  const signedOut = useCallback(() => setMe(null), []);

  if (!asked) return null;
  if (!me && problem !== null)
    return <FailedState title={m.common_error_unreachable()} error={problem} onRetry={refresh} />;
  // Signing in here keeps the address and its query, so the app's request is still answered after.
  if (!me) return <SignIn onSignedIn={refresh} />;
  return (
    <div className="grid min-h-full place-items-center bg-muted/40 px-4 py-10">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-2">
          <DoorBrand brand={brand} />
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 shadow-pop">
          <Request onSignedOut={signedOut} />
        </div>
        <p className="mt-3 text-center text-label text-muted-foreground">
          {m.common_text_signed_in({ email: me.email })}{' '}
          <button
            type="button"
            onClick={() => void api.post('/auth/sign-out').then(refresh, refresh)}
            className="underline-offset-2 transition-colors hover:text-foreground hover:underline"
          >
            {m.common_button_not_you()}
          </button>
        </p>
        <DoorFoot brand={brand} />
      </div>
    </div>
  );
}

/**
 * Reads the authorization request straight off the page's own query string: the server checks it
 * against the app's metadata document and answers with the app to name, or the redirect to send
 * the browser to when the request was refused in a way the app must hear about.
 */
export function Request({
  onSignedOut,
  go = goTo,
}: {
  onSignedOut: () => void;
  go?: (to: string) => void;
}) {
  const { search } = useLocation();
  const [data, setData] = useState<OAuthConsentRequest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [access, setAccess] = useState<OAuthAccess>('read');
  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    api.get<OAuthConsentRequest>(`/oauth/request${search}`).then(
      (answer) => {
        if (live) setData(answer);
      },
      (failed: Error) => {
        if (!live) return;
        if (failed instanceof ApiError && failed.status === 401) onSignedOut();
        else setError(failed.message);
      },
    );
    return () => {
      live = false;
    };
  }, [search, onSignedOut]);
  const redirect = data?.redirect ?? null;
  useEffect(() => {
    if (redirect) go(redirect);
  }, [redirect, go]);
  const { send, busy, error: failed } = useSend();

  if (error)
    return (
      <>
        <h1 className="text-title font-semibold">{m.oauth_title_request()}</h1>
        <div className="mt-3">
          <Problem error={error} />
        </div>
      </>
    );
  if (!data) return <Skeleton className="h-64 w-full" />;
  if (data.redirect)
    return <p className="text-body text-muted-foreground">{m.oauth_text_redirecting()}</p>;
  if (!data.pending || !data.choices)
    return (
      <>
        <h1 className="text-title font-semibold">{m.oauth_title_request()}</h1>
        <div className="mt-3">
          <Problem error={m.common_text_gone()} />
        </div>
      </>
    );
  const pending = data.pending;
  const decide = (decision: 'allow' | 'deny') => {
    void send(() =>
      api.post<OAuthRedirect>('/oauth/consent', {
        pending,
        decision,
        ...(decision === 'allow' ? { access } : {}),
      }),
    ).then((answer) => {
      if (answer?.redirect) go(answer.redirect);
    });
  };
  return (
    <Consent
      data={data}
      access={access}
      onAccess={setAccess}
      busy={busy}
      failed={failed}
      onAllow={() => decide('allow')}
      onDeny={() => decide('deny')}
    />
  );
}

/** What the person is asked: the app, its domain, the fleet, and what it may do. */
export function Consent({
  data,
  access,
  onAccess,
  busy,
  failed,
  onAllow,
  onDeny,
}: {
  data: OAuthConsentRequest;
  access: OAuthAccess;
  onAccess: (access: OAuthAccess) => void;
  busy: boolean;
  failed: string | null;
  onAllow: () => void;
  onDeny: () => void;
}) {
  const choices = data.choices ?? ['read'];
  const options: Segment<OAuthAccess>[] = choices.map((one) => ({
    value: one,
    label: one === 'write' ? m.oauth_select_write() : m.oauth_select_read(),
  }));
  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-title font-semibold">
          {m.oauth_title_connect({ app: data.app.name, fleet: data.fleet })}
        </h1>
        <p className="mt-1 text-body text-muted-foreground">{m.oauth_text_intro()}</p>
      </div>
      <RowGroup title={m.oauth_panel_connection()}>
        <ValueRow icon={MessageSquare} label={m.oauth_term_app()} value={data.app.name} />
        <ValueRow icon={Link2} label={m.oauth_term_domain()} value={data.app.domain} />
        {options.length > 1 ? (
          <SegmentRow
            icon={ShieldCheck}
            label={m.oauth_term_access()}
            options={options}
            value={access}
            onChange={onAccess}
          />
        ) : (
          <ValueRow
            icon={ShieldCheck}
            label={m.oauth_term_access()}
            value={m.oauth_select_read()}
          />
        )}
      </RowGroup>
      <p className="rounded-lg border border-warning/40 bg-warning/15 px-3 py-2 text-body">
        {m.oauth_tip_trust()}
      </p>
      <Problem error={failed} />
      <div className="flex flex-col gap-2">
        <Button
          variant="primary"
          className="w-full justify-center"
          disabled={busy}
          onClick={onAllow}
        >
          {m.oauth_button_allow()}
        </Button>
        <Button variant="ghost" className="w-full justify-center" disabled={busy} onClick={onDeny}>
          {m.oauth_button_deny()}
        </Button>
      </div>
    </div>
  );
}
