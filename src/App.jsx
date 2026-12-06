import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { QRCodeSVG } from 'qrcode.react';
import { zip } from 'fflate';
import { supabase } from './supabase';
import termsRaw from '../terms-conditions.txt?raw';
import privacyRaw from '../privacy-policy.txt?raw';

const PRICES = {
  momento: 'price_1TME3URoyXRpjOGpiodxnPkb',
  classic: 'price_1TFzdtRoyXRpjOGpQTHJGKQ0',
  premium: 'price_1TME4QRoyXRpjOGpfiWHhcmB',
  archive: 'price_1TFzi0RoyXRpjOGpfO3J11AL',
};

const TIER_PHOTOS = {
  momento: 3,
  classic: 5,
  premium: 10,
};

const TIER_EXPIRY_DAYS = {
  momento: 5,
  classic: 14,
  premium: 60,
};

const ARCHIVE_PRICE_DISPLAY = '€15/yr';

const TIER_DISPLAY_DATA = [
  { key: 'momento', label: 'Momento', price: '€59', guests: '30', photos: `${TIER_PHOTOS.momento} each`, life: `${TIER_EXPIRY_DAYS.momento} days`, archive: `Add-on ${ARCHIVE_PRICE_DISPLAY}`, priceId: PRICES.momento, subtitle: 'Ideal for hens, stags & small parties' },
  { key: 'classic',  label: 'Classic',  price: '€99', guests: '100', photos: `${TIER_PHOTOS.classic} each`,  life: `${TIER_EXPIRY_DAYS.classic} days`,  archive: `Add-on ${ARCHIVE_PRICE_DISPLAY}`, priceId: PRICES.classic, popular: true },
  { key: 'premium', label: 'Premium', price: '€199', guests: 'Unlimited', photos: `${TIER_PHOTOS.premium} each`, life: `${TIER_EXPIRY_DAYS.premium} days`, archive: '1 year free', priceId: PRICES.premium, bestValue: true },
];

const TIMINGS = {
  COUNTDOWN_TICK_MS: 1000,
  FLASH_DURATION_MS: 150,
  DONE_DELAY_MS: 600,
  PAYMENT_POLL_MS: 2000,
  PAYMENT_POLL_MAX: 5,
};

const STORAGE_KEYS = {
  DEVICE_ID: 'snapshot_device_id',
  ARCHIVE_TIER: 'archiveReturnTier',
  ARCHIVE_PHOTOS: 'archiveReturnPhotos',
};

const QR_CANVAS_SIZE = 400;
const VIDEO_FALLBACK = { width: 400, height: 533 }; // 3:4 fallback when camera hasn't reported dimensions
const MAX_UPLOAD_BYTES = 800 * 1024;
const QUALITY_STEPS = [0.85, 0.75, 0.65, 0.55];
const MAX_PHOTO_DIMENSION = 1200; // long-edge cap before upload — keeps files ~80–150 KB
const SIGNED_URL_EXPIRY_SECONDS = 3600; // album view signed URLs — one viewing session, not security-critical
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GUEST_NAME_MAX_LEN = 60;
const ADMIN_EMAIL = 'eventsnapshotco@gmail.com';

const DEMO_EVENT = {
  name: 'Demo Event',
  photos_per_guest: 5,
  tier: 'classic',
  reveal_hours: 1,
};

// taker_name in the photos table stores a guest display name string (e.g. "Uncle Dave"),
// mirroring guest_sessions.taker_name. It is not a foreign key ID.
const sanitiseName = (str) => str.replace(/[^a-zA-Z0-9 \-_]/g, '').trim();
const getDeviceId = () => {
  let id = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(STORAGE_KEYS.DEVICE_ID, id); }
  return id;
};

// ── Palette & helpers ──────────────────────────────────────────────────────────
const COLORS = {
  bg: "#FFFFFF",
  surface: "#F5F5F5",
  border: "#E5E5E5",
  text: "#1A1A1A",
  muted: "#6B6B6B",
  accent: "#1A1A1A",
  highlight: "#1A1A1A",
  danger: "#C0392B",
  success: "#27AE60",
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;1,300;1,400&family=DM+Mono:wght@300;400&display=swap');

  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

  body {
    font-family: 'DM Mono', monospace;
    background: ${COLORS.bg};
    color: ${COLORS.text};
    min-height: 100vh;
  }

  .app { min-height: 100vh; display: flex; flex-direction: column; }

  /* NAV */
  .nav {
    display: flex; align-items: center; justify-content: space-between;
    padding: 20px 32px;
    border-bottom: 1px solid ${COLORS.border};
    background: ${COLORS.surface};
  }
  .nav-logo {
    font-family: 'Cormorant Garamond', serif;
    font-size: 22px; font-weight: 300; letter-spacing: 0.05em;
  }
  .nav-logo span { font-style: italic; }
  /* MAIN */
  .main { flex: 1; padding: 48px 32px; max-width: 900px; margin: 0 auto; width: 100%; }

  /* SECTION TITLE */
  .section-title {
    font-family: 'Cormorant Garamond', serif;
    font-size: 36px; font-weight: 300; margin-bottom: 8px;
  }
  .section-title em { font-style: italic; color: ${COLORS.muted}; }
  .section-sub { font-size: 11px; color: ${COLORS.muted}; letter-spacing: 0.06em; margin-bottom: 40px; text-transform: uppercase; }

  /* CARD */
  .card {
    background: ${COLORS.surface}; border: 1px solid ${COLORS.border};
    border-radius: 2px; padding: 32px; margin-bottom: 20px;
  }
  .card-title { font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: ${COLORS.muted}; margin-bottom: 20px; }

  /* FORM */
  .form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  .form-row.full { grid-template-columns: 1fr; }
  .field { display: flex; flex-direction: column; gap: 6px; }
  .field label { font-size: 10px; letter-spacing: 0.1em; text-transform: uppercase; color: ${COLORS.muted}; }
  .field input, .field select {
    padding: 10px 12px; border: 1px solid ${COLORS.border}; border-radius: 2px;
    font-family: 'DM Mono', monospace; font-size: 13px; background: ${COLORS.bg};
    color: ${COLORS.text}; outline: none; transition: border-color 0.2s;
  }
  .field input:focus, .field select:focus { border-color: ${COLORS.accent}; }

  /* TOGGLE */
  .toggle-row { display: flex; align-items: center; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid ${COLORS.border}; }
  .toggle-row:last-child { border-bottom: none; }
  .toggle-label { font-size: 12px; }
  .toggle-desc { font-size: 10px; color: ${COLORS.muted}; margin-top: 2px; }
  .toggle {
    position: relative; width: 40px; height: 22px; cursor: pointer;
    background: ${COLORS.border}; border-radius: 11px; transition: background 0.2s; flex-shrink: 0;
  }
  .toggle.on { background: ${COLORS.accent}; }
  .toggle::after {
    content: ''; position: absolute; top: 3px; left: 3px;
    width: 16px; height: 16px; border-radius: 50%; background: white;
    transition: transform 0.2s; box-shadow: 0 1px 3px rgba(0,0,0,0.2);
  }
  .toggle.on::after { transform: translateX(18px); }

  /* BUTTON */
  .btn {
    padding: 12px 24px; border: none; border-radius: 2px; cursor: pointer;
    font-family: 'DM Mono', monospace; font-size: 11px; letter-spacing: 0.08em;
    text-transform: uppercase; transition: all 0.2s;
  }
  .btn-primary { background: #1A1A1A; color: white; }
  .btn-primary:hover { background: #333333; }
  .btn-outline { background: none; border: 1px solid ${COLORS.border}; color: ${COLORS.text}; }
  .btn-outline:hover { border-color: ${COLORS.accent}; }
  .btn-gold { background: ${COLORS.highlight}; color: white; }
  .btn-gold:hover { background: #333333; }
  .btn-sm { padding: 8px 16px; font-size: 10px; }
  .btn-full { width: 100%; }

  /* QR CARD */
  .qr-card {
    background: ${COLORS.surface}; border: 1px solid ${COLORS.border};
    border-radius: 2px; padding: 40px; text-align: center; margin-bottom: 20px;
  }
  .qr-box {
    width: 180px; height: 180px; margin: 0 auto 24px;
    border: 1px solid ${COLORS.border}; display: flex; align-items: center;
    justify-content: center; position: relative; overflow: hidden;
  }
  .qr-box svg { width: 160px; height: 160px; }
  .qr-event-name {
    font-family: 'Cormorant Garamond', serif; font-size: 28px; font-weight: 300;
    margin-bottom: 4px;
  }
  .qr-meta { font-size: 10px; color: ${COLORS.muted}; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 24px; }
  .qr-stats { display: flex; justify-content: center; gap: 32px; margin-top: 24px; padding-top: 24px; border-top: 1px solid ${COLORS.border}; }
  .qr-stat-val { font-size: 24px; font-family: 'Cormorant Garamond', serif; }
  .qr-stat-lbl { font-size: 10px; color: ${COLORS.muted}; text-transform: uppercase; letter-spacing: 0.06em; }

  /* ALBUM GRID */
  .album-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 24px; }
  .album-reveal-badge {
    display: inline-flex; align-items: center; gap: 8px;
    padding: 6px 14px; border: 1px solid ${COLORS.highlight};
    border-radius: 2px; font-size: 10px; color: ${COLORS.highlight}; letter-spacing: 0.06em; text-transform: uppercase;
  }
  .album-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
  .album-photo {
    aspect-ratio: 1; overflow: hidden; position: relative;
    background: ${COLORS.border};
  }
  .album-photo img { width: 100%; height: 100%; object-fit: cover; filter: contrast(1.05) saturate(0.9); }
  .photo-meta {
    position: absolute; bottom: 0; left: 0; right: 0;
    padding: 6px 8px; background: rgba(0,0,0,0.45);
    font-size: 9px; color: rgba(255,255,255,0.85); letter-spacing: 0.05em;
  }
  .album-locked {
    text-align: center; padding: 80px 40px;
    border: 1px dashed ${COLORS.border}; border-radius: 2px;
  }
  .lock-icon { font-size: 40px; margin-bottom: 16px; opacity: 0.4; }
  .lock-title { font-family: 'Cormorant Garamond', serif; font-size: 26px; font-weight: 300; margin-bottom: 8px; }
  .lock-sub { font-size: 11px; color: ${COLORS.muted}; }

  /* GUEST FLOW */
  .guest-wrap { max-width: 420px; margin: 0 auto; padding: 40px 20px; }
  .guest-header { text-align: center; margin-bottom: 40px; }
  .guest-event { font-family: 'Cormorant Garamond', serif; font-size: 32px; font-weight: 300; margin-bottom: 4px; }
  .guest-sub { font-size: 10px; color: ${COLORS.muted}; letter-spacing: 0.08em; text-transform: uppercase; }

  /* CAMERA */
  .camera-wrap {
    background: #0D0D0D; border-radius: 2px; overflow: hidden;
    position: relative; aspect-ratio: 3/4; margin-bottom: 20px;
  }
  .camera-video { width: 100%; height: 100%; object-fit: cover; display: block; }
  .camera-overlay {
    position: absolute; inset: 0; display: flex; flex-direction: column;
    justify-content: space-between; padding: 20px;
  }
  .camera-top { display: flex; justify-content: space-between; align-items: flex-start; }
  .shot-counter {
    background: rgba(0,0,0,0.6); color: white; padding: 6px 12px;
    border-radius: 2px; font-size: 11px; letter-spacing: 0.06em;
  }
  .camera-bottom { display: flex; justify-content: center; }
  .shutter {
    width: 68px; height: 68px; border-radius: 50%;
    border: 3px solid white; background: rgba(255,255,255,0.15);
    cursor: pointer; transition: all 0.1s; display: flex; align-items: center; justify-content: center;
  }
  .shutter:active { transform: scale(0.92); background: rgba(255,255,255,0.35); }
  .shutter-inner { width: 50px; height: 50px; border-radius: 50%; background: white; }
  .flash-overlay {
    position: absolute; inset: 0; background: white; opacity: 0;
    pointer-events: none; transition: opacity 0.05s;
  }
  .flash-overlay.flash { opacity: 1; }

  /* FILM STRIP */
  .film-strip { display: flex; gap: 4px; overflow-x: auto; padding: 4px 0; }
  .film-thumb {
    flex-shrink: 0; width: 64px; height: 64px; border-radius: 2px;
    overflow: hidden; border: 1px solid ${COLORS.border};
    background: #1a1a1a; position: relative;
  }
  .film-thumb img { width: 100%; height: 100%; object-fit: cover; filter: contrast(1.1) saturate(0.85); }
  .film-thumb-empty { opacity: 0.25; }
  .film-thumb-num {
    position: absolute; top: 3px; right: 4px; font-size: 8px; color: rgba(255,255,255,0.6);
  }

  /* STEP INDICATOR */
  .steps { display: flex; gap: 6px; margin-bottom: 32px; }
  .step {
    flex: 1; height: 2px; border-radius: 1px; background: ${COLORS.border};
    transition: background 0.3s;
  }
  .step.done { background: ${COLORS.accent}; }

  /* DONE STATE */
  .done-wrap { text-align: center; padding: 60px 20px; }
  .done-title { font-family: 'Cormorant Garamond', serif; font-size: 34px; font-weight: 300; margin-bottom: 12px; }
  .done-sub { font-size: 11px; color: ${COLORS.muted}; line-height: 1.7; }

  /* EVENT LIST */
  .event-item {
    display: flex; align-items: center; justify-content: space-between;
    padding: 16px 0; border-bottom: 1px solid ${COLORS.border};
  }
  .event-item:last-child { border-bottom: none; }
  .event-name-sm { font-size: 14px; margin-bottom: 3px; }
  .event-detail { font-size: 10px; color: ${COLORS.muted}; letter-spacing: 0.04em; }
  .badge {
    font-size: 9px; letter-spacing: 0.07em; text-transform: uppercase;
    padding: 3px 8px; border-radius: 2px;
  }
  .badge-pending { background: #FEF3C7; color: #92400E; }
  .badge-live { background: #D1FAE5; color: #065F46; }
  .badge-locked { background: ${COLORS.border}; color: ${COLORS.muted}; }

  /* COUNTDOWN */
  .countdown { font-family: 'Cormorant Garamond', serif; font-size: 48px; font-weight: 300; text-align: center; margin: 12px 0; letter-spacing: 0.04em; }
  .countdown-lbl { text-align: center; font-size: 10px; color: ${COLORS.muted}; text-transform: uppercase; letter-spacing: 0.08em; }

  /* PERMISSIONS */
  .perm-wrap { text-align: center; padding: 60px 20px; }
  .perm-icon { font-size: 48px; margin-bottom: 20px; }
  .perm-title { font-family: 'Cormorant Garamond', serif; font-size: 26px; font-weight: 300; margin-bottom: 8px; }
  .perm-sub { font-size: 11px; color: ${COLORS.muted}; line-height: 1.7; margin-bottom: 24px; }

  /* FOOTER */
  .site-footer {
    border-top: 1px solid ${COLORS.border};
    padding: 20px 32px;
    display: flex;
    justify-content: center;
    gap: 24px;
    font-size: 10px;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: ${COLORS.muted};
  }
  .site-footer a {
    color: ${COLORS.muted};
    text-decoration: none;
    cursor: pointer;
    transition: color 0.2s;
  }
  .site-footer a:hover { color: ${COLORS.text}; }

  /* LEGAL PAGES */
  .legal-page { max-width: 720px; margin: 0 auto; padding: 48px 0; }
  .legal-page h1 {
    font-family: 'Cormorant Garamond', serif;
    font-size: 36px; font-weight: 300; margin-bottom: 8px;
  }
  .legal-page h2 {
    font-family: 'Cormorant Garamond', serif;
    font-size: 22px; font-weight: 400;
    margin-top: 32px; margin-bottom: 10px;
    padding-bottom: 6px; border-bottom: 1px solid ${COLORS.border};
  }
  .legal-page h3 {
    font-family: 'Cormorant Garamond', serif;
    font-size: 17px; font-weight: 400;
    margin-top: 20px; margin-bottom: 8px;
  }
  .legal-page p { font-size: 13px; line-height: 1.9; margin-bottom: 12px; color: ${COLORS.text}; }
  .legal-page ul { padding-left: 20px; margin-bottom: 16px; }
  .legal-page li { font-size: 13px; line-height: 1.8; margin-bottom: 4px; color: ${COLORS.text}; }
  .legal-page hr { border: none; border-top: 1px solid ${COLORS.border}; margin: 28px 0; }
  .legal-page .back-link {
    display: inline-block; margin-bottom: 32px;
    font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase;
    color: ${COLORS.muted}; cursor: pointer;
  }
  .legal-page .back-link:hover { color: ${COLORS.text}; }
  .legal-updated { font-size: 10px; color: ${COLORS.muted}; letter-spacing: 0.06em; margin-bottom: 40px; text-transform: uppercase; }

  /* TERMS CHECKBOX */
  .terms-check-row {
    display: flex; align-items: flex-start; gap: 10px;
    margin-top: 16px; padding: 14px; background: ${COLORS.surface};
    border: 1px solid ${COLORS.border}; border-radius: 2px; font-size: 11px;
    color: ${COLORS.muted}; line-height: 1.6;
  }
  .terms-check-row input[type="checkbox"] { margin-top: 2px; flex-shrink: 0; cursor: pointer; width: 14px; height: 14px; }
  .terms-check-row a { color: ${COLORS.text}; text-decoration: underline; cursor: pointer; }

  .nav-actions { display: flex; align-items: center; gap: 12px; }

  /* ANALYTICS */
  .analytics-loading { padding: 60px 20px; text-align: center; font-size: 12px; color: ${COLORS.muted}; letter-spacing: 0.06em; }
  .analytics-empty { padding: 60px 20px; text-align: center; font-size: 12px; color: ${COLORS.muted}; letter-spacing: 0.06em; }
  .analytics-big-num { font-family: 'Cormorant Garamond', serif; font-size: 48px; font-weight: 300; }
  .analytics-tier-row { margin-bottom: 16px; }
  .analytics-tier-label { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
  .analytics-tier-name { font-size: 12px; }
  .analytics-tier-count { font-size: 10px; color: ${COLORS.muted}; letter-spacing: 0.04em; }
  .analytics-bar-track { height: 4px; background: ${COLORS.border}; border-radius: 2px; overflow: hidden; }
  .analytics-bar-fill { height: 100%; background: ${COLORS.accent}; border-radius: 2px; transition: width 0.4s ease; }
  .analytics-metric-row { display: flex; justify-content: space-between; align-items: center; padding: 10px 0; border-bottom: 1px solid ${COLORS.border}; }
  .analytics-metric-row:last-child { border-bottom: none; }
  .analytics-metric-label { font-size: 12px; color: ${COLORS.muted}; }
  .analytics-metric-value { font-family: 'Cormorant Garamond', serif; font-size: 22px; font-weight: 300; }

  @media (max-width: 600px) {
    .main { padding: 32px 16px; }
    .form-row { grid-template-columns: 1fr; }
    .album-grid { grid-template-columns: repeat(2, 1fr); }
    .field input, .field select { font-size: 16px; }
    .btn-sm { padding: 12px 16px; }
  }
`;

// ── Countdown timer ───────────────────────────────────────────────────────────
function useCountdown(targetTime) {
  const [remaining, setRemaining] = useState(() => Math.max(0, targetTime - Date.now()));
  useEffect(() => {
    const tick = () => setRemaining(Math.max(0, targetTime - Date.now()));
    tick();
    const id = setInterval(tick, TIMINGS.COUNTDOWN_TICK_MS);
    return () => clearInterval(id);
  }, [targetTime]);
  const h = Math.floor(remaining / 3600000);
  const m = Math.floor((remaining % 3600000) / 60000);
  const s = Math.floor((remaining % 60000) / 1000);
  return { remaining, display: `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` };
}

// ── AUTH: Sign Up ─────────────────────────────────────────────────────────────
function SignUp({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSignUp = async () => {
    if (!email || !password) return;
    setLoading(true);
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) setError(error.message);
    else onLogin();
    setLoading(false);
  };

  return (
    <div style={{ maxWidth: 400, margin: "0 auto", padding: "40px 20px" }}>
      <div className="section-title">Create <em>Account</em></div>
      <div className="section-sub">Host your first event</div>
      <div className="card">
        <div className="field" style={{ marginBottom: 16 }}>
          <label>Email</label>
          <input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <div className="field" style={{ marginBottom: 16 }}>
          <label>Password</label>
          <input type="password" placeholder="Min 6 characters" value={password} onChange={e => setPassword(e.target.value)} />
        </div>
        {error && <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 12 }}>{error}</div>}
        <button className="btn btn-primary btn-full" onClick={handleSignUp} disabled={loading}>
          {loading ? "Creating account..." : "Create Account →"}
        </button>
        <div style={{ textAlign: "center", marginTop: 16, fontSize: 11, color: COLORS.muted }}>
          Already have an account? <span style={{ cursor: "pointer", color: COLORS.accent, textDecoration: "underline" }} onClick={() => onLogin("login")}>Sign in</span>
        </div>
      </div>
    </div>
  );
}

// ── AUTH: Login ───────────────────────────────────────────────────────────────
function Login({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!email || !password) return;
    setLoading(true);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setError(error.message);
    else onLogin();
    setLoading(false);
  };

  return (
    <div style={{ maxWidth: 400, margin: "0 auto", padding: "40px 20px" }}>
      <div className="section-title">Welcome <em>Back</em></div>
      <div className="section-sub">Sign in to your account</div>
      <div className="card">
        <div className="field" style={{ marginBottom: 16 }}>
          <label>Email</label>
          <input type="email" placeholder="you@example.com" value={email} onChange={e => setEmail(e.target.value)} />
        </div>
        <div className="field" style={{ marginBottom: 16 }}>
          <label>Password</label>
          <input type="password" placeholder="Your password" value={password} onChange={e => setPassword(e.target.value)} />
        </div>
        {error && <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 12 }}>{error}</div>}
        <button className="btn btn-primary btn-full" onClick={handleLogin} disabled={loading}>
          {loading ? "Signing in..." : "Sign In →"}
        </button>
        <div style={{ textAlign: "center", marginTop: 16, fontSize: 11, color: COLORS.muted }}>
          New here? <span style={{ cursor: "pointer", color: COLORS.accent, textDecoration: "underline" }} onClick={() => onLogin("signup")}>Create account</span>
        </div>
      </div>
    </div>
  );
}
// ── Legal page markdown renderer ─────────────────────────────────────────────
function renderMarkdown(text) {
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  const out = [];
  let listItems = [];
  let k = 0;

  const flushList = () => {
    if (!listItems.length) return;
    out.push(<ul key={k++}>{listItems}</ul>);
    listItems = [];
  };

  const inline = (str) =>
    str.split(/(\*\*[^*]+\*\*)/).map((p, i) =>
      p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : p
    );

  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith('### ')) { flushList(); out.push(<h3 key={k++}>{t.slice(4)}</h3>); }
    else if (t.startsWith('## ')) { flushList(); out.push(<h2 key={k++}>{t.slice(3)}</h2>); }
    else if (t.startsWith('# ')) { flushList(); out.push(<h1 key={k++}>{t.slice(2)}</h1>); }
    else if (t.startsWith('- ')) { listItems.push(<li key={k++}>{inline(t.slice(2))}</li>); }
    else if (t === '---') { flushList(); out.push(<hr key={k++} />); }
    else if (t === '') { flushList(); }
    else if (t.startsWith('//')) { /* source-level comment — not rendered */ }
    else { flushList(); out.push(<p key={k++}>{inline(t)}</p>); }
  }
  flushList();
  return out;
}

// ── Legal pages ───────────────────────────────────────────────────────────────
function PrivacyPage({ onBack }) {
  const content = useMemo(() => renderMarkdown(privacyRaw), []);
  return (
    <div className="legal-page">
      <span className="back-link" onClick={onBack}>← Back</span>
      {content}
    </div>
  );
}

function TermsPage({ onBack }) {
  const content = useMemo(() => renderMarkdown(termsRaw), []);
  return (
    <div className="legal-page">
      <span className="back-link" onClick={onBack}>← Back</span>
      {content}
    </div>
  );
}

function PricingPage({ onSelect, onNavToTerms }) {
  const [loadingTier, setLoadingTier] = useState(null);
  const [checkoutError, setCheckoutError] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [showTermsPrompt, setShowTermsPrompt] = useState(false);
  const [waiverAccepted, setWaiverAccepted] = useState(false);
  const [showWaiverPrompt, setShowWaiverPrompt] = useState(false);
  const [archiveChecked, setArchiveChecked] = useState({ momento: false, classic: false });
  const termsRef = useRef(null);
  const waiverRef = useRef(null);

  const handleCheckout = async (priceId, tier, withArchive = false) => {
    if (!termsAccepted) {
      setShowTermsPrompt(true);
      termsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!waiverAccepted) {
      setShowWaiverPrompt(true);
      waiverRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const { data } = await supabase.auth.getSession();
    if (!data?.session) { onSelect(tier); return; }
    setLoadingTier(tier);
    setCheckoutError("");
    try {
      const response = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          priceId,
          withArchive: withArchive ?? false,
        }),
      });
      const { url, error } = await response.json();
      if (error) throw new Error(error);
      window.location.href = url;
    } catch (err) {
      console.error('Checkout error:', err);
      setCheckoutError('Something went wrong. Please try again.');
      setLoadingTier(null);
    }
  };

  const handleTermsChange = (checked) => {
    setTermsAccepted(checked);
    if (checked) setShowTermsPrompt(false);
  };

  const handleWaiverChange = (checked) => {
    setWaiverAccepted(checked);
    if (checked) setShowWaiverPrompt(false);
  };

  const topTiers = TIER_DISPLAY_DATA.filter(t => t.key !== 'premium');
  const premiumTier = TIER_DISPLAY_DATA.find(t => t.key === 'premium');

  const renderTierCard = (tier, fullWidth) => (
    <div key={tier.key} className="card" style={{ position: 'relative', border: tier.popular ? `2px solid ${COLORS.accent}` : undefined }}>
      {tier.popular && (
        <div style={{ position: 'absolute', top: -12, left: '50%', transform: 'translateX(-50%)', background: COLORS.accent, color: 'white', padding: '2px 14px', fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', borderRadius: 2 }}>
          Most Popular
        </div>
      )}
      {tier.bestValue && (
        <div style={{ position: 'absolute', top: -12, left: '50%', transform: 'translateX(-50%)', background: COLORS.accent, color: 'white', padding: '2px 14px', fontSize: 10, letterSpacing: '0.08em', textTransform: 'uppercase', borderRadius: 2 }}>
          Best Value
        </div>
      )}
      <div className="card-title">{tier.label}</div>
      <div style={{ fontFamily: 'Cormorant Garamond, serif', fontSize: fullWidth ? 44 : 36, marginBottom: tier.subtitle ? 6 : 16 }}>{tier.price}</div>
      {tier.subtitle && <div style={{ fontSize: 11, color: COLORS.muted, fontStyle: 'italic', letterSpacing: '0.06em', marginBottom: 16 }}>{tier.subtitle}</div>}
      <div style={{ fontSize: 11, color: COLORS.muted, marginBottom: 20, lineHeight: 2, display: fullWidth ? 'grid' : undefined, gridTemplateColumns: fullWidth ? 'repeat(2, 1fr)' : undefined }}>
        <div>👥 {tier.guests} guests</div>
        <div>📷 {tier.photos} photos each</div>
        <div>⏱ Album live for {tier.life}</div>
        <div>🗄 Archive: {tier.archive}</div>
      </div>
      {tier.key !== 'premium' && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: COLORS.muted, marginBottom: 12, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={archiveChecked[tier.key]}
            onChange={e => setArchiveChecked(prev => ({ ...prev, [tier.key]: e.target.checked }))}
          />
          Add Archive — {ARCHIVE_PRICE_DISPLAY}
        </label>
      )}
      <button className="btn btn-primary btn-full" onClick={() => handleCheckout(tier.priceId, tier.key, archiveChecked[tier.key] ?? false)} disabled={loadingTier !== null}>
        {loadingTier === tier.key ? "Redirecting…" : "Book Now →"}
      </button>
    </div>
  );

  return (
    <div>
      <div className="section-title">The Moment's <em>Good Enough.</em></div>
      <div className="section-sub">No app. No filters. No retakes. Your <span style={{ fontStyle: 'italic' }}>REAL</span> night. Captured.</div>
      <div
        ref={termsRef}
        className="terms-check-row"
        style={{
          marginBottom: 24,
          border: showTermsPrompt ? `1px solid ${COLORS.danger}` : undefined,
          transition: 'border-color 0.2s',
        }}
      >
        <input type="checkbox" id="terms-accept" checked={termsAccepted} onChange={e => handleTermsChange(e.target.checked)} />
        <div>
          <label htmlFor="terms-accept">
            I have read and agree to the <a onClick={onNavToTerms}>Terms &amp; Conditions</a> and <a onClick={onNavToTerms}>Privacy Policy</a>.
          </label>
          {showTermsPrompt && (
            <div style={{ color: COLORS.danger, fontSize: 10, marginTop: 6, letterSpacing: '0.04em' }}>
              Please accept the Terms &amp; Conditions and Privacy Policy to continue.
            </div>
          )}
        </div>
      </div>
      <div
        ref={waiverRef}
        className="terms-check-row"
        style={{
          marginBottom: 24,
          border: showWaiverPrompt ? `1px solid ${COLORS.danger}` : `1px solid ${COLORS.border}`,
          background: COLORS.surface,
          transition: 'border-color 0.2s',
        }}
      >
        <input type="checkbox" id="waiver-accept" checked={waiverAccepted} onChange={e => handleWaiverChange(e.target.checked)} />
        <div>
          <label htmlFor="waiver-accept" style={{ fontWeight: 500 }}>
            I request immediate access to the Snapshot Co service and understand that by creating my event I waive my 14-day right of withdrawal.
          </label>
          <div style={{ fontSize: 10, color: COLORS.muted, marginTop: 4, lineHeight: 1.5 }}>
            Under EU consumer law you have a right to withdraw within 14 days of purchase. By ticking this box you expressly waive that right and request the service begins immediately. See Section 5 of our <a onClick={onNavToTerms}>Terms &amp; Conditions</a>.
          </div>
          {showWaiverPrompt && (
            <div style={{ color: COLORS.danger, fontSize: 10, marginTop: 6, letterSpacing: '0.04em' }}>
              You must confirm your withdrawal waiver to proceed with payment.
            </div>
          )}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 16 }}>
        {topTiers.map(tier => renderTierCard(tier, false))}
      </div>
      <div style={{ marginBottom: 32 }}>
        {renderTierCard(premiumTier, true)}
      </div>
      {checkoutError && <div style={{ color: COLORS.danger, fontSize: 11, marginTop: 12, textAlign: 'center' }}>{checkoutError}</div>}
    </div>
  );
}
// ── HOST: Create Event ────────────────────────────────────────────────────────
function CreateEvent({ onCreate, initialPhotos, initialTier, archiveActive, userId }) {
  const [form, setForm] = useState({
    name: "",
    date: "",
    photos: String(initialPhotos ?? 8),
    revealTime: "10:00",
    isPublic: false,
  });
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  const handleCreate = async () => {
    if (!form.name || !form.date) return;
    if (!initialTier) { setSaveError("Plan details missing — please go back to pricing and try again."); return; }
    setSaving(true);
    setSaveError("");
    const eventDate = new Date(form.date + 'T00:00:00');
    const [rh, rm] = form.revealTime.split(":").map(Number);
    const revealDate = new Date(eventDate);
    revealDate.setDate(revealDate.getDate() + 1);
    revealDate.setHours(rh, rm, 0, 0);
    const expiryDays = TIER_EXPIRY_DAYS[initialTier] ?? 14;
    const expiresAt = new Date(revealDate);
    expiresAt.setDate(expiresAt.getDate() + expiryDays);

    const id = crypto.randomUUID();
    const payload = {
      id,
      host_id: userId,
      name: form.name,
      date: form.date,
      photos_per_guest: Number(form.photos),
      reveal_time: revealDate.toISOString(),
      is_public: form.isPublic,
      tier: initialTier,
      archived: false,
      archive_expires_at: null,
      expires_at: expiresAt.toISOString(),
    };
    let { error } = await supabase.from('events').insert(payload);
    if (error && error.code !== '23505') {
      await new Promise(r => setTimeout(r, 1000));
      ({ error } = await supabase.from('events').insert(payload));
      // PK conflict on retry means the first insert succeeded but the response was lost
      if (error?.code === '23505') error = null;
    }
    setSaving(false);
    if (error) { setSaveError(error.code === '23514' ? "No valid purchase found for this tier. Please complete payment before creating an event." : error.message); return; }
    onCreate({ id, name: form.name, date: form.date, photos: Number(form.photos), revealDate, isPublic: form.isPublic, tier: initialTier, approvedAt: null });
    supabase.auth.getSession().then(({ data }) => {
      const token = data?.session?.access_token;
      if (!token) return;
      fetch('/api/send-event-created', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ eventId: id, eventName: form.name, eventDate: form.date, revealTime: revealDate.toISOString() }),
      }).catch(err => console.error('[send-event-created]', err));
    }).catch(err => console.error('[getSession for token]', err));
  };

  return (
    <div>
      <div className="section-title">Create <em>Event</em></div>
      <div className="section-sub">Set up your disposable camera album</div>
      {archiveActive && (
        <div style={{ fontSize: 11, color: '#5a9e6f', letterSpacing: '0.04em', marginBottom: 16 }}>
          ✓ Archive active — this album will be kept permanently.
        </div>
      )}

      <div className="card">
        <div className="card-title">Event Details</div>
        <div className="form-row">
          <div className="field">
            <label>Event Name</label>
            <input placeholder="e.g. Summer Wedding" value={form.name} onChange={e => set("name", e.target.value)} />
          </div>
          <div className="field">
            <label>Event Date</label>
            <input type="date" value={form.date} onChange={e => set("date", e.target.value)} />
          </div>
        </div>
        <div className="form-row">
          <div className="field">
            <label>Photos per Guest</label>
            <select value={form.photos} onChange={e => set("photos", e.target.value)}>
              {[1,2,3,4,5,6,7,8,9,10].filter(n => n <= (initialPhotos ?? 10)).map(n => <option key={n} value={n}>{n} photos</option>)}
            </select>
          </div>
          <div className="field">
            <label>Album Reveal Time (next day)</label>
            <input type="time" value={form.revealTime} onChange={e => set("revealTime", e.target.value)} />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Album Settings</div>
        <div className="toggle-row">
          <div>
            <div className="toggle-label">Public Album</div>
            <div className="toggle-desc">Anyone with the link can view after reveal</div>
          </div>
          <div
            className={`toggle ${form.isPublic ? "on" : ""}`}
            role="switch"
            aria-checked={form.isPublic}
            tabIndex={0}
            onClick={() => set("isPublic", !form.isPublic)}
            onKeyDown={e => (e.key === ' ' || e.key === 'Enter') && set("isPublic", !form.isPublic)}
          />
        </div>
        {archiveActive ? (
          <div className="toggle-row">
            <div>
              <div className="toggle-label" style={{ color: '#5a9e6f' }}>Album kept permanently with Archive</div>
              <div className="toggle-desc">Your photos will never be automatically removed</div>
            </div>
            <div className="toggle on" role="switch" aria-checked={true} style={{pointerEvents:"none"}} />
          </div>
        ) : (
          <div className="toggle-row">
            <div>
              <div className="toggle-label">Album expires after {TIER_EXPIRY_DAYS[initialTier] ?? 14} days</div>
              <div className="toggle-desc">Photos automatically removed {TIER_EXPIRY_DAYS[initialTier] ?? 14} days after reveal</div>
            </div>
            <div className="toggle on" role="switch" aria-checked={true} style={{pointerEvents:"none"}} />
          </div>
        )}
      </div>

      {saveError && <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 12 }}>{saveError}</div>}
      <button className="btn btn-primary btn-full" onClick={handleCreate} disabled={saving}>
        {saving ? "Saving…" : "Generate QR Code →"}
      </button>
    </div>
  );
}

// ── HOST: Empty Dashboard ─────────────────────────────────────────────────────
function HostDashboardEmpty({ onNewEvent, onCreateDemo }) {
  return (
    <div style={{ textAlign: 'center', padding: '80px 20px' }}>
      <div style={{ fontSize: 40, marginBottom: 16, opacity: 0.3 }}>📷</div>
      <div className="section-title">No <em>Active Event</em></div>
      <div className="section-sub" style={{ marginBottom: 32 }}>Create an event to get started</div>
      <button className="btn btn-primary" onClick={onNewEvent}>+ New Event</button>
      {onCreateDemo && (
        <div style={{ marginTop: 16 }}>
          <button style={{ background: 'none', border: 'none', color: COLORS.muted, fontSize: 11, cursor: 'pointer', textDecoration: 'underline', letterSpacing: '0.04em' }} onClick={onCreateDemo}>
            Create Demo Event
          </button>
        </div>
      )}
    </div>
  );
}

// ── HOST: QR + Dashboard ──────────────────────────────────────────────────────
function HostDashboard({ event, onViewAlbum, onNewEvent, onCreateDemo }) {
  const revealMs = event.revealDate instanceof Date && !isNaN(event.revealDate) ? event.revealDate.getTime() : Infinity;
  const { display, remaining } = useCountdown(revealMs);
  const revealed = remaining === 0;
  const qrRef = useRef(null);
  const [copied, setCopied] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  const [guestCount, setGuestCount] = useState(0);
  const [qrError, setQrError] = useState("");

  useEffect(() => {
    supabase.from('photos').select('id').eq('event_id', event.id)
      .then(({ data, error }) => {
        if (error) { console.error('Failed to load photo stats:', error); return; }
        if (data) setPhotoCount(data.length);
      });
    supabase.from('guest_sessions').select('id').eq('event_id', event.id)
      .then(({ data, error }) => {
        if (error) { console.error('Failed to load guest count:', error); return; }
        if (data) setGuestCount(data.length);
      });
  }, [event.id]);

  const downloadQR = () => {
    setQrError("");
    try {
      const svg = qrRef.current?.querySelector('svg');
      if (!svg) { setQrError("QR code not ready. Please try again."); return; }
      const serialized = new XMLSerializer().serializeToString(svg);
      const svgBlob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = QR_CANVAS_SIZE;
        canvas.height = QR_CANVAS_SIZE;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, QR_CANVAS_SIZE, QR_CANVAS_SIZE);
        ctx.drawImage(img, 0, 0, QR_CANVAS_SIZE, QR_CANVAS_SIZE);
        URL.revokeObjectURL(url);
        canvas.toBlob(pngBlob => {
          if (!pngBlob) { setQrError("Download failed. Please try again."); return; }
          const blobUrl = URL.createObjectURL(pngBlob);
          const a = document.createElement('a');
          a.download = `${event.name.replace(/\s+/g, '-')}-qr.png`;
          a.href = blobUrl;
          a.click();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        });
      };
      img.onerror = () => { URL.revokeObjectURL(url); setQrError("Download failed. Please try again."); };
      img.src = url;
    } catch {
      setQrError("Download failed. Please try again.");
    }
  };

  const copyLink = () => {
    setQrError("");
    navigator.clipboard.writeText(`https://eventsnapshotco.com/event/${event.id}`)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
      .catch(() => setQrError("Could not copy link — please copy it from the address bar."));
  };

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:32}}>
        <div>
          <div className="section-title">{event.name}{event.isDemo && <span style={{ fontSize: 11, fontFamily: 'inherit', fontWeight: 400, color: COLORS.muted, letterSpacing: '0.06em', marginLeft: 10, verticalAlign: 'middle', textTransform: 'uppercase' }}>(demo)</span>}</div>
          <div className="section-sub">{event.isPublic ? "Public" : "Private"} · {event.photos} photos/guest · Expires in {TIER_EXPIRY_DAYS[event.tier] ?? 14} days</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          {onCreateDemo && (
            <button className="btn btn-sm" style={{ background: 'none', border: 'none', color: COLORS.muted, fontSize: 11, cursor: 'pointer', padding: 0, textDecoration: 'underline' }} onClick={onCreateDemo}>
              Create Demo Event
            </button>
          )}
          <button className="btn btn-outline btn-sm" onClick={onNewEvent}>+ New Event</button>
        </div>
      </div>

      <div className="qr-card">
        <div ref={qrRef} className="qr-box">
          <QRCodeSVG value={`https://eventsnapshotco.com/event/${event.id}`} size={160} />
        </div>
        <div className="qr-event-name">{event.name}</div>
        <div className="qr-meta">Scan to open camera · eventsnapshotco.com/event/{event.id}</div>
        <div style={{display:"flex",gap:12,justifyContent:"center"}}>
          <button className="btn btn-outline btn-sm" onClick={downloadQR}>Download QR</button>
          <button className="btn btn-outline btn-sm" onClick={copyLink}>{copied ? "Copied!" : "Copy Link"}</button>
        </div>
        {qrError && (
          <div style={{marginTop:10, fontSize:11, color:COLORS.danger, textAlign:"center", letterSpacing:"0.04em"}}>
            {qrError}
          </div>
        )}
        <div className="qr-stats">
          <div><div className="qr-stat-val">{guestCount}</div><div className="qr-stat-lbl">Guests</div></div>
          <div><div className="qr-stat-val">{photoCount}</div><div className="qr-stat-lbl">Photos</div></div>
          <div><div className="qr-stat-val">{event.photos}</div><div className="qr-stat-lbl">Per Guest</div></div>
        </div>
      </div>

      <div className="card" style={{textAlign:"center"}}>
        {revealed ? (
          <>
            {event.isPublic && !event.approvedAt ? (
              <>
                <div className="card-title" style={{color: COLORS.danger}}>Awaiting Your Approval</div>
                <div style={{fontSize:11, color:COLORS.muted, marginBottom:16}}>Review the album before it goes live to guests.</div>
                <button className="btn btn-gold" onClick={onViewAlbum}>Review &amp; Approve →</button>
              </>
            ) : (
              <>
                <div className="card-title">{event.isPublic ? 'Album Live' : 'Album Ready'}</div>
                {event.isPublic && event.approvedAt && (
                  <div style={{fontSize:10, color:COLORS.success, letterSpacing:'0.07em', textTransform:'uppercase', marginBottom:12}}>Approved · Live to guests</div>
                )}
                <button className="btn btn-gold" onClick={onViewAlbum}>View Album →</button>
              </>
            )}
          </>
        ) : (
          <>
            <div className="countdown-lbl">Album reveals in</div>
            <div className="countdown">{display}</div>
            <div className="countdown-lbl" style={{marginTop:4}}>
              {event.revealDate.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})} at{" "}
              {event.revealDate.toLocaleTimeString("en-US",{hour:"2-digit",minute:"2-digit"})}
            </div>
            <div style={{marginTop:20}}>
              <button className="btn btn-outline btn-sm" onClick={onViewAlbum}>Preview Album (Host Only)</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ── HOST: Album View ──────────────────────────────────────────────────────────
function AlbumView({ event, onBack, onApprove }) {
  const { remaining, display } = useCountdown(event.revealDate?.getTime() || 0);
  const revealed = remaining === 0;
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(false);
  const [approving, setApproving] = useState(false);
  const [localApprovedAt, setLocalApprovedAt] = useState(event.approvedAt);

  const handleApprove = async () => {
    setApproving(true);
    const now = new Date().toISOString();
    const { error } = await supabase.from('events').update({ approved_at: now }).eq('id', event.id);
    if (!error) {
      const approvedAt = new Date(now);
      setLocalApprovedAt(approvedAt);
      onApprove?.(approvedAt);
    }
    setApproving(false);
  };
  const [fetchError, setFetchError] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [sortMode, setSortMode] = useState('chrono');

  useEffect(() => {
    if (!event?.id || !revealed) return;
    (async () => {
      try {
        const { data } = await supabase
          .from('event_analytics')
          .select('id, reveal_opened')
          .eq('event_id', event.id)
          .maybeSingle();
        if (!data || data.reveal_opened) return;
        await supabase
          .from('event_analytics')
          .update({ reveal_opened: true })
          .eq('event_id', event.id);
      } catch (_) {}
    })();
  }, [event?.id, revealed]);

  const handleDownloadAll = async () => {
    setDownloading(true);
    try {
      const entries = await Promise.all(
        photos.map(async (p, i) => {
          const res = await fetch(p.url);
          const buf = await res.arrayBuffer();
          const idx = String(i + 1).padStart(2, '0');
          const safeTaker = (p.taker || 'guest').replace(/[^a-z0-9 ]/gi, '').trim() || 'guest';
          return [`${idx}-${safeTaker}.jpg`, new Uint8Array(buf)];
        })
      );
      const files = Object.fromEntries(entries.map(([name, data]) => [name, [data, { level: 0 }]]));
      zip(files, (err, data) => {
        if (!err) {
          const blob = new Blob([data], { type: 'application/zip' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const safeEvent = event.name.replace(/[^a-z0-9 ]/gi, '').trim() || 'album';
          a.href = url;
          a.download = `${safeEvent} Album.zip`;
          a.click();
          URL.revokeObjectURL(url);
        }
        setDownloading(false);
      });
    } catch {
      setDownloading(false);
    }
  };

  const grouped = useMemo(() => {
    if (sortMode !== 'photographer') return null;
    return photos.reduce((acc, p, i) => {
      const key = p.taker || 'Unknown';
      if (!acc[key]) acc[key] = [];
      acc[key].push({ ...p, globalIndex: i });
      return acc;
    }, {});
  }, [photos, sortMode]);

  useEffect(() => {
    if (!revealed) return;
    setLoading(true);
    supabase
      .from('photos')
      .select('id, taker_name, storage_path, created_at')
      .eq('event_id', event.id)
      .order('created_at', { ascending: true })
      .limit(500)
      .then(({ data, error }) => {
        if (error) {
          setFetchError("Failed to load photos. Please refresh.");
          setLoading(false);
          return;
        }
        if (!data || data.length === 0) {
          setPhotos([]);
          setLoading(false);
          return;
        }
        return supabase.storage
          .from('photos')
          .createSignedUrls(data.map(row => row.storage_path), SIGNED_URL_EXPIRY_SECONDS)
          .then(({ data: signed, error: signError }) => {
            if (signError) {
              setFetchError("Failed to load photos. Please refresh.");
              setLoading(false);
              return;
            }
            const urlByPath = new Map(signed.map(s => [s.path, s.signedUrl]));
            setPhotos(
              data
                .map(row => {
                  const url = urlByPath.get(row.storage_path);
                  if (!url) console.error('No signed URL for photo:', row.storage_path);
                  return { url, taker: row.taker_name, takenAt: row.created_at };
                })
                .filter(p => p.url)
            );
            setLoading(false);
          });
      })
      .catch((err) => {
        console.error('Failed to load album:', err);
        setFetchError("Failed to load photos. Please refresh.");
        setLoading(false);
      });
  }, [event.id, revealed]);

  if (!revealed) {
    return (
      <div>
        <div style={{display:"flex",alignItems:"center",gap:16,marginBottom:32}}>
          <button className="btn btn-outline btn-sm" onClick={onBack}>← Back</button>
          <div>
            <div className="section-title" style={{marginBottom:0}}>{event.name}</div>
            <div className="section-sub" style={{marginBottom:0}}>Album locked until reveal</div>
          </div>
        </div>
        <div className="card" style={{textAlign:"center"}}>
          <div className="countdown-lbl">Album reveals in</div>
          <div className="countdown">{display}</div>
          <div className="countdown-lbl" style={{marginTop:4}}>
            {new Date(event.revealDate).toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"})} at{" "}
            {new Date(event.revealDate).toLocaleTimeString("en-US",{hour:"2-digit",minute:"2-digit"})}
          </div>
          <div style={{marginTop:12,fontSize:10,color:COLORS.muted}}>{photos.length} photo{photos.length !== 1 ? "s" : ""} taken so far</div>
        </div>
      </div>
    );
  }

  return (
    <div>
      <div style={{display:"flex",alignItems:"center",gap:16,marginBottom:32}}>
        <button className="btn btn-outline btn-sm" onClick={onBack}>← Back</button>
        <div style={{flex:1}}>
          <div className="section-title" style={{marginBottom:0}}>{event.name}</div>
          <div className="section-sub" style={{marginBottom:0}}>{photos.length} photos · {event.isPublic ? "Public" : "Private"}</div>
        </div>
        {photos.length > 0 && (
          <button className="btn btn-outline btn-sm" onClick={handleDownloadAll} disabled={downloading}>
            {downloading ? 'Preparing…' : 'Download All'}
          </button>
        )}
      </div>

      {event.isPublic && !localApprovedAt && (
        <div style={{
          display:'flex', alignItems:'center', justifyContent:'space-between', flexWrap:'wrap', gap:12,
          padding:'16px 20px', marginBottom:24,
          border:`1px solid ${COLORS.danger}`, borderRadius:2, background:'#FFF5F5',
        }}>
          <div>
            <div style={{fontSize:11, fontWeight:500, color:COLORS.danger, letterSpacing:'0.06em', textTransform:'uppercase', marginBottom:4}}>Pending Approval</div>
            <div style={{fontSize:11, color:COLORS.muted}}>Guests cannot see this album until you approve it.</div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={handleApprove} disabled={approving}>
            {approving ? 'Approving…' : 'Approve for Guests →'}
          </button>
        </div>
      )}
      {event.isPublic && localApprovedAt && (
        <div style={{fontSize:10, color:COLORS.success, letterSpacing:'0.07em', textTransform:'uppercase', marginBottom:20}}>
          ✓ Approved · Live to guests
        </div>
      )}
      {loading ? (
        <div style={{textAlign:"center",padding:"60px 20px",color:COLORS.muted,fontSize:12,letterSpacing:"0.06em"}}>Loading photos…</div>
      ) : fetchError ? (
        <div style={{textAlign:"center",padding:"60px 20px",color:COLORS.danger,fontSize:12,letterSpacing:"0.06em"}}>{fetchError}</div>
      ) : photos.length === 0 ? (
        <div className="album-locked">
          <div className="lock-icon">📷</div>
          <div className="lock-title">No photos yet</div>
          <div className="lock-sub">Share the QR code and guests will start filling the album</div>
        </div>
      ) : (
        <>
          <div style={{display:'flex',gap:8,marginBottom:20}}>
            <button
              className={`btn btn-sm ${sortMode === 'chrono' ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setSortMode('chrono')}
            >Chronological</button>
            <button
              className={`btn btn-sm ${sortMode === 'photographer' ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setSortMode('photographer')}
            >By Photographer</button>
          </div>
          {sortMode === 'chrono' ? (
            <div className="album-grid">
              {photos.map((p, i) => (
                <div className="album-photo" key={i}>
                  <img src={p.url} alt={`Photo by ${p.taker}`} loading="lazy" />
                  <div className="photo-meta">{p.taker} · #{i + 1}</div>
                </div>
              ))}
            </div>
          ) : (
            Object.entries(grouped).map(([taker, takerPhotos]) => (
              <div key={taker} style={{marginBottom:32}}>
                <div className="card-title">{taker}</div>
                <div className="album-grid">
                  {takerPhotos.map((p) => (
                    <div className="album-photo" key={p.globalIndex}>
                      <img src={p.url} alt={`Photo by ${taker}`} loading="lazy" />
                      <div className="photo-meta">#{p.globalIndex + 1}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))
          )}
        </>
      )}
    </div>
  );
}

// ── GUEST: Email capture (public events only) ─────────────────────────────────
function EmailCapture({ sessionId, eventId }) {
  const [email, setEmail] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async () => {
    const trimmed = email.trim();
    if (!trimmed || saving) return;
    if (!EMAIL_PATTERN.test(trimmed)) return;
    setSaving(true);
    await supabase.rpc('update_guest_session_email', { p_session_id: sessionId, p_device_fingerprint: `${eventId}|${getDeviceId()}`, p_email: trimmed })
      .then(({ error }) => { if (error) console.error('guest_sessions email update error:', error); })
      .catch((err) => console.error('guest_sessions email update error:', err));
    setSubmitted(true);
    setSaving(false);
  };

  if (submitted) {
    return <div style={{ marginTop: 24, fontSize: 11, color: COLORS.success }}>We'll let you know when the album is ready.</div>;
  }

  return (
    <div style={{ marginTop: 32, borderTop: `1px solid ${COLORS.border}`, paddingTop: 28 }}>
      <div style={{ fontSize: 11, color: COLORS.muted, lineHeight: 1.7, marginBottom: 16 }}>
        The hosts have made this album available to everyone who helped capture it. Enter your email to receive the album when it's revealed.
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          type="email"
          placeholder="your@email.com"
          value={email}
          maxLength={254}
          onChange={e => setEmail(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSubmit()}
          style={{
            flex: 1, padding: "10px 12px", border: `1px solid ${COLORS.border}`,
            borderRadius: 2, fontFamily: "'DM Mono', monospace", fontSize: 13,
            background: COLORS.bg, color: COLORS.text, outline: "none",
          }}
        />
        <button className="btn btn-primary" onClick={handleSubmit} disabled={saving || !email.trim()}>
          {saving ? "…" : "Notify me"}
        </button>
      </div>
    </div>
  );
}

// ── GUEST: Camera ─────────────────────────────────────────────────────────────
function GuestCamera({ event, takerId, sessionId, initialShots = 0 }) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const shotsRef = useRef([]);
  const [facingMode, setFacingMode] = useState("environment");
  const [cameraError, setCameraError] = useState("");
  const [shots, setShots] = useState(() =>
    Array.from({ length: initialShots }, () => ({ url: null, taker: takerId, time: 0 }))
  );
  // Keep shotsRef current so the unmount cleanup can revoke blob URLs
  useEffect(() => { shotsRef.current = shots; }, [shots]);
  useEffect(() => {
    return () => { shotsRef.current.forEach(s => { if (s.url?.startsWith('blob:')) URL.revokeObjectURL(s.url); }); };
  }, []);
  const [flashing, setFlashing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [done, setDone] = useState(initialShots >= event.photos);
  const [shotError, setShotError] = useState("");
  const [revealPassed, setRevealPassed] = useState(() => Date.now() > event.revealDate.getTime());
  const maxShots = event.photos;
  const fingerprint = `${event.id}|${getDeviceId()}`;
  const stepPlaceholders = useMemo(() => Array.from({ length: maxShots }), [maxShots]);
  const filmPlaceholders = useMemo(() => Array.from({ length: maxShots }), [maxShots]);

  // Proactive reveal check: if the album reveals while the guest is on the camera
  // page, lock the shutter and surface a message without requiring a tap first.
  // Complements the reactive check at the top of takeShot (which fires on tap).
  useEffect(() => {
    if (revealPassed) return;
    const id = setInterval(() => {
      if (Date.now() > event.revealDate.getTime()) {
        setRevealPassed(true);
        setShotError("The album has revealed — the camera is now closed.");
        clearInterval(id);
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [event.revealDate, revealPassed]);

  // Restart stream whenever facingMode changes
  useEffect(() => {
    let active = true;
    setSwitching(true);
    streamRef.current?.getTracks().forEach(t => t.stop());

    navigator.mediaDevices?.getUserMedia({ video: { facingMode }, audio: false })
      .then(stream => {
        if (!active) { stream.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setSwitching(false);
      })
      .catch(err => {
        const isPermission = err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError';
        setCameraError(isPermission
          ? "Please allow camera access in your browser settings to take photos."
          : "Camera unavailable. Try opening this page in a different browser.");
        setSwitching(false);
      });

    return () => {
      active = false;
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, [facingMode]);

  const flipCamera = () => {
    if (uploading || switching) return;
    setFacingMode(f => f === "environment" ? "user" : "environment");
  };

  const takeShot = useCallback(async () => {
    if (Date.now() > event.revealDate.getTime()) {
      setShotError("The album has revealed — no more photos can be added.");
      return;
    }
    if (shots.length >= maxShots || flashing || uploading || switching) return;
    setShotError("");
    setFlashing(true);
    setTimeout(() => setFlashing(false), TIMINGS.FLASH_DURATION_MS);

    const v = videoRef.current;
    const c = canvasRef.current;
    if (!v || !c) return;
    c.width = v.videoWidth || VIDEO_FALLBACK.width;
    c.height = v.videoHeight || VIDEO_FALLBACK.height;
    const ctx = c.getContext("2d");
    // Un-mirror front camera so the saved photo isn't flipped
    if (facingMode === "user") {
      ctx.translate(c.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(v, 0, 0);

    // Resize down to MAX_PHOTO_DIMENSION on the long edge before encoding
    let source = c;
    if (c.width > MAX_PHOTO_DIMENSION || c.height > MAX_PHOTO_DIMENSION) {
      const scale = MAX_PHOTO_DIMENSION / Math.max(c.width, c.height);
      const r = document.createElement('canvas');
      r.width = Math.round(c.width * scale);
      r.height = Math.round(c.height * scale);
      r.getContext('2d').drawImage(c, 0, 0, r.width, r.height);
      source = r;
    }

    let blob = null;
    for (const quality of QUALITY_STEPS) {
      blob = await new Promise(resolve => source.toBlob(resolve, 'image/jpeg', quality));
      if (!blob || blob.size <= MAX_UPLOAD_BYTES || quality === QUALITY_STEPS[QUALITY_STEPS.length - 1]) break;
    }
    if (!blob) return;
    setUploading(true);
    const folderName = event.id;
    const safeName = sanitiseName(takerId) || 'guest';
    const fileName = `${safeName} ${shots.length + 1}.jpg`;
    const path = `${folderName}/${fileName}`;
    let { error: uploadError } = await supabase.storage
      .from('photos')
      .upload(path, blob, { contentType: 'image/jpeg', upsert: true });
    if (uploadError) {
      await new Promise(r => setTimeout(r, 1000));
      ({ error: uploadError } = await supabase.storage
        .from('photos')
        .upload(path, blob, { contentType: 'image/jpeg', upsert: true }));
    }
    if (uploadError) {
      setUploading(false);
      setShotError("Upload failed. Tap the shutter to try again.");
      return;
    }
    const { error: dbError } = await supabase.from('photos').insert({
      event_id: event.id,
      taker_name: takerId,
      storage_path: path,
    });
    setUploading(false);

    if (dbError) {
      setShotError("Photo uploaded but wasn't recorded. Tap the shutter to try again.");
      return;
    }

    // createObjectURL avoids the blocking toDataURL re-encode; revoked on unmount
    const url = URL.createObjectURL(blob);
    const newShots = [...shots, { url, taker: takerId, time: Date.now() }];
    setShots(newShots);
    const isComplete = newShots.length >= maxShots;
    if (sessionId) {
      const updateArgs = { p_session_id: sessionId, p_device_fingerprint: fingerprint, p_photos_taken: newShots.length, p_completed: isComplete };
      supabase.rpc('update_guest_session_progress', updateArgs)
        .then(({ error }) => {
          if (error && error.code === '23514') {
            console.error('guest_sessions update rejected — session/device mismatch, not retrying:', error);
            return;
          }
          if (error) {
            return supabase.rpc('update_guest_session_progress', updateArgs)
              .then(({ error: retryError }) => {
                if (retryError) console.error('guest_sessions update failed after retry:', retryError);
              });
          }
        })
        .catch((err) => console.error('guest_sessions update error:', err));
    }
    if (isComplete) {
      setTimeout(() => setDone(true), TIMINGS.DONE_DELAY_MS);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shots, maxShots, flashing, uploading, switching, facingMode, takerId, event.id, fingerprint]);

  if (done) {
    return (
      <div className="guest-wrap">
        <div className="done-wrap">
          <div style={{fontSize:56,marginBottom:20}}>🎞️</div>
          <div className="done-title">Film developed.</div>
          <div className="done-sub">
            Your {maxShots} photos have been saved.<br />
            The album reveals on {new Date(event.revealDate).toLocaleDateString("en-US",{month:"long",day:"numeric"})} at{" "}
            {new Date(event.revealDate).toLocaleTimeString("en-US",{hour:"2-digit",minute:"2-digit"})}.<br /><br />
            Thank you for being part of <em>{event.name}</em>.
          </div>
          {event.isPublic && sessionId && <EmailCapture sessionId={sessionId} eventId={event.id} />}
        </div>
      </div>
    );
  }

  if (cameraError) {
    return (
      <div className="guest-wrap">
        <div className="perm-wrap">
          <div className="perm-icon">📷</div>
          <div className="perm-title">Camera unavailable</div>
          <div className="perm-sub">{cameraError}</div>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Try Again</button>
        </div>
      </div>
    );
  }

  return (
    <div className="guest-wrap">
      <div className="guest-header">
        <div className="guest-event">{event.name}</div>
        <div className="guest-sub">Hello, {takerId}</div>
      </div>

      <div className="steps">
        {stepPlaceholders.map((_, i) => (
          <div key={i} className={`step ${i < shots.length ? "done" : ""}`} />
        ))}
      </div>

      <div className="camera-wrap">
        <video
          ref={videoRef}
          className="camera-video"
          autoPlay
          playsInline
          muted
          style={facingMode === "user" ? { transform: "scaleX(-1)" } : {}}
        />
        <canvas ref={canvasRef} style={{display:"none"}} />
        <div className={`flash-overlay ${flashing ? "flash" : ""}`} />
        <div className="camera-overlay">
          <div className="camera-top">
            <div className="shot-counter">{uploading ? "Saving…" : `${shots.length} / ${maxShots}`}</div>
            <button
              aria-label="Flip camera"
              onClick={flipCamera}
              disabled={uploading || switching}
              style={{
                background: "rgba(0,0,0,0.45)", border: "none", color: "white",
                width: 44, height: 44, borderRadius: "50%", cursor: "pointer",
                fontSize: 18, display: "flex", alignItems: "center", justifyContent: "center",
                opacity: (uploading || switching) ? 0.35 : 1, transition: "opacity 0.2s",
                flexShrink: 0,
              }}
            >
              ↺
            </button>
          </div>
          <div className="camera-bottom">
            <button className="shutter" aria-label="Take photo" onClick={takeShot} disabled={shots.length >= maxShots || uploading || switching || revealPassed}>
              <div className="shutter-inner" style={(uploading || switching || revealPassed) ? { opacity: 0.4 } : {}} />
            </button>
          </div>
        </div>
      </div>

      <div className="film-strip">
        {filmPlaceholders.map((_, i) => (
          <div key={i} className={`film-thumb ${i >= shots.length ? "film-thumb-empty" : ""}`}>
            {shots[i] ? <img src={shots[i].url} alt="" /> : null}
            <div className="film-thumb-num">{i + 1}</div>
          </div>
        ))}
      </div>

      {shotError && (
        <div style={{marginTop:12, fontSize:11, color:COLORS.danger, textAlign:"center", letterSpacing:"0.04em"}}>
          {shotError}
        </div>
      )}
      <div style={{marginTop:8, fontSize:10, color:COLORS.muted, textAlign:"center", letterSpacing:"0.05em"}}>
        No retakes · No filters · No previews
      </div>
    </div>
  );
}

// ── GUEST: Entry ──────────────────────────────────────────────────────────────
function GuestEntry({ event, onEnter }) {
  const [name, setName] = useState("");
  const [sessionStatus, setSessionStatus] = useState(null); // null=checking, 'none', 'blocked'
  const [sessionError, setSessionError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [starting, setStarting] = useState(false);
  const [entryError, setEntryError] = useState("");

  useEffect(() => {
    let active = true;
    setSessionStatus(null);
    setSessionError(false);
    const deviceId = getDeviceId();
    const fingerprint = `${event.id}|${deviceId}`;
    supabase
      .rpc('get_guest_session', { p_event_id: event.id, p_device_fingerprint: fingerprint })
      .maybeSingle()
      .then(async ({ data, error: err }) => {
        if (!active) return;
        if (err || !data) { setSessionStatus('none'); return; }
        if (data.completed) { setSessionStatus('blocked'); return; }
        const count = data.photos_taken;
        if (count >= event.photos) {
          await supabase.rpc('update_guest_session_progress', { p_session_id: data.id, p_device_fingerprint: fingerprint, p_photos_taken: count, p_completed: true });
          if (active) setSessionStatus('blocked');
          return;
        }
        onEnter(data.taker_name, data.id, count);
      })
      .catch(() => {
        if (active) setSessionError(true);
      });
    return () => { active = false; };
  }, [event.id, retryKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleOpen = async () => {
    const trimmed = name.trim().slice(0, GUEST_NAME_MAX_LEN);
    if (!trimmed || starting) return;
    setStarting(true);
    setEntryError("");
    const fingerprint = `${event.id}|${getDeviceId()}`;
    const { data, error: insertError } = await supabase
      .rpc('create_guest_session', { p_event_id: event.id, p_device_fingerprint: fingerprint, p_taker_name: trimmed })
      .single();
    if (insertError) {
      console.error('guest_sessions insert error:', insertError);
      setEntryError("Could not start session. Please try again.");
      setStarting(false);
      return;
    }
    onEnter(trimmed, data.id, 0);
  };

  if (sessionError) {
    return (
      <div className="guest-wrap">
        <div style={{ textAlign: "center", padding: "80px 20px" }}>
          <div style={{ color: COLORS.muted, fontSize: 14, marginBottom: 20 }}>
            Something went wrong. Please try again.
          </div>
          <button
            className="btn-primary"
            onClick={() => { setRetryKey(k => k + 1); }}
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  if (sessionStatus === null) {
    return (
      <div className="guest-wrap">
        <div style={{ textAlign: "center", padding: "80px 20px", color: COLORS.muted, fontSize: 12, letterSpacing: "0.06em" }}>
          Loading…
        </div>
      </div>
    );
  }

  if (sessionStatus === 'blocked') {
    return (
      <div className="guest-wrap">
        <div className="done-wrap">
          <div style={{ fontSize: 56, marginBottom: 20 }}>🎞️</div>
          <div className="done-title">Film used up.</div>
          <div className="done-sub">
            You've already used your camera for this event.<br /><br />
            The album reveals on {new Date(event.revealDate).toLocaleDateString("en-US", { month: "long", day: "numeric" })} at{" "}
            {new Date(event.revealDate).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="guest-wrap">
      <div className="guest-header">
        <div style={{ fontSize: 40, marginBottom: 16 }}>📷</div>
        <div className="guest-event">{event.name}</div>
        <div className="guest-sub">Disposable Camera · {event.photos} shots</div>
      </div>
      <div className="card">
        <div className="card-title">Your Name or Nickname</div>
        <div className="field" style={{ marginBottom: 16 }}>
          <label htmlFor="taker-id">Taker ID</label>
          <input
            id="taker-id"
            placeholder="e.g. Uncle Dave, Table 7…"
            value={name}
            onChange={e => setName(e.target.value)}
            maxLength={GUEST_NAME_MAX_LEN}
            onKeyDown={e => e.key === 'Enter' && handleOpen()}
          />
        </div>
        <div style={{ fontSize: 10, color: COLORS.muted, marginBottom: 20, lineHeight: 1.7 }}>
          You'll get {event.photos} shots. No retakes, no filters, no preview. Album reveals the next day.
        </div>
        {entryError && <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 12 }}>{entryError}</div>}
        <button className="btn btn-primary btn-full" onClick={handleOpen} disabled={!name.trim() || starting}>
          {starting ? "Starting…" : "Open Camera →"}
        </button>
      </div>
    </div>
  );
}

// ── ROOT APP ──────────────────────────────────────────────────────────────────
// Maps DB snake_case columns → camelCase JS properties used throughout the app.
function rowToEvent(data) {
  return {
    id: data.id,
    name: data.name,
    date: data.date,
    photos: data.photos_per_guest,
    revealDate: new Date(data.reveal_time),
    isPublic: data.is_public,
    // get_event_for_guest() (guest deep-link path, App.jsx ~1899) doesn't select tier
    // or is_demo. isDemo safely resolves to false via its ?? fallback below, but tier
    // has no fallback and comes back undefined for guest-facing events. Confirmed
    // unused in guest-facing components via grep as of 2026-07-20 — re-check before
    // relying on it in a guest-path component.
    isDemo: data.is_demo ?? false,
    tier: data.tier,
    approvedAt: data.approved_at ? new Date(data.approved_at) : null,
  };
}

// ── GUEST: Album View ─────────────────────────────────────────────────────────
function GuestAlbumView({ event, guestName, guestEmail }) {
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState("");

  useEffect(() => {
    supabase
      .from('photos')
      .select('id, taker_name, storage_path, created_at')
      .eq('event_id', event.id)
      .order('created_at', { ascending: true })
      .limit(500)
      .then(({ data, error }) => {
        if (error) {
          setFetchError("Failed to load photos. Please refresh.");
          setLoading(false);
          return;
        }
        if (!data || data.length === 0) {
          setPhotos([]);
          setLoading(false);
          return;
        }
        return supabase.storage
          .from('photos')
          .createSignedUrls(data.map(row => row.storage_path), SIGNED_URL_EXPIRY_SECONDS)
          .then(({ data: signed, error: signError }) => {
            if (signError) {
              setFetchError("Failed to load photos. Please refresh.");
              setLoading(false);
              return;
            }
            const urlByPath = new Map(signed.map(s => [s.path, s.signedUrl]));
            setPhotos(
              data
                .map(row => {
                  const url = urlByPath.get(row.storage_path);
                  if (!url) console.error('No signed URL for photo:', row.storage_path);
                  return { url, taker: row.taker_name };
                })
                .filter(p => p.url)
            );
            setLoading(false);
          });
      })
      .catch((err) => {
        console.error('Failed to load album:', err);
        setFetchError("Failed to load photos. Please refresh.");
        setLoading(false);
      });
  }, [event.id]);

  return (
    <div>
      <div style={{ marginBottom: 32 }}>
        {guestName && (
          <div className="guest-sub" style={{ marginBottom: 4 }}>Welcome back, {guestName}</div>
        )}
        {guestEmail && (
          <div style={{ fontSize: 10, color: COLORS.muted, letterSpacing: '0.04em', marginBottom: 8 }}>
            You'll receive album updates at {guestEmail}
          </div>
        )}
        <div className="section-title">{event.name}</div>
        <div className="guest-sub">
          {new Date(event.revealDate).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
        </div>
      </div>
      {loading ? (
        <div style={{ textAlign: "center", padding: "60px 20px", color: COLORS.muted, fontSize: 12, letterSpacing: "0.06em" }}>Loading photos…</div>
      ) : fetchError ? (
        <div style={{ textAlign: "center", padding: "60px 20px", color: COLORS.danger, fontSize: 12, letterSpacing: "0.06em" }}>{fetchError}</div>
      ) : photos.length === 0 ? (
        <div className="album-locked">
          <div className="lock-icon">📷</div>
          <div className="lock-title">No photos yet</div>
          <div className="lock-sub">Check back soon</div>
        </div>
      ) : (
        <div className="album-grid">
          {photos.map((p, i) => (
            <div className="album-photo" key={i}>
              <img src={p.url} alt={`Photo ${i + 1}`} loading="lazy" />
              <div className="photo-meta">{p.taker} · #{i + 1}</div>
            </div>
          ))}
        </div>
      )}
      {!loading && !fetchError && (
        <div style={{ textAlign: "center", marginTop: 48, fontSize: 10, color: COLORS.muted, letterSpacing: "0.1em", textTransform: "uppercase" }}>
          Captured with Snapshot Co.
        </div>
      )}
    </div>
  );
}

// ── ADMIN: Analytics Dashboard ────────────────────────────────────────────────
function AnalyticsDashboard() {
  const [rows, setRows] = useState(null);

  useEffect(() => {
    supabase
      .from('event_analytics')
      .select('*')
      .then(({ data, error }) => {
        if (error) { console.error('[AnalyticsDashboard]', error); setRows([]); return; }
        setRows(data ?? []);
      });
  }, []);

  if (rows === null) {
    return <div className="analytics-loading">Loading…</div>;
  }

  if (rows.length === 0) {
    return (
      <div>
        <div className="section-title">Analytics <em>Dashboard</em></div>
        <div className="section-sub">Event performance overview</div>
        <div className="analytics-empty">No events recorded yet</div>
      </div>
    );
  }

  const total = rows.length;
  const tierCounts = { momento: 0, classic: 0, premium: 0 };
  rows.forEach(r => { if (r.tier in tierCounts) tierCounts[r.tier]++; });
  const avgPhotosPerGuest = rows.reduce((sum, r) => sum + Number(r.photos_per_guest_avg), 0) / total;
  const avgCompletionRate = rows.reduce((sum, r) => sum + Number(r.completion_rate), 0) / total;
  const revealOpenedRate = (rows.filter(r => r.reveal_opened).length / total) * 100;
  const archivePurchasedRate = (rows.filter(r => r.archive_purchased).length / total) * 100;

  return (
    <div>
      <div className="section-title">Analytics <em>Dashboard</em></div>
      <div className="section-sub">Event performance overview</div>

      <div className="card">
        <div className="card-title">Total Events</div>
        <div className="analytics-big-num">{total}</div>
      </div>

      <div className="card">
        <div className="card-title">Events by Tier</div>
        {['momento', 'classic', 'premium'].map(tier => {
          const count = tierCounts[tier];
          const pct = (count / total) * 100;
          return (
            <div key={tier} className="analytics-tier-row">
              <div className="analytics-tier-label">
                <span className="analytics-tier-name">{tier.charAt(0).toUpperCase() + tier.slice(1)}</span>
                <span className="analytics-tier-count">{count} ({pct.toFixed(0)}%)</span>
              </div>
              <div className="analytics-bar-track">
                <div className="analytics-bar-fill" style={{ width: `${pct}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="card-title">Guest Metrics</div>
        <div className="analytics-metric-row">
          <span className="analytics-metric-label">Avg photos per guest</span>
          <span className="analytics-metric-value">{avgPhotosPerGuest.toFixed(1)}</span>
        </div>
        <div className="analytics-metric-row">
          <span className="analytics-metric-label">Avg completion rate</span>
          <span className="analytics-metric-value">{avgCompletionRate.toFixed(1)}%</span>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Engagement</div>
        <div className="analytics-metric-row">
          <span className="analytics-metric-label">Reveal opened</span>
          <span className="analytics-metric-value">{revealOpenedRate.toFixed(1)}%</span>
        </div>
        <div className="analytics-metric-row">
          <span className="analytics-metric-label">Archive purchased</span>
          <span className="analytics-metric-value">{archivePurchasedRate.toFixed(1)}%</span>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [view, setView] = useState("pricing");
  const viewRef = useRef("pricing");
  const [event, setEvent] = useState(null);
  const [takerId, setTakerId] = useState("");
  const [user, setUser] = useState(null);
  const [initialPhotos, setInitialPhotos] = useState(null);
  const [initialTier, setInitialTier] = useState(null);
  const [pricingError, setPricingError] = useState("");
  const [paymentMsg, setPaymentMsg] = useState("");
  const [pendingArchiveUpsell, setPendingArchiveUpsell] = useState(false);
  const [archiveError, setArchiveError] = useState("");
  // TODO (Phase 2): archiveActive is not derived from DB on load — it is only set by the
  // payment redirect flow, so it resets to false on every page refresh regardless of whether
  // the host has a live archive subscription. Fixing this requires a Stripe subscription
  // status check (or a mirror column on the events table) during the auth restore effect.
  const [archiveActive, setArchiveActive] = useState(false);
  const [demoError, setDemoError] = useState("");
  const [verifyingPayment, setVerifyingPayment] = useState(false);
  const [loadingEvent, setLoadingEvent] = useState(false);
  const [eventNotFound, setEventNotFound] = useState(false);
  const [sessionId, setSessionId] = useState(null);
  const [initialShots, setInitialShots] = useState(0);
  const [guestName, setGuestName] = useState(null);
  const [guestEmail, setGuestEmail] = useState(null);

  const isAdmin = user?.email === import.meta.env.VITE_ADMIN_EMAIL;

  // Legal page deep-links
  useEffect(() => {
    const path = window.location.pathname;
    if (path === '/privacy') { setView('privacy'); return; }
    if (path === '/terms') { setView('terms'); return; }
  }, []);

  // Guest deep-link: /event/:id
  useEffect(() => {
    const match = window.location.pathname.match(/^\/event\/([^/]+)$/);
    if (!match) return;
    const eventId = match[1];
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidPattern.test(eventId)) { setEventNotFound(true); return; }
    setLoadingEvent(true);
    supabase.rpc('get_event_for_guest', { p_event_id: eventId }).single()
      .then(async ({ data, error }) => {
        setLoadingEvent(false);
        if (error || !data) { setEventNotFound(true); return; }
        const ev = rowToEvent(data);
        setEvent(ev);
        const isRevealed = Date.now() > ev.revealDate.getTime();
        if (isRevealed && ev.isPublic && !ev.approvedAt) {
          setView("guest-album-pending");
          return;
        }
        if (isRevealed && ev.isPublic && ev.approvedAt) {
          const deviceId = localStorage.getItem(STORAGE_KEYS.DEVICE_ID);
          if (!deviceId) { setView("guest-album"); return; }
          const fingerprint = `${ev.id}|${deviceId}`;
          const { data: session } = await supabase
            .rpc('get_guest_session', { p_event_id: ev.id, p_device_fingerprint: fingerprint })
            .maybeSingle();
          if (session?.completed) {
            setGuestName(session.taker_name);
            if (session.email) setGuestEmail(session.email);
          }
          setView(!session || session.completed ? "guest-album" : "guest-entry");
          return;
        }
        setView("guest-entry");
      });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("success") !== "true") return;
    const archivePending = params.get("archive") === "pending";
    const archiveConfirmed = params.get("tier") === "archive";
    setVerifyingPayment(true);

    const poll = async (attempt) => {
      const { data: authData } = await supabase.auth.getSession();
      if (!authData?.session) {
        window.history.replaceState({}, "", window.location.pathname);
        setVerifyingPayment(false);
        setView("pricing");
        return;
      }

      const { data: entitlement } = await supabase
        .from('entitlements')
        .select('id, tier')
        .eq('user_id', authData.session.user.id)
        .eq('used', false)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (archiveConfirmed) {
        window.history.replaceState({}, "", window.location.pathname);
        setVerifyingPayment(false);
        setArchiveActive(true);
        if (entitlement) {
          setInitialPhotos(TIER_PHOTOS[entitlement.tier] ?? null);
          setInitialTier(entitlement.tier);
        } else {
          const savedTier = sessionStorage.getItem(STORAGE_KEYS.ARCHIVE_TIER);
          const savedPhotos = sessionStorage.getItem(STORAGE_KEYS.ARCHIVE_PHOTOS);
          if (savedTier) setInitialTier(savedTier);
          if (savedPhotos) setInitialPhotos(Number(savedPhotos) || null);
        }
        sessionStorage.removeItem(STORAGE_KEYS.ARCHIVE_TIER);
        sessionStorage.removeItem(STORAGE_KEYS.ARCHIVE_PHOTOS);
        setView("host-create");
        return;
      }

      if (entitlement) {
        window.history.replaceState({}, "", window.location.pathname);
        setVerifyingPayment(false);
        setInitialPhotos(TIER_PHOTOS[entitlement.tier] ?? null);
        setInitialTier(entitlement.tier);
        if (archivePending) setPendingArchiveUpsell(true);
        setView("host-create");
        return;
      }

      if (attempt < TIMINGS.PAYMENT_POLL_MAX) {
        const delay = Math.min(TIMINGS.PAYMENT_POLL_MS * attempt, 10000);
        setTimeout(() => poll(attempt + 1), delay);
      } else {
        window.history.replaceState({}, "", window.location.pathname);
        setVerifyingPayment(false);
        setPaymentMsg("Payment received — your event credit is ready. Click \"+ New Event\" below to create your event.");
        setView("host-dashboard");
      }
    };

    poll(1);
  }, []);

  // Keep viewRef current so the auth callback always sees the latest view value
  useEffect(() => { viewRef.current = view; }, [view]);
  useEffect(() => { if (view !== "pricing") setPricingError(""); }, [view]);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!active) return;
      setUser(session?.user ?? null);
      if (!session?.user) return;

      // Skip event restore when another effect owns navigation for this URL
      const path = window.location.pathname;
      const isGuestUrl = /^\/event\//.test(path);
      const isLegalUrl = /^\/(privacy|terms)$/.test(path);
      const isSuccessRedirect = new URLSearchParams(window.location.search).get('success') === 'true';
      if (isGuestUrl || isLegalUrl || isSuccessRedirect) return;

      const { data: row } = await supabase
        .from('events')
        .select('id, name, date, photos_per_guest, reveal_time, is_public, tier, approved_at, is_demo')
        .eq('host_id', session.user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (!active) return;
      if (row) setEvent(rowToEvent(row));
      setView('host-dashboard');
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
      if (session?.user && viewRef.current === "login") setView("pricing");
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setView("pricing");
  };

  const handleCreate = useCallback((ev) => {
    setEvent(ev);
    setView("host-dashboard");
  }, []);
  const handleNewEvent = useCallback(async () => {
    setPaymentMsg("");
    if (!user) { setView("pricing"); return; }
    const { data: entitlement } = await supabase
      .from('entitlements')
      .select('id, tier')
      .eq('user_id', user.id)
      .eq('used', false)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (entitlement) {
      setInitialPhotos(TIER_PHOTOS[entitlement.tier] ?? null);
      setInitialTier(entitlement.tier);
      setView("host-create");
    } else {
      setView("pricing");
    }
  }, [user]);
  const handleCreateDemo = async () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const revealDate = new Date(now.getTime() + DEMO_EVENT.reveal_hours * 60 * 60 * 1000);
    const expiresAt = new Date(revealDate);
    expiresAt.setDate(expiresAt.getDate() + TIER_EXPIRY_DAYS[DEMO_EVENT.tier]);
    const id = crypto.randomUUID();
    const { error } = await supabase.from('events').insert({
      id,
      host_id: user?.id,
      name: DEMO_EVENT.name,
      date: today,
      photos_per_guest: DEMO_EVENT.photos_per_guest,
      reveal_time: revealDate.toISOString(),
      is_public: true,
      is_demo: true,
      tier: DEMO_EVENT.tier,
      archived: false,
      archive_expires_at: null,
      expires_at: expiresAt.toISOString(),
    });
    if (error) { setDemoError('Demo event creation failed: ' + error.message); return; }
    setEvent({ id, name: DEMO_EVENT.name, date: today, photos: DEMO_EVENT.photos_per_guest, revealDate, isPublic: true, isDemo: true, tier: DEMO_EVENT.tier, approvedAt: null });
    setView('host-dashboard');
  };
  const handleApprove = useCallback((approvedAt) => { setEvent(e => ({ ...e, approvedAt })); }, []);

  const handleArchiveCheckout = async () => {
    setArchiveError("");
    const { data } = await supabase.auth.getSession();
    if (!data?.session) return;
    try {
      const response = await fetch('/api/create-checkout-session', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({ priceId: PRICES.archive, withArchive: false }),
      });
      const { url, error } = await response.json();
      if (error) throw new Error(error);
      sessionStorage.setItem(STORAGE_KEYS.ARCHIVE_TIER, initialTier ?? '');
      sessionStorage.setItem(STORAGE_KEYS.ARCHIVE_PHOTOS, String(initialPhotos ?? ''));
      window.location.href = url;
    } catch (err) {
      console.error('Archive checkout error:', err);
      setArchiveError("Checkout failed. Please try again.");
    }
  };
  const handleGuestEnter = useCallback((name, sid, shots) => { setTakerId(name); setSessionId(sid); setInitialShots(shots); setView("guest-camera"); }, []);

  return (
    <>
      <style>{css}</style>
      <div className="app">
        <nav className="nav">
          <img src="/logo.svg" alt="Snapshot Co" style={{height: '40px'}} />
          <div className="nav-actions">
            {user && isAdmin && (
              <button className="btn btn-outline btn-sm" onClick={() => setView("analytics")}>Analytics</button>
            )}
            {user
              ? <button className="btn btn-outline btn-sm" onClick={handleSignOut}>Sign Out</button>
              : <button className="btn btn-outline btn-sm" onClick={() => setView("login")}>Sign In</button>
            }
          </div>
        </nav>

        <main className="main">
          {verifyingPayment ? (
            <div style={{ textAlign: "center", padding: "80px 20px", color: COLORS.muted, fontSize: 12, letterSpacing: "0.06em" }}>
              Verifying payment…
            </div>
          ) : loadingEvent ? (
            <div style={{ textAlign: "center", padding: "80px 20px", color: COLORS.muted, fontSize: 12, letterSpacing: "0.06em" }}>
              Loading event…
            </div>
          ) : eventNotFound ? (
            <div style={{ textAlign: "center", padding: "80px 20px" }}>
              <div style={{ fontSize: 40, marginBottom: 16, opacity: 0.4 }}>📷</div>
              <div className="section-title">Event <em>not found</em></div>
              <div style={{ fontSize: 11, color: COLORS.muted, marginTop: 8 }}>This link may have expired or the event was removed.</div>
            </div>
          ) : (
            <>
              {view === "signup" && <SignUp onLogin={(v) => setView(v === "login" ? "login" : "pricing")} />}
              {view === "login" && <Login onLogin={(v) => v === "signup" ? setView("signup") : setView("pricing")} />}
              {view === "pricing" && (
                <>
                  {pricingError && (
                    <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 16, textAlign: 'center', letterSpacing: '0.04em' }}>
                      {pricingError}
                    </div>
                  )}
                  <PricingPage
                    onSelect={(tier) => user ? setView("host-create") : setView("signup")}
                    onNavToTerms={() => setView("terms")}
                  />
                </>
              )}
              {view === "privacy" && <PrivacyPage onBack={() => { window.history.pushState({}, '', '/'); setView("pricing"); }} />}
              {view === "terms" && <TermsPage onBack={() => { window.history.pushState({}, '', '/'); setView("pricing"); }} />}
              {view === "host-create" && (
                <>
                  {pendingArchiveUpsell && (
                    <div className="card" style={{ marginBottom: 16, borderLeft: `3px solid ${COLORS.accent}` }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                        <div>
                          <div className="card-title" style={{ marginBottom: 4 }}>Add Archive — {ARCHIVE_PRICE_DISPLAY}</div>
                          <div style={{ fontSize: 11, color: COLORS.muted }}>Keep your album forever. Cancel anytime.</div>
                        </div>
                        <button
                          className="btn btn-outline"
                          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
                          onClick={handleArchiveCheckout}
                        >
                          Add Archive →
                        </button>
                      </div>
                      {archiveError && (
                        <div style={{ fontSize: 11, color: COLORS.danger, marginTop: 10, letterSpacing: '0.04em' }}>
                          {archiveError}
                        </div>
                      )}
                      <div style={{ marginTop: 10, textAlign: 'right' }}>
                        <a style={{ fontSize: 11, color: COLORS.muted, cursor: 'pointer' }} onClick={() => setPendingArchiveUpsell(false)}>No thanks</a>
                      </div>
                    </div>
                  )}
                  <CreateEvent onCreate={handleCreate} initialPhotos={initialPhotos} initialTier={initialTier} archiveActive={archiveActive} userId={user?.id} />
                </>
              )}
              {view === "host-dashboard" && (
                <>
                  {paymentMsg && (
                    <div style={{ color: COLORS.success, fontSize: 11, marginBottom: 16, textAlign: 'center', letterSpacing: '0.04em', padding: '10px 16px', background: '#F0FFF4', border: `1px solid ${COLORS.success}`, borderRadius: 2 }}>
                      {paymentMsg}
                    </div>
                  )}
                  {demoError && (
                    <div style={{ color: COLORS.danger, fontSize: 11, marginBottom: 16, textAlign: 'center', letterSpacing: '0.04em', padding: '10px 16px', background: '#FFF5F5', border: `1px solid ${COLORS.danger}`, borderRadius: 2 }}>
                      {demoError}
                    </div>
                  )}
                  {event
                    ? <HostDashboard event={event} onViewAlbum={() => setView("host-album")} onNewEvent={handleNewEvent} onCreateDemo={user?.email === ADMIN_EMAIL ? handleCreateDemo : undefined} />
                    : <HostDashboardEmpty onNewEvent={handleNewEvent} onCreateDemo={user?.email === ADMIN_EMAIL ? handleCreateDemo : undefined} />
                  }
                </>
              )}
              {view === "host-album" && event && (
                <AlbumView event={event} onBack={() => setView("host-dashboard")} onApprove={handleApprove} />
              )}
              {view === "guest-album-pending" && event && (
                <div className="guest-wrap">
                  <div className="done-wrap">
                    <div style={{ fontSize: 56, marginBottom: 20 }}>🎞️</div>
                    <div className="done-title">Almost ready.</div>
                    <div className="done-sub">
                      The hosts are reviewing the album.<br />
                      You'll receive an email when it's ready to view.
                    </div>
                  </div>
                </div>
              )}
              {view === "guest-album" && event && (
                <GuestAlbumView event={event} guestName={guestName} guestEmail={guestEmail} />
              )}
              {view === "guest-entry" && event && (
                <GuestEntry event={event} onEnter={handleGuestEnter} />
              )}
              {view === "guest-camera" && event && (
                <GuestCamera event={event} takerId={takerId} sessionId={sessionId} initialShots={initialShots} />
              )}
              {view === "analytics" && isAdmin && <AnalyticsDashboard />}
            </>
          )}
        </main>
        <footer className="site-footer">
          <a onClick={() => setView("privacy")}>Privacy Policy</a>
          <span style={{ color: COLORS.border }}>|</span>
          <a onClick={() => setView("terms")}>Terms &amp; Conditions</a>
        </footer>
      </div>
    </>
  );
}
