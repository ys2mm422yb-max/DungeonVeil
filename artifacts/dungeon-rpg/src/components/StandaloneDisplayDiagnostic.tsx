import React, { useState } from 'react';

function measure() {
  const visual = window.visualViewport;
  const root = document.getElementById('root')?.getBoundingClientRect();
  const top = document.querySelector('[data-testid="main-menu-profile-badge"]')?.getBoundingClientRect();
  const controls = document.querySelector('[data-testid="main-menu-control-stack"]')?.getBoundingClientRect();
  const probe = document.createElement('span');
  probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
  document.body.appendChild(probe);
  let insets: string;
  try {
    const s = getComputedStyle(probe);
    insets = s.paddingTop + ' / ' + s.paddingBottom;
  } finally { probe.remove(); }
  const rawSha = String(import.meta.env.VITE_BUILD_SHA ?? '');
  const build = /^[a-f0-9]{7,40}$/i.test(rawSha) ? rawSha.slice(0, 12) : 'unbekannt';
  let bundle = '–';
  for (const script of document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]')) {
    const src = new URL(script.src);
    const name = src.pathname.split('/').at(-1) ?? '';
    if (src.origin === location.origin && /^index-[a-z0-9_-]+\.js$/i.test(name)) { bundle = name; break; }
  }
  const rounded = (n: number | undefined) => n === undefined ? '–' : Math.round(n * 10) / 10;
  return {
    build, insets,
    bundle,
    dpr: rounded(window.devicePixelRatio),
    heights: [window.innerHeight, visual?.height, document.documentElement.clientHeight].map(rounded).join(' / '),

    screen: screen.width + ' × ' + screen.height,
    visual: visual ? rounded(visual.width) + ' × ' + rounded(visual.height) : '–',
    gap: visual ? rounded(screen.height - visual.height) : '–',
    root: rounded(root?.top) + ' / ' + rounded(root?.bottom),
    hud: rounded(top?.top) + ' / ' + rounded(controls?.bottom),
    offset: rounded(visual?.offsetTop),
    scale: rounded(visual?.scale),
    legacy: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') === 'black-translucent',
  };
}

export function isAppleStandaloneMenu(): boolean {
  return typeof navigator !== 'undefined' && (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function StandaloneDisplayDiagnostic({ language, headerPreview, onToggleHeaderPreview }: {
  language: 'de' | 'en';
  headerPreview: boolean;
  onToggleHeaderPreview: () => void;
}) {
  const [values, setValues] = useState<ReturnType<typeof measure> | null>(null);
  if (!isAppleStandaloneMenu()) return null;
  const de = language === 'de';
  return <div className="mt-2 border-t border-amber-100/12 px-1 pt-1.5">
    <button type="button" aria-expanded={values !== null} aria-controls={values ? 'standalone-display-diagnostic-values' : undefined}
      data-testid="standalone-display-diagnostic-toggle"
      onClick={() => setValues(values ? null : measure())}
      className="min-h-11 w-full rounded-lg px-2 text-left text-xs font-semibold text-amber-100/80 focus-visible:outline focus-visible:outline-2">
      {de ? 'Anzeige prüfen' : 'Check display'}
    </button>
    {values && <div id="standalone-display-diagnostic-values" data-testid="standalone-display-diagnostic-values" className="rounded-lg bg-black/50 p-2 text-[10px] leading-relaxed text-white/85">
      <div>Build {values.build} · {de ? 'Homescreen' : 'Home Screen'}</div>
      <div className="break-all">Bundle {values.bundle} · DPR {values.dpr}</div>
      <div>{de ? 'Bildschirm / Sichtbar' : 'Screen / Visible'} {values.screen} / {values.visual}</div>
      <div>{de ? 'Innen / Sichtbar / Dokument' : 'Inner / Visible / Document'} {values.heights}</div>
      <div>{de ? 'Höhendifferenz' : 'Height difference'} {values.gap} px · Offset {values.offset} · ×{values.scale}</div>
      <div>{de ? 'Rahmen' : 'Frame'} {values.root} · {de ? 'Menü' : 'Menu'} {values.hud}</div>
      <div>{de ? 'Ränder oben / unten' : 'Insets top / bottom'} {values.insets}</div>
      <div>{de ? 'Alte Statusleiste' : 'Legacy status bar'} {values.legacy ? (de ? 'ja' : 'yes') : (de ? 'nein' : 'no')}</div>
      <button type="button" aria-pressed={headerPreview} data-testid="standalone-display-header-preview"
        onClick={onToggleHeaderPreview}
        className="dv-menu-header-preview-toggle mt-2 min-h-11 w-full rounded-lg border border-amber-100/20 px-2 text-left text-xs font-semibold text-amber-100 focus-visible:outline focus-visible:outline-2">
        {headerPreview
          ? (de ? 'Kopfzeile oben anzeigen' : 'Show header higher')
          : (de ? 'Kopfzeile tiefer anzeigen' : 'Show header lower')}
      </button>
      <p className="mt-1 text-white/65">{de ? 'Keine Daten werden gesendet.' : 'No data is sent.'}</p>
    </div>}
  </div>;
}
