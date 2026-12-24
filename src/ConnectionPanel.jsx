import { useEffect, useRef, useState } from 'react';
import { Button, Icon, IconButton, View, ViewBody } from './ui/index.js';
import {
  joinServer, parseAddress, readSavedServers, recallPassword, removeSavedServer, serverKey, splitServer,
} from './connection.js';

const FILTER_FROM = 9; // databases, before a filter box is worth its space
const PLUS = 'M12 5v14M5 12h14';
const PENCIL = 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4';
const REFRESH = 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5';
const DATABASE = <><ellipse cx="12" cy="6" rx="7" ry="3" /><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" /></>;

/* Where the diagram comes from: pick a server, then one of its databases.
   Adding, editing and password prompts replace the lists with a form. */
export default function ConnectionPanel({
  open, defaults, connected, connecting, failure, databases, database, databaseError, showsSample,
  onConnect, onCancelConnect, onRefresh, onOpenDatabase, onShowSample, onClose,
}) {
  const [form, setForm] = useState(null); // null, or { entry, ignore }: entry is null for a new one, ignore is an earlier, unrelated failure
  const [saved, setSaved] = useState(readSavedServers);
  const bodyRef = useRef(null);

  useEffect(() => { setSaved(readSavedServers()); }, [connected]);
  useEffect(() => { if (failure?.needsPassword) setForm((f) => f || { entry: failure.entry }); }, [failure]);
  // First use: nothing to pick from, so start with the form.
  const nothingYet = open && !connected && !connecting && saved.length === 0;
  useEffect(() => { if (nothingYet) setForm((f) => f || { entry: null, ignore: failure }); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const envEntry = defaults && { server: defaults.server, user: defaults.user, ssl: defaults.ssl };
  const servers = [...saved];
  for (const extra of [envEntry, connected]) {
    if (extra && !servers.some((s) => serverKey(s) === serverKey(extra))) servers.unshift(extra);
  }

  const closeForm = () => { setForm(null); setSaved(readSavedServers()); bodyRef.current?.focus(); };
  const submit = async (entry) => {
    if (!await onConnect(entry)) return;
    if (form.entry && serverKey(form.entry) !== serverKey(entry)) removeSavedServer(form.entry);
    closeForm();
  };

  const shownFailure = failure === form?.ignore ? null : failure;
  const title = !form ? 'Databases' : !form.entry ? 'New connection' : shownFailure?.needsPassword ? 'Enter password' : 'Edit connection';
  const footer = form && (
    <div className="connection-actions">
      <Button variant="link" onClick={connecting ? onCancelConnect : closeForm}>Cancel</Button>
      <Button type="submit" form="connection-form" disabled={!!connecting}>{connecting ? 'Connecting…' : 'Connect'}</Button>
    </div>
  );
  const actions = !form && <IconButton label="New connection" icon={PLUS} onClick={() => setForm({ entry: null, ignore: failure })} />;
  return (
    <View
      title={title}
      actions={actions}
      footer={footer}
      onClose={onClose}
      closeLabel="Close databases"
      aria-label="Database connection"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        if (connecting) onCancelConnect(); else if (form) closeForm(); else onClose();
      }}
    >
      <ViewBody ref={bodyRef} tabIndex={-1} className="connection-body">
        {form ? (
          <ConnectionForm
            key={serverKey(form.entry)}
            entry={form.entry}
            defaults={defaults}
            busy={!!connecting}
            open={open}
            failure={shownFailure}
            onSubmit={submit}
            onForget={saved.some((s) => serverKey(s) === serverKey(form.entry))
              ? () => { removeSavedServer(form.entry); closeForm(); } : null}
          />
        ) : (
          <>
            <h3 className="connection-heading">Servers</h3>
            <ul className="connection-list">
              {servers.map((entry) => (
                <ServerRow
                  key={serverKey(entry)}
                  entry={entry}
                  isDefault={serverKey(entry) === serverKey(envEntry)}
                  user={entry.user || defaults?.user}
                  state={serverKey(entry) === serverKey(connecting) ? 'connecting' : serverKey(entry) === serverKey(connected) ? 'connected' : null}
                  failure={serverKey(entry) === serverKey(failure?.entry) ? failure : null}
                  onPick={onConnect}
                  onEdit={() => setForm({ entry })}
                  onCancel={onCancelConnect}
                />
              ))}
            </ul>
            {connected && (
              <DatabaseList
                key={serverKey(connected)}
                databases={databases}
                current={database}
                error={databaseError}
                onOpen={onOpenDatabase}
                onRefresh={onRefresh}
              />
            )}
            <button type="button" className="connection-row connection-sample" aria-pressed={showsSample} onClick={onShowSample}>
              <span className="connection-name">Sample data</span>
            </button>
          </>
        )}
      </ViewBody>
    </View>
  );
}

function ServerRow({ entry, isDefault, user, state, failure, onPick, onEdit, onCancel }) {
  const details = state === 'connecting' ? 'Connecting…'
    : [user, entry.ssl && 'SSL', isDefault && 'default', state === 'connected' && 'connected'].filter(Boolean).join(' · ');
  return (
    <li>
      <div className={`connection-row${state ? ` ${state}` : ''}`}>
        <button
          type="button"
          className="connection-pick"
          aria-current={state === 'connected' || undefined}
          onClick={() => { if (!state) onPick(entry); }}
        >
          <span className="connection-dot" />
          <span className="connection-text">
            <span className="connection-name">{entry.server}</span>
            <span className="connection-details">{details}</span>
          </span>
        </button>
        {state === 'connecting'
          ? <Button variant="link" onClick={onCancel}>Cancel</Button>
          : <IconButton label={`Edit ${entry.server}`} title="Edit" icon={PENCIL} onClick={onEdit} />}
      </div>
      {failure && !failure.needsPassword && <Failure failure={failure} onRetry={(ssl) => onPick({ ...entry, ssl })} />}
    </li>
  );
}

function DatabaseList({ databases, current, error, onOpen, onRefresh }) {
  const [filter, setFilter] = useState('');
  const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true });
  const shown = [...databases].sort(byName).filter((name) => name.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <>
      <div className="connection-heading">
        <h3>Databases</h3>
        <IconButton label="Refresh databases" icon={REFRESH} onClick={onRefresh} />
      </div>
      {databases.length >= FILTER_FROM && (
        <input
          type="search"
          className="ui-input connection-filter"
          placeholder={`Filter ${databases.length} databases`}
          aria-label="Filter databases"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && shown.length) onOpen(shown[0]);
            if (e.key === 'Escape' && filter) { setFilter(''); e.stopPropagation(); }
          }}
        />
      )}
      {error && <div className="connection-status error" role="alert">Couldn’t open “{error.name}”: {error.text}</div>}
      <ul className="connection-list">
        {shown.map((name) => (
          <li key={name}>
            <button type="button" className="connection-row connection-database" aria-pressed={name === current} onClick={() => onOpen(name)}>
              <Icon>{DATABASE}</Icon>
              <span className="connection-name" title={name}>{name}</span>
            </button>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="connection-note">{databases.length ? 'No database matches.' : 'This user can’t open any database here.'}</p>}
    </>
  );
}

function Failure({ failure, onRetry }) {
  return (
    <div className={`connection-status ${failure.needsPassword ? 'info' : 'error'}`} role="alert">
      {failure.text}
      {failure.fixSsl !== undefined && (
        <Button variant="link" onClick={() => onRetry(failure.fixSsl)}>
          {failure.fixSsl ? 'Turn on SSL and retry' : 'Retry without SSL'}
        </Button>
      )}
    </div>
  );
}

function ConnectionForm({ entry, defaults, open, busy, failure, onSubmit, onForget }) {
  const [fields, setFields] = useState(() => ({
    port: '', user: '', password: '', database: '', ssl: false, ...entry, ...splitServer(entry?.server),
  }));
  const [problem, setProblem] = useState(null); // found before asking the server
  const [showPassword, setShowPassword] = useState(false);
  const formRef = useRef(null);

  const focus = (name) => formRef.current?.elements[name]?.focus();
  useEffect(() => { if (open) focus(failure?.field || 'host'); }, [failure, open]);

  const set = (name) => (e) => setFields((f) => ({ ...f, [name]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  // A URL or host:port in the host field fills in the others.
  const spread = (host) => {
    try {
      const parsed = parseAddress(host);
      const next = { ...fields, ...parsed, port: parsed.port || (/:\/\//.test(host) ? '' : fields.port) };
      setFields(next);
      setProblem(null);
      return next;
    } catch (err) {
      setProblem({ text: err.message, field: 'host' });
      return null;
    }
  };
  const send = (ssl) => {
    const f = spread(fields.host);
    if (!f) { focus('host'); return; }
    onSubmit({
      server: joinServer(f.host, f.port),
      user: f.user.trim() || defaultUser,
      password: f.password,
      database: f.database.trim() || undefined,
      ssl: ssl ?? f.ssl,
    });
    if (ssl !== undefined) setFields({ ...f, ssl });
  };

  const defaultUser = defaults?.user || 'postgres';
  const target = { server: joinServer(fields.host, fields.port), user: fields.user || defaultUser };
  const passwordHint = recallPassword(target) ? 'Kept until you reload'
    : defaults?.hasPassword && serverKey(target) === serverKey(defaults) ? 'From .env' : '';
  const shown = problem || (busy ? null : failure);
  const text = { className: 'ui-input', autoComplete: 'off', autoCapitalize: 'none', spellCheck: false, disabled: busy };
  const field = (name, extra) => ({
    ...text, name, value: fields[name], onChange: set(name),
    'aria-invalid': (shown && !shown.needsPassword && shown.field === name) || undefined, ...extra,
  });

  return (
    <form ref={formRef} id="connection-form" className="connection-form" onSubmit={(e) => { e.preventDefault(); if (!busy) send(); }}>
      {shown && <Failure failure={shown} onRetry={send} />}
      <div className="connection-address">
        <label>
          <span>Host</span>
          <input
            {...field('host', { placeholder: 'db.example.com', required: true })}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (/^\s*postgres(ql)?:\/\//i.test(pasted) && spread(pasted)) e.preventDefault();
            }}
            onBlur={(e) => { if (e.target.value) spread(e.target.value); }}
          />
        </label>
        <label>
          <span>Port</span>
          <input {...field('port', { placeholder: '5432', inputMode: 'numeric', pattern: '[0-9]*', maxLength: 5 })} />
        </label>
      </div>
      <p className="connection-note">Or paste a <code>postgres://</code> URL as the host to fill in everything.</p>
      <label>
        <span>Username</span>
        <input {...field('user', { placeholder: defaultUser, autoComplete: 'username' })} />
      </label>
      <label>
        <span>Password</span>
        <span className="connection-password">
          <input {...field('password', { type: showPassword ? 'text' : 'password', placeholder: passwordHint, autoComplete: 'current-password' })} />
          <IconButton
            label="Show password"
            title={showPassword ? 'Hide password' : 'Show password'}
            aria-pressed={showPassword}
            active={showPassword}
            onClick={() => setShowPassword((s) => !s)}
          >
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
          </IconButton>
        </span>
      </label>
      <label>
        <span>Database <span className="connection-optional">optional, opens right away</span></span>
        <input {...field('database')} />
      </label>
      <label className="connection-check">
        <input type="checkbox" checked={fields.ssl} onChange={set('ssl')} disabled={busy} />
        <span>Use SSL <span className="connection-optional">needed by most hosted databases</span></span>
      </label>

      <p className="connection-note">Saved in this browser once connected, except the password.</p>
      {onForget && !busy && <Button variant="link" className="connection-forget" onClick={onForget}>Forget this server</Button>}
    </form>
  );
}
