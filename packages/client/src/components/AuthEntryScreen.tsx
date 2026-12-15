import React, { useState } from 'react';
import styles from './AuthEntryScreen.module.css';
import {
  AuthSessionResponse,
  validateDisplayNameInput,
  validatePasswordInput,
  validateUsernameInput,
} from '@ipl-mock-auction/shared';
import {
  StoredGuestCredentials,
  clearStoredGuestCredentials,
  generateDefaultGuestName,
  getStoredGuestCredentials,
  loginAccount,
  playAsGuest,
  registerAccount,
} from '../auth/authClient';
import {
  IconAlert,
  IconArrowRight,
  IconGavel,
  IconShield,
} from './icons/BidIcons';

interface AuthEntryScreenProps {
  onAuthenticated: (session: AuthSessionResponse) => void;
  initialNotice?: string | null;
}

export const AuthEntryScreen: React.FC<AuthEntryScreenProps> = ({
  onAuthenticated,
  initialNotice = null,
}) => {
  const [storedGuest, setStoredGuest] = useState<StoredGuestCredentials | null>(() => getStoredGuestCredentials());
  const [guestName, setGuestName] = useState<string>(() => storedGuest?.displayName || generateDefaultGuestName());
  const [guestLoading, setGuestLoading] = useState(false);

  const [authTab, setAuthTab] = useState<'LOGIN' | 'REGISTER'>('LOGIN');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [accountLoading, setAccountLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialNotice);

  const isBusy = guestLoading || accountLoading;

  const handleGuestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const cleanCheck = validateDisplayNameInput(guestName);
    if (!cleanCheck.ok) {
      setErrorMsg(cleanCheck.error);
      return;
    }

    setErrorMsg(null);
    setGuestLoading(true);
    try {
      const session = await playAsGuest(cleanCheck.displayName);
      onAuthenticated(session);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Could not start guest session.');
    } finally {
      setGuestLoading(false);
    }
  };

  const handleResetSavedGuest = () => {
    clearStoredGuestCredentials();
    setStoredGuest(null);
    setGuestName(generateDefaultGuestName());
    setErrorMsg(null);
  };

  const handleAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isBusy) return;

    const uCheck = validateUsernameInput(username);
    if (!uCheck.ok) {
      setErrorMsg(uCheck.error);
      return;
    }
    const pCheck = validatePasswordInput(password);
    if (!pCheck.ok) {
      setErrorMsg(pCheck.error);
      return;
    }
    if (authTab === 'REGISTER' && displayName.trim().length > 0) {
      const dCheck = validateDisplayNameInput(displayName);
      if (!dCheck.ok) {
        setErrorMsg(dCheck.error);
        return;
      }
    }

    setErrorMsg(null);
    setAccountLoading(true);
    try {
      const session =
        authTab === 'REGISTER'
          ? await registerAccount({
              username: uCheck.username,
              password: pCheck.password,
              displayName: displayName.trim() || undefined,
            })
          : await loginAccount({
              username: uCheck.username,
              password: pCheck.password,
            });
      onAuthenticated(session);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Authentication failed. Please try again.');
    } finally {
      setAccountLoading(false);
    }
  };

  return (
    <div className={styles.screen}>
      <div className={styles.scrim} aria-hidden="true" />
      <div className={styles.vignette} aria-hidden="true" />

      <header className={styles.topBar}>
        <div className={styles.brandGroup}>
          <div className={styles.logoText}>
            <span>BID</span>
            <span className={styles.logoXi}>XI</span>
          </div>
          <span className={styles.arenaLabel}>AUCTION HOUSE</span>
        </div>
        <span className={styles.arenaLabel}>WEB ACCESS</span>
      </header>

      <main className={styles.stage}>
        <div className={styles.heroCopy}>
          <h1 className={styles.heroTitle}>Enter The Franchise Auction</h1>
          <p className={styles.heroSubtitle}>
            Jump in right away with a browser guest pass, or create a persistent franchise owner account to protect your name across devices.
          </p>
        </div>

        {errorMsg && (
          <div className={styles.errorAlert} role="alert">
            <IconAlert size={18} />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className={styles.entryGrid}>
          {/* 1. Play as Guest */}
          <section className={`${styles.panel} ${styles.panelGold}`} aria-labelledby="guest-heading">
            <div className={styles.panelHeader}>
              <div className={styles.panelHeadingWrap}>
                <span className={styles.iconBadgeGold}>
                  <IconGavel size={18} />
                </span>
                <h2 id="guest-heading" className={styles.panelTitle}>
                  Play As Guest
                </h2>
              </div>
              <span className={styles.instantPill}>Instant</span>
            </div>

            <p className={styles.panelBody}>
              Join friends or host a live room immediately without creating a password. You can upgrade your guest pass into a full account later while keeping your active room and squads.
            </p>

            {storedGuest && (
              <div className={styles.savedGuestNotice}>
                <span>
                  Saved guest pass ready: <strong>{storedGuest.displayName || storedGuest.guestId}</strong>
                </span>
                <button
                  type="button"
                  className={styles.resetGuestLink}
                  onClick={handleResetSavedGuest}
                  disabled={isBusy}
                >
                  New Guest
                </button>
              </div>
            )}

            <form className={styles.form} onSubmit={handleGuestSubmit}>
              <div className={styles.fieldGroup}>
                <label htmlFor="guest-display-name" className={styles.fieldLabel}>
                  Manager Display Name
                </label>
                <input
                  id="guest-display-name"
                  type="text"
                  maxLength={32}
                  className={styles.input}
                  value={guestName}
                  onChange={(e) => setGuestName(e.target.value)}
                  placeholder="Enter display name"
                  disabled={isBusy}
                  required
                />
              </div>

              <button type="submit" className={styles.goldActionBtn} disabled={isBusy}>
                <span>
                  {guestLoading
                    ? 'OPENING GUEST PASS...'
                    : storedGuest
                    ? 'RESUME AS GUEST'
                    : 'PLAY AS GUEST'}
                </span>
                <IconArrowRight size={16} />
              </button>
            </form>

            <p className={styles.guestStorageNote}>
              Guest identity is stored only in this browser — clearing site data will lose your guest profile and rooms.
            </p>
          </section>

          {/* 2. Username/Password Account + Coming Soon Providers */}
          <section className={styles.panel} aria-labelledby="account-heading">
            <div className={styles.panelHeader}>
              <div className={styles.panelHeadingWrap}>
                <span className={styles.iconBadgeCyan}>
                  <IconShield size={18} />
                </span>
                <h2 id="account-heading" className={styles.panelTitle}>
                  Owner Account
                </h2>
              </div>
            </div>

            <div className={styles.tabRow} role="tablist" aria-label="Account mode">
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'LOGIN'}
                className={`${styles.tabBtn} ${authTab === 'LOGIN' ? styles.tabBtnActive : ''}`}
                onClick={() => {
                  setAuthTab('LOGIN');
                  setErrorMsg(null);
                }}
                disabled={isBusy}
              >
                Log In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'REGISTER'}
                className={`${styles.tabBtn} ${authTab === 'REGISTER' ? styles.tabBtnActive : ''}`}
                onClick={() => {
                  setAuthTab('REGISTER');
                  setErrorMsg(null);
                }}
                disabled={isBusy}
              >
                Create Account
              </button>
            </div>

            <form className={styles.form} onSubmit={handleAccountSubmit}>
              <div className={styles.fieldGroup}>
                <label htmlFor="account-username" className={styles.fieldLabel}>
                  Username
                </label>
                <input
                  id="account-username"
                  type="text"
                  maxLength={24}
                  autoComplete="username"
                  className={styles.input}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. captain_virat"
                  disabled={isBusy}
                  required
                />
                {authTab === 'REGISTER' && (
                  <span className={styles.fieldHint}>
                    3–24 characters using letters, numbers, or underscores (unique case-insensitively).
                  </span>
                )}
              </div>

              {authTab === 'REGISTER' && (
                <div className={styles.fieldGroup}>
                  <label htmlFor="account-display-name" className={styles.fieldLabel}>
                    Team Owner Name (Optional)
                  </label>
                  <input
                    id="account-display-name"
                    type="text"
                    maxLength={32}
                    className={styles.input}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Defaults to your username"
                    disabled={isBusy}
                  />
                </div>
              )}

              <div className={styles.fieldGroup}>
                <label htmlFor="account-password" className={styles.fieldLabel}>
                  Password
                </label>
                <input
                  id="account-password"
                  type="password"
                  maxLength={72}
                  autoComplete={authTab === 'REGISTER' ? 'new-password' : 'current-password'}
                  className={styles.input}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={authTab === 'REGISTER' ? '8–72 bytes' : 'Enter your password'}
                  disabled={isBusy}
                  required
                />
                {authTab === 'REGISTER' && (
                  <span className={styles.fieldHint}>
                    Minimum 8 characters, maximum 72 UTF-8 bytes.
                  </span>
                )}
              </div>

              <button type="submit" className={styles.cyanActionBtn} disabled={isBusy}>
                <span>
                  {accountLoading
                    ? authTab === 'REGISTER'
                      ? 'CREATING ACCOUNT...'
                      : 'SIGNING IN...'
                    : authTab === 'REGISTER'
                    ? 'CREATE ACCOUNT'
                    : 'LOG IN'}
                </span>
                <IconArrowRight size={16} />
              </button>
            </form>

            <div className={styles.oauthDivider}>
              <span>Connected Sign-In</span>
            </div>

            <div className={styles.oauthRow}>
              <button type="button" className={styles.oauthBtnDisabled} disabled aria-disabled="true">
                <span className={styles.oauthBtnLeft}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994.021-.041.001-.09-.041-.106a13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028z" />
                  </svg>
                  <span>Continue with Discord</span>
                </span>
                <span className={styles.comingSoonTag}>Coming Soon</span>
              </button>

              <button type="button" className={styles.oauthBtnDisabled} disabled aria-disabled="true">
                <span className={styles.oauthBtnLeft}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z" />
                  </svg>
                  <span>Continue with Google</span>
                </span>
                <span className={styles.comingSoonTag}>Coming Soon</span>
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
